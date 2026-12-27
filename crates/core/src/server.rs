use crate::auth::{derive_fallback_device_id, DeviceApprovalManager, PinRateLimiter};
use crate::config::{DevicePermissions, ServerConfig};
use crate::hub::ConnectionHub;
use crate::pairing::{build_pairing_url, generate_qr_png_bytes, get_lan_ip};
use crate::tunnel::CloudflareTunnelManager;
use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path as AxumPath, Query, State};
use axum::http::header::{COOKIE, ORIGIN, SET_COOKIE, USER_AGENT};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, watch, Notify};
use tower_http::services::{ServeDir, ServeFile};

pub const COOKIE_NAME: &str = "lc_token";
pub const DEVICE_COOKIE_NAME: &str = "lc_device";
const COOKIE_MAX_AGE: u64 = 365 * 24 * 60 * 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenFrame {
    pub monitors: Value,
    pub monitor: Value,
    pub cursor: Value,
    pub jpeg: Option<Vec<u8>>,
    pub unchanged: bool,
}

#[derive(Debug, Clone)]
pub struct VideoStreamConfig {
    pub monitor: usize,
    pub max_width: i32,
    pub fps: u32,
    pub bitrate_kbps: u32,
    pub format: String, // "fmp4" | "annexb"
}

#[derive(Debug, Clone)]
pub enum VideoControl {
    Config {
        monitor: Option<usize>,
        max_width: Option<i32>,
        fps: Option<u32>,
        bitrate_kbps: Option<u32>,
    },
    Pause,
    Resume,
    ForceKeyframe,
    Stop,
}

#[derive(Debug, Clone)]
pub enum VideoEvent {
    Init {
        codec: String,
        mime: String,
        format: String,
        encoder: String,
        width: u32,
        height: u32,
        init_segment: Option<Vec<u8>>,
    },
    Meta {
        monitors: Value,
        monitor: Value,
        cursor: Value,
    },
    Frame {
        is_keyframe: bool,
        data: Vec<u8>,
    },
    Error(String),
}

pub type ScreenProviderFn =
    Arc<dyn Fn(usize, i32, i32, bool, u64) -> Option<ScreenFrame> + Send + Sync>;
pub type VideoSessionFn =
    Arc<dyn Fn(VideoStreamConfig, mpsc::Receiver<VideoControl>, mpsc::Sender<VideoEvent>) + Send + Sync>;
pub type AudioStreamFn = Arc<dyn Fn() -> mpsc::Receiver<Vec<u8>> + Send + Sync>;
pub type UlawsEncoderFn = Arc<dyn Fn(&[u8]) -> Vec<u8> + Send + Sync>;
pub type LoupeProviderFn = Arc<dyn Fn() -> Option<Vec<u8>> + Send + Sync>;
pub type BoolCallbackFn = Arc<dyn Fn() -> bool + Send + Sync>;
pub type StringBoolFn = Arc<dyn Fn(&str) -> bool + Send + Sync>;
pub type DiagnosticsFn = Arc<dyn Fn() -> Value + Send + Sync>;

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<Mutex<ServerConfig>>,
    pub config_path: PathBuf,
    pub hub: ConnectionHub,
    pub approvals: DeviceApprovalManager,
    pub rate_limiter: PinRateLimiter,
    pub tunnel: CloudflareTunnelManager,
    pub static_dir: PathBuf,
    pub extension_dist_dir: PathBuf,
    pub screen_provider: Option<ScreenProviderFn>,
    pub video_session: Option<VideoSessionFn>,
    pub audio_factory: Option<AudioStreamFn>,
    pub ulaw_encoder: Option<UlawsEncoderFn>,
    pub loupe_provider: Option<LoupeProviderFn>,
    pub clipboard_writer: Option<StringBoolFn>,
    pub open_extensions: Option<BoolCallbackFn>,
    pub diagnostics_provider: Option<DiagnosticsFn>,
}

fn read_cookie(headers: &HeaderMap, name: &str) -> String {
    let raw = match headers.get(COOKIE).and_then(|v| v.to_str().ok()) {
        Some(s) => s,
        None => return String::new(),
    };
    for pair in raw.split(';') {
        if let Some((k, v)) = pair.trim().split_once('=') {
            if k.trim() == name {
                return percent_decode_simple(v.trim());
            }
        }
    }
    String::new()
}

fn percent_decode_simple(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn set_auth_cookies(headers: &mut HeaderMap, token: &str, device_secret: &str) {
    if let Ok(v) = HeaderValue::from_str(&format!(
        "{COOKIE_NAME}={token}; Max-Age={COOKIE_MAX_AGE}; Path=/; SameSite=Lax"
    )) {
        headers.append(SET_COOKIE, v);
    }
    if !device_secret.is_empty() {
        if let Ok(v) = HeaderValue::from_str(&format!(
            "{DEVICE_COOKIE_NAME}={device_secret}; Max-Age={COOKIE_MAX_AGE}; Path=/; SameSite=Lax"
        )) {
            headers.append(SET_COOKIE, v);
        }
    }
}

fn has_proxy_headers(headers: &HeaderMap) -> bool {
    headers.contains_key("cf-connecting-ip")
        || headers.contains_key("x-forwarded-for")
        || headers.contains_key("x-real-ip")
}

fn is_loopback(addr: SocketAddr, headers: &HeaderMap) -> bool {
    addr.ip().is_loopback() && !has_proxy_headers(headers)
}

fn is_allowed_extension_origin(headers: &HeaderMap) -> bool {
    match headers.get(ORIGIN).and_then(|v| v.to_str().ok()) {
        None => true,
        Some(origin) => {
            origin.is_empty()
                || origin.starts_with("chrome-extension://")
                || origin.starts_with("extension://")
        }
    }
}

fn is_authorized(cfg: &ServerConfig, token: &str, device_id: &str, device_secret: &str) -> bool {
    if !token.is_empty() && token == cfg.device_token {
        if !cfg.require_device_approval {
            return true;
        }
        return cfg.resolve_approved_device_id(device_id, device_secret).is_some();
    }
    false
}

fn client_ip(addr: SocketAddr, headers: &HeaderMap) -> String {
    if let Some(cf) = headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()) {
        if !cf.trim().is_empty() {
            return cf.trim().to_string();
        }
    }
    if let Some(xf) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        if let Some(first) = xf.split(',').next() {
            if !first.trim().is_empty() {
                return first.trim().to_string();
            }
        }
    }
    addr.ip().to_string()
}

