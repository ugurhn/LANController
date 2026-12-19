use crate::diagnostics::TelemetryStore;
use jpeg_encoder::{ColorType, Encoder};
use lancontroller_core::server::ScreenFrame;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::{Interface, BOOL};
use windows::Win32::Foundation::{LPARAM, POINT, RECT};
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_CPU_ACCESS_READ,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC,
    D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Dxgi::{
    IDXGIAdapter, IDXGIDevice, IDXGIOutput1, IDXGIOutputDuplication, DXGI_ERROR_WAIT_TIMEOUT,
    DXGI_OUTDUPL_FRAME_INFO,
};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, EnumDisplayMonitors,
    GetDC, GetDIBits, GetMonitorInfoW, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HDC, HMONITOR, MONITORINFO, SRCCOPY,
};
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

#[derive(Debug, Clone, Copy)]
pub struct MonitorRect {
    pub index: usize,
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

pub fn enumerate_monitors() -> Vec<MonitorRect> {
    unsafe extern "system" fn cb(hmon: HMONITOR, _hdc: HDC, _r: *mut RECT, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam.0 as *mut Vec<MonitorRect>);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(hmon, &mut info).as_bool() {
            let rc = info.rcMonitor;
            out.push(MonitorRect {
                index: out.len(),
                left: rc.left,
                top: rc.top,
                width: (rc.right - rc.left).max(1),
                height: (rc.bottom - rc.top).max(1),
            });
        }
        BOOL(1)
    }

    let mut out = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(cb), LPARAM(&mut out as *mut _ as isize));
    }
    out
}

fn get_cursor_xy() -> (i32, i32) {
    let mut pt = POINT::default();
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            return (pt.x, pt.y);
        }
    }
    (0, 0)
}

