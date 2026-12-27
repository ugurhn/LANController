#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use lancontroller_core::auth::{DeviceApprovalManager, PinRateLimiter};
use lancontroller_core::config::{default_config_path, ServerConfig};
use lancontroller_core::hub::ConnectionHub;
use lancontroller_core::pairing::{build_pairing_url, generate_qr_png_bytes, get_lan_ip};
use lancontroller_core::scheduler::SleepTimerScheduler;
use lancontroller_core::server::{
    build_router, AppState, VideoControl, VideoEvent, VideoStreamConfig,
};
use lancontroller_core::tunnel::CloudflareTunnelManager;
use lancontroller_media::audio_capture::{encode_ulaw, AudioCaptureHub};
use lancontroller_media::diagnostics::TelemetryStore;
use lancontroller_media::fmp4::{annexb_to_avcc, Fmp4Muxer};
use lancontroller_media::gpu_h264::{GpuH264Session, GpuStepResult};
use lancontroller_media::h264::{bgra_to_nv12, even_dim, MfH264Encoder};
use lancontroller_media::screen::{capture_cursor_loupe, RawGrabResult, ScreenCapturer};
use lancontroller_win::{audio, autostart, input, smtc};
use serde_json::{json, Value};
use std::fs::OpenOptions;
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WindowEvent};

struct QrCache {
    lan_url: String,
    lan_data_url: String,
    tunnel_url: Option<String>,
    tunnel_data_url: Option<String>,
}

#[derive(Clone)]
struct DesktopRuntime {
    config: Arc<Mutex<ServerConfig>>,
    config_path: PathBuf,
    hub: ConnectionHub,
    approvals: DeviceApprovalManager,
    tunnel: CloudflareTunnelManager,
    telemetry: TelemetryStore,
    extension_dist_dir: PathBuf,
    qr_cache: Arc<Mutex<QrCache>>,
}

impl DesktopRuntime {
    fn current_lan_url(&self) -> (String, String, u16, String) {
        let ip = get_lan_ip();
        let cfg = self.config.lock().unwrap();
        let url = build_pairing_url(&ip, cfg.port, &cfg.device_token);
        (url, ip, cfg.port, cfg.device_token.clone())
    }

    fn current_tunnel_url(&self) -> Option<String> {
        let pub_url = self.tunnel.snapshot().public_url?;
        let token = self.config.lock().unwrap().device_token.clone();
        Some(format!("{pub_url}/?token={token}"))
    }

    fn qr_data_urls(&self, lan_url: &str, tunnel_url: &Option<String>) -> (String, Option<String>) {
        let mut cache = self.qr_cache.lock().unwrap();
        if cache.lan_url != lan_url {
            let png = generate_qr_png_bytes(lan_url);
            cache.lan_url = lan_url.to_string();
            cache.lan_data_url = format!("data:image/png;base64,{}", BASE64_STANDARD.encode(png));
        }
        if cache.tunnel_url != *tunnel_url {
            cache.tunnel_url = tunnel_url.clone();
            cache.tunnel_data_url = tunnel_url.as_ref().map(|u| {
                let png = generate_qr_png_bytes(u);
                format!("data:image/png;base64,{}", BASE64_STANDARD.encode(png))
            });
        }
        (cache.lan_data_url.clone(), cache.tunnel_data_url.clone())
    }

    fn dashboard_state(&self) -> Value {
        let (url, ip, port, pin) = self.current_lan_url();
        let tunnel_snap = self.tunnel.snapshot();
        let tunnel_url = tunnel_snap
            .public_url
            .as_ref()
            .map(|pub_url| format!("{pub_url}/?token={pin}"));
        let (qr_data_url, tunnel_qr_data_url) = self.qr_data_urls(&url, &tunnel_url);
        let online = self.hub.online_device_ids();

        let (
            tunnel_enabled,
            mic_enabled,
            require_approval,
            show_dashboard,
            approved_devices,
        ) = {
            let cfg = self.config.lock().unwrap();
            let devices: Vec<Value> = cfg
                .approved_devices
                .iter()
                .map(|(id, info)| {
                    json!({
                        "deviceId": id,
                        "name": info.name,
                        "via": info.via,
                        "ip": info.ip,
                        "approvedAt": info.approved_at,
                        "lastSeen": info.last_seen,
                        "blocked": info.blocked,
                        "online": online.contains(id),
                        "permissions": info.permissions,
                    })
                })
                .collect();
            (
                cfg.tunnel_enabled,
                cfg.mic_stream_enabled,
                cfg.require_device_approval,
                cfg.show_dashboard_on_startup,
                devices,
            )
        };

        self.telemetry
            .set_active_viewers(self.hub.screen_viewer_count());

        json!({
            "url": url,
            "ip": ip,
            "port": port,
            "pin": pin,
            "qrDataUrl": qr_data_url,
            "tunnelQrDataUrl": tunnel_qr_data_url,
            "tunnelUrl": tunnel_url,
            "tunnelStatus": tunnel_snap.status,
            "tunnelError": tunnel_snap.error,
            "tunnelEnabled": tunnel_enabled,
            "micEnabled": mic_enabled,
            "extensionConnected": self.hub.extension_connected(),
            "extensionDistPath": self.extension_dist_dir.to_string_lossy(),
            "requireDeviceApproval": require_approval,
            "showDashboardOnStartup": show_dashboard,
            "autostartEnabled": autostart::is_autostart_enabled(),
            "approvedDevices": approved_devices,
            "pendingRequests": self.approvals.list_pending(),
            "liveClients": self.hub.live_client_count(),
            "diagnostics": self.telemetry.snapshot_json(),
        })
    }

