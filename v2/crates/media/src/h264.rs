use crate::fmp4::annexb_to_avcc;
use windows::core::Interface;
use windows::Win32::Media::MediaFoundation::{
    eAVEncCommonRateControlMode_CBR, eAVEncH264VProfile_Base, ICodecAPI, IMFActivate,
    IMFMediaBuffer, IMFMediaEventGenerator, IMFMediaType, IMFSample, IMFTransform,
    METransformHaveOutput, METransformNeedInput, MFCreateMediaType, MFCreateMemoryBuffer,
    MFCreateSample, MFMediaType_Video, MFStartup, MFTEnumEx, MFVideoFormat_H264,
    MFVideoFormat_NV12, MFVideoInterlace_Progressive, MEDIA_EVENT_GENERATOR_GET_EVENT_FLAGS,
    MFSTARTUP_NOSOCKET, MFT_CATEGORY_VIDEO_ENCODER,
    MFT_ENUM_FLAG_ASYNCMFT, MFT_ENUM_FLAG_HARDWARE, MFT_ENUM_FLAG_SORTANDFILTER,
    MFT_ENUM_FLAG_SYNCMFT, MFT_MESSAGE_COMMAND_FLUSH, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,
    MFT_MESSAGE_NOTIFY_END_OF_STREAM, MFT_MESSAGE_NOTIFY_START_OF_STREAM,
    MFT_OUTPUT_DATA_BUFFER, MFT_REGISTER_TYPE_INFO, MF_E_TRANSFORM_NEED_MORE_INPUT,
    MF_MT_AVG_BITRATE, MF_MT_FRAME_RATE, MF_MT_FRAME_SIZE, MF_MT_INTERLACE_MODE,
    MF_MT_MAJOR_TYPE, MF_MT_MPEG2_PROFILE, MF_MT_MPEG_SEQUENCE_HEADER,
    MF_MT_PIXEL_ASPECT_RATIO, MF_MT_SUBTYPE, MF_TRANSFORM_ASYNC, MF_TRANSFORM_ASYNC_UNLOCK,
    MF_VERSION, CODECAPI_AVEncCommonMeanBitRate,
    CODECAPI_AVEncCommonRateControlMode, CODECAPI_AVEncMPVDefaultBPictureCount,
    CODECAPI_AVEncMPVGOPSize, CODECAPI_AVEncVideoForceKeyFrame, CODECAPI_AVLowLatencyMode,
};
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::System::Variant::VARIANT;

pub fn even_dim(v: u32) -> u32 {
    (v & !1).max(2)
}

/// Scales BGRA into tightly packed BT.601 limited-range NV12 (`out_nv12` reused across frames).
pub fn bgra_to_nv12(
    bgra: &[u8],
    src_w: usize,
    src_h: usize,
    dst_w: usize,
    dst_h: usize,
    out_nv12: &mut Vec<u8>,
) {
    let w = dst_w & !1;
    let h = dst_h & !1;
    let y_len = w * h;
    let total = y_len + y_len / 2;
    out_nv12.resize(total, 0);

    let x_step_fp = ((src_w as u64) << 16) / (w.max(1) as u64);
    let y_step_fp = ((src_h as u64) << 16) / (h.max(1) as u64);
    let max_x = src_w.saturating_sub(1);
    let max_y = src_h.saturating_sub(1);

    let (y_plane, uv_plane) = out_nv12.split_at_mut(y_len);

    // Precompute source X indices once per frame
    let sx_table: Vec<usize> = (0..w)
        .map(|dx| (((dx as u64 * x_step_fp) >> 16) as usize).min(max_x) * 4)
        .collect();

    for dy in 0..h {
        let sy = (((dy as u64 * y_step_fp) >> 16) as usize).min(max_y);
        let row_src = sy * src_w * 4;
        let row_y = dy * w;
        let even_row = (dy & 1) == 0;
        let row_uv = (dy >> 1) * w;

        for dx in 0..w {
            let off = row_src + sx_table[dx];
            let b = bgra[off] as i32;
            let g = bgra[off + 1] as i32;
            let r = bgra[off + 2] as i32;
            let y = ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16;
            y_plane[row_y + dx] = y.clamp(16, 235) as u8;

            if even_row && (dx & 1) == 0 {
                let u = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
                let v = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
                uv_plane[row_uv + dx] = u.clamp(16, 240) as u8;
                uv_plane[row_uv + dx + 1] = v.clamp(16, 240) as u8;
            }
        }
    }
}

