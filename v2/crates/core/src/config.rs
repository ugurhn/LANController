use rand::Rng;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_unix_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

pub fn generate_pin() -> String {
    let mut rng = rand::rng();
    format!("{:06}", rng.random_range(100_000..1_000_000))
}

pub fn is_valid_pin_format(value: &str) -> bool {
    value.len() == 6 && value.bytes().all(|b| b.is_ascii_digit())
}

pub fn generate_secret(bytes_len: usize) -> String {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine;
    let mut buf = vec![0u8; bytes_len];
    rand::rng().fill(&mut buf[..]);
    URL_SAFE_NO_PAD.encode(buf)
}

pub fn default_config_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.is_empty() {
            return PathBuf::from(appdata).join("LANController").join("config.json");
        }
    }
    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join(".lancontroller.json")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DevicePermissions {
    #[serde(default = "default_true")]
    pub input: bool,
    #[serde(default = "default_true")]
    pub screen: bool,
    #[serde(default = "default_true")]
    pub audio: bool,
}

impl Default for DevicePermissions {
    fn default() -> Self {
        Self {
            input: true,
            screen: true,
            audio: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ApprovedDevice {
    #[serde(default = "default_phone_name")]
    pub name: String,
    #[serde(default)]
    pub via: String,
    #[serde(default)]
    pub ip: String,
    #[serde(default)]
    pub secret: String,
    #[serde(default)]
    pub approved_at: f64,
    #[serde(default)]
    pub last_seen: f64,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default)]
    pub permissions: DevicePermissions,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    #[serde(default = "default_host")]
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "generate_pin")]
    pub device_token: String,
    #[serde(default = "default_ext_secret")]
    pub extension_secret: String,
    #[serde(default)]
    pub auto_close_popups: bool,
    #[serde(default = "default_sensitivity")]
    pub trackpad_sensitivity: f64,
    #[serde(default)]
    pub tunnel_enabled: bool,
    #[serde(default)]
    pub mic_stream_enabled: bool,
    #[serde(default)]
    pub require_device_approval: bool,
    #[serde(default = "default_true")]
    pub show_dashboard_on_startup: bool,
    #[serde(default)]
    pub approved_devices: HashMap<String, ApprovedDevice>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            host: default_host(),
            port: default_port(),
            device_token: generate_pin(),
            extension_secret: default_ext_secret(),
            auto_close_popups: false,
            trackpad_sensitivity: default_sensitivity(),
            tunnel_enabled: false,
            mic_stream_enabled: false,
            require_device_approval: false,
            show_dashboard_on_startup: true,
            approved_devices: HashMap::new(),
        }
    }
}

impl ServerConfig {
    pub fn load_or_create(path: Option<&Path>) -> Self {
        let target = path
            .map(PathBuf::from)
            .unwrap_or_else(default_config_path);
        if target.exists() {
            if let Ok(raw) = fs::read_to_string(&target) {
                if let Ok(mut cfg) = serde_json::from_str::<ServerConfig>(&raw) {
                    let mut dirty = false;
                    if !is_valid_pin_format(&cfg.device_token) {
                        cfg.device_token = generate_pin();
                        dirty = true;
                    }
                    if cfg.extension_secret.trim().is_empty() {
                        cfg.extension_secret = default_ext_secret();
                        dirty = true;
                    }
                    if dirty {
                        let _ = cfg.save(&target);
                    }
                    return cfg;
                }
            }
        }
        let cfg = ServerConfig::default();
        let _ = cfg.save(&target);
        cfg
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(self)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        fs::write(path, text)
    }

    pub fn is_device_approved(&self, device_id: &str, device_secret: &str) -> bool {
        if device_id.is_empty() || device_secret.is_empty() {
            return false;
        }
        if let Some(entry) = self.approved_devices.get(device_id) {
            if !entry.blocked && !entry.secret.is_empty() && entry.secret == device_secret {
                return true;
            }
        }
        false
    }

    pub fn resolve_approved_device_id(&self, device_id: &str, device_secret: &str) -> Option<String> {
        if !device_id.is_empty() && self.is_device_approved(device_id, device_secret) {
            return Some(device_id.to_string());
        }
        if !device_secret.is_empty() {
            for (did, entry) in &self.approved_devices {
                if !entry.blocked && !entry.secret.is_empty() && entry.secret == device_secret {
                    return Some(did.clone());
                }
            }
        }
        None
    }

    pub fn get_device_permissions(&self, device_id: &str, device_secret: &str) -> DevicePermissions {
        let resolved = self
            .resolve_approved_device_id(device_id, device_secret)
            .unwrap_or_else(|| device_id.to_string());
        if let Some(entry) = self.approved_devices.get(&resolved) {
            if entry.blocked {
                return DevicePermissions {
                    input: false,
                    screen: false,
                    audio: false,
                };
            }
            return entry.permissions.clone();
        }
        DevicePermissions::default()
    }

    pub fn approve_device(
        &mut self,
        device_id: &str,
        name: &str,
        via: &str,
        ip: &str,
    ) -> String {
        let secret = generate_secret(24);
        let now = now_unix_secs();
        self.approved_devices.insert(
            device_id.to_string(),
            ApprovedDevice {
                name: if name.trim().is_empty() {
                    "Phone".to_string()
                } else {
                    name.trim().chars().take(48).collect()
                },
                via: via.to_string(),
                ip: ip.to_string(),
                secret: secret.clone(),
                approved_at: now,
                last_seen: now,
                blocked: false,
                permissions: DevicePermissions::default(),
            },
        );
        secret
    }

    pub fn touch_device_seen(&mut self, device_id: &str) {
        if let Some(entry) = self.approved_devices.get_mut(device_id) {
            entry.last_seen = now_unix_secs();
        }
    }

    pub fn revoke_device(&mut self, device_id: &str) -> bool {
        self.approved_devices.remove(device_id).is_some()
    }

    pub fn revoke_all_devices(&mut self) {
        self.approved_devices.clear();
    }

    pub fn rotate_pin(&mut self) -> String {
        self.device_token = generate_pin();
        self.device_token.clone()
    }
}

fn default_host() -> String {
    "0.0.0.0".to_string()
}

fn default_port() -> u16 {
    8765
}

fn default_ext_secret() -> String {
    generate_secret(24)
}

fn default_sensitivity() -> f64 {
    1.35
}

fn default_phone_name() -> String {
    "Phone".to_string()
}

fn default_true() -> bool {
    true
}
