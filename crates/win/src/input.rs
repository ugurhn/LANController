use lancontroller_core::protocol::WindowInfo;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::thread;
use std::time::Duration;
use windows::core::{BOOL, PWSTR};
use windows::Win32::Foundation::{CloseHandle, GlobalFree, HGLOBAL, HWND, LPARAM, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Power::SetSuspendState;
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN,
    MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetCursorPos, GetForegroundWindow, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SendMessageW, SetCursorPos,
    SetForegroundWindow, ShowWindow, HWND_BROADCAST, SC_MONITORPOWER, SW_RESTORE, WM_SYSCOMMAND,
};

const CF_UNICODETEXT: u32 = 13;

const NOISE_TITLES: &[&str] = &[
    "Program Manager",
    "NVIDIA GeForce Overlay",
    "NVIDIA GeForce Overlay DT",
    "Windows Giriş Deneyimi",
    "Windows Input Experience",
    "Microsoft Text Input Application",
];

pub fn is_noise_window_title(title: &str) -> bool {
    let trimmed = title.trim();
    trimmed.is_empty() || NOISE_TITLES.contains(&trimmed)
}

pub fn lookup_vk(key: &str) -> Option<u16> {
    let vk = match key.to_ascii_lowercase().as_str() {
        "backspace" => 0x08,
        "tab" => 0x09,
        "enter" => 0x0D,
        "shift" => 0x10,
        "ctrl" => 0x11,
        "alt" => 0x12,
        "escape" | "esc" => 0x1B,
        "space" => 0x20,
        "page_up" => 0x21,
        "page_down" => 0x22,
        "end" => 0x23,
        "home" => 0x24,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        "delete" => 0x2E,
        "a" => 0x41,
        "c" => 0x43,
        "d" => 0x44,
        "e" => 0x45,
        "f" => 0x46,
        "v" => 0x56,
        "w" => 0x57,
        "x" => 0x58,
        "z" => 0x5A,
        "win" => 0x5B,
        "f4" => 0x73,
        "f5" => 0x74,
        "f11" => 0x7A,
        "volume_mute" => 0xAD,
        "volume_down" => 0xAE,
        "volume_up" => 0xAF,
        "media_next" => 0xB0,
        "media_prev" => 0xB1,
        "media_play_pause" => 0xB3,
        _ => return None,
    };
    Some(vk)
}

