use chrono::{Datelike, Duration, Local, NaiveDate};

pub fn date_key(date: NaiveDate) -> String {
    format!("{:04}-{:02}-{:02}", date.year(), date.month(), date.day())
}

pub fn parse_date(key: &str) -> Option<NaiveDate> {
    let mut parts = key.split('-');
    let y: i32 = parts.next()?.parse().ok()?;
    let m: u32 = parts.next()?.parse().ok()?;
    let d: u32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    NaiveDate::from_ymd_opt(y, m, d)
}

pub fn today_key() -> String {
    date_key(Local::now().date_naive())
}

pub fn today_date() -> NaiveDate {
    Local::now().date_naive()
}

/// Days from today until `YYYY-MM-DD`; `None` when blank or unparsable.
pub fn days_until(key: &str) -> Option<i64> {
    let target = parse_date(key.trim())?;
    Some((target - Local::now().date_naive()).num_days())
}

pub fn fmt_duration(sec: i64) -> String {
    let sec = sec.max(0);
    let h = sec / 3600;
    let m = (sec % 3600) / 60;
    if h > 0 {
        format!("{h}h {m:02}m")
    } else {
        format!("{m}m")
    }
}

pub fn fmt_hm(minutes: i64) -> String {
    let minutes = minutes.max(0);
    let h = minutes / 60;
    let m = minutes % 60;
    if h > 0 && m > 0 {
        format!("{h}h {m:02}m")
    } else if h > 0 {
        format!("{h}h")
    } else {
        format!("{m}m")
    }
}

pub fn fmt_decimal_hours(sec: i64) -> String {
    format!("{:.1}", sec.max(0) as f64 / 3600.0)
}

pub fn fmt_clock_secs(sec: i64) -> String {
    let sec = sec.max(0);
    let h = sec / 3600;
    let m = (sec % 3600) / 60;
    let s = sec % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

pub fn weekday_short_sun0(wd: u8) -> &'static str {
    match wd % 7 {
        0 => "Sun",
        1 => "Mon",
        2 => "Tue",
        3 => "Wed",
        4 => "Thu",
        5 => "Fri",
        _ => "Sat",
    }
}

pub fn weekday_min_sun0(wd: u8) -> &'static str {
    match wd % 7 {
        0 => "Su",
        1 => "Mo",
        2 => "Tu",
        3 => "We",
        4 => "Th",
        5 => "Fr",
        _ => "Sa",
    }
}

pub fn month_short(m: u32) -> &'static str {
    match m {
        1 => "Jan",
        2 => "Feb",
        3 => "Mar",
        4 => "Apr",
        5 => "May",
        6 => "Jun",
        7 => "Jul",
        8 => "Aug",
        9 => "Sep",
        10 => "Oct",
        11 => "Nov",
        _ => "Dec",
    }
}

pub fn long_date(date: NaiveDate) -> String {
    format!(
        "{}, {} {}",
        weekday_full(date.weekday().num_days_from_sunday() as u8),
        month_short(date.month()),
        date.day()
    )
}

pub fn weekday_full(wd: u8) -> &'static str {
    match wd % 7 {
        0 => "Sunday",
        1 => "Monday",
        2 => "Tuesday",
        3 => "Wednesday",
        4 => "Thursday",
        5 => "Friday",
        _ => "Saturday",
    }
}

/// Start of the week containing `date`, honouring weekStart (1 = Monday).
pub fn week_start_date(date: NaiveDate, week_start: u8) -> NaiveDate {
    let wd = date.weekday().num_days_from_sunday() as i64;
    let start = if week_start == 1 {
        (wd + 6) % 7
    } else {
        wd
    };
    date - Duration::days(start)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duration_and_hm_formatting() {
        assert_eq!(fmt_duration(0), "0m");
        assert_eq!(fmt_duration(59), "0m");
        assert_eq!(fmt_duration(60), "1m");
        assert_eq!(fmt_duration(3600), "1h 00m");
        assert_eq!(fmt_duration(3660), "1h 01m");
        assert_eq!(fmt_hm(45), "45m");
        assert_eq!(fmt_hm(60), "1h");
        assert_eq!(fmt_hm(150), "2h 30m");
        assert_eq!(fmt_decimal_hours(5400), "1.5");
    }

    #[test]
    fn parses_and_formats_dates() {
        let d = parse_date("2026-12-31").unwrap();
        assert_eq!(date_key(d), "2026-12-31");
        assert_eq!(parse_date("2026-13-01"), None);
        assert_eq!(parse_date("nope"), None);
        assert_eq!(long_date(d), "Thursday, Dec 31");
    }

    #[test]
    fn week_starts_follow_setting() {
        let thu = NaiveDate::from_ymd_opt(2026, 12, 31).unwrap();
        assert_eq!(week_start_date(thu, 1), NaiveDate::from_ymd_opt(2026, 12, 28).unwrap());
        assert_eq!(week_start_date(thu, 0), NaiveDate::from_ymd_opt(2026, 12, 27).unwrap());
    }
}
