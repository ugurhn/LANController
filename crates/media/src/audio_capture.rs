use crate::diagnostics::TelemetryStore;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tokio::sync::mpsc;
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::{
    eCapture, eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
    MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX,
    WAVEFORMATEXTENSIBLE,
};
use windows::Win32::Media::KernelStreaming::WAVE_FORMAT_EXTENSIBLE;
use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    COINIT_MULTITHREADED, STGM_READ,
};

const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: windows::core::GUID =
    windows::core::GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
const TARGET_RATE: u32 = 48_000;
const CHUNK_FRAMES: usize = 960; // 20ms @ 48kHz

pub fn float32_to_pcm16(data: &[u8]) -> Vec<u8> {
    let n = data.len() - (data.len() % 4);
    let mut out = Vec::with_capacity(n / 2);
    for chunk in data[..n].chunks_exact(4) {
        let s = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        let clamped = s.clamp(-1.0, 1.0);
        let q = (clamped * 32767.0).round() as i16;
        out.extend_from_slice(&q.to_le_bytes());
    }
    out
}

pub fn encode_ulaw(pcm16: &[u8]) -> Vec<u8> {
    let n = pcm16.len() - (pcm16.len() % 2);
    let mut out = Vec::with_capacity(n / 2);
    for pair in pcm16[..n].chunks_exact(2) {
        let mut s = i16::from_le_bytes([pair[0], pair[1]]) as i32;
        let sign = if s < 0 {
            s = -s;
            0x80u8
        } else {
            0
        };
        if s > 32635 {
            s = 32635;
        }
        s += 0x84;
        let mut exp = 7u8;
        let mut mask = 0x4000i32;
        while exp > 0 && (s & mask) == 0 {
            exp -= 1;
            mask >>= 1;
        }
        let mant = ((s >> (exp + 3)) & 0x0F) as u8;
        out.push(!(sign | (exp << 4) | mant));
    }
    out
}

