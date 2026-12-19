use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub const CLOUDFLARED_WIN_URL: &str =
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";

pub fn parse_trycloudflare_url(text: &str) -> Option<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com").unwrap());
    re.find(text).map(|m| m.as_str().to_string())
}

pub fn find_cloudflared_binary(base_dir: &Path) -> Option<PathBuf> {
    let local = base_dir.join("bin").join("cloudflared.exe");
    if local.is_file() {
        return Some(local);
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let cand = dir.join("cloudflared.exe");
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

pub fn download_cloudflared_binary(target_path: &Path) -> Result<PathBuf, String> {
    if let Some(parent) = target_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = target_path.with_extension("tmp");
    let mut resp = ureq::get(CLOUDFLARED_WIN_URL)
        .call()
        .map_err(|e| e.to_string())?;
    let mut reader = resp.body_mut().as_reader();
    let mut file = File::create(&tmp).map_err(|e| e.to_string())?;
    std::io::copy(&mut reader, &mut file).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(&tmp, target_path).map_err(|e| e.to_string())?;
    Ok(target_path.to_path_buf())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelSnapshot {
    pub status: String,
    pub public_url: Option<String>,
    pub error: Option<String>,
}

struct TunnelInner {
    status: String,
    public_url: Option<String>,
    error: Option<String>,
    child: Option<Child>,
}

#[derive(Clone)]
pub struct CloudflareTunnelManager {
    base_dir: PathBuf,
    local_port: u16,
    stop_flag: Arc<AtomicBool>,
    inner: Arc<Mutex<TunnelInner>>,
}

impl CloudflareTunnelManager {
    pub fn new(base_dir: PathBuf, local_port: u16) -> Self {
        Self {
            base_dir,
            local_port,
            stop_flag: Arc::new(AtomicBool::new(false)),
            inner: Arc::new(Mutex::new(TunnelInner {
                status: "stopped".to_string(),
                public_url: None,
                error: None,
                child: None,
            })),
        }
    }

    pub fn snapshot(&self) -> TunnelSnapshot {
        let st = self.inner.lock().unwrap();
        TunnelSnapshot {
            status: st.status.clone(),
            public_url: st.public_url.clone(),
            error: st.error.clone(),
        }
    }

    pub fn start(&self, auto_download: bool) {
        {
            let mut st = self.inner.lock().unwrap();
            if matches!(st.status.as_str(), "downloading" | "starting" | "running") {
                return;
            }
            st.status = "starting".to_string();
            st.public_url = None;
            st.error = None;
        }
        self.stop_flag.store(false, Ordering::SeqCst);

        let base_dir = self.base_dir.clone();
        let port = self.local_port;
        let stop_flag = self.stop_flag.clone();
        let inner = self.inner.clone();

        thread::spawn(move || {
            let exe = match find_cloudflared_binary(&base_dir) {
                Some(p) => p,
                None => {
                    if !auto_download {
                        let mut st = inner.lock().unwrap();
                        st.status = "error".to_string();
                        st.error = Some("cloudflared.exe not found".to_string());
                        return;
                    }
                    inner.lock().unwrap().status = "downloading".to_string();
                    match download_cloudflared_binary(&base_dir.join("bin").join("cloudflared.exe")) {
                        Ok(p) => p,
                        Err(e) => {
                            let mut st = inner.lock().unwrap();
                            st.status = "error".to_string();
                            st.error = Some(e);
                            return;
                        }
                    }
                }
            };

            if stop_flag.load(Ordering::SeqCst) {
                inner.lock().unwrap().status = "stopped".to_string();
                return;
            }

            inner.lock().unwrap().status = "starting".to_string();
            let mut cmd = Command::new(exe);
            cmd.args(["tunnel", "--no-autoupdate", "--url", &format!("http://127.0.0.1:{port}")])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .stdin(Stdio::null());
            #[cfg(windows)]
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    let mut st = inner.lock().unwrap();
                    st.status = "error".to_string();
                    st.error = Some(e.to_string());
                    return;
                }
            };

            let stderr = child.stderr.take();
            let stdout = child.stdout.take();
            inner.lock().unwrap().child = Some(child);

            fn scan_stream<R: std::io::Read>(
                reader: BufReader<R>,
                inner_ref: Arc<Mutex<TunnelInner>>,
                flag: Arc<AtomicBool>,
            ) {
                for line in reader.lines().map_while(Result::ok) {
                    if flag.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Some(url) = parse_trycloudflare_url(&line) {
                        let mut st = inner_ref.lock().unwrap();
                        st.public_url = Some(url);
                        st.status = "running".to_string();
                        st.error = None;
                    }
                }
            }

            let err_handle = stderr.map(|s| {
                let inner_c = inner.clone();
                let flag_c = stop_flag.clone();
                thread::spawn(move || scan_stream(BufReader::new(s), inner_c, flag_c))
            });
            if let Some(out) = stdout {
                scan_stream(BufReader::new(out), inner.clone(), stop_flag.clone());
            }
            if let Some(h) = err_handle {
                let _ = h.join();
            }

            let mut st = inner.lock().unwrap();
            if let Some(mut c) = st.child.take() {
                let _ = c.wait();
            }
            if stop_flag.load(Ordering::SeqCst) {
                st.status = "stopped".to_string();
            } else if st.status != "error" {
                st.status = "stopped".to_string();
            }
        });
    }

    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
        let child = {
            let mut st = self.inner.lock().unwrap();
            st.status = "stopped".to_string();
            st.public_url = None;
            st.error = None;
            st.child.take()
        };
        if let Some(mut c) = child {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}
