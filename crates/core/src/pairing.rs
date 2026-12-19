use image::{GrayImage, Luma};
use qrcode::{Color, QrCode};
use std::io::Cursor;
use std::net::UdpSocket;

pub fn get_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("10.255.255.255:1").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.") && ip != "0.0.0.0" {
                    return ip;
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

pub fn build_pairing_url(ip: &str, port: u16, token: &str) -> String {
    format!("http://{ip}:{port}/?token={token}")
}

pub fn generate_qr_png_bytes(data: &str) -> Vec<u8> {
    let code = match QrCode::new(data.as_bytes()) {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };
    let width = code.width();
    let colors = code.to_colors();
    let quiet = 4usize;
    let total_modules = width + quiet * 2;
    let scale = (280 / total_modules).max(4);
    let img_size = (total_modules * scale) as u32;

    let img = GrayImage::from_fn(img_size, img_size, |px, py| {
        let mx = (px as usize) / scale;
        let my = (py as usize) / scale;
        if mx < quiet || my < quiet || mx >= quiet + width || my >= quiet + width {
            return Luma([255u8]);
        }
        let idx = (my - quiet) * width + (mx - quiet);
        match colors.get(idx).copied().unwrap_or(Color::Light) {
            Color::Dark => Luma([0u8]),
            Color::Light => Luma([255u8]),
        }
    });

    let mut buf = Cursor::new(Vec::new());
    if img.write_to(&mut buf, image::ImageFormat::Png).is_ok() {
        buf.into_inner()
    } else {
        Vec::new()
    }
}
