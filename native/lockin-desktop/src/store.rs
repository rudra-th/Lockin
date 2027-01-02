//! Local persistence for the native desktop app.
//!
//! State lives in `%APPDATA%\Lockin\state.json` in the same camelCase shape
//! the web app used, so exports and backups stay interchangeable.

use std::fs;
use std::path::PathBuf;

use lockin_core::State;

pub fn data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("Lockin")
}

pub fn state_path() -> PathBuf {
    data_dir().join("state.json")
}

pub fn backup_path() -> PathBuf {
    data_dir().join("lockin-backup.json")
}

/// Loads the local state. The bool reports whether a state file exists, so a
/// fresh install can open onboarding while a corrupt file keeps its data path.
pub fn load(now_ms: i64) -> (State, bool) {
    let path = state_path();
    match fs::read_to_string(&path) {
        Ok(raw) => match State::from_json_str(&raw, now_ms) {
            Some(st) => (st, true),
            None => {
                // Keep the unreadable file aside instead of overwriting it.
                let salvaged = path.with_extension("corrupt.json");
                let _ = fs::copy(&path, salvaged);
                (State::new(now_ms), true)
            }
        },
        Err(_) => (State::new(now_ms), false),
    }
}

pub fn save(state: &State) -> std::io::Result<()> {
    let path = state_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, state.to_json_pretty())?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

pub fn write_backup(state: &State) -> std::io::Result<PathBuf> {
    let path = backup_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(&path, state.to_json_pretty())?;
    Ok(path)
}

pub fn read_backup(now_ms: i64) -> Result<State, String> {
    let raw = fs::read_to_string(backup_path()).map_err(|e| format!("No backup found: {e}"))?;
    State::from_json_str(&raw, now_ms).ok_or_else(|| "That backup is not a Lockin export.".into())
}

/// Machine-local desktop preferences, kept out of the synced core state.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct DesktopPrefs {
    /// Always-on-top mini widget visibility.
    #[serde(default = "default_mini")]
    pub mini: bool,
    /// Last outer position of the mini widget, in logical points.
    #[serde(default)]
    pub mini_pos: Option<[f32; 2]>,
}

fn default_mini() -> bool {
    true
}

impl Default for DesktopPrefs {
    fn default() -> Self {
        Self {
            mini: default_mini(),
            mini_pos: None,
        }
    }
}

pub fn prefs_path() -> PathBuf {
    data_dir().join("desktop.json")
}

pub fn load_prefs() -> DesktopPrefs {
    fs::read_to_string(prefs_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_prefs(prefs: &DesktopPrefs) -> std::io::Result<()> {
    let path = prefs_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(prefs).unwrap_or_else(|_| "{}".into());
    fs::write(&tmp, body)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}