pub fn fast_hash_bgra(data: &[u8]) -> u64 {
    // Full-buffer 64-bit word FNV-1a so single-pixel updates are never missed
    let mut h: u64 = 0xcbf29ce484222325;
    let chunks = data.chunks_exact(8);
    let rem = chunks.remainder();
    for chunk in chunks {
        let word = u64::from_ne_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]);
        h ^= word;
        h = h.wrapping_mul(0x100000001b3);
    }
    for &b in rem {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

pub fn resize_bgra_nearest_bilinear(
    src: &[u8],
    src_w: usize,
    src_h: usize,
    dst_w: usize,
    dst_h: usize,
) -> Vec<u8> {
    let mut dst = vec![0u8; dst_w * dst_h * 4];
    let x_ratio = (src_w as f32) / (dst_w.max(1) as f32);
    let y_ratio = (src_h as f32) / (dst_h.max(1) as f32);
    for dy in 0..dst_h {
        let sy = ((dy as f32) * y_ratio) as usize;
        let sy_clamped = sy.min(src_h.saturating_sub(1));
        let row_src = sy_clamped * src_w * 4;
        let row_dst = dy * dst_w * 4;
        for dx in 0..dst_w {
            let sx = (((dx as f32) * x_ratio) as usize).min(src_w.saturating_sub(1));
            let s_idx = row_src + sx * 4;
            let d_idx = row_dst + dx * 4;
            dst[d_idx..d_idx + 4].copy_from_slice(&src[s_idx..s_idx + 4]);
        }
    }
    dst
}

pub fn encode_bgra_to_jpeg(
    bgra: &[u8],
    width: u32,
    height: u32,
    max_width: i32,
    quality: i32,
) -> Result<(Vec<u8>, u32, u32), String> {
    let q = quality.clamp(20, 95) as u8;
    let w = width as usize;
    let h = height as usize;
    let (target_buf, out_w, out_h) = if max_width > 0 && w > max_width as usize {
        let nw = max_width as usize;
        let nh = ((h as f64 * (nw as f64 / w as f64)).round() as usize).max(1);
        (resize_bgra_nearest_bilinear(bgra, w, h, nw, nh), nw as u32, nh as u32)
    } else {
        (Vec::new(), width, height)
    };
    let slice = if target_buf.is_empty() { bgra } else { &target_buf };
    let mut out = Vec::with_capacity((out_w * out_h / 6) as usize);
    let encoder = Encoder::new(&mut out, q);
    encoder
        .encode(slice, out_w as u16, out_h as u16, ColorType::Bgra)
        .map_err(|e| e.to_string())?;
    Ok((out, out_w, out_h))
}

struct DxgiSession {
    _device: ID3D11Device,
    context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    staging: Option<ID3D11Texture2D>,
    width: u32,
    height: u32,
}

enum DxgiGrabResult {
    Frame(Vec<u8>, u32, u32),
    Unchanged,
    Unavailable,
}

impl DxgiSession {
    fn create(output_idx: usize) -> Option<Self> {
        unsafe {
            let mut device: Option<ID3D11Device> = None;
            let mut context: Option<ID3D11DeviceContext> = None;
            let levels = [D3D_FEATURE_LEVEL_11_0];
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                windows::Win32::Foundation::HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&levels),
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .ok()?;
            let device = device?;
            let context = context?;
            let dxgi_dev: IDXGIDevice = device.cast().ok()?;
            let adapter: IDXGIAdapter = dxgi_dev.GetAdapter().ok()?;
            let output = adapter.EnumOutputs(output_idx as u32).ok()?;
            let output1: IDXGIOutput1 = output.cast().ok()?;
            let duplication = output1.DuplicateOutput(&device).ok()?;
            Some(Self {
                _device: device,
                context,
                duplication,
                staging: None,
                width: 0,
                height: 0,
            })
        }
    }

    fn grab(&mut self) -> DxgiGrabResult {
        unsafe {
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource = None;
            let hr = self.duplication.AcquireNextFrame(8, &mut info, &mut resource);
            if let Err(err) = hr {
                if err.code() == DXGI_ERROR_WAIT_TIMEOUT {
                    return DxgiGrabResult::Unchanged;
                }
                return DxgiGrabResult::Unavailable;
            }
            if info.LastPresentTime == 0 {
                let _ = self.duplication.ReleaseFrame();
                return DxgiGrabResult::Unchanged;
            }
            let Some(res) = resource else {
                let _ = self.duplication.ReleaseFrame();
                return DxgiGrabResult::Unchanged;
            };
            let tex: Result<ID3D11Texture2D, _> = res.cast();
            let Ok(tex) = tex else {
                let _ = self.duplication.ReleaseFrame();
                return DxgiGrabResult::Unavailable;
            };
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);

            if self.staging.is_none() || self.width != desc.Width || self.height != desc.Height {
                let staging_desc = D3D11_TEXTURE2D_DESC {
                    Width: desc.Width,
                    Height: desc.Height,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: desc.SampleDesc,
                    Usage: D3D11_USAGE_STAGING,
                    BindFlags: 0,
                    CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                    MiscFlags: 0,
                };
                let mut staging = None;
                if self._device.CreateTexture2D(&staging_desc, None, Some(&mut staging)).is_err() {
                    let _ = self.duplication.ReleaseFrame();
                    return DxgiGrabResult::Unavailable;
                }
                self.staging = staging;
                self.width = desc.Width;
                self.height = desc.Height;
            }

            let Some(staging) = self.staging.as_ref() else {
                let _ = self.duplication.ReleaseFrame();
                return DxgiGrabResult::Unavailable;
            };
            self.context.CopyResource(staging, &tex);
            let mut mapped = Default::default();
            if self.context.Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).is_err() {
                let _ = self.duplication.ReleaseFrame();
                return DxgiGrabResult::Unavailable;
            }

            let w = desc.Width as usize;
            let h = desc.Height as usize;
            let row_bytes = w * 4;
            let pitch = mapped.RowPitch as usize;
            let src_ptr = mapped.pData as *const u8;
            let mut out = vec![0u8; row_bytes * h];
            for y in 0..h {
                std::ptr::copy_nonoverlapping(
                    src_ptr.add(y * pitch),
                    out.as_mut_ptr().add(y * row_bytes),
                    row_bytes,
                );
            }
            self.context.Unmap(staging, 0);
            let _ = self.duplication.ReleaseFrame();
            DxgiGrabResult::Frame(out, desc.Width, desc.Height)
        }
    }
}