fn mouse_input(dx: i32, dy: i32, mouse_data: u32, flags: windows::Win32::UI::Input::KeyboardAndMouse::MOUSE_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy,
                mouseData: mouse_data,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn key_input(vk: u16, scan: u16, flags: windows::Win32::UI::Input::KeyboardAndMouse::KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

pub fn build_unicode_inputs(text: &str) -> Vec<INPUT> {
    let mut out = Vec::with_capacity(text.len() * 2);
    for ch in text.chars() {
        let mut buf = [0u16; 2];
        for unit in ch.encode_utf16(&mut buf) {
            out.push(key_input(0, *unit, KEYEVENTF_UNICODE));
            out.push(key_input(0, *unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
        }
    }
    out
}

fn send_inputs(inputs: &[INPUT]) {
    if inputs.is_empty() {
        return;
    }
    unsafe {
        let _ = SendInput(inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

pub fn move_mouse(dx: i32, dy: i32) {
    if dx == 0 && dy == 0 {
        return;
    }
    send_inputs(&[mouse_input(dx, dy, 0, MOUSEEVENTF_MOVE)]);
}

pub fn move_abs(x: i32, y: i32) {
    unsafe {
        let _ = SetCursorPos(x, y);
    }
}

pub fn get_cursor_pos() -> (i32, i32) {
    let mut pt = POINT::default();
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            return (pt.x, pt.y);
        }
    }
    (0, 0)
}

pub fn mouse_down(button: &str) {
    let flag = match button {
        "right" => MOUSEEVENTF_RIGHTDOWN,
        "middle" => MOUSEEVENTF_MIDDLEDOWN,
        _ => MOUSEEVENTF_LEFTDOWN,
    };
    send_inputs(&[mouse_input(0, 0, 0, flag)]);
}

pub fn mouse_up(button: &str) {
    let flag = match button {
        "right" => MOUSEEVENTF_RIGHTUP,
        "middle" => MOUSEEVENTF_MIDDLEUP,
        _ => MOUSEEVENTF_LEFTUP,
    };
    send_inputs(&[mouse_input(0, 0, 0, flag)]);
}

pub fn click(button: &str, double: bool) {
    let count = if double { 2 } else { 1 };
    for _ in 0..count {
        mouse_down(button);
        mouse_up(button);
    }
}

pub fn click_at(x: i32, y: i32, button: &str, double: bool) {
    move_abs(x, y);
    click(button, double);
}

pub fn scroll(dx: i32, dy: i32) {
    let mut batch = Vec::new();
    if dy != 0 {
        batch.push(mouse_input(0, 0, dy as u32, MOUSEEVENTF_WHEEL));
    }
    if dx != 0 {
        batch.push(mouse_input(0, 0, dx as u32, MOUSEEVENTF_HWHEEL));
    }
    send_inputs(&batch);
}

pub fn type_text(text: &str) {
    let inputs = build_unicode_inputs(text);
    for chunk in inputs.chunks(64) {
        send_inputs(chunk);
    }
}

pub fn press_hotkey(keys: &[String]) {
    let vks: Vec<u16> = keys.iter().filter_map(|k| lookup_vk(k)).collect();
    if vks.is_empty() {
        return;
    }
    let mut batch = Vec::with_capacity(vks.len() * 2);
    for &vk in &vks {
        batch.push(key_input(vk, 0, Default::default()));
    }
    for &vk in vks.iter().rev() {
        batch.push(key_input(vk, 0, KEYEVENTF_KEYUP));
    }
    send_inputs(&batch);
}

pub fn get_clipboard_text() -> String {
    unsafe {
        if OpenClipboard(None).is_err() {
            return String::new();
        }
        let mut text = String::new();
        if let Ok(handle) = GetClipboardData(CF_UNICODETEXT) {
            let ptr = GlobalLock(HGLOBAL(handle.0)) as *const u16;
            if !ptr.is_null() {
                let mut len = 0usize;
                while *ptr.add(len) != 0 {
                    len += 1;
                }
                let slice = std::slice::from_raw_parts(ptr, len);
                text = String::from_utf16_lossy(slice);
                let _ = GlobalUnlock(HGLOBAL(handle.0));
            }
        }
        let _ = CloseClipboard();
        text
    }
}

pub fn set_clipboard_text(text: &str) -> bool {
    let wide: Vec<u16> = OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect();
    let byte_len = wide.len() * 2;
    unsafe {
        let mut opened = false;
        for _ in 0..8 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        if !opened {
            return false;
        }
        let _ = EmptyClipboard();
        let hmem = match GlobalAlloc(GMEM_MOVEABLE, byte_len) {
            Ok(h) => h,
            Err(_) => {
                let _ = CloseClipboard();
                return false;
            }
        };
        let ptr = GlobalLock(hmem) as *mut u16;
        if ptr.is_null() {
            let _ = GlobalFree(Some(hmem));
            let _ = CloseClipboard();
            return false;
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
        let _ = GlobalUnlock(hmem);
        let ok = SetClipboardData(CF_UNICODETEXT, Some(windows::Win32::Foundation::HANDLE(hmem.0))).is_ok();
        if !ok {
            let _ = GlobalFree(Some(hmem));
        }
        let _ = CloseClipboard();
        ok
    }
}

pub fn focus_window(hwnd_val: isize) -> bool {
    let hwnd = HWND(hwnd_val as *mut core::ffi::c_void);
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        SetForegroundWindow(hwnd).as_bool()
    }
}

pub fn list_windows() -> Vec<WindowInfo> {
    struct Ctx {
        fg: isize,
        out: Vec<WindowInfo>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return BOOL(1);
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let got = GetWindowTextW(hwnd, &mut buf);
        if got <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&buf[..got as usize]);
        if is_noise_window_title(&title) {
            return BOOL(1);
        }

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let process = if pid > 0 {
            get_process_basename(pid)
        } else {
            String::new()
        };

        ctx.out.push(WindowInfo {
            hwnd: hwnd.0 as isize,
            title,
            active: hwnd.0 as isize == ctx.fg,
            process,
        });
        BOOL(1)
    }

    let fg = unsafe { GetForegroundWindow().0 as isize };
    let mut ctx = Ctx { fg, out: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.out
}

fn get_process_basename(pid: u32) -> String {
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = vec![0u16; 260];
        let mut size = buf.len() as u32;
        let name = if QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut size).is_ok() {
            let full = String::from_utf16_lossy(&buf[..size as usize]);
            full.rsplit('\\')
                .next()
                .unwrap_or(&full)
                .trim_end_matches(".exe")
                .trim_end_matches(".EXE")
                .to_string()
        } else {
            String::new()
        };
        let _ = CloseHandle(handle);
        name
    }
}

pub fn focus_opera() -> bool {
    for w in list_windows() {
        if w.process.to_ascii_lowercase().contains("opera") {
            return focus_window(w.hwnd);
        }
    }
    false
}

pub fn open_opera_extensions() -> bool {
    if !focus_opera() {
        return false;
    }
    thread::sleep(Duration::from_millis(120));
    press_hotkey(&["ctrl".to_string(), "shift".to_string(), "e".to_string()]);
    true
}

pub fn paste_prompt(text: &str, hwnd: Option<isize>, submit: bool) {
    if let Some(h) = hwnd {
        focus_window(h);
        thread::sleep(Duration::from_millis(120));
    }
    if set_clipboard_text(text) {
        thread::sleep(Duration::from_millis(40));
        press_hotkey(&["ctrl".to_string(), "v".to_string()]);
    } else {
        type_text(text);
    }
    if submit {
        thread::sleep(Duration::from_millis(80));
        press_hotkey(&["enter".to_string()]);
    }
}

pub fn teleport_cursor_next_monitor() {
    unsafe extern "system" fn mon_proc(hmon: HMONITOR, _hdc: HDC, _rect: *mut RECT, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam.0 as *mut Vec<RECT>);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(hmon, &mut info).as_bool() {
            out.push(info.rcMonitor);
        }
        BOOL(1)
    }

    let mut rects: Vec<RECT> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(mon_proc), LPARAM(&mut rects as *mut _ as isize));
    }
    if rects.is_empty() {
        return;
    }
    let (cx, cy) = get_cursor_pos();
    let cur_idx = rects
        .iter()
        .position(|r| cx >= r.left && cx < r.right && cy >= r.top && cy < r.bottom)
        .unwrap_or(0);
    let next = rects[(cur_idx + 1) % rects.len()];
    move_abs((next.left + next.right) / 2, (next.top + next.bottom) / 2);
}

pub fn power_action(action: &str) {
    unsafe {
        match action {
            "lock" => {
                let _ = LockWorkStation();
            }
            "sleep" => {
                let _ = SetSuspendState(false, false, false);
            }
            _ => {
                let _ = SendMessageW(HWND_BROADCAST, WM_SYSCOMMAND, Some(WPARAM(SC_MONITORPOWER as usize)), Some(LPARAM(2)));
            }
        }
    }
}