    fn rotate_pin(&self) -> String {
        let mut cfg = self.config.lock().unwrap();
        let next = cfg.rotate_pin();
        let _ = cfg.save(&self.config_path);
        next
    }

    fn toggle_mic(&self) -> bool {
        let mut cfg = self.config.lock().unwrap();
        cfg.mic_stream_enabled = !cfg.mic_stream_enabled;
        let _ = cfg.save(&self.config_path);
        cfg.mic_stream_enabled
    }

    fn toggle_tunnel_sync(&self) -> bool {
        let snap = self.tunnel.snapshot();
        if matches!(snap.status.as_str(), "downloading" | "starting" | "running") {
            self.tunnel.stop();
            let mut cfg = self.config.lock().unwrap();
            cfg.tunnel_enabled = false;
            let _ = cfg.save(&self.config_path);
            false
        } else {
            {
                let mut cfg = self.config.lock().unwrap();
                cfg.tunnel_enabled = true;
                let _ = cfg.save(&self.config_path);
            }
            self.tunnel.start(true);
            true
        }
    }
}

fn log_line(config_dir: &Path, message: &str) {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let path = config_dir.join("v2.log");
    let _ = std::fs::create_dir_all(config_dir);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "[{ts}] {message}");
    }
}

fn resolve_candidate(rel_candidates: &[&str], fallback: &str) -> PathBuf {
    let mut bases = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            bases.push(dir.to_path_buf());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        bases.push(cwd);
    }
    for base in &bases {
        for rel in rel_candidates {
            let cand = base.join(rel);
            if cand.exists() {
                return cand.canonicalize().unwrap_or(cand);
            }
        }
    }
    PathBuf::from(fallback)
}

