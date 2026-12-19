use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{Arc, RwLock};
use std::time::Instant;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenTelemetry {
    pub capture_backend: String,
    pub encoder: String,
    pub fps: f32,
    pub bitrate_kbps: f32,
    pub encode_ms: f32,
    pub frame_kb: f32,
    pub unchanged_skipped: u64,
    pub active_viewers: usize,
    pub last_width: u32,
    pub last_height: u32,
}

impl Default for ScreenTelemetry {
    fn default() -> Self {
        Self {
            capture_backend: "Idle".to_string(),
            encoder: "jpeg-encoder".to_string(),
            fps: 0.0,
            bitrate_kbps: 0.0,
            encode_ms: 0.0,
            frame_kb: 0.0,
            unchanged_skipped: 0,
            active_viewers: 0,
            last_width: 0,
            last_height: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTelemetry {
    pub active: bool,
    pub device_name: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub format: String,
    pub peak_db: f32,
    pub active_listeners: usize,
    pub dropped_frames: u64,
    pub mic_enabled: bool,
}

impl Default for AudioTelemetry {
    fn default() -> Self {
        Self {
            active: false,
            device_name: String::new(),
            sample_rate: 48000,
            channels: 2,
            format: "s16le".to_string(),
            peak_db: -60.0,
            active_listeners: 0,
            dropped_frames: 0,
            mic_enabled: false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTelemetrySnapshot {
    pub screen: ScreenTelemetry,
    pub audio: AudioTelemetry,
}

struct WindowCounters {
    window_start: Instant,
    frames: u32,
    bytes: u64,
}

#[derive(Clone)]
pub struct TelemetryStore {
    inner: Arc<RwLock<MediaTelemetrySnapshot>>,
    counters: Arc<RwLock<WindowCounters>>,
}

impl Default for TelemetryStore {
    fn default() -> Self {
        Self::new()
    }
}

impl TelemetryStore {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(RwLock::new(MediaTelemetrySnapshot::default())),
            counters: Arc::new(RwLock::new(WindowCounters {
                window_start: Instant::now(),
                frames: 0,
                bytes: 0,
            })),
        }
    }

    pub fn record_screen_frame(&self, backend: &str, bytes_len: usize, encode_ms: f32, w: u32, h: u32) {
        self.record_screen_frame_with_encoder(backend, "jpeg-encoder", bytes_len, encode_ms, w, h);
    }

    pub fn record_screen_frame_with_encoder(
        &self,
        backend: &str,
        encoder: &str,
        bytes_len: usize,
        encode_ms: f32,
        w: u32,
        h: u32,
    ) {
        let (fps_opt, kbps_opt) = {
            let mut c = self.counters.write().unwrap();
            c.frames += 1;
            c.bytes += bytes_len as u64;
            let elapsed = c.window_start.elapsed().as_secs_f32();
            if elapsed >= 0.8 {
                let fps = c.frames as f32 / elapsed;
                let kbps = (c.bytes as f32 * 8.0 / 1000.0) / elapsed;
                c.window_start = Instant::now();
                c.frames = 0;
                c.bytes = 0;
                (Some(fps), Some(kbps))
            } else {
                (None, None)
            }
        };
        let mut st = self.inner.write().unwrap();
        st.screen.capture_backend = backend.to_string();
        st.screen.encoder = encoder.to_string();
        st.screen.encode_ms = (encode_ms * 10.0).round() / 10.0;
        st.screen.frame_kb = (bytes_len as f32 / 102.4).round() / 10.0;
        st.screen.last_width = w;
        st.screen.last_height = h;
        if let Some(fps) = fps_opt {
            st.screen.fps = (fps * 10.0).round() / 10.0;
        }
        if let Some(kbps) = kbps_opt {
            st.screen.bitrate_kbps = kbps.round();
        }
    }

    pub fn record_screen_skipped(&self, backend: &str) {
        let mut st = self.inner.write().unwrap();
        st.screen.capture_backend = backend.to_string();
        st.screen.unchanged_skipped += 1;
    }

    pub fn set_active_viewers(&self, viewers: usize) {
        let mut st = self.inner.write().unwrap();
        st.screen.active_viewers = viewers;
        if viewers == 0 {
            st.screen.capture_backend = "Idle".to_string();
            st.screen.fps = 0.0;
            st.screen.bitrate_kbps = 0.0;
        }
    }

    pub fn update_audio(&self, active: bool, device_name: &str, sample_rate: u32, channels: u16, format: &str, peak_db: f32, listeners: usize, dropped: u64, mic_enabled: bool) {
        let mut st = self.inner.write().unwrap();
        st.audio.active = active;
        if !device_name.is_empty() {
            st.audio.device_name = device_name.to_string();
        }
        st.audio.sample_rate = sample_rate;
        st.audio.channels = channels;
        st.audio.format = format.to_string();
        st.audio.peak_db = peak_db.clamp(-60.0, 0.0);
        st.audio.active_listeners = listeners;
        st.audio.dropped_frames = dropped;
        st.audio.mic_enabled = mic_enabled;
    }

    pub fn snapshot(&self) -> MediaTelemetrySnapshot {
        self.inner.read().unwrap().clone()
    }

    pub fn snapshot_json(&self) -> Value {
        serde_json::to_value(self.snapshot()).unwrap_or(Value::Null)
    }
}
