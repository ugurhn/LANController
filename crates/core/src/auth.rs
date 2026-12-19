use crate::config::{now_unix_secs, ServerConfig};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub fn derive_fallback_device_id(ip: &str, user_agent: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(format!("{ip}|{user_agent}").as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(6).map(|b| format!("{b:02x}")).collect();
    format!("ua-{hex}")
}

#[derive(Debug)]
struct RateLimiterState {
    failures: HashMap<String, Vec<Instant>>,
    locked_until: HashMap<String, Instant>,
}

#[derive(Clone, Debug)]
pub struct PinRateLimiter {
    max_attempts: usize,
    window: Duration,
    lockout: Duration,
    inner: Arc<Mutex<RateLimiterState>>,
}

impl Default for PinRateLimiter {
    fn default() -> Self {
        Self::new(5, Duration::from_secs(60), Duration::from_secs(300))
    }
}

impl PinRateLimiter {
    pub fn new(max_attempts: usize, window: Duration, lockout: Duration) -> Self {
        Self {
            max_attempts,
            window,
            lockout,
            inner: Arc::new(Mutex::new(RateLimiterState {
                failures: HashMap::new(),
                locked_until: HashMap::new(),
            })),
        }
    }

    pub fn is_limited(&self, key: &str) -> u64 {
        let now = Instant::now();
        let mut st = self.inner.lock().unwrap();
        if let Some(&until) = st.locked_until.get(key) {
            if until > now {
                return (until - now).as_secs().max(1);
            }
            st.locked_until.remove(key);
        }
        0
    }

    pub fn record_failure(&self, key: &str) -> u64 {
        let now = Instant::now();
        let mut st = self.inner.lock().unwrap();
        if let Some(&until) = st.locked_until.get(key) {
            if until > now {
                return (until - now).as_secs().max(1);
            }
        }
        let recent = st.failures.entry(key.to_string()).or_default();
        recent.retain(|ts| now.duration_since(*ts) <= self.window);
        recent.push(now);
        if recent.len() >= self.max_attempts {
            st.failures.remove(key);
            st.locked_until.insert(key.to_string(), now + self.lockout);
            return self.lockout.as_secs();
        }
        0
    }

    pub fn reset(&self, key: &str) {
        let mut st = self.inner.lock().unwrap();
        st.failures.remove(key);
        st.locked_until.remove(key);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingApproval {
    pub request_id: String,
    pub device_id: String,
    pub device_name: String,
    pub via: String,
    pub ip: String,
    pub created_at: f64,
    pub status: String,
    #[serde(skip_serializing)]
    pub device_secret: String,
}

struct ApprovalState {
    requests: HashMap<String, PendingApproval>,
    by_device: HashMap<String, String>,
    denied_until: HashMap<String, Instant>,
    seq: u64,
}

#[derive(Clone)]
pub struct DeviceApprovalManager {
    config: Arc<Mutex<ServerConfig>>,
    config_path: PathBuf,
    deny_cooldown: Duration,
    inner: Arc<Mutex<ApprovalState>>,
}

impl DeviceApprovalManager {
    pub fn new(config: Arc<Mutex<ServerConfig>>, config_path: PathBuf) -> Self {
        Self {
            config,
            config_path,
            deny_cooldown: Duration::from_secs(20),
            inner: Arc::new(Mutex::new(ApprovalState {
                requests: HashMap::new(),
                by_device: HashMap::new(),
                denied_until: HashMap::new(),
                seq: 0,
            })),
        }
    }

    pub fn create_or_get_request(
        &self,
        device_id: &str,
        device_name: &str,
        via: &str,
        ip: &str,
    ) -> PendingApproval {
        let mut st = self.inner.lock().unwrap();
        let now_inst = Instant::now();
        if let Some(&until) = st.denied_until.get(device_id) {
            if until > now_inst {
                return PendingApproval {
                    request_id: String::new(),
                    device_id: device_id.to_string(),
                    device_name: device_name.to_string(),
                    via: via.to_string(),
                    ip: ip.to_string(),
                    created_at: now_unix_secs(),
                    status: "denied".to_string(),
                    device_secret: String::new(),
                };
            }
            st.denied_until.remove(device_id);
        }

        if let Some(existing_id) = st.by_device.get(device_id).cloned() {
            if let Some(req) = st.requests.get(&existing_id) {
                if req.status == "pending" {
                    return req.clone();
                }
            }
        }

        st.seq += 1;
        let req_id = format!("req-{}-{}", now_unix_secs() as u64, st.seq);
        let clean_name: String = if device_name.trim().is_empty() {
            "Phone".to_string()
        } else {
            device_name.trim().chars().take(48).collect()
        };
        let req = PendingApproval {
            request_id: req_id.clone(),
            device_id: device_id.to_string(),
            device_name: clean_name,
            via: via.to_string(),
            ip: ip.to_string(),
            created_at: now_unix_secs(),
            status: "pending".to_string(),
            device_secret: String::new(),
        };
        st.requests.insert(req_id.clone(), req.clone());
        st.by_device.insert(device_id.to_string(), req_id);
        req
    }

    pub fn get_request(&self, request_id: &str) -> Option<PendingApproval> {
        self.inner.lock().unwrap().requests.get(request_id).cloned()
    }

    pub fn list_pending(&self) -> Vec<PendingApproval> {
        let st = self.inner.lock().unwrap();
        let mut items: Vec<_> = st
            .requests
            .values()
            .filter(|r| r.status == "pending")
            .cloned()
            .collect();
        items.sort_by(|a, b| a.created_at.total_cmp(&b.created_at));
        items
    }

    pub fn approve(&self, request_id: &str) -> Option<PendingApproval> {
        let mut st = self.inner.lock().unwrap();
        let (approved_clone, dev_id) = {
            let req = st.requests.get_mut(request_id)?;
            if req.status == "approved" {
                return Some(req.clone());
            }
            let mut cfg = self.config.lock().unwrap();
            let secret = cfg.approve_device(&req.device_id, &req.device_name, &req.via, &req.ip);
            let _ = cfg.save(&self.config_path);
            drop(cfg);
            req.status = "approved".to_string();
            req.device_secret = secret;
            (req.clone(), req.device_id.clone())
        };
        st.denied_until.remove(&dev_id);
        Some(approved_clone)
    }

    pub fn deny(&self, request_id: &str) -> Option<PendingApproval> {
        let mut st = self.inner.lock().unwrap();
        let dev_id = {
            let req = st.requests.get_mut(request_id)?;
            req.status = "denied".to_string();
            req.device_id.clone()
        };
        st.denied_until.insert(dev_id, Instant::now() + self.deny_cooldown);
        st.requests.get(request_id).cloned()
    }
}