pub fn decode_ulaw(ulaw: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(ulaw.len() * 2);
    for &b in ulaw {
        let u = !b;
        let sign = u & 0x80;
        let exp = (u >> 4) & 0x07;
        let mant = u & 0x0F;
        let val = ((((mant as i32) << 3) + 0x84) << exp) - 0x84;
        let sample = (if sign != 0 { -val } else { val }) as i16;
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

pub fn mix_pcm16(primary: &[u8], secondary: &[u8]) -> Vec<u8> {
    if secondary.is_empty() {
        return primary.to_vec();
    }
    let n = primary.len().min(secondary.len());
    let aligned = n - (n % 2);
    let mut out = primary.to_vec();
    for i in (0..aligned).step_by(2) {
        let a = i16::from_le_bytes([primary[i], primary[i + 1]]) as i32;
        let b = i16::from_le_bytes([secondary[i], secondary[i + 1]]) as i32;
        let sum = (a + b).clamp(-32768, 32767) as i16;
        let bytes = sum.to_le_bytes();
        out[i] = bytes[0];
        out[i + 1] = bytes[1];
    }
    out
}

pub fn resample_stereo_pcm16(
    input: &[u8],
    src_rate: u32,
    src_ch: usize,
    dst_rate: u32,
) -> Vec<u8> {
    let ch = src_ch.max(1);
    let sample_count = input.len() / 2;
    let src_frames = sample_count / ch;
    if src_frames == 0 {
        return Vec::new();
    }
    let mut samples = Vec::with_capacity(src_frames * 2);
    for f in 0..src_frames {
        let base = f * ch * 2;
        let l = i16::from_le_bytes([input[base], input[base + 1]]) as f32;
        let r = if ch >= 2 {
            i16::from_le_bytes([input[base + 2], input[base + 3]]) as f32
        } else {
            l
        };
        samples.push((l, r));
    }

    if src_rate == dst_rate {
        let mut out = Vec::with_capacity(src_frames * 4);
        for (l, r) in samples {
            out.extend_from_slice(&(l as i16).to_le_bytes());
            out.extend_from_slice(&(r as i16).to_le_bytes());
        }
        return out;
    }

    // Fast anti-aliased 2:1 box decimation (e.g., 96 kHz -> 48 kHz headsets)
    if src_rate == dst_rate * 2 {
        let out_frames = src_frames / 2;
        let mut out = Vec::with_capacity(out_frames * 4);
        for i in 0..out_frames {
            let (l0, r0) = samples[i * 2];
            let (l1, r1) = samples[i * 2 + 1];
            let l = ((l0 + l1) * 0.5).clamp(-32768.0, 32767.0) as i16;
            let r = ((r0 + r1) * 0.5).clamp(-32768.0, 32767.0) as i16;
            out.extend_from_slice(&l.to_le_bytes());
            out.extend_from_slice(&r.to_le_bytes());
        }
        return out;
    }

    let ratio = src_rate as f64 / dst_rate.max(8000) as f64;
    let out_frames = ((src_frames as f64 / ratio).round() as usize).max(1);
    let mut out = Vec::with_capacity(out_frames * 4);
    for i in 0..out_frames {
        let pos = (i as f64) * ratio;
        let idx = (pos.floor() as usize).min(src_frames - 1);
        let next = (idx + 1).min(src_frames - 1);
        let frac = (pos - idx as f64) as f32;
        let l = samples[idx].0 + (samples[next].0 - samples[idx].0) * frac;
        let r = samples[idx].1 + (samples[next].1 - samples[idx].1) * frac;
        out.extend_from_slice(&(l.clamp(-32768.0, 32767.0) as i16).to_le_bytes());
        out.extend_from_slice(&(r.clamp(-32768.0, 32767.0) as i16).to_le_bytes());
    }
    out
}

pub struct AudioCaptureHub {
    telemetry: TelemetryStore,
    subscribers: Arc<Mutex<Vec<mpsc::Sender<Vec<u8>>>>>,
    worker_running: Arc<AtomicBool>,
    mic_enabled_fn: Arc<dyn Fn() -> bool + Send + Sync>,
}

impl AudioCaptureHub {
    pub fn new(
        telemetry: TelemetryStore,
        mic_enabled_fn: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Self {
        Self {
            telemetry,
            subscribers: Arc::new(Mutex::new(Vec::new())),
            worker_running: Arc::new(AtomicBool::new(false)),
            mic_enabled_fn,
        }
    }

    pub fn subscribe(&self) -> mpsc::Receiver<Vec<u8>> {
        let (tx, rx) = mpsc::channel(16);
        self.subscribers.lock().unwrap().push(tx);
        self.ensure_worker();
        rx
    }

    fn ensure_worker(&self) {
        if self.worker_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let subs = self.subscribers.clone();
        let running = self.worker_running.clone();
        let telemetry = self.telemetry.clone();
        let mic_fn = self.mic_enabled_fn.clone();

        thread::spawn(move || {
            run_wasapi_loop(subs, running.clone(), telemetry, mic_fn);
            running.store(false, Ordering::SeqCst);
        });
    }
}

unsafe fn device_friendly_name(dev: &windows::Win32::Media::Audio::IMMDevice) -> String {
    if let Ok(store) = dev.OpenPropertyStore(STGM_READ) {
        if let Ok(val) = store.GetValue(&PKEY_Device_FriendlyName) {
            if let Ok(pw) = PropVariantToStringAlloc(&val) {
                let s = pw.to_string().unwrap_or_default();
                CoTaskMemFree(Some(pw.0 as _));
                if !s.trim().is_empty() {
                    return s;
                }
            }
        }
    }
    "Default Output".to_string()
}

unsafe fn is_ieee_float(fmt: *const WAVEFORMATEX) -> bool {
    let wf = &*fmt;
    if wf.wFormatTag == 3 {
        return true; // WAVE_FORMAT_IEEE_FLOAT
    }
    if wf.wFormatTag == WAVE_FORMAT_EXTENSIBLE as u16 {
        let ext = &*(fmt as *const WAVEFORMATEXTENSIBLE);
        let sub = ext.SubFormat;
        return sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    }
    false
}

fn compute_peak_db(pcm16: &[u8]) -> f32 {
    let mut peak = 0i32;
    for pair in pcm16.chunks_exact(2) {
        let s = (i16::from_le_bytes([pair[0], pair[1]]) as i32).abs();
        if s > peak {
            peak = s;
        }
    }
    if peak == 0 {
        return -60.0;
    }
    (20.0 * (peak as f32 / 32768.0).log10()).clamp(-60.0, 0.0)
}

fn run_wasapi_loop(
    subs: Arc<Mutex<Vec<mpsc::Sender<Vec<u8>>>>>,
    _running: Arc<AtomicBool>,
    telemetry: TelemetryStore,
    mic_enabled_fn: Arc<dyn Fn() -> bool + Send + Sync>,
) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(enumerator) =
            CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            CoUninitialize();
            return;
        };

        let Ok(speaker) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole) else {
            CoUninitialize();
            return;
        };
        let dev_name = device_friendly_name(&speaker);
        let Ok(client) = speaker.Activate::<IAudioClient>(CLSCTX_ALL, None) else {
            CoUninitialize();
            return;
        };
        let Ok(mix_fmt) = client.GetMixFormat() else {
            CoUninitialize();
            return;
        };
        let src_rate = (*mix_fmt).nSamplesPerSec;
        let src_ch = (*mix_fmt).nChannels as usize;
        let is_float = is_ieee_float(mix_fmt);
        let block_align = (*mix_fmt).nBlockAlign as usize;

        if client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                400_000, // 40ms buffer
                0,
                mix_fmt,
                None,
            )
            .is_err()
        {
            CoTaskMemFree(Some(mix_fmt as _));
            CoUninitialize();
            return;
        }
        let Ok(cap) = client.GetService::<IAudioCaptureClient>() else {
            CoTaskMemFree(Some(mix_fmt as _));
            CoUninitialize();
            return;
        };
        if client.Start().is_err() {
            CoTaskMemFree(Some(mix_fmt as _));
            CoUninitialize();
            return;
        }

        // Optional PC-only microphone capture client lazily activated when mic_enabled_fn() is true
        let mut mic_client: Option<(IAudioClient, IAudioCaptureClient, u32, usize, bool, usize)> = None;
        let mut mic_pcm_buf: Vec<u8> = Vec::new();
        let mut out_accum: Vec<u8> = Vec::with_capacity(CHUNK_FRAMES * 4 * 2);
        let mut dropped_frames: u64 = 0;

        loop {
            let listeners = {
                let mut list = subs.lock().unwrap();
                list.retain(|tx| !tx.is_closed());
                list.len()
            };
            if listeners == 0 {
                break;
            }

            let want_mic = mic_enabled_fn();
            if want_mic && mic_client.is_none() {
                if let Ok(mic_dev) = enumerator.GetDefaultAudioEndpoint(eCapture, eConsole) {
                    if let Ok(mc) = mic_dev.Activate::<IAudioClient>(CLSCTX_ALL, None) {
                        if let Ok(mfmt) = mc.GetMixFormat() {
                            let mr = (*mfmt).nSamplesPerSec;
                            let mch = (*mfmt).nChannels as usize;
                            let mflt = is_ieee_float(mfmt);
                            let mba = (*mfmt).nBlockAlign as usize;
                            if mc.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 400_000, 0, mfmt, None).is_ok() {
                                if let Ok(mcap) = mc.GetService::<IAudioCaptureClient>() {
                                    if mc.Start().is_ok() {
                                        mic_client = Some((mc, mcap, mr, mch, mflt, mba));
                                    }
                                }
                            }
                            CoTaskMemFree(Some(mfmt as _));
                        }
                    }
                }
            } else if !want_mic && mic_client.is_some() {
                if let Some((mc, ..)) = mic_client.take() {
                    let _ = mc.Stop();
                }
                mic_pcm_buf.clear();
            }

            // Drain microphone packets when PC-only mic toggle is active
            if let Some((_, ref mcap, mr, mch, mflt, mba)) = mic_client {
                while let Ok(pkt) = mcap.GetNextPacketSize() {
                    if pkt == 0 {
                        break;
                    }
                    let mut pdata = std::ptr::null_mut();
                    let mut frames = 0u32;
                    let mut flags = 0u32;
                    if mcap.GetBuffer(&mut pdata, &mut frames, &mut flags, None, None).is_ok() {
                        if frames > 0 && (flags & 2) == 0 && !pdata.is_null() {
                            let slice = std::slice::from_raw_parts(pdata, frames as usize * mba);
                            let pcm = if mflt { float32_to_pcm16(slice) } else { slice.to_vec() };
                            let res = resample_stereo_pcm16(&pcm, mr, mch, TARGET_RATE);
                            mic_pcm_buf.extend_from_slice(&res);
                            let cap_bytes = TARGET_RATE as usize * 4 / 10; // 100ms cap
                            if mic_pcm_buf.len() > cap_bytes {
                                let drop = mic_pcm_buf.len() - cap_bytes;
                                mic_pcm_buf.drain(..drop);
                            }
                        }
                        let _ = mcap.ReleaseBuffer(frames);
                    } else {
                        break;
                    }
                }
            }

            // Drain loopback system packets
            let mut got_any = false;
            while let Ok(pkt) = cap.GetNextPacketSize() {
                if pkt == 0 {
                    break;
                }
                got_any = true;
                let mut pdata = std::ptr::null_mut();
                let mut frames = 0u32;
                let mut flags = 0u32;
                if cap.GetBuffer(&mut pdata, &mut frames, &mut flags, None, None).is_ok() {
                    if frames > 0 {
                        let res = if (flags & 2) != 0 || pdata.is_null() {
                            vec![0u8; frames as usize * 4]
                        } else {
                            let slice = std::slice::from_raw_parts(pdata, frames as usize * block_align);
                            let pcm = if is_float { float32_to_pcm16(slice) } else { slice.to_vec() };
                            resample_stereo_pcm16(&pcm, src_rate, src_ch, TARGET_RATE)
                        };
                        out_accum.extend_from_slice(&res);
                    }
                    let _ = cap.ReleaseBuffer(frames);
                } else {
                    break;
                }
            }

            let chunk_bytes = CHUNK_FRAMES * 4;
            while out_accum.len() >= chunk_bytes {
                let mut chunk: Vec<u8> = out_accum.drain(..chunk_bytes).collect();
                if want_mic && !mic_pcm_buf.is_empty() {
                    let take = chunk.len().min(mic_pcm_buf.len());
                    let take_aligned = take - (take % 4);
                    if take_aligned > 0 {
                        let mic_slice: Vec<u8> = mic_pcm_buf.drain(..take_aligned).collect();
                        chunk = mix_pcm16(&chunk, &mic_slice);
                    }
                }
                let peak = compute_peak_db(&chunk);
                let mut list = subs.lock().unwrap();
                list.retain(|tx| !tx.is_closed());
                for tx in list.iter() {
                    if tx.try_send(chunk.clone()).is_err() {
                        dropped_frames += 1;
                    }
                }
                telemetry.update_audio(
                    true,
                    &dev_name,
                    src_rate,
                    src_ch as u16,
                    if is_float { "float32->s16le" } else { "s16le" },
                    peak,
                    list.len(),
                    dropped_frames,
                    want_mic,
                );
            }

            if !got_any {
                thread::sleep(Duration::from_millis(5));
            }
        }

        if let Some((mc, ..)) = mic_client.take() {
            let _ = mc.Stop();
        }
        let _ = client.Stop();
        CoTaskMemFree(Some(mix_fmt as _));
        telemetry.update_audio(false, &dev_name, src_rate, src_ch as u16, "s16le", -60.0, 0, dropped_frames, false);
        CoUninitialize();
    }
}