pub fn build_router(state: AppState) -> Router {
    let index_file = state.static_dir.join("index.html");
    let serve_dir = ServeDir::new(&state.static_dir).fallback(ServeFile::new(index_file));

    Router::new()
        .route("/api/health", get(health))
        .route("/api/auth/check", get(auth_check))
        .route("/api/auth/status", get(auth_status))
        .route("/api/pair", get(pair_info))
        .route("/api/pair/qr", get(pair_qr))
        .route("/api/diagnostics", get(diagnostics))
        .route("/api/audio/mic-toggle", post(mic_toggle))
        .route("/api/tunnel/status", get(tunnel_status))
        .route("/api/tunnel/toggle", post(tunnel_toggle))
        .route("/api/tunnel/copy", post(tunnel_copy))
        .route("/api/devices", get(list_devices))
        .route("/api/devices/pending/{request_id}/approve", post(approve_pending))
        .route("/api/devices/pending/{request_id}/deny", post(deny_pending))
        .route("/api/devices/{device_id}", patch(patch_device).delete(delete_device))
        .route("/api/devices/{device_id}/disconnect", post(disconnect_device))
        .route("/api/extension/copy-path", post(copy_extension_path))
        .route("/api/extension/open-extensions", post(open_extensions))
        .route("/api/loupe", get(get_loupe))
        .route("/", get(serve_index))
        .route("/manifest.webmanifest", get(manifest))
        .route("/pair", get(pair_fallback_page))
        .route("/extension-guide", get(extension_guide_page))
        .route("/ws/client", get(ws_client_handler))
        .route("/ws/screen", get(ws_screen_handler))
        .route("/ws/video", get(ws_video_handler))
        .route("/ws/audio", get(ws_audio_handler))
        .route("/ws/extension", get(ws_extension_handler))
        .fallback_service(serve_dir)
        .with_state(state)
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "version": env!("CARGO_PKG_VERSION") }))
}

async fn auth_check(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("pin")
        .or_else(|| q.get("token"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let ip = client_ip(addr, &headers);
    let via = if has_proxy_headers(&headers) { "tunnel" } else { "lan" };
    let rate_key = format!("{via}:{ip}");

    let retry = st.rate_limiter.is_limited(&rate_key);
    if retry > 0 {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "valid": false, "status": "rate_limited", "retryAfter": retry })),
        )
            .into_response();
    }

    let device_id = q.get("device_id").cloned().unwrap_or_default();
    let device_name = q
        .get("device_name")
        .cloned()
        .unwrap_or_else(|| "Phone".to_string());
    let device_secret = q
        .get("device_secret")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, DEVICE_COOKIE_NAME));

    let mut cfg = st.config.lock().unwrap();
    if token.is_empty() || token != cfg.device_token {
        drop(cfg);
        let lockout = st.rate_limiter.record_failure(&rate_key);
        if lockout > 0 {
            return (
                StatusCode::TOO_MANY_REQUESTS,
                Json(json!({ "valid": false, "status": "rate_limited", "retryAfter": lockout })),
            )
                .into_response();
        }
        return (StatusCode::UNAUTHORIZED, Json(json!({ "valid": false }))).into_response();
    }
    st.rate_limiter.reset(&rate_key);

    if !cfg.require_device_approval {
        let mut resp = Json(json!({ "valid": true, "status": "approved" })).into_response();
        set_auth_cookies(resp.headers_mut(), &cfg.device_token, &device_secret);
        return resp;
    }

    let ua = headers
        .get(USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let eff_device_id = if device_id.trim().is_empty() {
        derive_fallback_device_id(&ip, ua)
    } else {
        device_id.trim().to_string()
    };

    if let Some(existing) = cfg.approved_devices.get(&eff_device_id) {
        if existing.blocked {
            return (
                StatusCode::FORBIDDEN,
                Json(json!({ "valid": false, "status": "denied" })),
            )
                .into_response();
        }
    }

    if cfg.is_device_approved(&eff_device_id, &device_secret) {
        cfg.touch_device_seen(&eff_device_id);
        let _ = cfg.save(&st.config_path);
        let mut resp = Json(json!({
            "valid": true,
            "status": "approved",
            "deviceSecret": device_secret
        }))
        .into_response();
        set_auth_cookies(resp.headers_mut(), &cfg.device_token, &device_secret);
        return resp;
    }
    drop(cfg);

    let req = st
        .approvals
        .create_or_get_request(&eff_device_id, &device_name, via, &ip);
    if req.status == "denied" {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "valid": false, "status": "denied" })),
        )
            .into_response();
    }
    (
        StatusCode::ACCEPTED,
        Json(json!({ "valid": true, "status": "pending", "requestId": req.request_id })),
    )
        .into_response()
}

