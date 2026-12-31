//! The one guard rule engine, shared by the native desktop guard and future
//! Android shells. Pure: no sockets, no registry, no clock of its own.
//!
//! The desktop proxy enforces the `NativePolicy` this module builds; the
//! verdict functions answer the same question for UI cards and tests:
//! 1. a per-site manual block outranks everything for its own host;
//! 2. a global manual lock owns the reason until it ends;
//! 3. a schedule occurrence blocks while it runs, overnight included;
//! 4. a focus round blocks listed sites until it ends — a paused round keeps
//!    blocking (no one-click bypass), a stopwatch has no deadline, a break
//!    never blocks;
//! 5. a spent daily allowance holds until local midnight.

use std::collections::BTreeMap;

use chrono::{Duration as ChronoDuration, Local, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};

use crate::model::{LiveSession, Site};
use crate::schedule::{occurrences_between, Occurrence, Schedule};
use crate::state::key_of_ms;

pub const BLOCK_MANUAL: &str = "block";
pub const BLOCK_SCHEDULE: &str = "schedule";
pub const BLOCK_SESSION: &str = "session";
pub const BLOCK_LIMIT: &str = "limit";

const PAUSED_SESSION_MS: i64 = 24 * 3600 * 1000;

/// A bare hostname: no scheme, path, query, port, trailing dot or `www.`.
pub fn normalize_guard_host(raw: &str) -> String {
    let mut s = raw.trim().to_ascii_lowercase();
    if s.is_empty() {
        return s;
    }
    if let Some(i) = s.find("://") {
        s = s[i + 3..].to_string();
    }
    if let Some(i) = s.find(['/', '?', '#']) {
        s.truncate(i);
    }
    if s.starts_with('[') {
        if let Some(i) = s.find(']') {
            s.truncate(i + 1);
        }
    } else if let Some(i) = s.rfind(':') {
        if !s[i + 1..].is_empty() && s[i + 1..].chars().all(|c| c.is_ascii_digit()) {
            s.truncate(i);
        }
    }
    while s.ends_with('.') {
        s.pop();
    }
    if let Some(rest) = s.strip_prefix("www.") {
        s = rest.to_string();
    }
    s
}

pub fn host_matches(host: &str, site: &str) -> bool {
    host == site || host.ends_with(&format!(".{site}"))
}

/// The most specific configured site a host belongs to.
pub fn match_site<'a>(host: &str, sites: impl Iterator<Item = &'a str>) -> Option<&'a str> {
    let mut best: Option<&str> = None;
    for site in sites {
        if host_matches(host, site) && best.map(|b| site.len() > b.len()).unwrap_or(true) {
            best = Some(site);
        }
    }
    best
}

fn local_ms(dt: NaiveDateTime) -> i64 {
    Local
        .from_local_datetime(&dt)
        .earliest()
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}

/// Milliseconds until the next local midnight after `at`.
pub fn next_midnight_ms(at: i64) -> i64 {
    let Some(dt) = chrono::DateTime::from_timestamp_millis(at) else {
        return at + 24 * 3600 * 1000;
    };
    let local = dt.with_timezone(&Local);
    let tomorrow = local.date_naive() + ChronoDuration::days(1);
    match tomorrow.and_hms_opt(0, 0, 0).and_then(|n| Local.from_local_datetime(&n).single()) {
        Some(dt) => dt.timestamp_millis(),
        None => at + 24 * 3600 * 1000,
    }
}

/// The enabled schedule occurrence covering `at`, if any. Overnight blocks
/// started yesterday are included; overlapping blocks hold until the latest end.
pub fn ongoing_schedule(schedules: &[Schedule], at: i64) -> Option<Occurrence> {
    if schedules.is_empty() {
        return None;
    }
    let dt = chrono::DateTime::from_timestamp_millis(at)?.with_timezone(&Local).naive_local();
    let from = dt - ChronoDuration::days(1);
    let to = dt + ChronoDuration::seconds(1);
    occurrences_between(schedules, from, to)
        .into_iter()
        .filter(|o| o.start <= dt && dt < o.end)
        .max_by_key(|o| o.end)
}

/// A focus round blocks while it runs and while it is paused. A stopwatch has
/// no planned end; a break never blocks.
pub fn session_blocks(session: &LiveSession, at: i64) -> bool {
    if session.phase != "focus" {
        return false;
    }
    if session.started_at > 0 && session.started_at > at {
        return false;
    }
    if session.mode == "stop" {
        return true;
    }
    if session.paused_at > 0 {
        return true;
    }
    session.planned_end > 0 && session.planned_end > at
}

