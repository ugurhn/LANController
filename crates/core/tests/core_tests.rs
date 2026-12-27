use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{Request, StatusCode};
use lancontroller_core::auth::{derive_fallback_device_id, DeviceApprovalManager, PinRateLimiter};
use lancontroller_core::config::{is_valid_pin_format, ServerConfig};
use lancontroller_core::hub::ConnectionHub;
use lancontroller_core::pairing::{build_pairing_url, generate_qr_png_bytes};
use lancontroller_core::server::{build_router, AppState};
use lancontroller_core::tunnel::{
    extract_tunnel_error_line, is_tunnel_registered_line, parse_trycloudflare_url,
    CloudflareTunnelManager,
};
use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tower::ServiceExt;

fn test_state(tmp_dir: &std::path::Path) -> AppState {
    let cfg_path = tmp_dir.join("config.json");
    let mut cfg = ServerConfig::default();
    cfg.device_token = "123456".to_string();
    cfg.extension_secret = "ext-sec".to_string();
    cfg.save(&cfg_path).unwrap();
    let cfg_arc = Arc::new(Mutex::new(cfg));
    AppState {
        approvals: DeviceApprovalManager::new(cfg_arc.clone(), cfg_path.clone()),
        config: cfg_arc,
        config_path: cfg_path,
        hub: ConnectionHub::new(),
        rate_limiter: PinRateLimiter::default(),
        tunnel: CloudflareTunnelManager::new(tmp_dir.to_path_buf(), 8765),
        static_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../static"),
        extension_dist_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../extension/dist"),
        screen_provider: None,
        video_session: None,
        audio_factory: None,
        ulaw_encoder: None,
        loupe_provider: None,
        clipboard_writer: None,
        open_extensions: None,
        diagnostics_provider: Some(Arc::new(|| json!({ "fps": 60 }))),
    }
}

fn with_addr(mut req: Request<Body>, ip: [u8; 4]) -> Request<Body> {
    req.extensions_mut()
        .insert(ConnectInfo(SocketAddr::from((ip, 44444))));
    req
}