pub struct EncodedH264Frame {
    pub annexb: Vec<u8>,
    pub is_keyframe: bool,
    pub sps: Option<Vec<u8>>,
    pub pps: Option<Vec<u8>>,
}

pub struct MfH264Encoder {
    transform: IMFTransform,
    event_gen: Option<IMFMediaEventGenerator>,
    codec_api: Option<ICodecAPI>,
    is_async: bool,
    is_hardware: bool,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate_kbps: u32,
    pub encoder_name: &'static str,
    pub cached_sps: Option<Vec<u8>>,
    pub cached_pps: Option<Vec<u8>>,
    output_provides_samples: bool,
    output_buf_size: u32,
    frame_index: u64,
    pending_force_keyframe: bool,
    need_input_credits: u32,
}

fn pack_u32_pair(hi: u32, lo: u32) -> u64 {
    ((hi as u64) << 32) | (lo as u64)
}

unsafe fn set_codec_u32(api: &ICodecAPI, key: &windows::core::GUID, value: u32) {
    let var = VARIANT::from(value);
    let _ = api.SetValue(key, &var);
}

unsafe fn set_codec_bool(api: &ICodecAPI, key: &windows::core::GUID, value: bool) {
    let var = VARIANT::from(value);
    let _ = api.SetValue(key, &var);
}

unsafe fn activate_encoder_mft(
    hardware_first: bool,
) -> Result<(IMFTransform, bool, bool), String> {
    let out_info = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_H264,
    };

    let attempts: &[(u32, bool)] = if hardware_first {
        &[
            (
                (MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_ASYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER).0 as u32,
                true,
            ),
            (
                (MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER).0 as u32,
                true,
            ),
            (
                (MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER).0 as u32,
                false,
            ),
        ]
    } else {
        &[(
            (MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER).0 as u32,
            false,
        )]
    };

    for &(flags_raw, is_hw) in attempts {
        let mut pp_activates: *mut Option<IMFActivate> = std::ptr::null_mut();
        let mut count: u32 = 0;
        let hr = MFTEnumEx(
            MFT_CATEGORY_VIDEO_ENCODER,
            windows::Win32::Media::MediaFoundation::MFT_ENUM_FLAG(flags_raw as i32),
            None,
            Some(&out_info),
            &mut pp_activates,
            &mut count,
        );
        if hr.is_err() || count == 0 || pp_activates.is_null() {
            continue;
        }
        let slice = std::slice::from_raw_parts(pp_activates, count as usize);
        let mut chosen: Option<(IMFTransform, bool)> = None;
        for act_opt in slice {
            if let Some(act) = act_opt {
                if chosen.is_none() {
                    if let Ok(mft) = act.ActivateObject::<IMFTransform>() {
                        let is_async = mft
                            .GetAttributes()
                            .ok()
                            .and_then(|attrs| attrs.GetUINT32(&MF_TRANSFORM_ASYNC).ok())
                            .map(|v| v != 0)
                            .unwrap_or(false);
                        if is_async {
                            if let Ok(attrs) = mft.GetAttributes() {
                                let _ = attrs.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1);
                            }
                        }
                        chosen = Some((mft, is_async));
                    }
                }
            }
        }
        // Release activation array entries and CoTaskMem buffer
        for i in 0..count as usize {
            std::ptr::drop_in_place(pp_activates.add(i));
        }
        CoTaskMemFree(Some(pp_activates as _));

        if let Some((mft, is_async)) = chosen {
            return Ok((mft, is_async, is_hw));
        }
    }

    Err("No Media Foundation H.264 encoder MFT available".to_string())
}

