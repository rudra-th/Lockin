use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

use crate::format::{date_key, parse_date};
use crate::model::kind_of;

pub fn parse_hm(raw: &str) -> Option<i64> {
    let (h, m) = raw.trim().split_once(':')?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 {
        return None;
    }
    if !h.chars().all(|c| c.is_ascii_digit()) || !m.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let h: i64 = h.parse().ok()?;
    let m: i64 = m.parse().ok()?;
    if h > 23 || m > 59 {
        return None;
    }
    Some(h * 60 + m)
}

pub fn to_hm(minutes: i64) -> String {
    let m = minutes.clamp(0, 1439);
    format!("{:02}:{:02}", m / 60, m % 60)
}

/// Span in minutes; `end <= start` wraps past midnight. Equal/invalid is 0.
pub fn span_min(start: i64, end: i64) -> i64 {
    if start < 0 || end < 0 {
        return 0;
    }
    if end == start {
        0
    } else if end < start {
        end + 1440 - start
    } else {
        end - start
    }
    .max(0)
}

/// The absolute clock minute (may exceed 1439) at which a block ends.
pub fn clock_end_abs(start: i64, span: i64) -> i64 {
    start + span
}

fn default_true() -> bool {
    true
}

fn default_lock() -> String {
    "off".into()
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Schedule {
    pub id: String,
    pub name: String,
    pub start: String,
    pub end: String,
    pub days: Vec<u8>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub alarm: bool,
    pub end_alert: bool,
    pub remind: i64,
    pub date: Option<String>,
    #[serde(default = "crate::model::default_kind")]
    pub kind: String,
    pub created_at: i64,
    #[serde(default = "default_lock")]
    pub lock: String,
}

impl Default for Schedule {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            start: "09:00".into(),
            end: "10:00".into(),
            days: Vec::new(),
            enabled: true,
            alarm: false,
            end_alert: false,
            remind: 0,
            date: None,
            kind: "other".into(),
            created_at: 0,
            lock: default_lock(),
        }
    }
}

pub fn normalize_schedule(raw: serde_json::Value) -> Option<Schedule> {
    let mut s: Schedule = serde_json::from_value(raw).ok()?;
    let start = parse_hm(&s.start)?;
    let end = parse_hm(&s.end)?;
    if span_min(start, end) <= 0 {
        return None;
    }
    if s.id.trim().is_empty() {
        s.id = crate::state::uid("sch");
    }
    s.name = s.name.trim().to_string();
    if s.name.is_empty() {
        s.name = "Block".into();
    }
    s.start = to_hm(start);
    s.end = to_hm(end);
    s.kind = kind_of(&s.kind).to_string();
    s.lock = match s.lock.as_str() {
        "apps" => "apps".into(),
        "phone" => "phone".into(),
        _ => "off".into(),
    };
    s.remind = s.remind.clamp(0, 120);
    s.days.retain(|d| *d <= 6);
    s.days.sort_unstable();
    s.days.dedup();
    if s.date.as_deref().map(str::trim).unwrap_or("").is_empty() {
        s.date = None;
    }
    Some(s)
}

impl Schedule {
    pub fn start_min(&self) -> Option<i64> {
        parse_hm(&self.start)
    }

    pub fn end_min(&self) -> Option<i64> {
        parse_hm(&self.end)
    }

    pub fn span_minutes(&self) -> i64 {
        match (self.start_min(), self.end_min()) {
            (Some(a), Some(b)) => span_min(a, b),
            _ => 0,
        }
    }

    pub fn is_overnight(&self) -> bool {
        match (self.start_min(), self.end_min()) {
            (Some(a), Some(b)) => b <= a,
            _ => false,
        }
    }

