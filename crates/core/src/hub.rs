use crate::config::DevicePermissions;
use crate::protocol::{AudioState, BrowserTab, MediaState, SleepTimerState, WindowInfo};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, RwLock};
use tokio::sync::{mpsc, watch};

pub type SystemHandlerFn = Arc<
    dyn Fn(String, Value) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send + Sync,
>;

#[derive(Debug, Clone, Default)]
pub struct HubState {
    pub extension_connected: bool,
    pub media: MediaState,
    pub tabs: Vec<BrowserTab>,
    pub popup_count: i64,
    pub audio: AudioState,
    pub sleep_timer: SleepTimerState,
    pub windows: Vec<WindowInfo>,
}

struct ClientEntry {
    device_id: String,
    tx: mpsc::UnboundedSender<String>,
}

struct HubInner {
    next_id: u64,
    clients: HashMap<u64, ClientEntry>,
    extension: Option<(u64, mpsc::UnboundedSender<String>)>,
    device_kills: HashMap<String, watch::Sender<bool>>,
    stream_counts: HashMap<String, usize>,
    screen_viewers: usize,
    state: HubState,
    system_handler: Option<SystemHandlerFn>,
}

#[derive(Clone)]
pub struct ConnectionHub {
    inner: Arc<RwLock<HubInner>>,
}

impl Default for ConnectionHub {
    fn default() -> Self {
        Self::new()
    }
}