pub fn capture_gdi_rect(left: i32, top: i32, width: i32, height: i32) -> Option<Vec<u8>> {
    if width <= 0 || height <= 0 {
        return None;
    }
    unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return None;
        }
        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        let bmp = CreateCompatibleBitmap(screen_dc, width, height);
        let old = SelectObject(mem_dc, bmp.into());
        let ok = BitBlt(mem_dc, 0, 0, width, height, Some(screen_dc), left, top, SRCCOPY).is_ok();
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        if ok {
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height, // top-down
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            GetDIBits(
                mem_dc,
                bmp,
                0,
                height as u32,
                Some(pixels.as_mut_ptr() as _),
                &mut bmi,
                DIB_RGB_COLORS,
            );
        }
        SelectObject(mem_dc, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem_dc);
        ReleaseDC(None, screen_dc);
        if ok { Some(pixels) } else { None }
    }
}

pub fn capture_cursor_loupe(size: i32) -> Option<Vec<u8>> {
    let (cx, cy) = get_cursor_xy();
    let half = size / 2;
    let mut bgra = capture_gdi_rect(cx - half, cy - half, size, size)?;
    // Draw subtle red crosshair in center
    let mid = half as usize;
    let w = size as usize;
    for d in -8isize..=8isize {
        let px = (mid as isize + d).clamp(0, (size - 1) as isize) as usize;
        let py = (mid as isize + d).clamp(0, (size - 1) as isize) as usize;
        let idx_h = (mid * w + px) * 4;
        bgra[idx_h] = 72;
        bgra[idx_h + 1] = 29;
        bgra[idx_h + 2] = 225;
        let idx_v = (py * w + mid) * 4;
        bgra[idx_v] = 72;
        bgra[idx_v + 1] = 29;
        bgra[idx_v + 2] = 225;
    }
    encode_bgra_to_jpeg(&bgra, size as u32, size as u32, 0, 82)
        .ok()
        .map(|(j, _, _)| j)
}

struct CaptureCache {
    dxgi: Option<DxgiSession>,
    dxgi_mon: usize,
    dxgi_cooldown_until: Option<Instant>,
    last_hash: u64,
    last_cfg_gen: u64,
    has_frame: bool,
}

pub struct RawFrameMeta {
    pub monitors: serde_json::Value,
    pub monitor: serde_json::Value,
    pub cursor: serde_json::Value,
}

pub enum RawGrabResult {
    Frame {
        bgra: Vec<u8>,
        width: u32,
        height: u32,
        backend: &'static str,
        meta: RawFrameMeta,
    },
    Unchanged {
        backend: &'static str,
        meta: RawFrameMeta,
    },
}

pub struct ScreenCapturer {
    telemetry: TelemetryStore,
    inner: Mutex<HashMap<usize, CaptureCache>>,
}

impl ScreenCapturer {
    pub fn new(telemetry: TelemetryStore) -> Self {
        Self {
            telemetry,
            inner: Mutex::new(HashMap::new()),
        }
    }