    pub fn occurs_on(&self, date: NaiveDate) -> bool {
        if !self.enabled {
            return false;
        }
        if let Some(pinned) = self.date.as_deref() {
            return pinned == date_key(date);
        }
        let wd = date.weekday().num_days_from_sunday() as u8;
        self.days.contains(&wd)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Occurrence {
    pub schedule_id: String,
    pub name: String,
    pub kind: String,
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
    pub alarm: bool,
    pub end_alert: bool,
    pub remind: i64,
}

impl Occurrence {
    pub fn span_minutes(&self) -> i64 {
        (self.end - self.start).num_minutes()
    }
}

/// All concrete occurrences overlapping `[from, to)`.
pub fn occurrences_between(
    schedules: &[Schedule],
    from: NaiveDateTime,
    to: NaiveDateTime,
) -> Vec<Occurrence> {
    let mut out = Vec::new();
    if to <= from {
        return out;
    }
    let first = from.date() - Duration::days(1);
    let last = to.date();
    let mut day = first;
    while day <= last {
        for s in schedules {
            if !s.occurs_on(day) {
                continue;
            }
            let (Some(hm_start), Some(hm_end)) = (s.start_min(), s.end_min()) else {
                continue;
            };
            let Some(base) = day.and_hms_opt(0, 0, 0) else {
                continue;
            };
            let start = base + Duration::minutes(hm_start);
            let mut end = base + Duration::minutes(hm_end);
            if hm_end <= hm_start {
                end += Duration::days(1);
            }
            if end > from && start < to {
                out.push(Occurrence {
                    schedule_id: s.id.clone(),
                    name: s.name.clone(),
                    kind: s.kind.clone(),
                    start,
                    end,
                    alarm: s.alarm,
                    end_alert: s.end_alert,
                    remind: s.remind,
                });
            }
        }
        day += Duration::days(1);
    }
    out.sort_by_key(|o| o.start);
    out
}

pub fn occurrences_on(schedules: &[Schedule], date: NaiveDate) -> Vec<Occurrence> {
    let Some(from) = date.and_hms_opt(0, 0, 0) else {
        return Vec::new();
    };
    occurrences_between(schedules, from, from + Duration::days(1))
}

pub fn next_occurrence(schedules: &[Schedule], now: NaiveDateTime) -> Option<Occurrence> {
    occurrences_between(schedules, now, now + Duration::days(8))
        .into_iter()
        .next()
}

pub fn parse_date_key(key: &str) -> Option<NaiveDate> {
    parse_date(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sched(start: &str, end: &str, days: Vec<u8>) -> Schedule {
        Schedule {
            id: "s1".into(),
            name: "Study".into(),
            start: start.into(),
            end: end.into(),
            days,
            kind: "study".into(),
            ..Default::default()
        }
    }

    #[test]
    fn parses_clock_times() {
        assert_eq!(parse_hm("09:05"), Some(545));
        assert_eq!(parse_hm("23:59"), Some(1439));
        assert_eq!(parse_hm("24:00"), None);
        assert_eq!(parse_hm("9:5"), None);
        assert_eq!(parse_hm(""), None);
        assert_eq!(to_hm(545), "09:05");
        assert_eq!(to_hm(1440), "23:59");
    }

    #[test]
    fn spans_wrap_at_midnight() {
        assert_eq!(span_min(22 * 60, 6 * 60), 480);
        assert_eq!(span_min(600, 600), 0);
        assert_eq!(span_min(600, 690), 90);
        assert!(sched("23:00", "06:00", vec![1]).is_overnight());
        assert!(!sched("06:00", "08:00", vec![1]).is_overnight());
    }

    #[test]
    fn occurrence_carries_into_next_day() {
        let s = vec![sched("23:00", "06:00", vec![1])];
        let mon = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let occ = occurrences_on(&s, mon);
        assert_eq!(occ.len(), 1);
        assert_eq!(occ[0].start, mon.and_hms_opt(23, 0, 0).unwrap());
        assert_eq!(occ[0].end, (mon + Duration::days(1)).and_hms_opt(6, 0, 0).unwrap());
        assert_eq!(occ[0].span_minutes(), 420);
    }

    #[test]
    fn pinned_date_overrides_weekdays() {
        let mut s = sched("09:00", "10:00", vec![1]);
        s.date = Some("2026-12-29".into());
        let tue = NaiveDate::from_ymd_opt(2026, 12, 29).unwrap();
        let mon = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        assert!(s.occurs_on(tue));
        assert!(!s.occurs_on(mon));
    }

    #[test]
    fn upcoming_sorted_and_skips_disabled() {
        let mut a = sched("23:00", "23:30", vec![1]);
        a.id = "a".into();
        let mut b = sched("08:00", "09:00", vec![1]);
        b.id = "b".into();
        let now = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap().and_hms_opt(0, 0, 0).unwrap();
        let occ = next_occurrence(&[a, b], now).unwrap();
        assert_eq!(occ.schedule_id, "b");
        let mut off = sched("08:00", "09:00", vec![1]);
        off.enabled = false;
        assert!(next_occurrence(&[off.clone()], now).is_none());
    }
}