/// When the session's blocking window would lift on its own. 0 means no
/// deadline (a stopwatch, or a paused round waiting for the user).
pub fn session_block_until(session: &LiveSession, at: i64) -> i64 {
    if session.paused_at > 0 && session.phase == "focus" {
        at + PAUSED_SESSION_MS
    } else if session.mode == "stop" {
        0
    } else {
        session.planned_end
    }
}

pub fn session_reason(session: &LiveSession) -> String {
    let label = session.label.trim();
    if !label.is_empty() {
        return label.to_string();
    }
    match session.mode.as_str() {
        "pomo" => "Pomodoro".into(),
        "stop" => "Stopwatch".into(),
        _ => "Focus session".into(),
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub blocked: bool,
    pub reason: Option<&'static str>,
    pub until: i64,
}

impl Verdict {
    fn clear() -> Self {
        Self { blocked: false, reason: None, until: 0 }
    }
    fn blocked(reason: &'static str, until: i64) -> Self {
        Self { blocked: true, reason: Some(reason), until: if until > 0 { until } else { 0 } }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SiteRule {
    pub host: String,
    pub limit_min: f64,
}

/// The compact policy the desktop proxy enforces. Same shape as the Tauri
/// `Policy` so behavior and tests carry over unchanged.
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct NativePolicy {
    pub blocked: Vec<String>,
    pub sites: Vec<SiteRule>,
    pub block_all: bool,
    pub until_ms: f64,
    pub reason: String,
    pub blocked_apps: Vec<String>,
    pub apps_active: bool,
}

/// Should `host` be blocked right now, and why? `usage_today` maps site keys to
/// seconds metered today (the Rust guard owns that metering).
pub fn should_block(
    host: &str,
    now_ms: i64,
    sites: &BTreeMap<String, Site>,
    manual_until: i64,
    session: Option<&LiveSession>,
    schedules: &[Schedule],
    usage_today: &BTreeMap<String, f64>,
) -> Verdict {
    let clean = normalize_guard_host(host);
    if clean.is_empty() {
        return Verdict::clear();
    }
    let enabled: Vec<&str> = sites
        .iter()
        .filter(|(_, e)| e.on)
        .map(|(k, _)| k.as_str())
        .collect();
    let Some(site) = match_site(&clean, enabled.into_iter()) else {
        return Verdict::clear();
    };
    let Some(entry) = sites.get(site) else {
        return Verdict::clear();
    };
    if entry.until > now_ms {
        return Verdict::blocked(BLOCK_MANUAL, entry.until);
    }
    if manual_until > now_ms {
        return Verdict::blocked(BLOCK_MANUAL, manual_until);
    }
    if let Some(occ) = ongoing_schedule(schedules, now_ms) {
        let end = local_ms(occ.end);
        if end > 0 {
            return Verdict::blocked(BLOCK_SCHEDULE, end);
        }
    }
    if let Some(sess) = session {
        if session_blocks(sess, now_ms) {
            return Verdict::blocked(BLOCK_SESSION, session_block_until(sess, now_ms));
        }
    }
    let limit = entry.min.max(0);
    if limit > 0 {
        let used = usage_today.get(site).copied().unwrap_or(0.0);
        if used >= (limit * 60) as f64 {
            return Verdict::blocked(BLOCK_LIMIT, next_midnight_ms(now_ms));
        }
    }
    Verdict::clear()
}

/// Whether the guard has something to enforce: a focus round, an occurrence,
/// or a manual lock. Used for blackout and app-watchdog scoping.
pub fn guard_context(st: &crate::state::State, now_ms: i64) -> (bool, Option<Occurrence>, bool) {
    let focusing = st.session.as_ref().map(|s| s.phase == "focus").unwrap_or(false);
    let occ = ongoing_schedule(&st.schedules, now_ms);
    let manual = st.manual_until > now_ms;
    (focusing, occ, manual)
}

/// Build the compact policy pushed to the desktop guard from the full state.
pub fn build_native_policy(st: &crate::state::State, now_ms: i64) -> NativePolicy {
    let (focusing, occ, manual) = guard_context(st, now_ms);
    let session = st.session.as_ref();
    let empty_usage: BTreeMap<String, f64> = BTreeMap::new();

    let mut blocked = Vec::new();
    let mut ends: Vec<i64> = Vec::new();
    for (host, entry) in &st.sites {
        if !entry.on {
            continue;
        }
        let verdict = should_block(
            host,
            now_ms,
            &st.sites,
            st.manual_until,
            session,
            &st.schedules,
            &empty_usage,
        );
        if !verdict.blocked || verdict.reason == Some(BLOCK_LIMIT) {
            continue;
        }
        blocked.push(host.clone());
        if verdict.until > 0 {
            ends.push(verdict.until);
        }
    }

    let blackout = st.settings.blackout && (focusing || occ.is_some() || manual);
    if blackout {
        if let Some(sess) = session {
            if sess.phase == "focus" && sess.mode != "stop" {
                let end = if sess.paused_at > 0 {
                    now_ms + PAUSED_SESSION_MS
                } else if sess.planned_end > 0 {
                    sess.planned_end
                } else {
                    0
                };
                if end > 0 {
                    ends.push(end);
                }
            }
        }
        if let Some(o) = &occ {
            let end = local_ms(o.end);
            if end > 0 {
                ends.push(end);
            }
        }
        if manual {
            ends.push(st.manual_until);
        }
    }

    let reason = if focusing {
        session.map(session_reason).unwrap_or_default()
    } else if let Some(o) = &occ {
        if o.name.trim().is_empty() {
            "Plan block".into()
        } else {
            o.name.clone()
        }
    } else if manual {
        "Sites locked".into()
    } else if !blocked.is_empty() {
        "Listed site".into()
    } else {
        String::new()
    };

    let apps_active = st.settings.block_apps && (focusing || occ.is_some()) && !st.apps.is_empty();
    let until = ends.into_iter().max().unwrap_or(0) as f64;

    NativePolicy {
        blocked,
        sites: st
            .sites
            .iter()
            .filter(|(_, e)| e.on)
            .map(|(host, e)| SiteRule {
                host: host.clone(),
                limit_min: e.min.clamp(0, 1440) as f64,
            })
            .collect(),
        block_all: blackout,
        until_ms: until,
        reason,
        blocked_apps: st.apps.clone(),
        apps_active,
    }
}

/// Local day key for a usage snapshot (`YYYY-MM-DD`).
pub fn usage_day_key(now_ms: i64) -> String {
    key_of_ms(now_ms)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schedule::normalize_schedule;
    use crate::state::State;
    use serde_json::json;

    fn at(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> i64 {
        Local.with_ymd_and_hms(y, mo, d, h, mi, 0).single().unwrap().timestamp_millis()
    }

    fn schedule(name: &str, start: &str, end: &str, days: Vec<u8>) -> Schedule {
        normalize_schedule(json!({
            "id": format!("s_{name}"), "name": name, "start": start, "end": end,
            "days": days, "enabled": true
        }))
        .unwrap()
    }

    fn site(on: bool, min: i64, until: i64) -> Site {
        Site { on, min, until, added_at: 0 }
    }

    #[test]
    fn host_normalizes_port_scheme_and_www() {
        assert_eq!(normalize_guard_host(" HTTPS://www.YouTube.com:443/watch?v=1 "), "youtube.com");
        assert_eq!(normalize_guard_host("m.youtube.com."), "m.youtube.com");
        assert!(host_matches("m.youtube.com", "youtube.com"));
        assert!(!host_matches("notyoutube.com", "youtube.com"));
    }

    #[test]
    fn manual_site_lock_outranks_session_and_only_hits_its_host() {
        let now = at(2026, 12, 31, 10, 0);
        let mut sites = BTreeMap::new();
        sites.insert("youtube.com".to_string(), site(true, 0, now + 60_000));
        sites.insert("reddit.com".to_string(), site(true, 0, 0));
        let mut sess = LiveSession::default();
        sess.phase = "focus".into();
        sess.started_at = now - 1000;
        sess.planned_end = now + 600_000;
        let empty = BTreeMap::new();
        let v = should_block("m.youtube.com", now, &sites, 0, Some(&sess), &[], &empty);
        assert_eq!(v.reason, Some(BLOCK_MANUAL));
        assert_eq!(v.until, now + 60_000);
        let v2 = should_block("reddit.com", now, &sites, 0, Some(&sess), &[], &empty);
        assert_eq!(v2.reason, Some(BLOCK_SESSION));
        assert_eq!(v2.until, now + 600_000);
    }

    #[test]
    fn unchecked_site_never_blocks() {
        let now = at(2026, 12, 31, 10, 0);
        let mut sites = BTreeMap::new();
        sites.insert("youtube.com".to_string(), site(false, 0, 0));
        let empty = BTreeMap::new();
        let v = should_block("youtube.com", now, &sites, now + 60_000, None, &[], &empty);
        assert!(!v.blocked);
    }

    #[test]
    fn overnight_schedule_blocks_after_midnight() {
        // 2026-12-31 is a Thursday (weekday 4 in Sunday-0 indexing).
        let schedules = vec![schedule("Sleep", "23:00", "07:00", vec![4])];
        let now = at(2027, 1, 1, 1, 30);
        let occ = ongoing_schedule(&schedules, now).expect("overnight block active");
        assert_eq!(occ.name, "Sleep");
        let mut sites = BTreeMap::new();
        sites.insert("youtube.com".to_string(), site(true, 0, 0));
        // No schedule passed here: unblocked. With the schedule, blocked.
        let v = should_block("youtube.com", now, &sites, 0, None, &[], &BTreeMap::new());
        assert!(!v.blocked);
        let v = should_block("youtube.com", now, &sites, 0, None, &schedules, &BTreeMap::new());
        assert_eq!(v.reason, Some(BLOCK_SCHEDULE));
    }

    #[test]
    fn paused_and_stopwatch_sessions_keep_blocking() {
        let now = at(2026, 12, 31, 10, 0);
        let mut sites = BTreeMap::new();
        sites.insert("youtube.com".to_string(), site(true, 0, 0));
        let empty = BTreeMap::new();

        let mut paused = LiveSession::default();
        paused.phase = "focus".into();
        paused.started_at = now - 600_000;
        paused.planned_end = now - 1; // old deadline has passed
        paused.paused_at = now - 30_000;
        let v = should_block("youtube.com", now, &sites, 0, Some(&paused), &[], &empty);
        assert_eq!(v.reason, Some(BLOCK_SESSION));
        assert_eq!(v.until, now + PAUSED_SESSION_MS);

        let mut stop = LiveSession::default();
        stop.mode = "stop".into();
        stop.phase = "focus".into();
        stop.started_at = now - 1000;
        stop.planned_end = 0;
        let v = should_block("youtube.com", now, &sites, 0, Some(&stop), &[], &empty);
        assert_eq!(v.reason, Some(BLOCK_SESSION));
        assert_eq!(v.until, 0);

        let mut brk = stop.clone();
        brk.phase = "break".into();
        let v = should_block("youtube.com", now, &sites, 0, Some(&brk), &[], &empty);
        assert!(!v.blocked);
    }

    #[test]
    fn spent_limit_blocks_until_midnight() {
        let now = at(2026, 12, 31, 10, 0);
        let mut sites = BTreeMap::new();
        sites.insert("youtube.com".to_string(), site(true, 30, 0));
        let mut usage = BTreeMap::new();
        usage.insert("youtube.com".to_string(), 1800.0);
        let v = should_block("m.youtube.com", now, &sites, 0, None, &[], &usage);
        assert_eq!(v.reason, Some(BLOCK_LIMIT));
        assert_eq!(v.until, at(2027, 1, 1, 0, 0));
        usage.insert("youtube.com".to_string(), 1799.0);
        assert!(!should_block("youtube.com", now, &sites, 0, None, &[], &usage).blocked);
    }

    #[test]
    fn policy_carries_blackout_apps_and_reason() {
        let now = at(2026, 12, 31, 10, 0);
        let mut st = State::new(now);
        st.settings.blackout = true;
        st.settings.block_apps = true;
        st.sites.insert("youtube.com".into(), site(true, 20, 0));
        st.sites.insert("x.com".into(), site(false, 0, 0));
        st.apps.push("Discord".into());
        let mut sess = LiveSession::default();
        sess.phase = "focus".into();
        sess.label = "Physics".into();
        sess.started_at = now - 1000;
        sess.planned_end = now + 1_500_000;
        st.session = Some(sess);

        let p = build_native_policy(&st, now);
        assert_eq!(p.blocked, vec!["youtube.com".to_string()]);
        assert!(p.block_all);
        assert_eq!(p.reason, "Physics");
        assert_eq!(p.until_ms, (now + 1_500_000) as f64);
        assert!(p.apps_active);
        assert_eq!(p.blocked_apps, vec!["Discord".to_string()]);
        assert_eq!(
            p.sites,
            vec![SiteRule { host: "youtube.com".into(), limit_min: 20.0 }]
        );

        // Idle state: nothing blocked, no reason, apps inactive.
        let idle = State::new(now);
        let p = build_native_policy(&idle, now);
        assert!(p.blocked.is_empty());
        assert!(!p.block_all);
        assert!(!p.apps_active);
        assert_eq!(p.reason, "");
    }
}
