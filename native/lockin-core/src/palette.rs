use crate::model::{kind_of, Activity};
use crate::schedule::Schedule;

pub const MAX_ACTIVITY_NAME: usize = 24;

pub const STARTERS: [(&str, &str); 5] = [
    ("Study", "study"),
    ("Classes", "study"),
    ("Sleep", "sleep"),
    ("Rest", "rest"),
    ("Misc", "other"),
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Brush {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub alarm: bool,
    pub end_alert: bool,
    pub remind: i64,
    pub lock: String,
}

pub fn clean_name(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn activity_key(name: &str) -> String {
    clean_name(name).to_lowercase()
}

pub fn is_palette_activity(id: &str) -> bool {
    id.starts_with("act_")
}

/// Validate a new activity name against starters and saved activities.
pub fn validate_activity_name(raw: &str, activities: &[Activity]) -> Result<String, String> {
    let name = clean_name(raw);
    if name.is_empty() {
        return Err("Give the activity a name.".into());
    }
    if name.chars().count() > MAX_ACTIVITY_NAME {
        return Err("Keep the name under 24 characters.".into());
    }
    let key = name.to_lowercase();
    if STARTERS.iter().any(|(n, _)| n.to_lowercase() == key) {
        return Err("You already have that activity.".into());
    }
    if activities
        .iter()
        .filter(|a| is_palette_activity(&a.id))
        .any(|a| activity_key(&a.name) == key)
    {
        return Err("You already have that activity.".into());
    }
    Ok(name)
}

fn starter_brush(name: &str, kind: &str, remind: i64) -> Brush {
    Brush {
        id: format!("std_{}", name.to_lowercase()),
        name: name.to_string(),
        kind: kind_of(kind).to_string(),
        alarm: true,
        end_alert: true,
        remind: remind.max(0),
        lock: "off".into(),
    }
}

pub fn activity_brush(activity: &Activity, remind: i64) -> Brush {
    Brush {
        id: activity.id.clone(),
        name: activity.name.clone(),
        kind: kind_of(&activity.kind).to_string(),
        alarm: true,
        end_alert: true,
        remind: remind.max(0),
        lock: "off".into(),
    }
}

/// Brushes shown in the Plan palette: weekly blocks, saved activities, starters.
pub fn palette_brushes(schedules: &[Schedule], activities: &[Activity], remind: i64) -> Vec<Brush> {
    let mut out = Vec::new();
    for s in schedules {
        if s.date.is_some() || !s.enabled || s.span_minutes() <= 0 {
            continue;
        }
        out.push(Brush {
            id: s.id.clone(),
            name: s.name.clone(),
            kind: kind_of(&s.kind).to_string(),
            alarm: s.alarm,
            end_alert: s.end_alert,
            remind: s.remind.max(0),
            lock: s.lock.clone(),
        });
    }
    for a in activities.iter().filter(|a| is_palette_activity(&a.id)) {
        if out.iter().any(|b| b.id == a.id) {
            continue;
        }
        out.push(activity_brush(a, remind));
    }
    for (name, kind) in STARTERS {
        let b = starter_brush(name, kind, remind);
        if out.iter().any(|x| x.id == b.id && x.name == b.name) {
            continue;
        }
        if out.iter().any(|x| x.id == b.id) {
            continue;
        }
        out.push(b);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn act(id: &str, name: &str, kind: &str) -> Activity {
        Activity {
            id: id.into(),
            name: name.into(),
            kind: kind.into(),
        }
    }

    #[test]
    fn validates_and_cleans_names() {
        assert_eq!(validate_activity_name("  Mock   test ", &[]), Ok("Mock test".into()));
        assert_eq!(validate_activity_name("   ", &[]), Err("Give the activity a name.".into()));
        assert_eq!(
            validate_activity_name("1234567890123456789012345", &[]),
            Err("Keep the name under 24 characters.".into())
        );
        assert_eq!(
            validate_activity_name("study", &[]),
            Err("You already have that activity.".into())
        );
        let acts = vec![act("act_1", "Yoga", "rest")];
        assert_eq!(
            validate_activity_name("yoga", &acts),
            Err("You already have that activity.".into())
        );
        assert_eq!(validate_activity_name("Reading", &acts), Ok("Reading".into()));
    }

    #[test]
    fn brush_order_schedules_saved_then_starters() {
        let mut s = Schedule {
            id: "sch_1".into(),
            name: "Deep work".into(),
            start: "06:30".into(),
            end: "08:30".into(),
            days: vec![1, 2],
            kind: "study".into(),
            alarm: true,
            end_alert: true,
            remind: 5,
            ..Default::default()
        };
        let disabled = Schedule {
            id: "sch_off".into(),
            enabled: false,
            ..s.clone()
        };
        let mut dated = s.clone();
        dated.id = "sch_dated".into();
        dated.date = Some("2026-12-31".into());
        s.id = "sch_1".into();
        let acts = vec![act("act_1", "Yoga", "rest")];
        let brushes = palette_brushes(&[s, disabled, dated], &acts, 5);
        assert_eq!(brushes[0].id, "sch_1");
        assert_eq!(brushes[1].id, "act_1");
        assert_eq!(brushes[1].kind, "rest");
        assert_eq!(brushes[1].remind, 5);
        assert_eq!(brushes.len(), 7);
        assert_eq!(brushes[2].name, "Study");
        assert!(brushes[2].alarm && brushes[2].end_alert);
    }
}
