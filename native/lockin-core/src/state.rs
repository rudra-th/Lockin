use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{Datelike, Duration, Local};
use serde::{Deserialize, Serialize};

use crate::format::{date_key, parse_date};
use crate::model::*;
use crate::palette::{validate_activity_name, Brush};
use crate::schedule::{normalize_schedule, parse_hm, span_min, to_hm, Schedule};

static SEQ: AtomicU64 = AtomicU64::new(1);

pub fn uid(prefix: &str) -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}_{ms:x}_{n:x}")
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Local calendar day `YYYY-MM-DD` for a unix-millisecond timestamp.
pub fn key_of_ms(ms: i64) -> String {
    match chrono::DateTime::from_timestamp_millis(ms) {
        Some(dt) => date_key(dt.with_timezone(&Local).date_naive()),
        None => crate::format::today_key(),
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    pub v: i64,
    pub created_at: i64,
    pub profile: Profile,
    pub settings: Settings,
    pub schedules: Vec<Schedule>,
    pub activities: Vec<Activity>,
    pub tasks: Vec<Task>,
    pub sessions: Vec<FocusRecord>,
    pub sites: BTreeMap<String, Site>,
    pub manual_until: i64,
    pub apps: Vec<String>,
    pub session: Option<LiveSession>,
    pub fired: BTreeMap<String, serde_json::Value>,
    pub debriefs: BTreeMap<String, Debrief>,
    pub ui: UiState,
    pub flags: Flags,
}

impl Default for State {
    fn default() -> Self {
        Self {
            v: 1,
            created_at: 0,
            profile: Profile::default(),
            settings: Settings::default(),
            schedules: Vec::new(),
            activities: Vec::new(),
            tasks: Vec::new(),
            sessions: Vec::new(),
            sites: BTreeMap::new(),
            manual_until: 0,
            apps: Vec::new(),
            session: None,
            fired: BTreeMap::new(),
            debriefs: BTreeMap::new(),
            ui: UiState::default(),
            flags: Flags::default(),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct EndOutcome {
    pub record: Option<FocusRecord>,
    pub discarded: bool,
}

/// Result of the wall-clock session check (`advance_session`).
#[derive(Clone, Debug, PartialEq)]
pub enum Advance {
    None,
    FocusStart { round: i64 },
    BreakStart { round: i64, record: FocusRecord },
    Ended { record: FocusRecord },
}

pub const KEY: &str = "lockin.desktop.v1";

impl State {
    pub fn new(now_ms: i64) -> Self {
        Self {
            created_at: now_ms,
            ..Default::default()
        }
    }

    pub fn from_json_str(raw: &str, now_ms: i64) -> Option<Self> {
        let mut s: State = serde_json::from_str(raw).ok()?;
        s.normalize(now_ms);
        Some(s)
    }

    pub fn normalize(&mut self, now_ms: i64) {
        if self.v <= 0 {
            self.v = 1;
        }
        if self.created_at <= 0 {
            self.created_at = now_ms;
        }
        if self.settings.goal_min <= 0 {
            self.settings.goal_min = 120;
        }
        self.settings.goal_min = self.settings.goal_min.clamp(15, 720);
        if !matches!(self.settings.alarm_tone.as_str(), "bell" | "soft" | "pulse") {
            self.settings.alarm_tone = "bell".into();
        }
        self.settings.week_start = if self.settings.week_start == 0 { 0 } else { 1 };
        self.settings.remind_before = self.settings.remind_before.clamp(0, 30);
        if !matches!(
            self.settings.look.as_str(),
            "study" | "warm" | "nocturne" | "momentum"
        ) {
            self.settings.look = "study".into();
        }
        if !matches!(
            self.settings.accent.as_str(),
            "lime" | "brass" | "violet" | "amber" | "cyan" | "rose"
        ) {
            self.settings.accent = "lime".into();
        }
        if !matches!(self.settings.soundscape.as_str(), "off" | "brown" | "rain") {
            self.settings.soundscape = "off".into();
        }
        if !matches!(self.settings.focus_hold.as_str(), "gentle" | "room") {
            self.settings.focus_hold = "gentle".into();
        }
        let m = &mut self.settings.minimums;
        m.sleep = (m.sleep.clamp(360, 600) / 30) * 30;
        m.study = (m.study.clamp(60, 600) / 30) * 30;
        for d in self.debriefs.values_mut() {
            if d.note.chars().count() > 600 {
                d.note = d.note.chars().take(600).collect();
            }
        }

        let schedules = std::mem::take(&mut self.schedules);
        self.schedules = schedules
            .into_iter()
            .filter_map(|s| serde_json::to_value(s).ok())
            .filter_map(normalize_schedule)
            .collect();

        self.activities.retain(|a| !a.id.is_empty() && !a.name.trim().is_empty());
        for a in &mut self.activities {
            let k = kind_of(&a.kind).to_string();
            a.kind = k;
            a.name = a.name.trim().to_string();
        }

        self.tasks.retain(|t| !t.text.trim().is_empty());
        self.sessions.retain(|r| r.sec > 0 && !r.day.is_empty());
        if self.sessions.len() > 800 {
            let cut = self.sessions.len() - 800;
            self.sessions.drain(0..cut);
        }

        if let Some(s) = &mut self.session {
            if s.id.is_empty() {
                self.session = None;
            } else {
                let mode = match s.mode.as_str() {
                    "pomo" => "pomo",
                    "stop" => "stop",
                    _ => "timer",
                };
                s.mode = mode.into();
                s.phase = if s.phase == "break" { "break" } else { "focus" }.into();
                s.min = s.min.clamp(1, 240);
                s.break_min = s.break_min.clamp(1, 60);
                s.rounds = if s.mode == "pomo" { s.rounds.clamp(1, 10) } else { 1 };
                s.round = s.round.clamp(1, s.rounds.max(1));
            }
        }
        if self.ui.last_min <= 0 {
            self.ui.last_min = 25;
        }
        self.ui.last_min = self.ui.last_min.clamp(1, 240);
        if self.ui.last_pomo_min <= 0 {
            self.ui.last_pomo_min = 25;
        }
        self.ui.last_pomo_min = self.ui.last_pomo_min.clamp(1, 240);
        if self.ui.last_break_min <= 0 {
            self.ui.last_break_min = 5;
        }
        self.ui.last_break_min = self.ui.last_break_min.clamp(1, 60);
        if self.ui.last_rounds <= 0 {
            self.ui.last_rounds = 4;
        }
        self.ui.last_rounds = self.ui.last_rounds.clamp(1, 10);
        if !matches!(self.ui.last_mode.as_str(), "timer" | "pomo" | "stop") {
            self.ui.last_mode = "timer".into();
        }
        self.apps.retain(|a| !a.trim().is_empty());
    }

    pub fn to_json_pretty(&self) -> String {
        serde_json::to_string_pretty(self).unwrap_or_else(|_| "{}".into())
    }

    /* ---------- demo ---------- */

    pub fn demo(now_ms: i64) -> Self {
        let today = match key_of_ms(now_ms).as_str().parse::<String>() {
            Ok(k) => parse_date(&k).unwrap_or_else(crate::format::today_date),
            Err(_) => crate::format::today_date(),
        };
        let exam_date = date_key(today + Duration::days(132));
        let mut st = State::new(now_ms);
        st.flags.onboarded = true;
        st.profile = Profile {
            name: "Aarav".into(),
            exam: "JEE Advanced".into(),
            exam_date,
        };
        st.settings.goal_min = 240;
        st.schedules = vec![
            Schedule {
                id: "demo1".into(),
                name: "Deep work".into(),
                start: "06:30".into(),
                end: "08:30".into(),
                days: vec![1, 2, 3, 4, 5, 6],
                enabled: true,
                alarm: true,
                end_alert: true,
                remind: 5,
                kind: "study".into(),
                created_at: now_ms,
                ..Default::default()
            },
            Schedule {
                id: "demo2".into(),
                name: "Lectures".into(),
                start: "10:00".into(),
                end: "12:30".into(),
                days: vec![1, 3, 5],
                enabled: true,
                alarm: false,
                end_alert: false,
                remind: 0,
                kind: "study".into(),
                created_at: now_ms,
                ..Default::default()
            },
            Schedule {
                id: "demo3".into(),
                name: "Coaching".into(),
                start: "16:00".into(),
                end: "18:30".into(),
                days: vec![1, 2, 3, 4, 5, 6],
                enabled: true,
                alarm: true,
                end_alert: true,
                remind: 10,
                kind: "other".into(),
                created_at: now_ms,
                ..Default::default()
            },
            Schedule {
                id: "demo4".into(),
                name: "Revision".into(),
                start: "21:00".into(),
                end: "22:15".into(),
                days: vec![0, 1, 2, 3, 4, 5, 6],
                enabled: true,
                alarm: false,
                end_alert: false,
                remind: 0,
                kind: "study".into(),
                created_at: now_ms,
                ..Default::default()
            },
            Schedule {
                id: "demo5".into(),
                name: "Sleep".into(),
                start: "23:00".into(),
                end: "06:00".into(),
                days: vec![0, 1, 2, 3, 4, 5, 6],
                enabled: true,
                alarm: false,
                end_alert: false,
                remind: 0,
                kind: "sleep".into(),
                created_at: now_ms,
                ..Default::default()
            },
            Schedule {
                id: "demo6".into(),
                name: "Lunch + reset".into(),
                start: "12:30".into(),
                end: "13:30".into(),
                days: vec![0, 1, 2, 3, 4, 5, 6],
                enabled: true,
                alarm: false,
                end_alert: false,
                remind: 0,
                kind: "rest".into(),
                created_at: now_ms,
                ..Default::default()
            },
        ];
        st.activities = vec![
            Activity {
                id: "act_demo1".into(),
                name: "Gym".into(),
                kind: "rest".into(),
            },
            Activity {
                id: "act_demo2".into(),
                name: "Mock test".into(),
                kind: "study".into(),
            },
        ];
        st.tasks = vec![
            Task {
                id: "task_demo1".into(),
                text: "Revise thermodynamics notes".into(),
                done: false,
                created_at: now_ms,
            },
            Task {
                id: "task_demo2".into(),
                text: "Physics mock — 30 questions".into(),
                done: false,
                created_at: now_ms,
            },
            Task {
                id: "task_demo3".into(),
                text: "Review yesterday's error log".into(),
                done: true,
                created_at: now_ms,
            },
        ];
        let per_day = [5400_i64, 9600, 7200, 12600, 4200, 10800, 6600];
        for (i, sec) in per_day.iter().enumerate() {
            let day = date_key(today - Duration::days(i as i64));
            let start_h = 7 + (i as i64 % 3) * 3;
            let start_ms = Local::now()
                .date_naive()
                .and_hms_opt(start_h as u32, 0, 0)
                .map(|d| d.and_local_timezone(Local).single())
                .flatten()
                .map(|d| d.timestamp_millis())
                .unwrap_or(now_ms)
                .min(now_ms);
            st.sessions.push(FocusRecord {
                id: format!("ses_demo{i}"),
                started_at: start_ms,
                ended_at: start_ms + sec * 1000,
                day,
                sec: *sec,
                mode: "timer".into(),
                label: if i % 2 == 0 { "Deep work".into() } else { "Revision".into() },
                task_ids: Vec::new(),
                ended_early: false,
                recall: String::new(),
            });
        }
        st.sessions.sort_by_key(|r| r.started_at);
        st
    }

    /* ---------- schedules ---------- */

    pub fn add_schedule(&mut self, mut s: Schedule, now_ms: i64) -> Option<String> {
        if s.id.trim().is_empty() {
            s.id = uid("sch");
        }
        if s.created_at <= 0 {
            s.created_at = now_ms;
        }
        let normalized = normalize_schedule(serde_json::to_value(s).ok()?)?;
        let id = normalized.id.clone();
        self.schedules.push(normalized);
        Some(id)
    }

    pub fn update_schedule(&mut self, s: Schedule) -> bool {
        let Some(n) = serde_json::to_value(s).ok().and_then(normalize_schedule) else {
            return false;
        };
        if let Some(pos) = self.schedules.iter().position(|x| x.id == n.id) {
            self.schedules[pos] = n;
            true
        } else {
            false
        }
    }

    pub fn delete_schedule(&mut self, id: &str) {
        self.schedules.retain(|s| s.id != id);
    }

    pub fn toggle_schedule(&mut self, id: &str) {
        if let Some(s) = self.schedules.iter_mut().find(|s| s.id == id) {
            s.enabled = !s.enabled;
        }
    }

    pub fn blocked_overlap(&self, draft: &Schedule, ignore_id: Option<&str>) -> Option<Schedule> {
        let a_start = parse_hm(&draft.start)?;
        let a_end = parse_hm(&draft.end)?;
        let a_span = span_min(a_start, a_end);
        if a_span <= 0 {
            return None;
        }
        for b in &self.schedules {
            if Some(b.id.as_str()) == ignore_id || !b.enabled {
                continue;
            }
            if !b.days.iter().any(|d| draft.days.contains(d)) {
                continue;
            }
            let (Some(b_start), Some(b_end)) = (parse_hm(&b.start), parse_hm(&b.end)) else {
                continue;
            };
            let b_span = span_min(b_start, b_end);
            if b_span <= 0 {
                continue;
            }
            if a_start < b_start + b_span && b_start < a_start + a_span {
                return Some(b.clone());
            }
        }
        None
    }

    /* ---------- timetable paint / erase ---------- */

    fn cut_schedules(&mut self, ops: &[(u8, i64, i64)]) -> usize {
        if ops.is_empty() {
            return 0;
        }
        let old = std::mem::take(&mut self.schedules);
        let mut out: Vec<Schedule> = Vec::new();
        let mut changed_total = 0usize;

        for s in old {
            let (Some(s_start), Some(s_end)) = (parse_hm(&s.start), parse_hm(&s.end)) else {
                out.push(s);
                continue;
            };
            let span = span_min(s_start, s_end);
            if span <= 0 {
                out.push(s);
                continue;
            }
            let iv_start = s_start;
            let iv_end = s_start + span;

            let active_days: Vec<u8> = if let Some(d) = s.date.as_deref().and_then(parse_date) {
                vec![d.weekday().num_days_from_sunday() as u8]
            } else {
                s.days.clone()
            };
            if active_days.is_empty() {
                out.push(s);
                continue;
            }

            let mut clean_days: Vec<u8> = Vec::new();
            let mut pieces: Vec<(u8, i64, i64)> = Vec::new(); // (weekday, abs start, abs end)
            let mut touched = false;

            for &wd in &active_days {
                let mut windows: Vec<(i64, i64)> = Vec::new();
                for &(op_day, cs, ce) in ops {
                    if op_day == wd {
                        windows.push((cs, ce));
                    }
                    if ((wd + 1) % 7) == op_day {
                        windows.push((cs + 1440, ce + 1440));
                    }
                }
                let mut segments = vec![(iv_start, iv_end)];
                for (cs, ce) in windows {
                    if ce <= cs {
                        continue;
                    }
                    let mut next = Vec::new();
                    for (a, b) in segments {
                        if ce <= a || cs >= b {
                            next.push((a, b));
                        } else {
                            if a < cs {
                                next.push((a, cs));
                            }
                            if ce < b {
                                next.push((ce, b));
                            }
                        }
                    }
                    segments = next;
                }
                // Drop pieces entirely in the following day's spill; they are
                // represented by the next day's own block, not a shifted one.
                segments.retain(|(a, b)| b > a && *a < 1440);
                if segments.len() == 1 && segments[0] == (iv_start, iv_end) {
                    clean_days.push(wd);
                } else {
                    touched = true;
                    for (a, b) in segments {
                        pieces.push((wd, a, b));
                    }
                }
            }

            if !touched {
                out.push(s);
                continue;
            }
            changed_total += 1;

            let mut original_used = false;
            let mut next_id = |prefer_original: bool| -> String {
                if prefer_original && !original_used {
                    original_used = true;
                    s.id.clone()
                } else {
                    uid("sch")
                }
            };

            if !clean_days.is_empty() {
                let mut keep = s.clone();
                keep.id = next_id(true);
                keep.days = clean_days;
                if keep.date.is_some() {
                    // A pinned-date block belongs to one weekday only; this
                    // branch is defensive.
                    keep.date = s.date.clone();
                }
                out.push(keep);
            }
            for (wd, a, b) in pieces {
                let start_clock = a.rem_euclid(1440);
                let end_clock = b.rem_euclid(1440);
                let new_span = b - a;
                if new_span <= 0 {
                    continue;
                }
                let mut piece = s.clone();
                piece.id = next_id(true);
                piece.start = to_hm(start_clock);
                piece.end = to_hm(end_clock);
                piece.days = vec![wd];
                if piece.date.is_some() {
                    piece.date = s.date.clone();
                }
                out.push(piece);
            }
        }
        self.schedules = out;
        changed_total
    }

    /// Paint a range on every given weekday, trimming conflicting blocks.
    pub fn paint_range(
        &mut self,
        brush: &Brush,
        days: &[u8],
        start_min: i64,
        end_min: i64,
        now_ms: i64,
    ) -> Option<String> {
        let days: Vec<u8> = {
            let mut d: Vec<u8> = days.iter().copied().filter(|x| *x <= 6).collect();
            d.sort_unstable();
            d.dedup();
            d
        };
        if days.is_empty() {
            return None;
        }
        let start = parse_hm(&to_hm(start_min))?;
        let end = parse_hm(&to_hm(end_min))?;
        let span = span_min(start, end);
        if span <= 0 {
            return None;
        }
        let ops: Vec<(u8, i64, i64)> = days.iter().map(|d| (*d, start, start + span)).collect();
        self.cut_schedules(&ops);
        let mut s = Schedule {
            id: uid("sch"),
            name: brush.name.clone(),
            start: to_hm(start),
            end: to_hm(end),
            days,
            enabled: true,
            alarm: brush.alarm,
            end_alert: brush.end_alert,
            remind: brush.remind,
            date: None,
            kind: kind_of(&brush.kind).to_string(),
            created_at: now_ms,
            lock: brush.lock.clone(),
        };
        s.lock = match s.lock.as_str() {
            "apps" => "apps".into(),
            "phone" => "phone".into(),
            _ => "off".into(),
        };
        let id = s.id.clone();
        self.schedules.push(s);
        Some(id)
    }

    /// Erase a range on every given weekday, splitting/trimming blocks.
    pub fn erase_range(&mut self, days: &[u8], start_min: i64, end_min: i64) -> usize {
        let mut days: Vec<u8> = days.iter().copied().filter(|x| *x <= 6).collect();
        days.sort_unstable();
        days.dedup();
        if days.is_empty() {
            return 0;
        }
        let start = (start_min.rem_euclid(1440)) as i64;
        let end = (end_min.rem_euclid(1440)) as i64;
        let span = span_min(start, end);
        if span <= 0 {
            return 0;
        }
        let ops: Vec<(u8, i64, i64)> = days.iter().map(|d| (*d, start, start + span)).collect();
        self.cut_schedules(&ops)
    }

    /* ---------- activities ---------- */

    pub fn add_activity(&mut self, raw_name: &str, kind: &str) -> Result<Activity, String> {
        let name = validate_activity_name(raw_name, &self.activities)?;
        let a = Activity {
            id: uid("act"),
            name,
            kind: kind_of(kind).to_string(),
        };
        self.activities.push(a.clone());
        Ok(a)
    }

    pub fn remove_activity(&mut self, id: &str) -> Option<Activity> {
        if !id.starts_with("act_") {
            return None;
        }
        let pos = self.activities.iter().position(|a| a.id == id)?;
        Some(self.activities.remove(pos))
    }

    pub fn restore_activity(&mut self, a: Activity) {
        if !self.activities.iter().any(|x| x.id == a.id) {
            self.activities.push(a);
        }
    }

    pub fn activity_by_id(&self, id: &str) -> Option<&Activity> {
        self.activities.iter().find(|a| a.id == id)
    }

    /* ---------- tasks ---------- */

    pub fn add_task(&mut self, raw: &str, now_ms: i64) -> Option<Task> {
        let text: String = raw.trim().chars().take(140).collect();
        if text.is_empty() {
            return None;
        }
        let t = Task {
            id: uid("task"),
            text,
            done: false,
            created_at: now_ms,
        };
        self.tasks.push(t.clone());
        Some(t)
    }

    pub fn toggle_task(&mut self, id: &str) {
        if let Some(t) = self.tasks.iter_mut().find(|t| t.id == id) {
            t.done = !t.done;
        }
    }

    pub fn remove_task(&mut self, id: &str) {
        self.tasks.retain(|t| t.id != id);
    }

    pub fn clear_done_tasks(&mut self) {
        self.tasks.retain(|t| !t.done);
    }

    /* ---------- blocking ---------- */

    pub fn add_site(&mut self, raw: &str, limit_min: i64, now_ms: i64) -> Option<String> {
        let host = normalize_host(raw)?;
        if !host.contains('.') || host.contains(' ') {
            return None;
        }
        let entry = self.sites.entry(host.clone()).or_insert_with(|| Site {
            on: true,
            min: 0,
            until: 0,
            added_at: now_ms,
        });
        entry.on = true;
        if limit_min > 0 {
            entry.min = limit_min.clamp(0, 1440);
        }
        Some(host)
    }

    pub fn toggle_site(&mut self, host: &str) {
        if let Some(s) = self.sites.get_mut(host) {
            s.on = !s.on;
        }
    }

    pub fn remove_site(&mut self, host: &str) {
        self.sites.remove(host);
    }

    pub fn add_app(&mut self, raw: &str) -> Option<String> {
        let name = raw.trim().chars().take(40).collect::<String>();
        if name.is_empty() {
            return None;
        }
        if !self.apps.iter().any(|a| a.eq_ignore_ascii_case(&name)) {
            self.apps.push(name.clone());
        }
        Some(name)
    }

    pub fn remove_app(&mut self, name: &str) {
        self.apps.retain(|a| !a.eq_ignore_ascii_case(name));
    }

    /* ---------- focus sessions ---------- */

    pub fn start_session(
        &mut self,
        mode: &str,
        min: i64,
        break_min: i64,
        rounds: i64,
        label: &str,
        task_ids: Vec<String>,
        now_ms: i64,
    ) -> bool {
        if self.session.is_some() {
            return false;
        }
        if !matches!(mode, "timer" | "pomo" | "stop") {
            return false;
        }
        let timed = mode != "stop";
        let focus_min = if min <= 0 { 25 } else { min.clamp(1, 240) };
        let round_count = if mode == "pomo" {
            if rounds <= 0 {
                4
            } else {
                rounds.clamp(1, 10)
            }
        } else {
            1
        };
        let brk = if break_min <= 0 { 5 } else { break_min.clamp(1, 60) };
        let label: String = label.trim().chars().take(80).collect();
        self.session = Some(LiveSession {
            id: uid("live"),
            mode: mode.into(),
            min: focus_min,
            break_min: brk,
            rounds: round_count,
            round: 1,
            phase: "focus".into(),
            started_at: now_ms,
            planned_end: if timed { now_ms + focus_min * 60_000 } else { 0 },
            paused_at: 0,
            break_ends_at: 0,
            label,
            task_ids,
        });
        true
    }

    pub fn pause_session(&mut self, now_ms: i64) -> bool {
        let Some(s) = &mut self.session else { return false };
        if s.phase != "focus" || s.paused_at > 0 {
            return false;
        }
        s.paused_at = now_ms;
        true
    }

    pub fn resume_session(&mut self, now_ms: i64) -> bool {
        let Some(s) = &mut self.session else { return false };
        if s.paused_at <= 0 {
            return false;
        }
        let delta = (now_ms - s.paused_at).max(0);
        s.started_at += delta;
        if s.planned_end > 0 {
            s.planned_end += delta;
        }
        if s.break_ends_at > 0 {
            s.break_ends_at += delta;
        }
        s.paused_at = 0;
        true
    }

    pub fn live_seconds(&self, now_ms: i64) -> i64 {
        match &self.session {
            Some(s) => live_seconds(s, now_ms),
            None => 0,
        }
    }

    pub fn remaining_seconds(&self, now_ms: i64) -> i64 {
        match &self.session {
            Some(s) => remaining_seconds(s, now_ms),
            None => 0,
        }
    }

    pub fn push_record(&mut self, rec: FocusRecord) {
        self.sessions.push(rec);
        if self.sessions.len() > 800 {
            let cut = self.sessions.len() - 800;
            self.sessions.drain(0..cut);
        }
    }

    /// Wall-clock session transitions. Ported from the desktop store's
    /// `advanceSession`: break -> focus, focus timer finished -> record and
    /// either start a pomodoro break, finish, or for a stopwatch do nothing.
    pub fn advance_session(&mut self, now_ms: i64) -> Advance {
        let Some(session) = self.session.clone() else {
            return Advance::None;
        };
        if session.paused_at > 0 {
            return Advance::None;
        }
        if session.phase == "break" {
            if now_ms < session.break_ends_at {
                return Advance::None;
            }
            let s = self.session.as_mut().unwrap();
            s.round = (s.round + 1).min(s.rounds.max(1));
            s.phase = "focus".into();
            s.started_at = now_ms;
            s.planned_end = if s.mode == "stop" {
                0
            } else {
                now_ms + s.min * 60_000
            };
            s.paused_at = 0;
            s.break_ends_at = 0;
            return Advance::FocusStart { round: s.round };
        }
        if session.mode == "stop" || session.planned_end <= 0 || now_ms < session.planned_end {
            return Advance::None;
        }
        let planned = (((session.planned_end - session.started_at) as f64) / 1000.0)
            .round()
            .max(1.0) as i64;
        let rec = FocusRecord {
            id: uid("ses"),
            started_at: session.started_at,
            ended_at: session.planned_end,
            day: key_of_ms(session.started_at),
            sec: planned,
            mode: session.mode.clone(),
            label: session.label.clone(),
            task_ids: session.task_ids.clone(),
            ended_early: false,
            recall: String::new(),
        };
        self.push_record(rec.clone());
        if session.mode == "pomo" && session.round < session.rounds.max(1) {
            let s = self.session.as_mut().unwrap();
            s.phase = "break".into();
            s.break_ends_at = now_ms + session.break_min * 60_000;
            s.paused_at = 0;
            return Advance::BreakStart {
                round: session.round,
                record: rec,
            };
        }
        self.session = None;
        Advance::Ended { record: rec }
    }

    pub fn skip_break(&mut self, now_ms: i64) -> bool {
        let Some(s) = self.session.as_mut() else { return false };
        if s.phase != "break" {
            return false;
        }
        s.round = (s.round + 1).min(s.rounds.max(1));
        s.phase = "focus".into();
        s.started_at = now_ms;
        s.planned_end = if s.mode == "stop" { 0 } else { now_ms + s.min * 60_000 };
        s.paused_at = 0;
        s.break_ends_at = 0;
        true
    }

    pub fn end_session(&mut self, now_ms: i64) -> Option<EndOutcome> {
        let s = self.session.take()?;
        let sec = live_seconds(&s, now_ms);
        if sec < 20 {
            return Some(EndOutcome {
                record: None,
                discarded: true,
            });
        }
        let ended_at = if s.paused_at > 0 { s.paused_at } else { now_ms };
        let rec = FocusRecord {
            id: uid("ses"),
            started_at: s.started_at,
            ended_at,
            day: key_of_ms(s.started_at),
            sec,
            mode: s.mode.clone(),
            label: s.label.clone(),
            task_ids: s.task_ids.clone(),
            ended_early: true,
            recall: String::new(),
        };
        self.push_record(rec.clone());
        Some(EndOutcome {
            record: Some(rec),
            discarded: false,
        })
    }

    /* ---------- derived numbers ---------- */

    pub fn day_seconds(&self, key: &str, now_ms: i64) -> i64 {
        let mut total: i64 = self
            .sessions
            .iter()
            .filter(|r| r.day == key)
            .map(|r| r.sec)
            .sum();
        if let Some(s) = &self.session {
            if s.phase == "focus" && key_of_ms(s.started_at) == key {
                total += live_seconds(s, now_ms);
            }
        }
        total
    }

    pub fn today_seconds(&self, now_ms: i64) -> i64 {
        self.day_seconds(&key_of_ms(now_ms), now_ms)
    }

    pub fn today_minutes(&self, now_ms: i64) -> i64 {
        self.today_seconds(now_ms) / 60
    }

    pub fn goal_seconds(&self) -> i64 {
        self.settings.goal_min.max(1) * 60
    }

    pub fn day_met(&self, key: &str, now_ms: i64) -> bool {
        self.day_seconds(key, now_ms) >= self.goal_seconds()
    }

    pub fn streak(&self, now_ms: i64) -> i64 {
        let today = key_of_ms(now_ms);
        let mut offset = if self.day_met(&today, now_ms) { 0 } else { 1 };
        let mut count = 0;
        let today_date = key_of_ms(now_ms)
            .parse::<String>()
            .ok()
            .and_then(|k| parse_date(&k))
            .unwrap_or_else(crate::format::today_date);
        while offset < 400 {
            let d = date_key(today_date - Duration::days(offset as i64));
            if self.day_met(&d, now_ms) {
                count += 1;
                offset += 1;
            } else {
                break;
            }
        }
        count
    }

    pub fn total_seconds(&self) -> i64 {
        self.sessions.iter().map(|r| r.sec).sum()
    }

    pub fn last_days(&self, now_ms: i64, n: i64) -> Vec<(String, i64)> {
        let today = parse_date(&key_of_ms(now_ms)).unwrap_or_else(crate::format::today_date);
        let mut out = Vec::new();
        for i in (0..n.max(1)).rev() {
            let key = date_key(today - Duration::days(i));
            let v = self.day_seconds(&key, now_ms);
            out.push((key, v));
        }
        out
    }

    pub fn week_seconds(&self, now_ms: i64) -> i64 {
        let today = parse_date(&key_of_ms(now_ms)).unwrap_or_else(crate::format::today_date);
        let start = crate::format::week_start_date(today, self.settings.week_start);
        let mut total = 0;
        for i in 0..7 {
            let key = date_key(start + Duration::days(i));
            total += self.day_seconds(&key, now_ms);
        }
        total
    }
}

pub fn live_seconds(s: &LiveSession, now_ms: i64) -> i64 {
    if s.phase != "focus" {
        return 0;
    }
    let reference = if s.paused_at > 0 { s.paused_at } else { now_ms };
    if s.planned_end > 0 && reference > s.planned_end && s.mode != "pomo" {
        ((s.planned_end - s.started_at) / 1000).max(0)
    } else {
        ((reference - s.started_at) / 1000).max(0)
    }
}

pub fn remaining_seconds(s: &LiveSession, now_ms: i64) -> i64 {
    if s.phase == "break" {
        return ((s.break_ends_at - now_ms) as f64 / 1000.0).ceil().max(0.0) as i64;
    }
    if s.mode == "stop" {
        return 0;
    }
    let reference = if s.paused_at > 0 { s.paused_at } else { now_ms };
    ((s.planned_end - reference) as f64 / 1000.0).ceil().max(0.0) as i64
}

pub fn normalize_host(raw: &str) -> Option<String> {
    let mut s = raw.trim().to_lowercase();
    if let Some(pos) = s.find("://") {
        s = s[pos + 3..].to_string();
    }
    if let Some(pos) = s.find('/') {
        s.truncate(pos);
    }
    if let Some(pos) = s.find('?') {
        s.truncate(pos);
    }
    if let Some(pos) = s.find('#') {
        s.truncate(pos);
    }
    let s = s.strip_prefix("www.").unwrap_or(&s).to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

/// Build a demo aligned with the desktop walkthrough, used only by `--demo`.
pub fn demo_tasks() -> Vec<(&'static str, bool)> {
    vec![
        ("Revise thermodynamics notes", false),
        ("Physics mock — 30 questions", false),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::palette::Brush;
    use chrono::TimeZone;

    fn at(h: u32, m: u32) -> i64 {
        chrono::Local
            .with_ymd_and_hms(2026, 12, 31, h, m, 0)
            .single()
            .unwrap()
            .timestamp_millis()
    }

    fn brush(name: &str, kind: &str) -> Brush {
        Brush {
            id: "b1".into(),
            name: name.into(),
            kind: kind.into(),
            alarm: true,
            end_alert: true,
            remind: 5,
            lock: "off".into(),
        }
    }

    #[test]
    fn defaults_and_clamps_survive_bad_json() {
        let raw = r#"{ "settings": { "goalMin": 5, "alarmTone": "gong" }, "schedules": [ { "id":"x", "name":"Bad", "start":"10:00", "end":"10:00", "days":[1] } ] }"#;
        let s = State::from_json_str(raw, 1000).unwrap();
        assert_eq!(s.settings.goal_min, 15);
        assert_eq!(s.settings.alarm_tone, "bell");
        assert!(s.schedules.is_empty());
        assert_eq!(s.created_at, 1000);
    }

    #[test]
    fn session_flow_records_and_discards() {
        let mut s = State::new(0);
        assert!(s.start_session("timer", 25, 5, 4, "Deep work", vec![], 0));
        assert!(!s.start_session("timer", 25, 5, 4, "again", vec![], 0));
        assert_eq!(s.live_seconds(60_000), 60);
        assert_eq!(s.remaining_seconds(60_000), 24 * 60);
        assert!(s.pause_session(60_000));
        assert!(!s.pause_session(120_000));
        assert_eq!(s.live_seconds(999_000), 60);
        assert!(s.resume_session(120_000));
        assert_eq!(s.remaining_seconds(180_000), 23 * 60);
        let out = s.end_session(10_000);
        assert!(out.unwrap().discarded);
        assert!(s.sessions.is_empty());

        s.start_session("timer", 25, 5, 4, "Deep work", vec!["t1".into()], 0);
        let out = s.end_session(60_000).unwrap();
        assert!(!out.discarded);
        let rec = out.record.unwrap();
        assert_eq!(rec.sec, 60);
        assert_eq!(rec.label, "Deep work");
        assert!(rec.ended_early);
        assert!(s.session.is_none());
        assert_eq!(s.total_seconds(), 60);
    }

    #[test]
    fn timer_caps_at_planned_end_and_stopwatch_runs() {
        let mut s = State::new(0);
        s.start_session("timer", 1, 5, 4, "", vec![], 0);
        assert_eq!(s.live_seconds(10 * 60_000), 60);
        s.end_session(10 * 60_000);
        s.start_session("stop", 25, 5, 4, "", vec![], 0);
        assert_eq!(s.remaining_seconds(50_000), 0);
        assert_eq!(s.live_seconds(50_000), 50);
    }

    #[test]
    fn pomodoro_walks_focus_break_rounds() {
        let mut s = State::new(0);
        s.start_session("pomo", 25, 5, 2, "", vec![], 0);
        match s.advance_session(25 * 60_000) {
            Advance::BreakStart { round, record } => {
                assert_eq!(round, 1);
                assert_eq!(record.sec, 25 * 60);
                assert!(!record.ended_early);
            }
            other => panic!("unexpected {other:?}"),
        }
        let live = s.session.as_ref().unwrap();
        assert_eq!(live.phase, "break");
        assert_eq!(s.remaining_seconds(26 * 60_000), 4 * 60);
        match s.advance_session(30 * 60_000) {
            Advance::FocusStart { round } => assert_eq!(round, 2),
            other => panic!("unexpected {other:?}"),
        }
        let live = s.session.as_ref().unwrap();
        assert_eq!(live.phase, "focus");
        assert_eq!(live.round, 2);
        assert_eq!(live.started_at, 30 * 60_000);
        // Pause freezes the countdown.
        s.pause_session(31 * 60_000);
        let rem = s.remaining_seconds(31 * 60_000);
        assert_eq!(s.advance_session(999_000), Advance::None);
        assert_eq!(s.session.as_ref().unwrap().phase, "focus");
        assert_eq!(s.remaining_seconds(500_000), rem);
        s.resume_session(31 * 60_000);
        // Last round finishes the session and records the completed segment.
        let before = s.sessions.len();
        match s.advance_session(4_000_000) {
            Advance::Ended { record } => assert_eq!(record.sec, 25 * 60),
            other => panic!("unexpected {other:?}"),
        }
        assert!(s.session.is_none());
        assert_eq!(s.sessions.len(), before + 1);
    }

    #[test]
    fn timer_completes_and_stopwatch_stays_open() {
        let mut s = State::new(0);
        s.start_session("timer", 1, 5, 4, "Read", vec![], 0);
        match s.advance_session(60_000) {
            Advance::Ended { record } => {
                assert_eq!(record.sec, 60);
                assert!(record.label == "Read");
                assert!(!record.ended_early);
            }
            other => panic!("unexpected {other:?}"),
        }
        assert!(s.session.is_none());
        s.start_session("stop", 25, 5, 4, "", vec![], 0);
        assert_eq!(s.advance_session(10_000_000), Advance::None);
        assert!(s.session.is_some());
    }

    #[test]
    fn streak_counts_from_yesterday_when_today_unmet() {
        let mut s = State::new(0);
        s.settings.goal_min = 60;
        let now = at(20, 0);
        let today = key_of_ms(now);
        let today_date = parse_date(&today).unwrap();
        for i in 1..=3 {
            s.sessions.push(FocusRecord {
                id: format!("r{i}"),
                day: date_key(today_date - Duration::days(i)),
                sec: 3600,
                ..Default::default()
            });
        }
        assert_eq!(s.streak(now), 3);
        s.sessions.push(FocusRecord {
            id: "rt".into(),
            day: today.clone(),
            sec: 3600,
            ..Default::default()
        });
        assert_eq!(s.streak(now), 4);
        assert_eq!(s.day_seconds(&today, now), 3600);
    }

    #[test]
    fn paint_trims_and_erase_splits() {
        let mut s = State::new(0);
        let study = Schedule {
            id: "s1".into(),
            name: "Deep work".into(),
            start: "09:00".into(),
            end: "12:00".into(),
            days: vec![1],
            kind: "study".into(),
            ..Default::default()
        };
        s.schedules.push(study);
        // Paint rest 10:00-11:00 Monday; trims 09-12 into 09-10 and 11-12.
        let id = s
            .paint_range(&brush("Rest", "rest"), &[1], 10 * 60, 11 * 60, 0)
            .unwrap();
        assert_eq!(s.schedules.len(), 3);
        let rest = s.schedules.iter().find(|x| x.id == id).unwrap();
        assert_eq!((rest.start.as_str(), rest.end.as_str()), ("10:00", "11:00"));
        let ranges: Vec<(String, String)> = s
            .schedules
            .iter()
            .filter(|x| x.id != id)
            .map(|x| (x.start.clone(), x.end.clone()))
            .collect();
        assert!(ranges.contains(&("09:00".into(), "10:00".into())));
        assert!(ranges.contains(&("11:00".into(), "12:00".into())));
        // Erase 09:15-09:45 trims 09-10 to 09:45-10:00.
        assert_eq!(s.erase_range(&[1], 9 * 60 + 15, 9 * 60 + 45), 1);
        let rest_after: Vec<_> = s
            .schedules
            .iter()
            .filter(|x| x.kind == "study" && x.days == vec![1])
            .map(|x| (x.start.clone(), x.end.clone()))
            .collect();
        assert!(rest_after.contains(&("09:45".into(), "10:00".into())));
        // Erase across Tuesday only leaves Monday alone.
        assert_eq!(s.erase_range(&[2], 10 * 60, 11 * 60), 0);
        assert_eq!(s.schedules.iter().filter(|x| x.kind == "rest").count(), 1);
    }

    #[test]
    fn paint_multi_day_and_overnight_spill() {
        let mut s = State::new(0);
        s.schedules.push(Schedule {
            id: "sleep".into(),
            name: "Sleep".into(),
            start: "23:00".into(),
            end: "06:00".into(),
            days: vec![1],
            kind: "sleep".into(),
            ..Default::default()
        });
        // Erase Tuesday 05:00-06:00 trims Monday's overnight spill to 23:00-05:00.
        assert_eq!(s.erase_range(&[2], 5 * 60, 6 * 60), 1);
        assert_eq!(s.schedules.len(), 1);
        assert_eq!(s.schedules[0].start, "23:00");
        assert_eq!(s.schedules[0].end, "05:00");

        // Painting Tue-Thu 08:00-09:00 creates one multi-day block.
        s.paint_range(&brush("Study", "study"), &[2, 3, 4], 8 * 60, 9 * 60, 0);
        let p = s.schedules.iter().find(|x| x.name == "Study").unwrap();
        assert_eq!(p.days, vec![2, 3, 4]);
        assert_eq!((p.start.as_str(), p.end.as_str()), ("08:00", "09:00"));
    }

    #[test]
    fn activities_validate_and_remove_only_saved() {
        let mut s = State::new(0);
        let a = s.add_activity("  Yoga  ", "rest").unwrap();
        assert!(a.id.starts_with("act_"));
        assert_eq!(a.kind, "rest");
        assert_eq!(s.add_activity("yoga", "rest"), Err("You already have that activity.".into()));
        assert_eq!(s.add_activity("study", "study"), Err("You already have that activity.".into()));
        assert!(s.add_activity("", "study").is_err());
        assert!(s.remove_activity("demo").is_none());
        assert!(s.remove_activity(&a.id).is_some());
        assert!(s.activities.is_empty());
    }

    #[test]
    fn tasks_and_sites_crud() {
        let mut s = State::new(0);
        let t = s.add_task(&"x".repeat(200), 0).unwrap();
        assert_eq!(t.text.chars().count(), 140);
        assert!(s.add_task("   ", 0).is_none());
        s.toggle_task(&t.id);
        assert!(s.tasks[0].done);
        s.clear_done_tasks();
        assert!(s.tasks.is_empty());

        assert_eq!(s.add_site("https://www.YouTube.com/watch?v=1", 30, 0).as_deref(), Some("youtube.com"));
        assert_eq!(s.sites["youtube.com"].min, 30);
        s.toggle_site("youtube.com");
        assert!(!s.sites["youtube.com"].on);
        s.remove_site("youtube.com");
        assert!(s.sites.is_empty());
        assert!(s.add_site("nonsense", 0, 0).is_none());
        s.add_app("Discord");
        s.add_app("discord");
        assert_eq!(s.apps.len(), 1);
        s.remove_app("Discord");
        assert!(s.apps.is_empty());
    }

    #[test]
    fn demo_state_is_well_formed() {
        let now = at(20, 0);
        let s = State::demo(now);
        assert_eq!(s.profile.name, "Aarav");
        assert_eq!(s.schedules.len(), 6);
        assert_eq!(s.activities.len(), 2);
        assert!(!s.sessions.is_empty());
        // Round-trips through JSON.
        let json = s.to_json_pretty();
        let back = State::from_json_str(&json, now).unwrap();
        assert_eq!(back.schedules.len(), 6);
        assert_eq!(back.activities.len(), 2);
        assert_eq!(back.sessions.len(), s.sessions.len());
    }
}