    pub fn grab_raw_bgra(&self, monitor_idx: usize, skip_if_unchanged: bool) -> Option<RawGrabResult> {
        let monitors = enumerate_monitors();
        if monitors.is_empty() {
            return None;
        }
        let safe_idx = monitor_idx.min(monitors.len() - 1);
        let cur = monitors[safe_idx];
        let (cx, cy) = get_cursor_xy();
        let inside = cx >= cur.left
            && cx < cur.left + cur.width
            && cy >= cur.top
            && cy < cur.top + cur.height;
        let norm_x = ((cx - cur.left) as f64 / (cur.width as f64)).clamp(0.0, 1.0);
        let norm_y = ((cy - cur.top) as f64 / (cur.height as f64)).clamp(0.0, 1.0);
        let meta = RawFrameMeta {
            monitors: json!(monitors
                .iter()
                .map(|m| json!({
                    "index": m.index,
                    "left": m.left,
                    "top": m.top,
                    "width": m.width,
                    "height": m.height,
                }))
                .collect::<Vec<_>>()),
            monitor: json!({
                "index": cur.index,
                "left": cur.left,
                "top": cur.top,
                "width": cur.width,
                "height": cur.height,
            }),
            cursor: json!({
                "x": (norm_x * 10000.0).round() / 10000.0,
                "y": (norm_y * 10000.0).round() / 10000.0,
                "inside": inside,
            }),
        };

        let mut map = self.inner.lock().unwrap();
        let cache = map.entry(safe_idx).or_insert_with(|| CaptureCache {
            dxgi: None,
            dxgi_mon: safe_idx,
            dxgi_cooldown_until: None,
            last_hash: 0,
            last_cfg_gen: 0,
            has_frame: false,
        });

        let eff_skip = skip_if_unchanged && cache.has_frame;
        let cooldown_active = cache
            .dxgi_cooldown_until
            .map(|t| Instant::now() < t)
            .unwrap_or(false);

        let mut backend: &'static str = "GDI";
        let frame_data: Option<(Vec<u8>, u32, u32)> = if !cooldown_active {
            if cache.dxgi.is_none() || cache.dxgi_mon != safe_idx {
                cache.dxgi = DxgiSession::create(safe_idx);
                cache.dxgi_mon = safe_idx;
            }
            if let Some(session) = cache.dxgi.as_mut() {
                match session.grab() {
                    DxgiGrabResult::Frame(buf, w, h) => {
                        backend = "DXGI";
                        Some((buf, w, h))
                    }
                    DxgiGrabResult::Unchanged if eff_skip => {
                        self.telemetry.record_screen_skipped("DXGI");
                        return Some(RawGrabResult::Unchanged {
                            backend: "DXGI",
                            meta,
                        });
                    }
                    DxgiGrabResult::Unchanged => None,
                    DxgiGrabResult::Unavailable => {
                        cache.dxgi = None;
                        cache.dxgi_cooldown_until = Some(Instant::now() + Duration::from_millis(400));
                        None
                    }
                }
            } else {
                cache.dxgi_cooldown_until = Some(Instant::now() + Duration::from_millis(400));
                None
            }
        } else {
            None
        };

        let (bgra, w, h) = match frame_data {
            Some(d) => d,
            None => {
                backend = "GDI";
                let buf = capture_gdi_rect(cur.left, cur.top, cur.width, cur.height)?;
                (buf, cur.width as u32, cur.height as u32)
            }
        };

        let hash = fast_hash_bgra(&bgra);
        if eff_skip && hash == cache.last_hash {
            self.telemetry.record_screen_skipped(backend);
            return Some(RawGrabResult::Unchanged { backend, meta });
        }
        cache.last_hash = hash;
        cache.has_frame = true;

        Some(RawGrabResult::Frame {
            bgra,
            width: w,
            height: h,
            backend,
            meta,
        })
    }