async fn auth_status(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>) -> Response {
    let request_id = q.get("request_id").cloned().unwrap_or_default();
    let req = match st.approvals.get_request(&request_id) {
        Some(r) => r,
        None => {
            return (StatusCode::FORBIDDEN, Json(json!({ "status": "denied" }))).into_response()
        }
    };
    if req.status == "denied" {
        return (StatusCode::FORBIDDEN, Json(json!({ "status": "denied" }))).into_response();
    }
    if req.status == "pending" {
        return Json(json!({ "status": "pending" })).into_response();
    }
    let token = st.config.lock().unwrap().device_token.clone();
    let mut resp = Json(json!({
        "status": "approved",
        "deviceToken": token,
        "deviceSecret": req.device_secret
    }))
    .into_response();
    set_auth_cookies(resp.headers_mut(), &token, &req.device_secret);
    resp
}

async fn pair_info(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let ip = get_lan_ip();
    let snap = st.tunnel.snapshot();
    let cfg = st.config.lock().unwrap();
    let url = build_pairing_url(&ip, cfg.port, &cfg.device_token);
    let tunnel_url = snap
        .public_url
        .as_ref()
        .map(|u| format!("{u}/?token={}", cfg.device_token));
    Json(json!({
        "url": url,
        "ip": ip,
        "port": cfg.port,
        "pin": cfg.device_token,
        "tunnelUrl": tunnel_url,
        "tunnel": snap,
        "micEnabled": cfg.mic_stream_enabled,
        "extensionConnected": st.hub.extension_connected(),
        "requireDeviceApproval": cfg.require_device_approval,
        "showDashboardOnStartup": cfg.show_dashboard_on_startup,
    }))
    .into_response()
}

async fn pair_qr(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let target = q.get("target").map(String::as_str).unwrap_or("lan");
    let (port, token) = {
        let cfg = st.config.lock().unwrap();
        (cfg.port, cfg.device_token.clone())
    };
    let url = if target == "tunnel" {
        match st.tunnel.snapshot().public_url {
            Some(pub_url) => format!("{pub_url}/?token={token}"),
            None => return StatusCode::NOT_FOUND.into_response(),
        }
    } else {
        build_pairing_url(&get_lan_ip(), port, &token)
    };
    let png = generate_qr_png_bytes(&url);
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "image/png")
        .body(Body::from(png))
        .unwrap()
}

async fn diagnostics(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let payload = st
        .diagnostics_provider
        .as_ref()
        .map(|f| f())
        .unwrap_or_else(|| json!({}));
    Json(payload).into_response()
}

async fn mic_toggle(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let enabled = {
        let mut cfg = st.config.lock().unwrap();
        cfg.mic_stream_enabled = !cfg.mic_stream_enabled;
        let _ = cfg.save(&st.config_path);
        cfg.mic_stream_enabled
    };
    Json(json!({ "ok": true, "micEnabled": enabled })).into_response()
}

async fn tunnel_status(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let snap = st.tunnel.snapshot();
    let (enabled, mic_enabled, token) = {
        let cfg = st.config.lock().unwrap();
        (cfg.tunnel_enabled, cfg.mic_stream_enabled, cfg.device_token.clone())
    };
    let qr_url = snap.public_url.as_ref().map(|p| format!("{p}/?token={token}"));
    Json(json!({
        "status": snap.status,
        "publicUrl": snap.public_url,
        "error": snap.error,
        "enabled": enabled,
        "micEnabled": mic_enabled,
        "qrUrl": qr_url,
    }))
    .into_response()
}

async fn tunnel_toggle(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let snap = st.tunnel.snapshot();
    let enabled = if matches!(snap.status.as_str(), "downloading" | "starting" | "running") {
        let t = st.tunnel.clone();
        let _ = tokio::task::spawn_blocking(move || t.stop()).await;
        let mut cfg = st.config.lock().unwrap();
        cfg.tunnel_enabled = false;
        let _ = cfg.save(&st.config_path);
        false
    } else {
        {
            let mut cfg = st.config.lock().unwrap();
            cfg.tunnel_enabled = true;
            let _ = cfg.save(&st.config_path);
        }
        st.tunnel.start(true);
        true
    };
    let cur = st.tunnel.snapshot();
    Json(json!({
        "status": cur.status,
        "publicUrl": cur.public_url,
        "error": cur.error,
        "enabled": enabled,
    }))
    .into_response()
}

async fn tunnel_copy(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let pub_url = match st.tunnel.snapshot().public_url {
        Some(p) => p,
        None => return Json(json!({ "ok": false, "url": null })).into_response(),
    };
    let token = st.config.lock().unwrap().device_token.clone();
    let full = format!("{pub_url}/?token={token}");
    let ok = match &st.clipboard_writer {
        Some(writer) => writer(&full),
        None => false,
    };
    Json(json!({ "ok": ok, "url": full })).into_response()
}

async fn list_devices(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let online = st.hub.online_device_ids();
    let approved: Vec<Value> = {
        let cfg = st.config.lock().unwrap();
        cfg.approved_devices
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
            .collect()
    };
    Json(json!({
        "approved": approved,
        "pending": st.approvals.list_pending(),
        "liveClients": st.hub.live_client_count(),
    }))
    .into_response()
}