fn is_port_listening(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn get_dashboard_state(rt: State<'_, DesktopRuntime>) -> Value {
    rt.dashboard_state()
}

#[tauri::command]
fn set_app_setting(
    rt: State<'_, DesktopRuntime>,
    key: String,
    value: bool,
) -> Result<bool, String> {
    match key.as_str() {
        "autostart" => {
            autostart::set_autostart_enabled(value, None)?;
            Ok(value)
        }
        "showDashboardOnStartup" => {
            let mut cfg = rt.config.lock().unwrap();
            cfg.show_dashboard_on_startup = value;
            cfg.save(&rt.config_path).map_err(|e| e.to_string())?;
            Ok(value)
        }
        "requireDeviceApproval" => {
            let mut cfg = rt.config.lock().unwrap();
            cfg.require_device_approval = value;
            cfg.save(&rt.config_path).map_err(|e| e.to_string())?;
            Ok(value)
        }
        _ => Err(format!("Unsupported setting key: {key}")),
    }
}

#[tauri::command]
fn copy_text(text: String) -> bool {
    input::set_clipboard_text(&text)
}

#[tauri::command]
fn rotate_pin(rt: State<'_, DesktopRuntime>) -> String {
    rt.rotate_pin()
}

#[tauri::command]
async fn toggle_tunnel(rt: State<'_, DesktopRuntime>) -> Result<bool, String> {
    let runtime = rt.inner().clone();
    tokio::task::spawn_blocking(move || runtime.toggle_tunnel_sync())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_mic(rt: State<'_, DesktopRuntime>) -> bool {
    rt.toggle_mic()
}

#[tauri::command]
fn open_extensions_page() {
    thread::spawn(|| {
        let _ = input::open_opera_extensions();
    });
}

#[tauri::command]
fn approve_device(rt: State<'_, DesktopRuntime>, request_id: String) -> bool {
    rt.approvals.approve(&request_id).is_some()
}

#[tauri::command]
fn deny_device(rt: State<'_, DesktopRuntime>, request_id: String) -> bool {
    rt.approvals.deny(&request_id).is_some()
}

#[tauri::command]
fn update_device(
    rt: State<'_, DesktopRuntime>,
    device_id: String,
    blocked: Option<bool>,
    permissions: Option<Value>,
) -> bool {
    let (found, disconnect) = {
        let mut cfg = rt.config.lock().unwrap();
        let Some(entry) = cfg.approved_devices.get_mut(&device_id) else {
            return false;
        };
        if let Some(b) = blocked {
            entry.blocked = b;
        }
        if let Some(perms) = permissions.as_ref().and_then(Value::as_object) {
            if let Some(v) = perms.get("input").and_then(Value::as_bool) {
                entry.permissions.input = v;
            }
            if let Some(v) = perms.get("screen").and_then(Value::as_bool) {
                entry.permissions.screen = v;
            }
            if let Some(v) = perms.get("audio").and_then(Value::as_bool) {
                entry.permissions.audio = v;
            }
        }
        let should_disconnect = entry.blocked;
        let _ = cfg.save(&rt.config_path);
        (true, should_disconnect)
    };
    if disconnect {
        rt.hub.disconnect_device(&device_id);
    }
    found
}

#[tauri::command]
fn disconnect_device(rt: State<'_, DesktopRuntime>, device_id: String) {
    rt.hub.disconnect_device(&device_id);
}

#[tauri::command]
fn remove_device(rt: State<'_, DesktopRuntime>, device_id: String) -> bool {
    rt.hub.disconnect_device(&device_id);
    let mut cfg = rt.config.lock().unwrap();
    let removed = cfg.revoke_device(&device_id);
    let _ = cfg.save(&rt.config_path);
    removed
}

#[tauri::command]
fn clear_devices(rt: State<'_, DesktopRuntime>) {
    let ids: Vec<String> = rt
        .config
        .lock()
        .unwrap()
        .approved_devices
        .keys()
        .cloned()
        .collect();
    for id in ids {
        rt.hub.disconnect_device(&id);
    }
    let mut cfg = rt.config.lock().unwrap();
    cfg.revoke_all_devices();
    let _ = cfg.save(&rt.config_path);
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
}

async fn broadcast_audio_state(hub: &ConnectionHub) {
    if let Ok(state) = tokio::task::spawn_blocking(audio::get_audio_state).await {
        hub.set_audio_state(state);
    }
}

async fn handle_system_action(
    hub: ConnectionHub,
    scheduler: SleepTimerScheduler,
    msg_type: String,
    payload: Value,
) {
    match msg_type.as_str() {
        "input:mouse_move" => {
            let dx = payload.get("dx").and_then(Value::as_i64).unwrap_or(0) as i32;
            let dy = payload.get("dy").and_then(Value::as_i64).unwrap_or(0) as i32;
            input::move_mouse(dx, dy);
        }
        "input:mouse_abs_move" => {
            let x = payload.get("x").and_then(Value::as_i64).unwrap_or(0) as i32;
            let y = payload.get("y").and_then(Value::as_i64).unwrap_or(0) as i32;
            input::move_abs(x, y);
        }
        "input:mouse_click" => {
            let btn = payload
                .get("button")
                .and_then(Value::as_str)
                .unwrap_or("left");
            let dbl = payload
                .get("double")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            input::click(btn, dbl);
        }
        "input:mouse_click_at" => {
            let x = payload.get("x").and_then(Value::as_i64).unwrap_or(0) as i32;
            let y = payload.get("y").and_then(Value::as_i64).unwrap_or(0) as i32;
            let btn = payload
                .get("button")
                .and_then(Value::as_str)
                .unwrap_or("left");
            let dbl = payload
                .get("double")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            input::click_at(x, y, btn, dbl);
        }
        "input:mouse_down" => {
            let btn = payload
                .get("button")
                .and_then(Value::as_str)
                .unwrap_or("left");
            input::mouse_down(btn);
        }
        "input:mouse_up" => {
            let btn = payload
                .get("button")
                .and_then(Value::as_str)
                .unwrap_or("left");
            input::mouse_up(btn);
        }
        "input:scroll" => {
            let dx = payload.get("dx").and_then(Value::as_i64).unwrap_or(0) as i32;
            let dy = payload.get("dy").and_then(Value::as_i64).unwrap_or(0) as i32;
            input::scroll(dx, dy);
        }
        "input:text" => {
            let text = payload
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let _ = tokio::task::spawn_blocking(move || input::type_text(&text)).await;
        }
        "input:paste_prompt" => {
            let text = payload
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let hwnd = payload.get("hwnd").and_then(Value::as_i64).map(|v| v as isize);
            let submit = payload
                .get("submit")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let _ =
                tokio::task::spawn_blocking(move || input::paste_prompt(&text, hwnd, submit)).await;
        }
        "input:hotkey" => {
            let keys: Vec<String> = payload
                .get("keys")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
            if !keys.is_empty() {
                input::press_hotkey(&keys);
            }
        }
        "clipboard:pull" => {
            if let Ok(text) = tokio::task::spawn_blocking(input::get_clipboard_text).await {
                hub.broadcast_json(&json!({
                    "type": "state:clipboard",
                    "payload": { "text": text }
                }));
            }
        }
        "clipboard:push" => {
            let text = payload
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let _ = tokio::task::spawn_blocking(move || input::set_clipboard_text(&text)).await;
        }
        "audio:refresh" => {
            broadcast_audio_state(&hub).await;
        }
        "audio:master_volume" => {
            let val = payload.get("value").and_then(Value::as_f64).unwrap_or(1.0) as f32;
            let _ = tokio::task::spawn_blocking(move || audio::set_master_volume(val)).await;
            broadcast_audio_state(&hub).await;
        }
        "audio:master_mute" => {
            let muted = payload
                .get("muted")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let _ = tokio::task::spawn_blocking(move || audio::set_master_mute(muted)).await;
            broadcast_audio_state(&hub).await;
        }
        "audio:session_volume" => {
            if let Some(pid) = payload.get("pid").and_then(Value::as_u64) {
                let val = payload.get("value").and_then(Value::as_f64).unwrap_or(1.0) as f32;
                let _ = tokio::task::spawn_blocking(move || {
                    audio::set_session_volume(pid as u32, val)
                })
                .await;
                broadcast_audio_state(&hub).await;
            }
        }
        "audio:session_mute" => {
            if let Some(pid) = payload.get("pid").and_then(Value::as_u64) {
                let muted = payload
                    .get("muted")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let _ = tokio::task::spawn_blocking(move || {
                    audio::set_session_mute(pid as u32, muted)
                })
                .await;
                broadcast_audio_state(&hub).await;
            }
        }
        "audio:output_switch" => {
            if let Some(id) = payload.get("id").and_then(Value::as_str) {
                let id_owned = id.to_string();
                let _ =
                    tokio::task::spawn_blocking(move || audio::switch_output_device(&id_owned))
                        .await;
                broadcast_audio_state(&hub).await;
            }
        }
        "system:windows_list" => {
            if let Ok(windows) = tokio::task::spawn_blocking(input::list_windows).await {
                hub.set_windows(windows);
            }
        }
        "system:window_focus" => {
            if let Some(hwnd) = payload.get("hwnd").and_then(Value::as_i64) {
                if let Ok(windows) = tokio::task::spawn_blocking(move || {
                    input::focus_window(hwnd as isize);
                    input::list_windows()
                })
                .await
                {
                    hub.set_windows(windows);
                }
            }
        }
        "system:focus_opera" => {
            if let Ok(windows) = tokio::task::spawn_blocking(|| {
                input::focus_opera();
                input::list_windows()
            })
            .await
            {
                hub.set_windows(windows);
            }
        }
        "system:teleport_monitor" => {
            let _ = tokio::task::spawn_blocking(input::teleport_cursor_next_monitor).await;
        }
        "system:power" => {
            let action = payload
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("monitor_off")
                .to_string();
            let _ = tokio::task::spawn_blocking(move || input::power_action(&action)).await;
        }
        "system:fullscreen_fallback" => {
            let key = payload
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("f")
                .to_string();
            let _ = tokio::task::spawn_blocking(move || {
                input::focus_opera();
                input::press_hotkey(&[key]);
            })
            .await;
        }
        "system:seek_fallback" => {
            let action = payload
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let value = payload.get("value").and_then(Value::as_f64).unwrap_or(0.0);
            let _ = tokio::task::spawn_blocking(move || {
                input::focus_opera();
                match action.as_str() {
                    "seekDelta" => {
                        let key = if value >= 0.0 { "right" } else { "left" };
                        input::press_hotkey(&[key.to_string()]);
                    }
                    "play" | "pause" | "toggle" => {
                        input::press_hotkey(&["space".to_string()]);
                    }
                    _ => {}
                }
            })
            .await;
        }
        "sleep_timer:start" => {
            let seconds = payload
                .get("seconds")
                .and_then(Value::as_u64)
                .unwrap_or(1800);
            let action = payload
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or("monitor_off")
                .to_string();
            let hub_tick = hub.clone();
            let hub_exp = hub.clone();
            scheduler.start(
                seconds,
                action,
                move |st| {
                    hub_tick.set_sleep_timer_state(st);
                },
                move |exp_action| {
                    hub_exp.send_to_extension(&json!({
                        "type": "media:command",
                        "payload": { "action": "pause" }
                    }));
                    input::power_action(&exp_action);
                },
            );
        }
        "sleep_timer:cancel" => {
            let hub_tick = hub.clone();
            scheduler.cancel(move |st| {
                hub_tick.set_sleep_timer_state(st);
            });
        }
        "media:command" => {
            let action = payload.get("action").and_then(Value::as_str).unwrap_or("");
            match action {
                "play" | "pause" | "toggle" => {
                    input::press_hotkey(&["media_play_pause".to_string()])
                }
                "seekDelta" => {
                    let value = payload.get("value").and_then(Value::as_f64).unwrap_or(0.0);
                    let key = if value >= 0.0 { "right" } else { "left" };
                    let _ = tokio::task::spawn_blocking(move || {
                        input::focus_opera();
                        input::press_hotkey(&[key.to_string()]);
                    })
                    .await;
                }
                "next" => input::press_hotkey(&["media_next".to_string()]),
                "prev" => input::press_hotkey(&["media_prev".to_string()]),
                _ => {}
            }
        }
        _ => {}
    }
}

fn spawn_http_server(
    app_state: AppState,
    scheduler: SleepTimerScheduler,
    bind_host: String,
    port: u16,
    config_dir: PathBuf,
    start_tunnel: bool,
) {
    thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
        {
            Ok(r) => r,
            Err(e) => {
                log_line(&config_dir, &format!("Failed to start Tokio runtime: {e}"));
                return;
            }
        };

        rt.block_on(async move {
            let hub_sys = app_state.hub.clone();
            app_state.hub.set_system_handler(Arc::new(move |msg_type, payload| {
                let h = hub_sys.clone();
                let s = scheduler.clone();
                Box::pin(async move {
                    handle_system_action(h, s, msg_type, payload).await;
                })
            }));

            let hub_init = app_state.hub.clone();
            tokio::spawn(async move {
                broadcast_audio_state(&hub_init).await;
            });

            if start_tunnel {
                app_state.tunnel.start(true);
            }

            let hub_smtc = app_state.hub.clone();
            tokio::spawn(async move {
                let mut last_serialized = String::new();
                loop {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    if hub_smtc.extension_connected() || hub_smtc.live_client_count() == 0 {
                        continue;
                    }
                    if let Ok(state) = tokio::task::spawn_blocking(smtc::read_smtc_state).await {
                        if let Ok(s) = serde_json::to_string(&state) {
                            if s != last_serialized {
                                last_serialized = s;
                                hub_smtc.set_media_state(state);
                            }
                        }
                    }
                }
            });

            let router = build_router(app_state);
            let bind_addr = format!("{bind_host}:{port}");
            let listener = match tokio::net::TcpListener::bind(&bind_addr).await {
                Ok(l) => l,
                Err(e) => {
                    log_line(&config_dir, &format!("Failed to bind {bind_addr}: {e}"));
                    return;
                }
            };
            log_line(&config_dir, &format!("LANController v2 listening on {bind_addr}"));
            let _ = axum::serve(
                listener,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
    });
}

fn setup_tray(app: &AppHandle, rt: DesktopRuntime) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
    let copy_lan_item = MenuItem::with_id(app, "copy_lan", "Copy LAN URL", true, None::<&str>)?;
    let copy_tunnel_item =
        MenuItem::with_id(app, "copy_tunnel", "Copy Tunnel URL", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let toggle_tunnel_item = MenuItem::with_id(
        app,
        "toggle_tunnel",
        "Toggle Cloudflare Tunnel",
        true,
        None::<&str>,
    )?;
    let toggle_mic_item = MenuItem::with_id(
        app,
        "toggle_mic",
        "Toggle PC Microphone",
        true,
        None::<&str>,
    )?;
    let rotate_pin_item = MenuItem::with_id(app, "rotate_pin", "Rotate PIN", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Exit", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &copy_lan_item,
            &copy_tunnel_item,
            &sep1,
            &toggle_tunnel_item,
            &toggle_mic_item,
            &rotate_pin_item,
            &sep2,
            &quit_item,
        ],
    )?;

    let icon = app.default_window_icon().cloned().unwrap_or_else(|| {
        tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))
            .expect("embedded tray icon is valid PNG")
    });

    let rt_menu = rt.clone();
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("LANController v2")
        .menu(&menu)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            "open" => show_main_window(app_handle),
            "copy_lan" => {
                let (url, _, _, _) = rt_menu.current_lan_url();
                let _ = input::set_clipboard_text(&url);
            }
            "copy_tunnel" => {
                if let Some(url) = rt_menu.current_tunnel_url() {
                    let _ = input::set_clipboard_text(&url);
                }
            }
            "toggle_tunnel" => {
                let r = rt_menu.clone();
                thread::spawn(move || {
                    let _ = r.toggle_tunnel_sync();
                });
            }
            "toggle_mic" => {
                let _ = rt_menu.toggle_mic();
            }
            "rotate_pin" => {
                let _ = rt_menu.rotate_pin();
            }
            "quit" => {
                rt_menu.tunnel.stop();
                app_handle.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}

fn emit_encoded_h264_frames(
    frames: Vec<lancontroller_media::h264::EncodedH264Frame>,
    is_fmp4: bool,
    backend: &str,
    encoder_name: &str,
    dst_w: u32,
    dst_h: u32,
    fps: u32,
    enc_ms: f32,
    muxer: &mut Option<Fmp4Muxer>,
    init_sent: &mut bool,
    last_frame_ts: &mut std::time::Instant,
    telemetry: &TelemetryStore,
    ev_tx: &tokio::sync::mpsc::Sender<VideoEvent>,
) -> bool {
    for frame in frames {
        if is_fmp4 {
            let parsed = annexb_to_avcc(&frame.annexb);
            if parsed.avcc_sample.is_empty() {
                continue;
            }
            if muxer.is_none() {
                let (Some(sps), Some(pps)) = (frame.sps.clone(), frame.pps.clone()) else {
                    continue;
                };
                let m = Fmp4Muxer::new(dst_w, dst_h, 90_000, sps, pps);
                let init_seg = m.build_init_segment();
                if ev_tx
                    .blocking_send(VideoEvent::Init {
                        codec: m.codec_string(),
                        mime: m.mime_type(),
                        format: "fmp4".to_string(),
                        encoder: encoder_name.to_string(),
                        width: dst_w,
                        height: dst_h,
                        init_segment: Some(init_seg),
                    })
                    .is_err()
                {
                    return false;
                }
                *muxer = Some(m);
                *init_sent = true;
                *last_frame_ts = std::time::Instant::now();
            }
            let nominal_ticks = (90_000 / fps.max(1)).clamp(300, 9000);
            let dt = last_frame_ts.elapsed();
            *last_frame_ts = std::time::Instant::now();
            // Never assign a long idle gap as one frame's presentation duration (causes 1-2s MSE freezes)
            let ticks = if dt.as_millis() < 2 || dt.as_millis() > 110 {
                nominal_ticks
            } else {
                ((dt.as_secs_f64() * 90_000.0).round() as u32).clamp(300, 6750)
            };
            let seg = muxer
                .as_mut()
                .unwrap()
                .build_media_segment(&parsed.avcc_sample, frame.is_keyframe, ticks);
            telemetry.record_screen_frame_with_encoder(
                backend,
                encoder_name,
                seg.len(),
                enc_ms,
                dst_w,
                dst_h,
            );
            if ev_tx
                .blocking_send(VideoEvent::Frame {
                    is_keyframe: frame.is_keyframe,
                    data: seg,
                })
                .is_err()
            {
                return false;
            }
        } else {
            if !*init_sent {
                let codec = frame
                    .sps
                    .as_deref()
                    .map(lancontroller_media::fmp4::avc1_codec_string)
                    .unwrap_or_else(|| "avc1.42e01f".to_string());
                if ev_tx
                    .blocking_send(VideoEvent::Init {
                        mime: format!("video/mp4; codecs=\"{codec}\""),
                        codec,
                        format: "annexb".to_string(),
                        encoder: encoder_name.to_string(),
                        width: dst_w,
                        height: dst_h,
                        init_segment: None,
                    })
                    .is_err()
                {
                    return false;
                }
                *init_sent = true;
            }
            telemetry.record_screen_frame_with_encoder(
                backend,
                encoder_name,
                frame.annexb.len(),
                enc_ms,
                dst_w,
                dst_h,
            );
            if ev_tx
                .blocking_send(VideoEvent::Frame {
                    is_keyframe: frame.is_keyframe,
                    data: frame.annexb,
                })
                .is_err()
            {
                return false;
            }
        }
    }
    true
}

fn run_h264_video_session(
    telemetry: TelemetryStore,
    mut cfg: VideoStreamConfig,
    mut ctl_rx: tokio::sync::mpsc::Receiver<VideoControl>,
    ev_tx: tokio::sync::mpsc::Sender<VideoEvent>,
) {
    let mut gpu_session: Option<GpuH264Session> = None;
    let mut gpu_disabled = false;
    let mut gpu_reacquire_failures: u32 = 0;

    let capturer = ScreenCapturer::new(telemetry.clone());
    let mut encoder: Option<MfH264Encoder> = None;
    let mut muxer: Option<Fmp4Muxer> = None;
    let mut nv12_buf: Vec<u8> = Vec::new();
    let mut paused = false;
    let mut init_sent = false;
    let mut last_cursor = Value::Null;
    let mut last_monitor = Value::Null;
    let mut last_meta_sent = std::time::Instant::now() - Duration::from_secs(1);
    let mut last_frame_ts = std::time::Instant::now();
    let is_fmp4 = cfg.format != "annexb";

    loop {
        while let Ok(ctl) = ctl_rx.try_recv() {
            match ctl {
                VideoControl::Stop => return,
                VideoControl::Pause => paused = true,
                VideoControl::Resume => {
                    paused = false;
                    if let Some(ref mut g) = gpu_session {
                        g.request_keyframe();
                    }
                    if let Some(ref mut enc) = encoder {
                        enc.request_keyframe();
                    }
                }
                VideoControl::ForceKeyframe => {
                    if let Some(ref mut g) = gpu_session {
                        g.request_keyframe();
                    }
                    if let Some(ref mut enc) = encoder {
                        enc.request_keyframe();
                    }
                }
                VideoControl::Config {
                    monitor,
                    max_width,
                    fps,
                    bitrate_kbps,
                } => {
                    let prev = (cfg.monitor, cfg.max_width, cfg.fps, cfg.bitrate_kbps);
                    if let Some(m) = monitor {
                        cfg.monitor = m;
                    }
                    if let Some(w) = max_width {
                        cfg.max_width = w;
                    }
                    if let Some(f) = fps {
                        cfg.fps = f.clamp(5, 120);
                    }
                    if let Some(b) = bitrate_kbps {
                        cfg.bitrate_kbps = b.clamp(1000, 25000);
                    }
                    if (cfg.monitor, cfg.max_width, cfg.fps, cfg.bitrate_kbps) != prev {
                        gpu_session = None;
                        gpu_reacquire_failures = 0;
                        encoder = None;
                        muxer = None;
                        init_sent = false;
                    }
                }
            }
        }

        if ev_tx.is_closed() {
            return;
        }
        if paused {
            thread::sleep(Duration::from_millis(80));
            continue;
        }

        let t_start = std::time::Instant::now();

        // Primary path: true zero-copy DXGI -> D3D11 VideoProcessor -> NVENC/QSV/AMF
        if !gpu_disabled && encoder.is_none() {
            if gpu_session.is_none() {
                match GpuH264Session::new(cfg.monitor, cfg.max_width, cfg.fps, cfg.bitrate_kbps) {
                    Ok(s) => {
                        gpu_session = Some(s);
                        gpu_reacquire_failures = 0;
                    }
                    Err(_) => {
                        gpu_disabled = true;
                    }
                }
            }
            if let Some(ref mut gpu) = gpu_session {
                let wait_ms = (1000 / cfg.fps.max(1)).clamp(4, 16) as u32;
                match gpu.grab_and_encode(wait_ms, !init_sent) {
                    Ok(GpuStepResult::Frames {
                        frames,
                        meta,
                        encode_ms,
                    }) => {
                        if (meta.cursor != last_cursor || meta.monitor != last_monitor)
                            && last_meta_sent.elapsed() >= Duration::from_millis(33)
                        {
                            last_cursor = meta.cursor.clone();
                            last_monitor = meta.monitor.clone();
                            last_meta_sent = std::time::Instant::now();
                            let _ = ev_tx.try_send(VideoEvent::Meta {
                                monitors: meta.monitors,
                                monitor: meta.monitor,
                                cursor: meta.cursor,
                            });
                        }
                        if !emit_encoded_h264_frames(
                            frames,
                            is_fmp4,
                            "DXGI",
                            gpu.encoder_name(),
                            gpu.width,
                            gpu.height,
                            cfg.fps,
                            encode_ms,
                            &mut muxer,
                            &mut init_sent,
                            &mut last_frame_ts,
                            &telemetry,
                            &ev_tx,
                        ) {
                            return;
                        }
                        let target_frame = Duration::from_secs_f64(1.0 / (cfg.fps.max(5) as f64));
                        let elapsed = t_start.elapsed();
                        if elapsed < target_frame {
                            let rem = target_frame - elapsed;
                            // Windows default sleep tick is ~15.6ms; avoid sleeping on >60 FPS targets
                            // so 120 Hz pacing is not quantized down to 60 FPS.
                            if cfg.fps <= 60 && rem > Duration::from_millis(4) {
                                thread::sleep(rem - Duration::from_millis(2));
                            }
                            while t_start.elapsed() < target_frame {
                                thread::yield_now();
                            }
                        }
                        continue;
                    }
                    Ok(GpuStepResult::Unchanged { meta }) => {
                        telemetry.record_screen_skipped("DXGI");
                        if (meta.cursor != last_cursor || meta.monitor != last_monitor)
                            && last_meta_sent.elapsed() >= Duration::from_millis(33)
                        {
                            last_cursor = meta.cursor.clone();
                            last_monitor = meta.monitor.clone();
                            last_meta_sent = std::time::Instant::now();
                            let _ = ev_tx.try_send(VideoEvent::Meta {
                                monitors: meta.monitors,
                                monitor: meta.monitor,
                                cursor: meta.cursor,
                            });
                        }
                        // Emit lightweight P-skip keepalive (~18 FPS floor) so MSE <video> never stalls
                        if init_sent && last_frame_ts.elapsed() >= Duration::from_millis(55) {
                            if let Ok((frames, ka_ms)) = gpu.encode_keepalive() {
                                if !frames.is_empty()
                                    && !emit_encoded_h264_frames(
                                        frames,
                                        is_fmp4,
                                        "DXGI",
                                        gpu.encoder_name(),
                                        gpu.width,
                                        gpu.height,
                                        cfg.fps,
                                        ka_ms,
                                        &mut muxer,
                                        &mut init_sent,
                                        &mut last_frame_ts,
                                        &telemetry,
                                        &ev_tx,
                                    )
                                {
                                    return;
                                }
                            }
                        }
                        continue;
                    }
                    Ok(GpuStepResult::Reacquire) => {
                        gpu_session = None;
                        gpu_reacquire_failures += 1;
                        if gpu_reacquire_failures >= 3 {
                            gpu_disabled = true;
                        } else {
                            thread::sleep(Duration::from_millis(200));
                        }
                        continue;
                    }
                    Err(_) => {
                        gpu_session = None;
                        gpu_disabled = true;
                    }
                }
            }
        }

        // Fallback path: CPU staging DXGI/GDI -> BGRA-to-NV12 -> MF H.264 HW/SW MFT
        let force_first = encoder.is_none() || !init_sent;
        let grab_opt = capturer.grab_raw_bgra(cfg.monitor, !force_first);
        let Some(grab) = grab_opt else {
            thread::sleep(Duration::from_millis(50));
            continue;
        };

        let (bgra, src_w, src_h, backend, meta) = match grab {
            RawGrabResult::Unchanged { meta, .. } => {
                if (meta.cursor != last_cursor || meta.monitor != last_monitor)
                    && last_meta_sent.elapsed() >= Duration::from_millis(33)
                {
                    last_cursor = meta.cursor.clone();
                    last_monitor = meta.monitor.clone();
                    last_meta_sent = std::time::Instant::now();
                    let _ = ev_tx.try_send(VideoEvent::Meta {
                        monitors: meta.monitors,
                        monitor: meta.monitor,
                        cursor: meta.cursor,
                    });
                }
                let sleep_ms = (1000 / cfg.fps.max(1)).clamp(4, 33) as u64;
                thread::sleep(Duration::from_millis(sleep_ms));
                continue;
            }
            RawGrabResult::Frame {
                bgra,
                width,
                height,
                backend,
                meta,
            } => (bgra, width, height, backend, meta),
        };

        let dst_w = even_dim(if cfg.max_width > 0 && src_w > cfg.max_width as u32 {
            cfg.max_width as u32
        } else {
            src_w
        });
        let dst_h = even_dim(((src_h as f64 * (dst_w as f64 / src_w as f64)).round() as u32).max(2));

        let need_reinit = encoder
            .as_ref()
            .map(|e| e.width != dst_w || e.height != dst_h)
            .unwrap_or(true);
        if need_reinit {
            match MfH264Encoder::new(dst_w, dst_h, cfg.fps, cfg.bitrate_kbps) {
                Ok(enc) => {
                    encoder = Some(enc);
                    muxer = None;
                    init_sent = false;
                }
                Err(e) => {
                    let _ = ev_tx.blocking_send(VideoEvent::Error(e));
                    return;
                }
            }
        }

        let t_enc = std::time::Instant::now();
        bgra_to_nv12(
            &bgra,
            src_w as usize,
            src_h as usize,
            dst_w as usize,
            dst_h as usize,
            &mut nv12_buf,
        );
        let enc = encoder.as_mut().unwrap();
        let outputs = match enc.encode_nv12(&nv12_buf) {
            Ok(v) => v,
            Err(e) => {
                let _ = ev_tx.blocking_send(VideoEvent::Error(e));
                return;
            }
        };
        let enc_ms = t_enc.elapsed().as_secs_f32() * 1000.0;

        if (meta.cursor != last_cursor || meta.monitor != last_monitor)
            && last_meta_sent.elapsed() >= Duration::from_millis(33)
        {
            last_cursor = meta.cursor.clone();
            last_monitor = meta.monitor.clone();
            last_meta_sent = std::time::Instant::now();
            let _ = ev_tx.try_send(VideoEvent::Meta {
                monitors: meta.monitors.clone(),
                monitor: meta.monitor.clone(),
                cursor: meta.cursor.clone(),
            });
        }

        if !emit_encoded_h264_frames(
            outputs,
            is_fmp4,
            backend,
            enc.encoder_name,
            dst_w,
            dst_h,
            cfg.fps,
            enc_ms,
            &mut muxer,
            &mut init_sent,
            &mut last_frame_ts,
            &telemetry,
            &ev_tx,
        ) {
            return;
        }

        let target_frame = Duration::from_secs_f64(1.0 / (cfg.fps.max(5) as f64));
        let elapsed = t_start.elapsed();
        if elapsed < target_frame {
            thread::sleep(target_frame - elapsed);
        }
    }
}

fn main() {
    let config_path = default_config_path();
    let config_dir = config_path
        .parent()
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let mut cfg = ServerConfig::load_or_create(Some(&config_path));
    if let Ok(port_str) = std::env::var("LANCONTROLLER_PORT") {
        if let Ok(p) = port_str.parse::<u16>() {
            if p > 0 {
                cfg.port = p;
            }
        }
    }

    if is_port_listening(cfg.port) {
        log_line(
            &config_dir,
            &format!("Port {} is already in use; exiting duplicate instance.", cfg.port),
        );
        return;
    }

    let show_on_startup = cfg.show_dashboard_on_startup;
    let start_tunnel = cfg.tunnel_enabled;
    let bind_host = cfg.host.clone();
    let port = cfg.port;

    let static_dir = resolve_candidate(
        &[
            "static",
            "../static",
            "../../static",
            "../../../static",
        ],
        "static",
    );
    let extension_dist_dir = resolve_candidate(
        &[
            "extension/dist",
            "../extension/dist",
            "../../extension/dist",
            "../../../extension/dist",
        ],
        "extension/dist",
    );

    let config = Arc::new(Mutex::new(cfg));
    let hub = ConnectionHub::new();
    let approvals = DeviceApprovalManager::new(config.clone(), config_path.clone());
    let rate_limiter = PinRateLimiter::default();
    let tunnel = CloudflareTunnelManager::new(config_dir.clone(), port);
    let telemetry = TelemetryStore::new();
    let capturer = Arc::new(ScreenCapturer::new(telemetry.clone()));

    let cfg_mic = config.clone();
    let audio_hub = Arc::new(AudioCaptureHub::new(
        telemetry.clone(),
        Arc::new(move || cfg_mic.lock().unwrap().mic_stream_enabled),
    ));

    let scheduler = SleepTimerScheduler::new();

    let capturer_fn = capturer.clone();
    let audio_hub_fn = audio_hub.clone();
    let telemetry_fn = telemetry.clone();
    let telemetry_video = telemetry.clone();
    let hub_diag = hub.clone();

    let app_state = AppState {
        config: config.clone(),
        config_path: config_path.clone(),
        hub: hub.clone(),
        approvals: approvals.clone(),
        rate_limiter,
        tunnel: tunnel.clone(),
        static_dir,
        extension_dist_dir: extension_dist_dir.clone(),
        screen_provider: Some(Arc::new(move |monitor, max_width, quality, skip, cfg_gen| {
            capturer_fn.capture(monitor, max_width, quality, skip, cfg_gen)
        })),
        video_session: Some(Arc::new(move |cfg, ctl_rx, ev_tx| {
            run_h264_video_session(telemetry_video.clone(), cfg, ctl_rx, ev_tx);
        })),
        audio_factory: Some(Arc::new(move || audio_hub_fn.subscribe())),
        ulaw_encoder: Some(Arc::new(encode_ulaw)),
        loupe_provider: Some(Arc::new(|| capture_cursor_loupe(300))),
        clipboard_writer: Some(Arc::new(input::set_clipboard_text)),
        open_extensions: Some(Arc::new(input::open_opera_extensions)),
        diagnostics_provider: Some(Arc::new(move || {
            telemetry_fn.set_active_viewers(hub_diag.screen_viewer_count());
            telemetry_fn.snapshot_json()
        })),
    };

    let runtime = DesktopRuntime {
        config,
        config_path,
        hub,
        approvals,
        tunnel,
        telemetry,
        extension_dist_dir,
        qr_cache: Arc::new(Mutex::new(QrCache {
            lan_url: String::new(),
            lan_data_url: String::new(),
            tunnel_url: None,
            tunnel_data_url: None,
        })),
    };

    spawn_http_server(
        app_state,
        scheduler,
        bind_host,
        port,
        config_dir,
        start_tunnel,
    );

    let minimized_arg = std::env::args().any(|a| a == "--minimized");
    let runtime_setup = runtime.clone();

    tauri::Builder::default()
        .manage(runtime)
        .invoke_handler(tauri::generate_handler![
            get_dashboard_state,
            set_app_setting,
            copy_text,
            rotate_pin,
            toggle_tunnel,
            toggle_mic,
            open_extensions_page,
            approve_device,
            deny_device,
            update_device,
            disconnect_device,
            remove_device,
            clear_devices,
            hide_to_tray,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(move |app| {
            setup_tray(app.handle(), runtime_setup.clone())?;
            if !minimized_arg && show_on_startup {
                show_main_window(app.handle());
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running LANController desktop application");
}
