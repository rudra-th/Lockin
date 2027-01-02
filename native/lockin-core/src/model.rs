use serde::{Deserialize, Serialize};

pub const KIND_STUDY: &str = "study";
pub const KIND_SLEEP: &str = "sleep";
pub const KIND_REST: &str = "rest";
pub const KIND_OTHER: &str = "other";

pub const SITE_PRESETS: [&str; 8] = [
    "youtube.com",
    "instagram.com",
    "x.com",
    "reddit.com",
    "tiktok.com",
    "facebook.com",
    "netflix.com",
    "twitch.tv",
];

pub const APP_PRESETS: [&str; 4] = ["Discord", "Steam", "Spotify", "Telegram"];

pub fn kind_of(raw: &str) -> &'static str {
    match raw {
        KIND_STUDY => KIND_STUDY,
        KIND_SLEEP => KIND_SLEEP,
        KIND_REST => KIND_REST,
        _ => KIND_OTHER,
    }
}

pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        KIND_STUDY => "Study",
        KIND_SLEEP => "Sleep",
        KIND_REST => "Rest",
        _ => "Other",
    }
}

pub fn kind_color(kind: &str) -> &'static str {
    match kind {
        KIND_STUDY => "#c6f24e",
        KIND_SLEEP => "#8b7cff",
        KIND_REST => "#5ed0c4",
        _ => "#ffb454",
    }
}

pub fn kind_rgb(kind: &str) -> [u8; 3] {
    match kind {
        KIND_STUDY => [198, 242, 78],
        KIND_SLEEP => [139, 124, 255],
        KIND_REST => [94, 208, 196],
        _ => [255, 180, 84],
    }
}

pub fn kind_list() -> [(&'static str, &'static str, &'static str); 4] {
    [
        (KIND_STUDY, "Study", kind_color(KIND_STUDY)),
        (KIND_SLEEP, "Sleep", kind_color(KIND_SLEEP)),
        (KIND_REST, "Rest", kind_color(KIND_REST)),
        (KIND_OTHER, "Other", kind_color(KIND_OTHER)),
    ]
}

fn default_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    pub name: String,
    pub exam: String,
    pub exam_date: String,
}

/// Daily minimums: floors on the minutes planned for Sleep and Study blocks.
/// Mirrors the mobile settings shape so the same object travels over sync.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Minimums {
    pub on: bool,
    pub sleep: i64,
    pub study: i64,
}

impl Default for Minimums {
    fn default() -> Self {
        Self {
            on: false,
            sleep: 480,
            study: 360,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub goal_min: i64,
    pub sound: bool,
    pub tactile: bool,
    pub alarm_tone: String,
    pub notify: bool,
    pub immersive: bool,
    pub auto_fullscreen: bool,
    pub guard_on: bool,
    pub blackout: bool,
    pub block_apps: bool,
    pub week_start: u8,
    pub remind_before: i64,
    pub look: String,
    pub accent: String,
    pub dim: bool,
    pub soundscape: String,
    pub focus_hold: String,
    pub minimums: Minimums,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            goal_min: 120,
            sound: true,
            tactile: true,
            alarm_tone: "bell".into(),
            notify: true,
            immersive: true,
            auto_fullscreen: true,
            guard_on: true,
            blackout: false,
            block_apps: true,
            week_start: 1,
            remind_before: 5,
            look: "study".into(),
            accent: "lime".into(),
            dim: false,
            soundscape: "off".into(),
            focus_hold: "gentle".into(),
            minimums: Minimums::default(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub id: String,
    pub name: String,
    #[serde(default = "default_kind")]
    pub kind: String,
}

pub fn default_kind() -> String {
    KIND_OTHER.into()
}

impl Activity {
    pub fn is_saved(&self) -> bool {
        self.id.starts_with("act_")
    }
}

fn default_ui_mode() -> String {
    "timer".into()
}
fn default_ui_min() -> i64 {
    25
}
fn default_ui_break() -> i64 {
    5
}
fn default_ui_rounds() -> i64 {
    4
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct UiState {
    #[serde(default = "default_ui_mode")]
    pub last_mode: String,
    #[serde(default = "default_ui_min")]
    pub last_min: i64,
    #[serde(default = "default_ui_min")]
    pub last_pomo_min: i64,
    #[serde(default = "default_ui_break")]
    pub last_break_min: i64,
    #[serde(default = "default_ui_rounds")]
    pub last_rounds: i64,
}

impl Default for UiState {
    fn default() -> Self {
        Self {
            last_mode: default_ui_mode(),
            last_min: default_ui_min(),
            last_pomo_min: default_ui_min(),
            last_break_min: default_ui_break(),
            last_rounds: default_ui_rounds(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Flags {
    pub onboarded: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Site {
    #[serde(default = "default_true")]
    pub on: bool,
    pub min: i64,
    pub until: i64,
    pub added_at: i64,
}

impl Default for Site {
    fn default() -> Self {
        Self {
            on: true,
            min: 0,
            until: 0,
            added_at: 0,
        }
    }
}

fn default_mode() -> String {
    "timer".into()
}
fn default_phase() -> String {
    "focus".into()
}
fn default_rounds() -> i64 {
    4
}
fn default_one() -> i64 {
    1
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LiveSession {
    pub id: String,
    #[serde(default = "default_mode")]
    pub mode: String,
    pub min: i64,
    #[serde(default = "default_ui_break")]
    pub break_min: i64,
    #[serde(default = "default_rounds")]
    pub rounds: i64,
    #[serde(default = "default_one")]
    pub round: i64,
    #[serde(default = "default_phase")]
    pub phase: String,
    pub started_at: i64,
    pub planned_end: i64,
    pub paused_at: i64,
    pub break_ends_at: i64,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub task_ids: Vec<String>,
}

impl Default for LiveSession {
    fn default() -> Self {
        Self {
            id: String::new(),
            mode: default_mode(),
            min: 25,
            break_min: 5,
            rounds: 4,
            round: 1,
            phase: default_phase(),
            started_at: 0,
            planned_end: 0,
            paused_at: 0,
            break_ends_at: 0,
            label: String::new(),
            task_ids: Vec::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FocusRecord {
    pub id: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub day: String,
    pub sec: i64,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub task_ids: Vec<String>,
    pub ended_early: bool,
    #[serde(default)]
    pub recall: String,
}

impl Default for FocusRecord {
    fn default() -> Self {
        Self {
            id: String::new(),
            started_at: 0,
            ended_at: 0,
            day: String::new(),
            sec: 0,
            mode: default_mode(),
            label: String::new(),
            task_ids: Vec::new(),
            ended_early: false,
            recall: String::new(),
        }
    }
}

/// End-of-day check-in saved from Home, keyed by local day.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Debrief {
    pub mood: String,
    pub note: String,
    pub replan: bool,
    pub done_at: i64,
}