    pub fn capture(
        &self,
        monitor_idx: usize,
        max_width: i32,
        quality: i32,
        skip_if_unchanged: bool,
        cfg_gen: u64,
    ) -> Option<ScreenFrame> {
        let monitors = enumerate_monitors();
        if monitors.is_empty() {
            return None;
        }
        let safe_idx = monitor_idx.min(monitors.len() - 1);
        let cur = monitors[safe_idx];
        let (cx, cy) = get_cursor_xy();
        let inside = cx >= cur.left
            && cx < cur.left + cur.width
            && cy >= cur.top
            && cy < cur.top + cur.height;
        let norm_x = ((cx - cur.left) as f64 / (cur.width as f64)).clamp(0.0, 1.0);
        let norm_y = ((cy - cur.top) as f64 / (cur.height as f64)).clamp(0.0, 1.0);
        let monitors_json = json!(monitors
            .iter()
            .map(|m| json!({
                "index": m.index,
                "left": m.left,
                "top": m.top,
                "width": m.width,
                "height": m.height,
            }))
            .collect::<Vec<_>>());
        let cur_json = json!({
            "index": cur.index,
            "left": cur.left,
            "top": cur.top,
            "width": cur.width,
            "height": cur.height,
        });
        let cursor_json = json!({
            "x": (norm_x * 10000.0).round() / 10000.0,
            "y": (norm_y * 10000.0).round() / 10000.0,
            "inside": inside,
        });

        let mut map = self.inner.lock().unwrap();
        let cache = map.entry(safe_idx).or_insert_with(|| CaptureCache {
            dxgi: None,
            dxgi_mon: safe_idx,
            dxgi_cooldown_until: None,
            last_hash: 0,
            last_cfg_gen: 0,
            has_frame: false,
        });

        let eff_skip = skip_if_unchanged && cache.has_frame && cache.last_cfg_gen == cfg_gen;

        let cooldown_active = cache
            .dxgi_cooldown_until
            .map(|t| Instant::now() < t)
            .unwrap_or(false);

        let mut backend = "GDI";
        let frame_data: Option<(Vec<u8>, u32, u32)> = if !cooldown_active {
            if cache.dxgi.is_none() || cache.dxgi_mon != safe_idx {
                cache.dxgi = DxgiSession::create(safe_idx);
                cache.dxgi_mon = safe_idx;
            }
            if let Some(session) = cache.dxgi.as_mut() {
                match session.grab() {
                    DxgiGrabResult::Frame(buf, w, h) => {
                        backend = "DXGI";
                        Some((buf, w, h))
                    }
                    DxgiGrabResult::Unchanged if eff_skip => {
                        self.telemetry.record_screen_skipped("DXGI");
                        return Some(ScreenFrame {
                            monitors: monitors_json,
                            monitor: cur_json,
                            cursor: cursor_json,
                            jpeg: None,
                            unchanged: true,
                        });
                    }
                    DxgiGrabResult::Unchanged => None,
                    DxgiGrabResult::Unavailable => {
                        cache.dxgi = None;
                        cache.dxgi_cooldown_until = Some(Instant::now() + Duration::from_millis(400));
                        None
                    }
                }
            } else {
                cache.dxgi_cooldown_until = Some(Instant::now() + Duration::from_millis(400));
                None
            }
        } else {
            None
        };

        let (bgra, w, h) = match frame_data {
            Some(d) => d,
            None => {
                backend = "GDI";
                let buf = capture_gdi_rect(cur.left, cur.top, cur.width, cur.height)?;
                (buf, cur.width as u32, cur.height as u32)
            }
        };

        let hash = fast_hash_bgra(&bgra);
        if eff_skip && hash == cache.last_hash {
            self.telemetry.record_screen_skipped(backend);
            return Some(ScreenFrame {
                monitors: monitors_json,
                monitor: cur_json,
                cursor: cursor_json,
                jpeg: None,
                unchanged: true,
            });
        }

        let t_enc = Instant::now();
        let (jpeg, out_w, out_h) = encode_bgra_to_jpeg(&bgra, w, h, max_width, quality).ok()?;
        let enc_ms = t_enc.elapsed().as_secs_f32() * 1000.0;
        cache.last_hash = hash;
        cache.last_cfg_gen = cfg_gen;
        cache.has_frame = true;
        self.telemetry
            .record_screen_frame(backend, jpeg.len(), enc_ms, out_w, out_h);

        Some(ScreenFrame {
            monitors: monitors_json,
            monitor: cur_json,
            cursor: cursor_json,
            jpeg: Some(jpeg),
            unchanged: false,
        })
    }
}