async fn approve_pending(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    AxumPath(request_id): AxumPath<String>,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    match st.approvals.approve(&request_id) {
        Some(req) => Json(json!({ "ok": true, "deviceId": req.device_id })).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn deny_pending(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    AxumPath(request_id): AxumPath<String>,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    match st.approvals.deny(&request_id) {
        Some(_) => Json(json!({ "ok": true })).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn patch_device(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    AxumPath(device_id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let blocked_now = {
        let mut cfg = st.config.lock().unwrap();
        let entry = match cfg.approved_devices.get_mut(&device_id) {
            Some(e) => e,
            None => return StatusCode::NOT_FOUND.into_response(),
        };
        if let Some(name) = body.get("name").and_then(Value::as_str) {
            entry.name = name.trim().chars().take(48).collect();
        }
        if let Some(blocked) = body.get("blocked").and_then(Value::as_bool) {
            entry.blocked = blocked;
        }
        if let Some(perms) = body.get("permissions").and_then(Value::as_object) {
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
        let blocked = entry.blocked;
        let _ = cfg.save(&st.config_path);
        blocked
    };
    if blocked_now {
        st.hub.disconnect_device(&device_id);
    }
    Json(json!({ "ok": true, "deviceId": device_id })).into_response()
}

async fn disconnect_device(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    AxumPath(device_id): AxumPath<String>,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    st.hub.disconnect_device(&device_id);
    Json(json!({ "ok": true })).into_response()
}

async fn delete_device(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    AxumPath(device_id): AxumPath<String>,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if device_id == "all" {
        let ids: Vec<String> = st
            .config
            .lock()
            .unwrap()
            .approved_devices
            .keys()
            .cloned()
            .collect();
        for did in ids {
            st.hub.disconnect_device(&did);
        }
        let mut cfg = st.config.lock().unwrap();
        cfg.revoke_all_devices();
        let _ = cfg.save(&st.config_path);
        return Json(json!({ "ok": true })).into_response();
    }
    st.hub.disconnect_device(&device_id);
    let ok = {
        let mut cfg = st.config.lock().unwrap();
        let removed = cfg.revoke_device(&device_id);
        let _ = cfg.save(&st.config_path);
        removed
    };
    Json(json!({ "ok": ok })).into_response()
}

async fn copy_extension_path(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path_str = st.extension_dist_dir.to_string_lossy().to_string();
    let ok = st
        .clipboard_writer
        .as_ref()
        .map(|f| f(&path_str))
        .unwrap_or(false);
    Json(json!({ "ok": ok, "path": path_str })).into_response()
}

async fn open_extensions(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let ok = st
        .open_extensions
        .as_ref()
        .map(|f| f())
        .unwrap_or(false);
    Json(json!({ "ok": ok })).into_response()
}

async fn get_loupe(
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("pin")
        .or_else(|| q.get("token"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let device_id = q.get("device_id").cloned().unwrap_or_default();
    let device_secret = q
        .get("device_secret")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, DEVICE_COOKIE_NAME));
    let (auth_ok, screen_ok) = {
        let cfg = st.config.lock().unwrap();
        (
            is_authorized(&cfg, &token, &device_id, &device_secret),
            cfg.get_device_permissions(&device_id, &device_secret).screen,
        )
    };
    if !auth_ok {
        return StatusCode::FORBIDDEN.into_response();
    }
    if !screen_ok {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(provider) = st.loupe_provider.clone() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match tokio::task::spawn_blocking(move || provider()).await.ok().flatten() {
        Some(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "image/jpeg")
            .body(Body::from(bytes))
            .unwrap(),
        None => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn serve_index(
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let index_path = st.static_dir.join("index.html");
    let mut html = match std::fs::read_to_string(&index_path) {
        Ok(content) => content,
        Err(_) => return StatusCode::NOT_FOUND.into_response(),
    };
    let effective = q
        .get("token")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let expected = st.config.lock().unwrap().device_token.clone();
    let mut resp = if !effective.is_empty() && effective == expected {
        html = html.replace(
            "href=\"/manifest.webmanifest\"",
            &format!("href=\"/manifest.webmanifest?token={expected}\""),
        );
        let mut r = Html(html).into_response();
        set_auth_cookies(r.headers_mut(), &expected, "");
        r
    } else {
        Html(html).into_response()
    };
    resp.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, no-cache, must-revalidate"),
    );
    resp
}

async fn manifest(
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("token")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let start_url = if !token.is_empty() && token == st.config.lock().unwrap().device_token {
        format!("/?token={token}")
    } else {
        "/".to_string()
    };
    let manifest = json!({
        "name": "LANController",
        "short_name": "LANCtrl",
        "start_url": start_url,
        "display": "standalone",
        "background_color": "#000000",
        "theme_color": "#000000",
        "icons": [
            { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" },
            { "src": "/apple-touch-icon.png", "sizes": "180x180", "type": "image/png" }
        ]
    });
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "application/manifest+json")
        .header("cache-control", "no-store, no-cache, must-revalidate")
        .body(Body::from(manifest.to_string()))
        .unwrap()
}

async fn pair_fallback_page(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let ip = get_lan_ip();
    let (port, pin) = {
        let cfg = st.config.lock().unwrap();
        (cfg.port, cfg.device_token.clone())
    };
    Html(format!(
        "<!doctype html><html><body style='background:#0c0c0d;color:#f8fafc;font-family:system-ui;padding:32px;text-align:center'><h2>LANController v2</h2><p>PIN: <b>{pin}</b></p><p>http://{ip}:{port}</p><img src='/api/pair/qr' style='background:#fff;padding:12px;border-radius:12px'/></body></html>"
    ))
    .into_response()
}

async fn extension_guide_page(
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if !is_loopback(addr, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path_str = st.extension_dist_dir.to_string_lossy();
    Html(format!(
        "<!doctype html><html><body style='background:#0c0c0d;color:#f8fafc;font-family:system-ui;padding:32px'><h2>Browser Extension Setup</h2><ol><li>Open Opera GX / Chrome Extensions page.</li><li>Enable Developer Mode.</li><li>Click Load Unpacked and select: <code>{path_str}</code></li></ol></body></html>"
    ))
    .into_response()
}

async fn ws_client_handler(
    ws: WebSocketUpgrade,
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("pin")
        .or_else(|| q.get("token"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let device_id = q.get("device_id").cloned().unwrap_or_default();
    let device_secret = q
        .get("device_secret")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, DEVICE_COOKIE_NAME));

    let resolved_id = {
        let cfg = st.config.lock().unwrap();
        if !is_authorized(&cfg, &token, &device_id, &device_secret) {
            return StatusCode::FORBIDDEN.into_response();
        }
        cfg.resolve_approved_device_id(&device_id, &device_secret)
            .unwrap_or_else(|| device_id.clone())
    };

    ws.on_upgrade(move |socket| handle_client_ws(socket, st, resolved_id, device_secret))
}

async fn handle_client_ws(
    socket: WebSocket,
    st: AppState,
    resolved_id: String,
    device_secret: String,
) {
    let (mut sender, mut receiver) = socket.split();
    let (client_id, mut rx, mut kill_rx) = st.hub.register_client(&resolved_id);

    let send_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                Some(text) = rx.recv() => {
                    if sender.send(Message::Text(text.into())).await.is_err() {
                        break;
                    }
                }
                Ok(_) = kill_rx.changed() => {
                    if *kill_rx.borrow() {
                        let _ = sender.send(Message::Close(None)).await;
                        break;
                    }
                }
                else => break,
            }
        }
    });

    let mut held_buttons: std::collections::HashSet<String> = std::collections::HashSet::new();

    while let Some(Ok(msg)) = receiver.next().await {
        if let Message::Text(text) = msg {
            if let Ok(val) = serde_json::from_str::<Value>(&text) {
                let perms: DevicePermissions = st
                    .config
                    .lock()
                    .unwrap()
                    .get_device_permissions(&resolved_id, &device_secret);
                if perms.input {
                    let msg_type = val.get("type").and_then(Value::as_str).unwrap_or("");
                    let btn = val
                        .get("payload")
                        .and_then(|p| p.get("button"))
                        .and_then(Value::as_str)
                        .unwrap_or("left");
                    match msg_type {
                        "input:mouse_down" => {
                            held_buttons.insert(btn.to_string());
                        }
                        "input:mouse_up" | "input:mouse_click" | "input:mouse_click_at" => {
                            held_buttons.remove(btn);
                        }
                        _ => {}
                    }
                }
                st.hub.handle_client_message(&val, Some(&perms)).await;
            }
        } else if matches!(msg, Message::Close(_)) {
            break;
        }
    }

    for btn in held_buttons {
        st.hub
            .handle_client_message(
                &json!({ "type": "input:mouse_up", "payload": { "button": btn } }),
                None,
            )
            .await;
    }

    st.hub.unregister_client(client_id);
    send_task.abort();
}

async fn ws_extension_handler(
    ws: WebSocketUpgrade,
    State(st): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    if !is_loopback(addr, &headers) || !is_allowed_extension_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let secret = q.get("secret").cloned().unwrap_or_default();
    if !secret.is_empty() && secret != st.config.lock().unwrap().extension_secret {
        return StatusCode::FORBIDDEN.into_response();
    }
    ws.on_upgrade(move |socket| handle_extension_ws(socket, st))
}

async fn handle_extension_ws(socket: WebSocket, st: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let (ext_id, mut rx) = st.hub.register_extension();
    let send_task = tokio::spawn(async move {
        while let Some(text) = rx.recv().await {
            if sender.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });
    while let Some(Ok(msg)) = receiver.next().await {
        if let Message::Text(text) = msg {
            if let Ok(val) = serde_json::from_str::<Value>(&text) {
                st.hub.handle_extension_message(&val).await;
            }
        } else if matches!(msg, Message::Close(_)) {
            break;
        }
    }
    st.hub.unregister_extension(ext_id);
    send_task.abort();
}

#[derive(Clone)]
struct ScreenCtl {
    monitor: usize,
    max_width: i32,
    quality: i32,
    fps: u32,
    paused: bool,
    next_ready: bool,
    force_keyframe: bool,
    config_gen: u64,
}

async fn ws_screen_handler(
    ws: WebSocketUpgrade,
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("pin")
        .or_else(|| q.get("token"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let device_id = q.get("device_id").cloned().unwrap_or_default();
    let device_secret = q
        .get("device_secret")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, DEVICE_COOKIE_NAME));

    let (ok, screen_ok, resolved_id) = {
        let cfg = st.config.lock().unwrap();
        let auth = is_authorized(&cfg, &token, &device_id, &device_secret);
        let perm = cfg.get_device_permissions(&device_id, &device_secret).screen;
        let rid = cfg
            .resolve_approved_device_id(&device_id, &device_secret)
            .unwrap_or_else(|| device_id.clone());
        (auth, perm, rid)
    };
    if !ok || !screen_ok {
        return StatusCode::FORBIDDEN.into_response();
    }

    let monitor = q.get("monitor").and_then(|s| s.parse().ok()).unwrap_or(0);
    let max_width = q.get("max_width").and_then(|s| s.parse().ok()).unwrap_or(1280);
    let quality = q
        .get("quality")
        .and_then(|s| s.parse::<i32>().ok())
        .unwrap_or(75)
        .clamp(25, 95);
    let fps = q
        .get("fps")
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(30)
        .clamp(5, 60);

    ws.on_upgrade(move |socket| {
        handle_screen_ws(socket, st, resolved_id, device_secret, monitor, max_width, quality, fps)
    })
}

#[allow(clippy::too_many_arguments)]
async fn handle_screen_ws(
    socket: WebSocket,
    st: AppState,
    resolved_id: String,
    device_secret: String,
    monitor: usize,
    max_width: i32,
    quality: i32,
    fps: u32,
) {
    let Some(provider) = st.screen_provider.clone() else {
        return;
    };
    let (mut sender, mut receiver) = socket.split();
    let mut kill_rx: watch::Receiver<bool> = st.hub.register_stream(&resolved_id);
    struct ViewerGuard(ConnectionHub);
    impl Drop for ViewerGuard {
        fn drop(&mut self) {
            self.0.dec_screen_viewers();
        }
    }
    st.hub.inc_screen_viewers();
    let _viewer_guard = ViewerGuard(st.hub.clone());
    let ctl = Arc::new(Mutex::new(ScreenCtl {
        monitor,
        max_width,
        quality,
        fps,
        paused: false,
        next_ready: true,
        force_keyframe: true,
        config_gen: 1,
    }));
    let notify = Arc::new(Notify::new());

    let ctl_r = ctl.clone();
    let notify_r = notify.clone();
    let reader = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(text) => {
                    if let Ok(val) = serde_json::from_str::<Value>(&text) {
                        let msg_type = val.get("type").and_then(Value::as_str).unwrap_or("next");
                        let mut c = ctl_r.lock().unwrap();
                        let prev = (c.monitor, c.max_width, c.quality);
                        if let Some(m) = val.get("monitor").and_then(Value::as_u64) {
                            c.monitor = m as usize;
                        }
                        if let Some(w) = val.get("maxWidth").and_then(Value::as_i64) {
                            c.max_width = if w <= 0 { 0 } else { (w as i32).clamp(320, 3840) };
                        }
                        if let Some(q) = val.get("quality").and_then(Value::as_i64) {
                            c.quality = (q as i32).clamp(25, 95);
                        }
                        if let Some(f) = val.get("fps").and_then(Value::as_u64) {
                            c.fps = (f as u32).clamp(5, 60);
                        }
                        if (c.monitor, c.max_width, c.quality) != prev {
                            c.force_keyframe = true;
                            c.config_gen += 1;
                        }
                        match msg_type {
                            "pause" => {
                                c.paused = true;
                                c.next_ready = false;
                            }
                            "resume" => {
                                c.paused = false;
                                c.force_keyframe = true;
                                c.next_ready = true;
                                c.config_gen += 1;
                            }
                            "config" => {}
                            _ => {
                                c.next_ready = true;
                            }
                        }
                        drop(c);
                        notify_r.notify_one();
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    // Adaptive backpressure state to avoid TCP head-of-line collapse down to 1-2 FPS
    let mut adaptive_quality_penalty: i32 = 0;
    let mut last_cursor = Value::Null;
    let mut last_monitor = Value::Null;

    loop {
        if *kill_rx.borrow() || reader.is_finished() {
            break;
        }
        let permitted = st
            .config
            .lock()
            .unwrap()
            .get_device_permissions(&resolved_id, &device_secret)
            .screen;
        if !permitted {
            let _ = sender.send(Message::Close(None)).await;
            break;
        }

        let snap = ctl.lock().unwrap().clone();
        if snap.paused || !snap.next_ready {
            tokio::select! {
                _ = notify.notified() => {}
                _ = kill_rx.changed() => {}
                _ = tokio::time::sleep(Duration::from_millis(250)) => {}
            }
            continue;
        }

        let t_start = Instant::now();
        let eff_quality = (snap.quality - adaptive_quality_penalty).clamp(30, 95);
        let eff_width = if adaptive_quality_penalty >= 25 && (snap.max_width == 0 || snap.max_width > 1280) {
            1280
        } else {
            snap.max_width
        };
        let skip = !snap.force_keyframe;
        let prov = provider.clone();
        let frame_opt = tokio::task::spawn_blocking(move || {
            prov(snap.monitor, eff_width, eff_quality, skip, snap.config_gen)
        })
        .await
        .ok()
        .flatten();

        let Some(frame) = frame_opt else {
            tokio::select! {
                _ = notify.notified() => {}
                _ = tokio::time::sleep(Duration::from_millis(120)) => {}
            }
            continue;
        };

        if frame.unchanged {
            if frame.cursor != last_cursor || frame.monitor != last_monitor {
                last_cursor = frame.cursor.clone();
                last_monitor = frame.monitor.clone();
                let meta = json!({
                    "type": "screen:meta",
                    "monitors": frame.monitors,
                    "monitor": frame.monitor,
                    "cursor": frame.cursor,
                });
                if sender.send(Message::Text(meta.to_string().into())).await.is_err() {
                    break;
                }
            }
            let wait_ms = (1000 / snap.fps.max(1)).max(16) as u64;
            tokio::select! {
                _ = notify.notified() => {}
                _ = kill_rx.changed() => {}
                _ = tokio::time::sleep(Duration::from_millis(wait_ms)) => {}
            }
            continue;
        }

        let Some(jpeg) = frame.jpeg else {
            continue;
        };

        {
            let mut c = ctl.lock().unwrap();
            if c.paused {
                continue;
            }
            c.next_ready = false;
            c.force_keyframe = false;
        }
        last_cursor = frame.cursor.clone();
        last_monitor = frame.monitor.clone();

        let send_t0 = Instant::now();
        let meta = json!({
            "type": "screen:meta",
            "monitors": frame.monitors,
            "monitor": frame.monitor,
            "cursor": frame.cursor,
        });
        if sender.send(Message::Text(meta.to_string().into())).await.is_err() {
            break;
        }
        if sender.send(Message::Binary(jpeg.into())).await.is_err() {
            break;
        }
        let send_ms = send_t0.elapsed().as_millis();
        if send_ms > 45 {
            adaptive_quality_penalty = (adaptive_quality_penalty + 10).min(35);
        } else if send_ms < 18 && adaptive_quality_penalty > 0 {
            adaptive_quality_penalty = (adaptive_quality_penalty - 2).max(0);
        }

        let deadline = t_start + Duration::from_secs_f64(1.0 / (snap.fps.max(5) as f64));
        while Instant::now() < deadline {
            if *kill_rx.borrow() || ctl.lock().unwrap().paused {
                break;
            }
            let rem = deadline.saturating_duration_since(Instant::now());
            if rem.as_millis() <= 2 {
                break;
            }
            tokio::select! {
                _ = notify.notified() => {
                    if ctl.lock().unwrap().force_keyframe {
                        break;
                    }
                }
                _ = tokio::time::sleep(rem) => break,
            }
        }
    }

    reader.abort();
    st.hub.unregister_stream(&resolved_id);
}

async fn ws_video_handler(
    ws: WebSocketUpgrade,
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("pin")
        .or_else(|| q.get("token"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let device_id = q.get("device_id").cloned().unwrap_or_default();
    let device_secret = q
        .get("device_secret")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, DEVICE_COOKIE_NAME));

    let (ok, screen_ok, resolved_id) = {
        let cfg = st.config.lock().unwrap();
        let auth = is_authorized(&cfg, &token, &device_id, &device_secret);
        let perm = cfg.get_device_permissions(&device_id, &device_secret).screen;
        let rid = cfg
            .resolve_approved_device_id(&device_id, &device_secret)
            .unwrap_or_else(|| device_id.clone());
        (auth, perm, rid)
    };
    if !ok || !screen_ok {
        return StatusCode::FORBIDDEN.into_response();
    }

    let format = if q
        .get("format")
        .map(|s| s.eq_ignore_ascii_case("annexb"))
        .unwrap_or(false)
    {
        "annexb".to_string()
    } else {
        "fmp4".to_string()
    };

    let cfg = VideoStreamConfig {
        monitor: q.get("monitor").and_then(|s| s.parse().ok()).unwrap_or(0),
        max_width: q
            .get("max_width")
            .and_then(|s| s.parse().ok())
            .unwrap_or(1280),
        fps: q
            .get("fps")
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(60)
            .clamp(5, 120),
        bitrate_kbps: q
            .get("bitrate_kbps")
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(6000)
            .clamp(1000, 25000),
        format,
    };

    ws.on_upgrade(move |socket| handle_video_ws(socket, st, resolved_id, device_secret, cfg))
}

async fn handle_video_ws(
    socket: WebSocket,
    st: AppState,
    resolved_id: String,
    device_secret: String,
    cfg: VideoStreamConfig,
) {
    let Some(session_fn) = st.video_session.clone() else {
        return;
    };
    let (mut sender, mut receiver) = socket.split();
    let mut kill_rx: watch::Receiver<bool> = st.hub.register_stream(&resolved_id);
    struct ViewerGuard(ConnectionHub);
    impl Drop for ViewerGuard {
        fn drop(&mut self) {
            self.0.dec_screen_viewers();
        }
    }
    st.hub.inc_screen_viewers();
    let _viewer_guard = ViewerGuard(st.hub.clone());

    let (ctl_tx, ctl_rx) = mpsc::channel::<VideoControl>(16);
    let (ev_tx, mut ev_rx) = mpsc::channel::<VideoEvent>(6);
    let is_annexb = cfg.format == "annexb";

    std::thread::spawn(move || {
        session_fn(cfg, ctl_rx, ev_tx);
    });

    loop {
        tokio::select! {
            inbound = receiver.next() => {
                match inbound {
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(val) = serde_json::from_str::<Value>(&text) {
                            let msg_type = val.get("type").and_then(Value::as_str).unwrap_or("");
                            match msg_type {
                                "pause" => { let _ = ctl_tx.try_send(VideoControl::Pause); }
                                "resume" => { let _ = ctl_tx.try_send(VideoControl::Resume); }
                                "keyframe" => { let _ = ctl_tx.try_send(VideoControl::ForceKeyframe); }
                                "config" => {
                                    let _ = ctl_tx.try_send(VideoControl::Config {
                                        monitor: val.get("monitor").and_then(Value::as_u64).map(|v| v as usize),
                                        max_width: val.get("maxWidth").and_then(Value::as_i64).map(|v| {
                                            if v <= 0 { 0 } else { (v as i32).clamp(320, 3840) }
                                        }),
                                        fps: val.get("fps").and_then(Value::as_u64).map(|v| (v as u32).clamp(5, 120)),
                                        bitrate_kbps: val.get("bitrateKbps").and_then(Value::as_u64).map(|v| (v as u32).clamp(1000, 25000)),
                                    });
                                }
                                _ => {}
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        let _ = ctl_tx.try_send(VideoControl::Stop);
                        let _ = sender.send(Message::Close(None)).await;
                        break;
                    }
                    Some(Err(_)) => {
                        let _ = ctl_tx.try_send(VideoControl::Stop);
                        break;
                    }
                    Some(Ok(_)) => {}
                }
            }
            ev_opt = ev_rx.recv() => {
                let Some(ev) = ev_opt else { break; };
                let permitted = st
                    .config
                    .lock()
                    .unwrap()
                    .get_device_permissions(&resolved_id, &device_secret)
                    .screen;
                if !permitted {
                    let _ = ctl_tx.try_send(VideoControl::Stop);
                    let _ = sender.send(Message::Close(None)).await;
                    break;
                }
                match ev {
                    VideoEvent::Init { codec, mime, format, encoder, width, height, init_segment } => {
                        let msg = json!({
                            "type": "video:init",
                            "codec": codec,
                            "mime": mime,
                            "format": format,
                            "encoder": encoder,
                            "width": width,
                            "height": height,
                        });
                        if sender.send(Message::Text(msg.to_string().into())).await.is_err() {
                            break;
                        }
                        if let Some(seg) = init_segment {
                            if sender.send(Message::Binary(seg.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    VideoEvent::Meta { monitors, monitor, cursor } => {
                        let msg = json!({
                            "type": "screen:meta",
                            "monitors": monitors,
                            "monitor": monitor,
                            "cursor": cursor,
                        });
                        if sender.send(Message::Text(msg.to_string().into())).await.is_err() {
                            break;
                        }
                    }
                    VideoEvent::Frame { is_keyframe, data } => {
                        let payload = if is_annexb {
                            let mut buf = Vec::with_capacity(1 + data.len());
                            buf.push(if is_keyframe { 1 } else { 0 });
                            buf.extend_from_slice(&data);
                            buf
                        } else {
                            data
                        };
                        if sender.send(Message::Binary(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    VideoEvent::Error(err) => {
                        let msg = json!({ "type": "video:error", "message": err });
                        let _ = sender.send(Message::Text(msg.to_string().into())).await;
                        break;
                    }
                }
            }
            Ok(_) = kill_rx.changed() => {
                if *kill_rx.borrow() {
                    let _ = ctl_tx.try_send(VideoControl::Stop);
                    let _ = sender.send(Message::Close(None)).await;
                    break;
                }
            }
        }
    }

    let _ = ctl_tx.try_send(VideoControl::Stop);
    st.hub.unregister_stream(&resolved_id);
}

async fn ws_audio_handler(
    ws: WebSocketUpgrade,
    State(st): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let token = q
        .get("pin")
        .or_else(|| q.get("token"))
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, COOKIE_NAME));
    let device_id = q.get("device_id").cloned().unwrap_or_default();
    let device_secret = q
        .get("device_secret")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| read_cookie(&headers, DEVICE_COOKIE_NAME));

    let (ok, audio_ok, resolved_id, mic_enabled) = {
        let cfg = st.config.lock().unwrap();
        let auth = is_authorized(&cfg, &token, &device_id, &device_secret);
        let perm = cfg.get_device_permissions(&device_id, &device_secret).audio;
        let rid = cfg
            .resolve_approved_device_id(&device_id, &device_secret)
            .unwrap_or_else(|| device_id.clone());
        (auth, perm, rid, cfg.mic_stream_enabled)
    };
    if !ok || !audio_ok {
        return StatusCode::FORBIDDEN.into_response();
    }

    let codec = if q
        .get("codec")
        .map(|s| s.eq_ignore_ascii_case("ulaw"))
        .unwrap_or(false)
    {
        "ulaw".to_string()
    } else {
        "s16le".to_string()
    };

    ws.on_upgrade(move |socket| {
        handle_audio_ws(socket, st, resolved_id, device_secret, codec, mic_enabled)
    })
}

async fn handle_audio_ws(
    socket: WebSocket,
    st: AppState,
    resolved_id: String,
    device_secret: String,
    codec: String,
    mic_enabled: bool,
) {
    let Some(factory) = st.audio_factory.clone() else {
        return;
    };
    let (mut sender, mut receiver) = socket.split();
    let mut kill_rx = st.hub.register_stream(&resolved_id);
    let meta = json!({
        "type": "audio:meta",
        "sampleRate": 48000,
        "channels": 2,
        "format": codec,
        "chunkMs": 20,
        "micEnabled": mic_enabled,
    });
    if sender.send(Message::Text(meta.to_string().into())).await.is_err() {
        st.hub.unregister_stream(&resolved_id);
        return;
    }

    let mut rx = factory();
    loop {
        tokio::select! {
            inbound = receiver.next() => {
                match inbound {
                    Some(Ok(Message::Close(_))) | None => {
                        let _ = sender.send(Message::Close(None)).await;
                        break;
                    }
                    Some(Err(_)) => break,
                    Some(Ok(_)) => {}
                }
            }
            chunk_opt = rx.recv() => {
                let Some(chunk) = chunk_opt else { break; };
                let permitted = st
                    .config
                    .lock()
                    .unwrap()
                    .get_device_permissions(&resolved_id, &device_secret)
                    .audio;
                if !permitted {
                    let _ = sender.send(Message::Close(None)).await;
                    break;
                }
                let out = if codec == "ulaw" {
                    st.ulaw_encoder
                        .as_ref()
                        .map(|enc| enc(&chunk))
                        .unwrap_or(chunk)
                } else {
                    chunk
                };
                if !out.is_empty() && sender.send(Message::Binary(out.into())).await.is_err() {
                    break;
                }
            }
            Ok(_) = kill_rx.changed() => {
                if *kill_rx.borrow() {
                    let _ = sender.send(Message::Close(None)).await;
                    break;
                }
            }
        }
    }
    st.hub.unregister_stream(&resolved_id);
}