impl ConnectionHub {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(RwLock::new(HubInner {
                next_id: 1,
                clients: HashMap::new(),
                extension: None,
                device_kills: HashMap::new(),
                stream_counts: HashMap::new(),
                screen_viewers: 0,
                state: HubState::default(),
                system_handler: None,
            })),
        }
    }

    pub fn set_system_handler(&self, handler: SystemHandlerFn) {
        self.inner.write().unwrap().system_handler = Some(handler);
    }

    pub fn state_snapshot(&self) -> HubState {
        self.inner.read().unwrap().state.clone()
    }

    pub fn snapshot_json(&self) -> Value {
        let st = self.inner.read().unwrap();
        json!({
            "type": "state:snapshot",
            "payload": {
                "extensionConnected": st.state.extension_connected,
                "media": st.state.media,
                "tabs": st.state.tabs,
                "popupCount": st.state.popup_count,
                "audio": st.state.audio,
                "sleepTimer": st.state.sleep_timer,
            }
        })
    }

    pub fn register_client(
        &self,
        device_id: &str,
    ) -> (u64, mpsc::UnboundedReceiver<String>, watch::Receiver<bool>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let mut inner = self.inner.write().unwrap();
        let id = inner.next_id;
        inner.next_id += 1;
        inner.clients.insert(
            id,
            ClientEntry {
                device_id: device_id.to_string(),
                tx: tx.clone(),
            },
        );
        let kill_rx = if !device_id.is_empty() {
            inner
                .device_kills
                .entry(device_id.to_string())
                .or_insert_with(|| watch::channel(false).0)
                .subscribe()
        } else {
            watch::channel(false).1
        };
        let snap = json!({
            "type": "state:snapshot",
            "payload": {
                "extensionConnected": inner.state.extension_connected,
                "media": inner.state.media,
                "tabs": inner.state.tabs,
                "popupCount": inner.state.popup_count,
                "audio": inner.state.audio,
                "sleepTimer": inner.state.sleep_timer,
            }
        });
        let _ = tx.send(snap.to_string());
        (id, rx, kill_rx)
    }

    pub fn unregister_client(&self, client_id: u64) {
        self.inner.write().unwrap().clients.remove(&client_id);
    }

    pub fn register_stream(&self, device_id: &str) -> watch::Receiver<bool> {
        let mut inner = self.inner.write().unwrap();
        if !device_id.is_empty() {
            *inner.stream_counts.entry(device_id.to_string()).or_insert(0) += 1;
            inner
                .device_kills
                .entry(device_id.to_string())
                .or_insert_with(|| watch::channel(false).0)
                .subscribe()
        } else {
            watch::channel(false).1
        }
    }

    pub fn unregister_stream(&self, device_id: &str) {
        if device_id.is_empty() {
            return;
        }
        let mut inner = self.inner.write().unwrap();
        if let Some(cnt) = inner.stream_counts.get_mut(device_id) {
            if *cnt <= 1 {
                inner.stream_counts.remove(device_id);
            } else {
                *cnt -= 1;
            }
        }
    }

    pub fn online_device_ids(&self) -> HashSet<String> {
        let inner = self.inner.read().unwrap();
        inner
            .clients
            .values()
            .filter(|c| !c.device_id.is_empty())
            .map(|c| c.device_id.clone())
            .collect()
    }

    pub fn live_client_count(&self) -> usize {
        self.inner.read().unwrap().clients.len()
    }

    pub fn inc_screen_viewers(&self) {
        self.inner.write().unwrap().screen_viewers += 1;
    }

    pub fn dec_screen_viewers(&self) {
        let mut inner = self.inner.write().unwrap();
        inner.screen_viewers = inner.screen_viewers.saturating_sub(1);
    }

    pub fn screen_viewer_count(&self) -> usize {
        self.inner.read().unwrap().screen_viewers
    }

    pub fn extension_connected(&self) -> bool {
        self.inner.read().unwrap().state.extension_connected
    }

    pub fn disconnect_device(&self, device_id: &str) {
        let mut inner = self.inner.write().unwrap();
        if let Some(tx) = inner.device_kills.remove(device_id) {
            let _ = tx.send(true);
        }
        inner.clients.retain(|_, entry| entry.device_id != device_id);
        inner.stream_counts.remove(device_id);
    }

    pub fn register_extension(&self) -> (u64, mpsc::UnboundedReceiver<String>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let id = {
            let mut inner = self.inner.write().unwrap();
            let id = inner.next_id;
            inner.next_id += 1;
            inner.extension = Some((id, tx));
            inner.state.extension_connected = true;
            id
        };
        self.broadcast_json(&json!({
            "type": "state:extension",
            "payload": { "connected": true }
        }));
        (id, rx)
    }

    pub fn unregister_extension(&self, ext_id: u64) {
        let changed = {
            let mut inner = self.inner.write().unwrap();
            if let Some((cur_id, _)) = inner.extension {
                if cur_id == ext_id {
                    inner.extension = None;
                    inner.state.extension_connected = false;
                    inner.state.media = MediaState::default();
                    inner.state.tabs.clear();
                    inner.state.popup_count = 0;
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if changed {
            self.broadcast_json(&json!({
                "type": "state:extension",
                "payload": { "connected": false }
            }));
        }
    }

    pub fn broadcast_json(&self, message: &Value) {
        let text = message.to_string();
        let mut inner = self.inner.write().unwrap();
        let mut dead = Vec::new();
        for (&id, entry) in &inner.clients {
            if entry.tx.send(text.clone()).is_err() {
                dead.push(id);
            }
        }
        for id in dead {
            inner.clients.remove(&id);
        }
    }

    pub fn send_to_extension(&self, message: &Value) -> bool {
        let text = message.to_string();
        let maybe_tx = self
            .inner
            .read()
            .unwrap()
            .extension
            .as_ref()
            .map(|(id, tx)| (*id, tx.clone()));
        if let Some((ext_id, tx)) = maybe_tx {
            if tx.send(text).is_ok() {
                return true;
            }
            self.unregister_extension(ext_id);
        }
        false
    }

    pub fn set_audio_state(&self, audio: AudioState) {
        self.inner.write().unwrap().state.audio = audio.clone();
        self.broadcast_json(&json!({
            "type": "state:audio",
            "payload": audio
        }));
    }

    pub fn set_media_state(&self, media: MediaState) {
        self.inner.write().unwrap().state.media = media.clone();
        self.broadcast_json(&json!({
            "type": "state:media",
            "payload": media
        }));
    }

    pub fn set_sleep_timer_state(&self, timer: SleepTimerState) {
        self.inner.write().unwrap().state.sleep_timer = timer.clone();
        self.broadcast_json(&json!({
            "type": "state:sleep_timer",
            "payload": timer
        }));
    }

    pub fn set_windows(&self, windows: Vec<WindowInfo>) {
        self.inner.write().unwrap().state.windows = windows.clone();
        self.broadcast_json(&json!({
            "type": "state:windows",
            "payload": { "windows": windows }
        }));
    }

    pub async fn handle_extension_message(&self, msg: &Value) {
        let msg_type = msg.get("type").and_then(Value::as_str).unwrap_or("");
        let payload = msg.get("payload").cloned().unwrap_or_else(|| json!({}));

        match msg_type {
            "ext:state" => {
                if let Some(media_val) = payload.get("media") {
                    if let Ok(media) = serde_json::from_value::<MediaState>(media_val.clone()) {
                        self.set_media_state(media);
                    }
                }
                if let Some(tabs_val) = payload.get("tabs") {
                    if let Ok(tabs) = serde_json::from_value::<Vec<BrowserTab>>(tabs_val.clone()) {
                        let popup_count = payload
                            .get("popupCount")
                            .and_then(Value::as_i64)
                            .unwrap_or(0);
                        {
                            let mut inner = self.inner.write().unwrap();
                            inner.state.tabs = tabs.clone();
                            inner.state.popup_count = popup_count;
                        }
                        self.broadcast_json(&json!({
                            "type": "state:tabs",
                            "payload": {
                                "tabs": tabs,
                                "popupCount": popup_count
                            }
                        }));
                    }
                }
            }
            "ext:fullscreen_fallback" => {
                let handler = self.inner.read().unwrap().system_handler.clone();
                if let Some(h) = handler {
                    h("system:fullscreen_fallback".to_string(), payload).await;
                }
            }
            "ext:seek_fallback" => {
                let handler = self.inner.read().unwrap().system_handler.clone();
                if let Some(h) = handler {
                    h("system:seek_fallback".to_string(), payload).await;
                }
            }
            "ext:ping" => {
                self.send_to_extension(&json!({ "type": "ext:pong", "payload": {} }));
            }
            _ => {}
        }
    }

    pub async fn handle_client_message(
        &self,
        msg: &Value,
        permissions: Option<&DevicePermissions>,
    ) {
        let msg_type = msg.get("type").and_then(Value::as_str).unwrap_or("");
        let payload = msg.get("payload").cloned().unwrap_or_else(|| json!({}));

        if let Some(perms) = permissions {
            if !perms.input && is_input_restricted_command(msg_type) {
                return;
            }
        }

        if msg_type.starts_with("media:")
            || msg_type.starts_with("tabs:")
            || msg_type.starts_with("browser:")
        {
            if self.send_to_extension(&json!({ "type": msg_type, "payload": payload })) {
                return;
            }
        }

        let handler = self.inner.read().unwrap().system_handler.clone();
        if let Some(h) = handler {
            h(msg_type.to_string(), payload).await;
        }
    }
}

fn is_input_restricted_command(msg_type: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "input:",
        "clipboard:",
        "media:",
        "tabs:",
        "browser:",
        "system:power",
        "sleep_timer:",
        "system:window",
        "system:focus",
        "system:teleport",
    ];
    PREFIXES.iter().any(|p| msg_type.starts_with(p))
}
