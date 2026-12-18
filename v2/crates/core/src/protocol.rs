use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EpisodeItem {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub href: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SourceItem {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TrackItem {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChapterItem {
    pub title: String,
    #[serde(rename = "startTime")]
    pub start_time: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    #[serde(default = "default_source_none")]
    pub source: String,
    #[serde(default)]
    pub tab_id: Option<i64>,
    #[serde(default)]
    pub frame_id: Option<i64>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub site: String,
    #[serde(default = "default_true")]
    pub paused: bool,
    #[serde(default)]
    pub current_time: f64,
    #[serde(default)]
    pub duration: f64,
    #[serde(default = "default_one")]
    pub playback_rate: f64,
    #[serde(default = "default_one")]
    pub volume: f64,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub can_seek: bool,
    #[serde(default)]
    pub skip_ad_available: bool,
    #[serde(default)]
    pub episodes: Vec<EpisodeItem>,
    #[serde(default)]
    pub sources: Vec<SourceItem>,
    #[serde(default)]
    pub subtitles: Vec<TrackItem>,
    #[serde(default)]
    pub qualities: Vec<TrackItem>,
    #[serde(default)]
    pub chapters: Vec<ChapterItem>,
    #[serde(default)]
    pub has_next_episode: bool,
    #[serde(default)]
    pub has_prev_episode: bool,
    #[serde(default = "default_player_kind")]
    pub player_kind: String,
}

impl Default for MediaState {
    fn default() -> Self {
        Self {
            source: default_source_none(),
            tab_id: None,
            frame_id: None,
            title: String::new(),
            site: String::new(),
            paused: true,
            current_time: 0.0,
            duration: 0.0,
            playback_rate: 1.0,
            volume: 1.0,
            muted: false,
            can_seek: false,
            skip_ad_available: false,
            episodes: Vec::new(),
            sources: Vec::new(),
            subtitles: Vec::new(),
            qualities: Vec::new(),
            chapters: Vec::new(),
            has_next_episode: false,
            has_prev_episode: false,
            player_kind: default_player_kind(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTab {
    pub id: i64,
    pub title: String,
    pub url: String,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub audible: bool,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub fav_icon_url: Option<String>,
    #[serde(default)]
    pub is_popup_candidate: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AudioSessionInfo {
    pub pid: u32,
    pub name: String,
    pub volume: f32,
    pub muted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioOutputDevice {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioState {
    #[serde(default = "default_one_f32")]
    pub master_volume: f32,
    #[serde(default)]
    pub master_muted: bool,
    #[serde(default)]
    pub sessions: Vec<AudioSessionInfo>,
    #[serde(default)]
    pub outputs: Vec<AudioOutputDevice>,
}

impl Default for AudioState {
    fn default() -> Self {
        Self {
            master_volume: 1.0,
            master_muted: false,
            sessions: Vec::new(),
            outputs: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SleepTimerState {
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub remaining_seconds: u64,
    #[serde(default = "default_timer_action")]
    pub action: String,
}

impl Default for SleepTimerState {
    fn default() -> Self {
        Self {
            active: false,
            remaining_seconds: 0,
            action: default_timer_action(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WindowInfo {
    pub hwnd: isize,
    pub title: String,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub process: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Envelope {
    #[serde(rename = "type")]
    pub msg_type: String,
    #[serde(default)]
    pub payload: HashMap<String, Value>,
}

fn default_source_none() -> String {
    "none".to_string()
}

fn default_player_kind() -> String {
    "html5".to_string()
}

fn default_timer_action() -> String {
    "monitor_off".to_string()
}

fn default_true() -> bool {
    true
}

fn default_one() -> f64 {
    1.0
}

fn default_one_f32() -> f32 {
    1.0
}