impl MfH264Encoder {
    pub fn new(width: u32, height: u32, fps: u32, bitrate_kbps: u32) -> Result<Self, String> {
        let w = even_dim(width);
        let h = even_dim(height);
        let fps = fps.clamp(5, 120);
        let bitrate_kbps = bitrate_kbps.clamp(1000, 25000);

        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET).map_err(|e| format!("MFStartup failed: {e}"))?;

            let (transform, is_async, is_hardware) = activate_encoder_mft(true)?;

            let codec_api = transform.cast::<ICodecAPI>().ok();
            if let Some(ref api) = codec_api {
                set_codec_bool(api, &CODECAPI_AVLowLatencyMode, true);
                set_codec_u32(
                    api,
                    &CODECAPI_AVEncCommonRateControlMode,
                    eAVEncCommonRateControlMode_CBR.0 as u32,
                );
                set_codec_u32(api, &CODECAPI_AVEncCommonMeanBitRate, bitrate_kbps * 1000);
                set_codec_u32(api, &CODECAPI_AVEncMPVDefaultBPictureCount, 0);
                set_codec_u32(api, &CODECAPI_AVEncMPVGOPSize, fps);
            }

            // Configure output type (H.264) BEFORE input type per MF encoder spec
            let out_type: IMFMediaType = MFCreateMediaType().map_err(|e| e.to_string())?;
            out_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video).map_err(|e| e.to_string())?;
            out_type.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264).map_err(|e| e.to_string())?;
            out_type.SetUINT32(&MF_MT_AVG_BITRATE, bitrate_kbps * 1000).map_err(|e| e.to_string())?;
            out_type.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32).map_err(|e| e.to_string())?;
            out_type.SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(w, h)).map_err(|e| e.to_string())?;
            out_type.SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(fps, 1)).map_err(|e| e.to_string())?;
            out_type.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1)).map_err(|e| e.to_string())?;
            out_type.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Base.0 as u32).map_err(|e| e.to_string())?;
            transform.SetOutputType(0, &out_type, 0).map_err(|e| format!("SetOutputType failed: {e}"))?;

            // Configure input type (NV12)
            let in_type: IMFMediaType = MFCreateMediaType().map_err(|e| e.to_string())?;
            in_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video).map_err(|e| e.to_string())?;
            in_type.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12).map_err(|e| e.to_string())?;
            in_type.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32).map_err(|e| e.to_string())?;
            in_type.SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(w, h)).map_err(|e| e.to_string())?;
            in_type.SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(fps, 1)).map_err(|e| e.to_string())?;
            in_type.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1)).map_err(|e| e.to_string())?;
            transform.SetInputType(0, &in_type, 0).map_err(|e| format!("SetInputType failed: {e}"))?;

            // Read optional SPS/PPS sequence header exposed by the MFT
            let (mut cached_sps, mut cached_pps) = (None, None);
            if let Ok(cur_out) = transform.GetOutputCurrentType(0) {
                if let Ok(size) = cur_out.GetBlobSize(&MF_MT_MPEG_SEQUENCE_HEADER) {
                    if size > 0 {
                        let mut hdr = vec![0u8; size as usize];
                        if cur_out.GetBlob(&MF_MT_MPEG_SEQUENCE_HEADER, &mut hdr, None).is_ok() {
                            let parsed = annexb_to_avcc(&hdr);
                            cached_sps = parsed.sps;
                            cached_pps = parsed.pps;
                        }
                    }
                }
            }

            let out_info = transform.GetOutputStreamInfo(0).map_err(|e| e.to_string())?;
            let output_provides_samples = (out_info.dwFlags & 0x0000_0100) != 0; // MFT_OUTPUT_STREAM_PROVIDES_SAMPLES
            let output_buf_size = out_info.cbSize.max(w * h);

            let event_gen = if is_async {
                transform.cast::<IMFMediaEventGenerator>().ok()
            } else {
                None
            };

            let _ = transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0);
            let _ = transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);

            let encoder_name = if is_hardware {
                "MF H.264 (HW)"
            } else {
                "MF H.264 (SW)"
            };

            Ok(Self {
                transform,
                event_gen,
                codec_api,
                is_async,
                is_hardware,
                width: w,
                height: h,
                fps,
                bitrate_kbps,
                encoder_name,
                cached_sps,
                cached_pps,
                output_provides_samples,
                output_buf_size,
                frame_index: 0,
                pending_force_keyframe: true,
                need_input_credits: 0,
            })
        }
    }

    pub fn is_hardware(&self) -> bool {
        self.is_hardware
    }

    pub fn request_keyframe(&mut self) {
        self.pending_force_keyframe = true;
    }

    fn build_input_sample(&self, nv12: &[u8]) -> Result<IMFSample, String> {
        unsafe {
            let sample = MFCreateSample().map_err(|e| e.to_string())?;
            let buf: IMFMediaBuffer = MFCreateMemoryBuffer(nv12.len() as u32).map_err(|e| e.to_string())?;
            let mut ptr: *mut u8 = std::ptr::null_mut();
            let mut max_len = 0u32;
            buf.Lock(&mut ptr, Some(&mut max_len), None).map_err(|e| e.to_string())?;
            let copy_len = nv12.len().min(max_len as usize);
            std::ptr::copy_nonoverlapping(nv12.as_ptr(), ptr, copy_len);
            buf.Unlock().map_err(|e| e.to_string())?;
            buf.SetCurrentLength(copy_len as u32).map_err(|e| e.to_string())?;
            sample.AddBuffer(&buf).map_err(|e| e.to_string())?;

            let dur_100ns = (10_000_000u64) / (self.fps.max(1) as u64);
            let ts_100ns = self.frame_index.saturating_mul(dur_100ns);
            sample.SetSampleTime(ts_100ns as i64).map_err(|e| e.to_string())?;
            sample.SetSampleDuration(dur_100ns as i64).map_err(|e| e.to_string())?;
            Ok(sample)
        }
    }

    unsafe fn drain_one_output(&mut self) -> Result<Option<EncodedH264Frame>, String> {
        let provided_sample = if self.output_provides_samples {
            None
        } else {
            let s = MFCreateSample().map_err(|e| e.to_string())?;
            let b = MFCreateMemoryBuffer(self.output_buf_size).map_err(|e| e.to_string())?;
            s.AddBuffer(&b).map_err(|e| e.to_string())?;
            Some(s)
        };

        let mut out_buf = MFT_OUTPUT_DATA_BUFFER {
            dwStreamID: 0,
            pSample: std::mem::ManuallyDrop::new(provided_sample),
            dwStatus: 0,
            pEvents: std::mem::ManuallyDrop::new(None),
        };
        let mut status = 0u32;
        let hr = self.transform.ProcessOutput(0, std::slice::from_mut(&mut out_buf), &mut status);
        let sample_opt = std::mem::ManuallyDrop::take(&mut out_buf.pSample);
        let _ = std::mem::ManuallyDrop::take(&mut out_buf.pEvents);

        if let Err(err) = hr {
            if err.code() == MF_E_TRANSFORM_NEED_MORE_INPUT {
                return Ok(None);
            }
            return Err(format!("ProcessOutput failed: {err}"));
        }

        let Some(sample) = sample_opt else {
            return Ok(None);
        };
        let buf = sample.ConvertToContiguousBuffer().map_err(|e| e.to_string())?;
        let mut ptr: *mut u8 = std::ptr::null_mut();
        let mut cur_len = 0u32;
        buf.Lock(&mut ptr, None, Some(&mut cur_len)).map_err(|e| e.to_string())?;
        let mut data = std::slice::from_raw_parts(ptr, cur_len as usize).to_vec();
        let _ = buf.Unlock();

        let parsed = annexb_to_avcc(&data);
        if let Some(ref s) = parsed.sps {
            self.cached_sps = Some(s.clone());
        }
        if let Some(ref p) = parsed.pps {
            self.cached_pps = Some(p.clone());
        }

        // Ensure Annex-B keyframes always carry SPS/PPS inline for WebCodecs decoders
        if parsed.is_keyframe && (parsed.sps.is_none() || parsed.pps.is_none()) {
            if let (Some(ref sps), Some(ref pps)) = (&self.cached_sps, &self.cached_pps) {
                let mut prefixed = Vec::with_capacity(8 + sps.len() + pps.len() + data.len());
                prefixed.extend_from_slice(&[0, 0, 0, 1]);
                prefixed.extend_from_slice(sps);
                prefixed.extend_from_slice(&[0, 0, 0, 1]);
                prefixed.extend_from_slice(pps);
                prefixed.extend_from_slice(&data);
                data = prefixed;
            }
        }

        Ok(Some(EncodedH264Frame {
            annexb: data,
            is_keyframe: parsed.is_keyframe,
            sps: parsed.sps.or_else(|| self.cached_sps.clone()),
            pps: parsed.pps.or_else(|| self.cached_pps.clone()),
        }))
    }

    pub fn encode_nv12(&mut self, nv12: &[u8]) -> Result<Vec<EncodedH264Frame>, String> {
        unsafe {
            if self.pending_force_keyframe {
                if let Some(ref api) = self.codec_api {
                    set_codec_u32(api, &CODECAPI_AVEncVideoForceKeyFrame, 1);
                }
                self.pending_force_keyframe = false;
            }

            let sample = self.build_input_sample(nv12)?;
            self.frame_index += 1;

            let mut outputs = Vec::new();
            if self.is_async {
                let Some(ev_gen) = self.event_gen.clone() else {
                    return Err("Async MFT missing IMFMediaEventGenerator".to_string());
                };
                // Drive async hardware MFT preserving METransformNeedInput credits across frames
                let mut fed = false;
                if self.need_input_credits > 0 {
                    self.transform
                        .ProcessInput(0, &sample, 0)
                        .map_err(|e| format!("Async ProcessInput failed: {e}"))?;
                    self.need_input_credits -= 1;
                    fed = true;
                }
                for _ in 0..32 {
                    let event = ev_gen
                        .GetEvent(MEDIA_EVENT_GENERATOR_GET_EVENT_FLAGS(0))
                        .map_err(|e| format!("GetEvent failed: {e}"))?;
                    let ev_type = event.GetType().map_err(|e| e.to_string())?;
                    if ev_type == METransformNeedInput.0 as u32 {
                        if !fed {
                            self.transform
                                .ProcessInput(0, &sample, 0)
                                .map_err(|e| format!("Async ProcessInput failed: {e}"))?;
                            fed = true;
                        } else {
                            self.need_input_credits += 1;
                            break;
                        }
                    } else if ev_type == METransformHaveOutput.0 as u32 {
                        if let Some(frame) = self.drain_one_output()? {
                            outputs.push(frame);
                        }
                        if fed {
                            break;
                        }
                    }
                }
                Ok(outputs)
            } else {
                // Synchronous MFT path
                self.transform
                    .ProcessInput(0, &sample, 0)
                    .map_err(|e| format!("ProcessInput failed: {e}"))?;
                for _ in 0..8 {
                    match self.drain_one_output()? {
                        Some(f) => outputs.push(f),
                        None => break,
                    }
                }
                Ok(outputs)
            }
        }
    }
}

impl Drop for MfH264Encoder {
    fn drop(&mut self) {
        unsafe {
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
            let _ = self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
            CoUninitialize();
        }
    }
}