#[test]
fn config_persists_six_digit_pin_and_migrates_legacy_token() {
    let tmp = tempfile::tempdir().unwrap();
    let p = tmp.path().join("cfg.json");
    let cfg = ServerConfig::load_or_create(Some(&p));
    assert!(is_valid_pin_format(&cfg.device_token));
    assert!(cfg.show_dashboard_on_startup);
    assert!(!cfg.mic_stream_enabled);

    std::fs::write(&p, r#"{"device_token":"legacy-long-token","extension_secret":"s"}"#).unwrap();
    let migrated = ServerConfig::load_or_create(Some(&p));
    assert!(is_valid_pin_format(&migrated.device_token));
    assert_eq!(migrated.extension_secret, "s");
}

#[test]
fn pairing_qr_and_tunnel_parser_work() {
    let url = build_pairing_url("192.168.1.40", 8765, "654321");
    assert_eq!(url, "http://192.168.1.40:8765/?token=654321");
    let png = generate_qr_png_bytes(&url);
    assert!(png.starts_with(&[0x89, b'P', b'N', b'G']));
    assert_eq!(
        parse_trycloudflare_url("INF https://sample-test-123.trycloudflare.com ready"),
        Some("https://sample-test-123.trycloudflare.com".to_string())
    );
    assert_eq!(parse_trycloudflare_url("no tunnel yet"), None);
    assert!(is_tunnel_registered_line("2026-12-27T10:10:17Z INF Registered tunnel connection connIndex=0"));
    assert!(!is_tunnel_registered_line("Requesting new quick Tunnel"));
    assert!(extract_tunnel_error_line("2026-12-27T10:10:17Z ERR failed to dial edge").is_some());
    assert!(extract_tunnel_error_line("2026-12-27T10:10:17Z INF all good").is_none());
}

#[test]
fn rate_limiter_and_approval_dedup_work() {
    let lim = PinRateLimiter::new(5, Duration::from_secs(60), Duration::from_secs(300));
    for _ in 0..4 {
        assert_eq!(lim.record_failure("lan:1.2.3.4"), 0);
    }
    assert!(lim.record_failure("lan:1.2.3.4") > 0);
    assert!(lim.is_limited("lan:1.2.3.4") > 0);
    lim.reset("lan:1.2.3.4");
    assert_eq!(lim.is_limited("lan:1.2.3.4"), 0);

    let tmp = tempfile::tempdir().unwrap();
    let st = test_state(tmp.path());
    let id = derive_fallback_device_id("192.168.1.10", "Mozilla/5.0");
    assert!(id.starts_with("ua-"));
    let r1 = st.approvals.create_or_get_request(&id, "Android", "lan", "192.168.1.10");
    let r2 = st.approvals.create_or_get_request(&id, "Android", "lan", "192.168.1.10");
    assert_eq!(r1.request_id, r2.request_id);
    let approved = st.approvals.approve(&r1.request_id).unwrap();
    assert_eq!(approved.status, "approved");
    assert!(!approved.device_secret.is_empty());
}

#[tokio::test]
async fn http_routes_enforce_loopback_and_auth() {
    let tmp = tempfile::tempdir().unwrap();
    let st = test_state(tmp.path());
    let app = build_router(st);

    let req = with_addr(
        Request::builder().uri("/api/health").body(Body::empty()).unwrap(),
        [192, 168, 1, 50],
    );
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Loopback admin endpoint blocked for LAN IP and proxied tunnel header
    let req_lan = with_addr(
        Request::builder().uri("/api/pair").body(Body::empty()).unwrap(),
        [192, 168, 1, 50],
    );
    assert_eq!(app.clone().oneshot(req_lan).await.unwrap().status(), StatusCode::FORBIDDEN);

    let req_proxy = with_addr(
        Request::builder()
            .uri("/api/audio/mic-toggle")
            .method("POST")
            .header("cf-connecting-ip", "203.0.113.5")
            .body(Body::empty())
            .unwrap(),
        [127, 0, 0, 1],
    );
    assert_eq!(app.clone().oneshot(req_proxy).await.unwrap().status(), StatusCode::FORBIDDEN);

    // Localhost mic toggle works cleanly
    let req_ok = with_addr(
        Request::builder()
            .uri("/api/audio/mic-toggle")
            .method("POST")
            .body(Body::empty())
            .unwrap(),
        [127, 0, 0, 1],
    );
    let resp_ok = app.clone().oneshot(req_ok).await.unwrap();
    assert_eq!(resp_ok.status(), StatusCode::OK);
    let body_bytes = axum::body::to_bytes(resp_ok.into_body(), 4096).await.unwrap();
    let json_val: Value = serde_json::from_slice(&body_bytes).unwrap();
    assert_eq!(json_val["micEnabled"], true);

    // Auth check accepts both `token` and `pin` (used by PWA) and rejects wrong PIN
    let req_auth_ok = with_addr(
        Request::builder()
            .uri("/api/auth/check?token=123456")
            .body(Body::empty())
            .unwrap(),
        [192, 168, 1, 50],
    );
    assert_eq!(app.clone().oneshot(req_auth_ok).await.unwrap().status(), StatusCode::OK);

    let req_auth_pin_ok = with_addr(
        Request::builder()
            .uri("/api/auth/check?pin=123456")
            .body(Body::empty())
            .unwrap(),
        [192, 168, 1, 50],
    );
    assert_eq!(app.clone().oneshot(req_auth_pin_ok).await.unwrap().status(), StatusCode::OK);

    // Index injects manifest token and sets auth cookie for mobile Add to Home Screen
    let req_index = with_addr(
        Request::builder()
            .uri("/?token=123456")
            .body(Body::empty())
            .unwrap(),
        [192, 168, 1, 50],
    );
    let resp_index = app.clone().oneshot(req_index).await.unwrap();
    assert_eq!(resp_index.status(), StatusCode::OK);
    assert!(resp_index.headers().contains_key(axum::http::header::SET_COOKIE));
    let index_html = String::from_utf8(
        axum::body::to_bytes(resp_index.into_body(), 65536).await.unwrap().to_vec(),
    )
    .unwrap();
    assert!(index_html.contains("/manifest.webmanifest?token=123456"));

    let req_auth_bad = with_addr(
        Request::builder()
            .uri("/api/auth/check?pin=000000")
            .body(Body::empty())
            .unwrap(),
        [192, 168, 1, 50],
    );
    assert_eq!(
        app.clone().oneshot(req_auth_bad).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
}
