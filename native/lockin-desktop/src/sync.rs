//! Two-layer cloud sync, ported from the desktop web app:
//!   - private archive (users/{uid}): profile, schedules, sessions, desktop-only slice
//!   - live space (spaces/{uid}): this desktop's device row + focus minutes per day
//! Local-first: every failure is quiet; a signed-out app never calls this.

use std::collections::BTreeMap;
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{Datelike, Local, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use lockin_core::normalize_schedule;

use crate::{cloud, store};

fn normalize_sched_value(raw: &Value) -> Option<Value> {
    normalize_schedule(raw.clone()).and_then(|s| serde_json::to_value(s).ok())
}

const DAYS_BACK: i64 = 120;
const HEARTBEAT_MS: i64 = 4 * 60 * 1000;
const PROFILE_FIELDS: [&str; 3] = ["name", "exam", "examDate"];
const DESKTOP_FIELDS: [&str; 7] = ["settings", "tasks", "sites", "apps", "manualUntil", "ui", "activities"];

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
struct Shadow {
    profile: Option<Value>,
    schedules: Map<String, Value>,
    sessions: Map<String, Value>,
    desktop: Option<Value>,
}
impl Default for Shadow {
    fn default() -> Self {
        Self { profile: None, schedules: Map::new(), sessions: Map::new(), desktop: None }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Meta {
    v: i64,
    uid: String,
    initialized: bool,
    last_sync_at: i64,
    last_heartbeat: i64,
    shadow: Shadow,
    local_at: Map<String, Value>,
}
impl Default for Meta {
    fn default() -> Self {
        Self {
            v: 1,
            uid: String::new(),
            initialized: false,
            last_sync_at: 0,
            last_heartbeat: 0,
            shadow: Shadow::default(),
            local_at: Map::new(),
        }
    }
}

fn meta_path() -> std::path::PathBuf {
    store::data_dir().join("sync.json")
}

fn load_meta(owner: &str) -> Meta {
    let Ok(raw) = fs::read_to_string(meta_path()) else { return Meta { uid: owner.into(), ..Default::default() } };
    let Ok(meta) = serde_json::from_str::<Meta>(&raw) else { return Meta { uid: owner.into(), ..Default::default() } };
    if meta.v == 1 && meta.uid == owner {
        meta
    } else {
        Meta { uid: owner.into(), ..Default::default() }
    }
}

fn save_meta(meta: &Meta) {
    let path = meta_path();
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, serde_json::to_string(meta).unwrap_or_default()).is_ok() {
        let _ = fs::rename(&tmp, &path);
    }
}

pub fn last_sync_at(uid: &str) -> i64 {
    load_meta(uid).last_sync_at
}

fn device_id() -> String {
    let path = store::data_dir().join("device_id.txt");
    if let Ok(raw) = fs::read_to_string(&path) {
        let id = raw.trim().to_string();
        if id.len() >= 6 && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return id;
        }
    }
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let id = format!("desk_{:x}_{:x}", now_ms(), nanos as u64);
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(&path, &id);
    id
}

/* ---------- JSON helpers ---------- */

fn clean(v: &Value) -> Value {
    v.clone()
}

fn content_of(v: Option<&Value>) -> Value {
    match v {
        Some(Value::Object(m)) => {
            let mut out = m.clone();
            out.remove("updatedAt");
            out.remove("deleted");
            Value::Object(out)
        }
        Some(other) => other.clone(),
        None => Value::Null,
    }
}

fn without_meta(v: &Value) -> Value {
    content_of(Some(v))
}

fn canon(v: &Value) -> Value {
    match v {
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                json!(i)
            } else if let Some(f) = n.as_f64() {
                if f.fract() == 0.0 && f.abs() < 9e15 {
                    json!(f as i64)
                } else {
                    json!(f)
                }
            } else {
                Value::Null
            }
        }
        Value::Array(items) => Value::Array(items.iter().map(canon).collect()),
        Value::Object(m) => {
            let mut out = Map::new();
            for (k, val) in m {
                out.insert(k.clone(), canon(val));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

fn eq(a: &Value, b: &Value) -> bool {
    canon(a) == canon(b)
}

fn opt_eq(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => eq(x, y),
        _ => false,
    }
}

fn get_str<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

fn get_i64(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|x| {
        x.as_i64()
            .or_else(|| x.as_f64().map(|f| f.round() as i64))
            .or_else(|| x.as_str().and_then(|s| s.parse::<i64>().ok()))
    })
    .unwrap_or(0)
}

fn is_del(v: &Value) -> bool {
    v.get("deleted").and_then(Value::as_bool).unwrap_or(false)
}

fn date_key_ms(ms: i64) -> String {
    let dt = Local.timestamp_millis_opt(ms).single().unwrap_or_else(Local::now);
    format!("{:04}-{:02}-{:02}", dt.year(), dt.month(), dt.day())
}

fn date_valid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-'
        && b[..4].iter().all(u8::is_ascii_digit)
        && b[5..7].iter().all(u8::is_ascii_digit)
        && b[8..].iter().all(u8::is_ascii_digit)
}

/* ---------- canonical projections ---------- */

fn profile_fields(p: Option<&Value>) -> Value {
    let mut out = Map::new();
    for key in PROFILE_FIELDS {
        let s = p.and_then(|v| v.get(key)).and_then(Value::as_str).unwrap_or("");
        out.insert(key.to_string(), Value::String(s.to_string()));
    }
    Value::Object(out)
}

fn desktop_slice(st: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    if let Some(obj) = st.as_object() {
        for key in DESKTOP_FIELDS {
            if let Some(v) = obj.get(key) {
                out.insert(key.to_string(), v.clone());
            }
        }
    }
    out
}

fn canonical_session(sess: &Value) -> Value {
    let start = {
        let a = get_i64(sess, "startedAt");
        if a != 0 { a } else { get_i64(sess, "start") }
    };
    let end_raw = {
        let a = get_i64(sess, "endedAt");
        if a != 0 { a } else { get_i64(sess, "end") }
    };
    let end = if end_raw != 0 { end_raw } else { start };
    let secs = {
        let a = get_i64(sess, "sec");
        if a != 0 { a } else { get_i64(sess, "secs") }
    };
    let day_raw = get_str(sess, "day");
    let day = if day_raw.is_empty() { date_key_ms(start) } else { day_raw.to_string() };
    let completed = match sess.get("endedEarly") {
        Some(Value::Bool(b)) => !b,
        _ => sess.get("completed").and_then(Value::as_bool).unwrap_or(true),
    };
    let updated_at = {
        let a = get_i64(sess, "updatedAt");
        if a != 0 { a } else if end != 0 { end } else if start != 0 { start } else { now_ms() }
    };
    let mut out = Map::new();
    out.insert("id".into(), Value::String(get_str(sess, "id").to_string()));
    out.insert("day".into(), Value::String(day));
    out.insert("start".into(), json!(start));
    out.insert("end".into(), json!(end));
    out.insert("kind".into(), Value::String("focus".into()));
    out.insert("secs".into(), json!(secs.max(0)));
    out.insert("completed".into(), Value::Bool(completed));
    out.insert("updatedAt".into(), json!(updated_at));
    Value::Object(out)
}

fn session_from_remote(row: &Value) -> Value {
    let mut out = Map::new();
    out.insert("id".into(), Value::String(get_str(row, "id").to_string()));
    out.insert("startedAt".into(), json!(get_i64(row, "start")));
    out.insert("endedAt".into(), json!(get_i64(row, "end")));
    out.insert("day".into(), Value::String(get_str(row, "day").to_string()));
    out.insert("sec".into(), json!(get_i64(row, "secs")));
    out.insert("mode".into(), Value::String("timer".into()));
    out.insert("label".into(), Value::String("Focus".into()));
    out.insert("taskIds".into(), json!([]));
    let completed = row.get("completed").and_then(Value::as_bool).unwrap_or(true);
    out.insert("endedEarly".into(), Value::Bool(!completed));
    Value::Object(out)
}

struct Projected {
    profile: Value,
    schedules: Map<String, Value>,
    sessions: Map<String, Value>,
    desktop: Value,
}

fn local_at_i64(meta: &Meta, key: &str) -> i64 {
    meta.local_at.get(key).and_then(|v| v.as_i64()).unwrap_or(0)
}

fn shadow_updated(v: Option<&Value>) -> i64 {
    v.map(|x| get_i64(x, "updatedAt")).unwrap_or(0)
}

fn project(st: &Value, meta: &Meta) -> Projected {
    let now = now_ms();
    let created_raw = st.get("createdAt").and_then(Value::as_i64).unwrap_or(0);
    let created_at = if created_raw != 0 { created_raw } else { now };
    let sh = &meta.shadow;

    let mut profile = match profile_fields(st.get("profile")) {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    let pu = local_at_i64(meta, "profile");
    let p_sh = shadow_updated(sh.profile.as_ref());
    profile.insert("updatedAt".into(), json!(if pu != 0 { pu } else if p_sh != 0 { p_sh } else { created_at }));

    let mut schedules = Map::new();
    if let Some(arr) = st.get("schedules").and_then(Value::as_array) {
        for raw in arr {
            let id = get_str(raw, "id");
            if id.is_empty() {
                continue;
            }
            let norm = normalize_sched_value(raw).unwrap_or_else(|| raw.clone());
            let mut doc = match norm {
                Value::Object(m) => m,
                _ => Map::new(),
            };
            doc.insert("id".into(), Value::String(id.to_string()));
            let lu = local_at_i64(meta, &format!("schedule/{id}"));
            let su = sh.schedules.get(id).map(|v| get_i64(v, "updatedAt")).unwrap_or(0);
            doc.insert("updatedAt".into(), json!(if lu != 0 { lu } else if su != 0 { su } else { created_at }));
            schedules.insert(id.to_string(), Value::Object(doc));
        }
    }

    let mut sessions = Map::new();
    if let Some(arr) = st.get("sessions").and_then(Value::as_array) {
        for raw in arr {
            let id = get_str(raw, "id");
            let sec = get_i64(raw, "sec");
            if id.is_empty() || sec <= 0 {
                continue;
            }
            let mut input = raw.clone();
            if let Some(obj) = input.as_object_mut() {
                let su = sh.sessions.get(id).map(|v| get_i64(v, "updatedAt")).unwrap_or(0);
                let ru = get_i64(raw, "updatedAt");
                let eu = get_i64(raw, "endedAt");
                let stt = get_i64(raw, "startedAt");
                let u = if su != 0 { su } else if ru != 0 { ru } else if eu != 0 { eu } else if stt != 0 { stt } else { created_at };
                obj.insert("updatedAt".into(), json!(u));
            }
            let doc = canonical_session(&input);
            if get_i64(&doc, "secs") > 0 {
                sessions.insert(id.to_string(), doc);
            }
        }
    }

    let mut desktop = desktop_slice(st);
    let du = local_at_i64(meta, "desktop");
    let d_sh = shadow_updated(sh.desktop.as_ref());
    desktop.insert("updatedAt".into(), json!(if du != 0 { du } else if d_sh != 0 { d_sh } else { created_at }));
    Projected { profile: Value::Object(profile), schedules, sessions, desktop: Value::Object(desktop) }
}

fn note_local_changes(state: &Value, meta: &mut Meta) {
    if !meta.initialized {
        return;
    }
    let local = project(state, meta);
    let now = now_ms();
    let mut dirty = false;
    {
        let sh = &meta.shadow;
        if !eq(&profile_fields(Some(&local.profile)), &profile_fields(sh.profile.as_ref())) {
            if local_at_i64(meta, "profile") == 0 {
                meta.local_at.insert("profile".into(), json!(now));
                dirty = true;
            }
        } else if meta.local_at.remove("profile").is_some() {
            dirty = true;
        }
    }
    for (id, doc) in &local.schedules {
        let sid = format!("schedule/{id}");
        let sh_doc = meta.shadow.schedules.get(id);
        if !eq(&content_of(Some(doc)), &content_of(sh_doc)) {
            if local_at_i64(meta, &sid) == 0 {
                meta.local_at.insert(sid, json!(now));
                dirty = true;
            }
        } else if meta.local_at.remove(&sid).is_some() {
            dirty = true;
        }
    }
    let sh_sched_ids: Vec<String> = meta.shadow.schedules.keys().cloned().collect();
    for id in sh_sched_ids {
        if local.schedules.contains_key(&id) {
            continue;
        }
        if meta.shadow.schedules.get(&id).map(is_del).unwrap_or(false) {
            continue;
        }
        let sid = format!("schedule/{id}");
        if local_at_i64(meta, &sid) == 0 {
            meta.local_at.insert(sid, json!(now));
            dirty = true;
        }
    }
    if !eq(&content_of(Some(&local.desktop)), &content_of(meta.shadow.desktop.as_ref())) {
        if local_at_i64(meta, "desktop") == 0 {
            meta.local_at.insert("desktop".into(), json!(now));
            dirty = true;
        }
    } else if meta.local_at.remove("desktop").is_some() {
        dirty = true;
    }
    if dirty {
        save_meta(meta);
    }
}

/* ---------- first sync ---------- */

fn fetch_archive(uid: &str) -> Result<(Option<Value>, Vec<Value>, Vec<Value>, Option<Value>), String> {
    let profile = cloud::get_doc(&format!("users/{uid}/profile/main"))?.map(Value::Object);
    let schedules: Vec<Value> = cloud::list_docs(&format!("users/{uid}/schedules"))?.into_iter().map(Value::Object).collect();
    let sessions: Vec<Value> = cloud::list_docs(&format!("users/{uid}/sessions"))?.into_iter().map(Value::Object).collect();
    let desktop = cloud::get_doc(&format!("users/{uid}/desktop/main"))?.map(Value::Object);
    Ok((profile, schedules, sessions, desktop))
}

fn initial_pull(uid: &str, state: &Value, meta: &mut Meta) -> Result<Value, String> {
    let (remote_profile, remote_schedules, remote_sessions, remote_desktop) = fetch_archive(uid)?;
    let now = now_ms();
    let mut next = clean(state);
    let mut sh = Shadow::default();

    if let Some(rp) = remote_profile.as_ref().filter(|v| !is_del(v)) {
        let fields = profile_fields(Some(rp));
        let has_any = PROFILE_FIELDS.iter().any(|k| !fields.get(*k).and_then(Value::as_str).unwrap_or("").is_empty());
        if has_any {
            merge_profile(&mut next, &fields);
        }
        let mut sp = match rp.as_object().cloned().unwrap_or_default() {
            m => m,
        };
        if let Value::Object(fm) = fields {
            for (k, v) in fm {
                sp.insert(k, v);
            }
        }
        let ru = get_i64(rp, "updatedAt");
        sp.insert("updatedAt".into(), json!(if ru != 0 { ru } else { now }));
        sh.profile = Some(Value::Object(sp));
    }

    let mut local_sched: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(arr) = next.get("schedules").and_then(Value::as_array) {
        for raw in arr {
            let id = get_str(raw, "id");
            if !id.is_empty() {
                local_sched.insert(id.to_string(), raw.clone());
            }
        }
    }
    let mut merged_sched: BTreeMap<String, Value> = BTreeMap::new();
    for doc in &remote_schedules {
        let id = get_str(doc, "id");
        if id.is_empty() {
            continue;
        }
        if is_del(doc) {
            sh.schedules.insert(id.to_string(), clean(doc));
            local_sched.remove(id);
            continue;
        }
        let norm = normalize_sched_value(doc).unwrap_or_else(|| doc.clone());
        let mut clean_doc = match norm {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        if let Some(dm) = doc.as_object() {
            for (k, v) in dm {
                clean_doc.insert(k.clone(), v.clone());
            }
        }
        let du = get_i64(doc, "updatedAt");
        clean_doc.insert("updatedAt".into(), json!(if du != 0 { du } else { now }));
        let clean_val = Value::Object(clean_doc);
        sh.schedules.insert(id.to_string(), clean_val.clone());
        merged_sched.insert(id.to_string(), without_meta(&clean_val));
    }
    for (id, raw) in &local_sched {
        if merged_sched.contains_key(id) {
            continue;
        }
        merged_sched.insert(id.clone(), raw.clone());
        let c = get_i64(raw, "createdAt");
        meta.local_at.insert(format!("schedule/{id}"), json!(if c != 0 { c } else { now }));
    }
    next["schedules"] = Value::Array(merged_sched.into_values().collect());

    let mut local_sess: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(arr) = next.get("sessions").and_then(Value::as_array) {
        for raw in arr {
            let id = get_str(raw, "id");
            if !id.is_empty() && get_i64(raw, "sec") > 0 {
                local_sess.insert(id.to_string(), raw.clone());
            }
        }
    }
    for doc in &remote_sessions {
        let id = get_str(doc, "id");
        if id.is_empty() || is_del(doc) {
            continue;
        }
        let kind = get_str(doc, "kind");
        if !kind.is_empty() && kind != "focus" {
            continue;
        }
        let row = canonical_session(doc);
        if get_i64(&row, "secs") <= 0 {
            continue;
        }
        sh.sessions.insert(id.to_string(), row.clone());
        local_sess.entry(id.to_string()).or_insert_with(|| session_from_remote(&row));
    }
    let mut sess_values: Vec<Value> = local_sess.into_values().collect();
    sess_values.sort_by_key(|s| get_i64(s, "startedAt"));
    if sess_values.len() > 800 {
        sess_values = sess_values.split_off(sess_values.len() - 800);
    }
    next["sessions"] = Value::Array(sess_values);

    if let Some(rd) = remote_desktop.as_ref() {
        let slice = desktop_slice(rd);
        for key in DESKTOP_FIELDS {
            if let Some(v) = slice.get(key) {
                if let Some(obj) = next.as_object_mut() {
                    obj.insert(key.to_string(), v.clone());
                }
            }
        }
        let mut sd = desktop_slice(rd);
        let du = get_i64(rd, "updatedAt");
        sd.insert("updatedAt".into(), json!(if du != 0 { du } else { now }));
        sh.desktop = Some(Value::Object(sd));
    }
    meta.shadow = sh;
    meta.initialized = true;
    save_meta(meta);
    Ok(next)
}

fn merge_profile(next: &mut Value, fields: &Value) {
    let Some(obj) = next.as_object_mut() else { return };
    let mut p = obj.get("profile").and_then(Value::as_object).cloned().unwrap_or_default();
    if let Some(f) = fields.as_object() {
        for (k, v) in f {
            p.insert(k.clone(), v.clone());
        }
    }
    obj.insert("profile".into(), Value::Object(p));
}

/* ---------- merge + push ---------- */

fn local_dirty_for(local: &Projected, sh: &Shadow, key: &str) -> bool {
    match key {
        "profile" => !eq(&profile_fields(Some(&local.profile)), &profile_fields(sh.profile.as_ref())),
        "desktop" => !eq(&content_of(Some(&local.desktop)), &content_of(sh.desktop.as_ref())),
        _ => false,
    }
}

fn pull_and_push(uid: &str, state: &Value, meta: &mut Meta) -> Result<Value, String> {
    let (remote_profile, remote_schedules, remote_sessions, remote_desktop) = fetch_archive(uid)?;
    let now = now_ms();
    let mut next = clean(state);
    let mut changed = false;
    let mut sh = meta.shadow.clone();

    /* profile */
    if let Some(rp) = remote_profile.as_ref().filter(|v| !is_del(v)) {
        let remote_changed = !opt_eq(Some(rp), sh.profile.as_ref());
        let proj = project(&next, meta);
        let local_dirty = !eq(&profile_fields(Some(&proj.profile)), &profile_fields(sh.profile.as_ref()));
        let local_stamp = {
            let lu = local_at_i64(meta, "profile");
            if lu != 0 { lu } else { get_i64(&proj.profile, "updatedAt") }
        };
        if remote_changed && (!local_dirty || get_i64(rp, "updatedAt") >= local_stamp) {
            let fields = profile_fields(Some(rp));
            let cur = profile_fields(next.get("profile"));
            if !eq(&cur, &fields) {
                merge_profile(&mut next, &fields);
                changed = true;
            }
            sh.profile = Some(clean(rp));
            meta.local_at.remove("profile");
        }
    }

    /* schedules */
    let mut local_sched: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(arr) = next.get("schedules").and_then(Value::as_array) {
        for raw in arr {
            let id = get_str(raw, "id");
            if !id.is_empty() {
                local_sched.insert(id.to_string(), raw.clone());
            }
        }
    }
    let proj_before = project(&next, meta);
    for doc in &remote_schedules {
        let id = get_str(doc, "id");
        if id.is_empty() {
            continue;
        }
        if is_del(doc) {
            let sh_del = sh.schedules.get(id).map(is_del).unwrap_or(false);
            if !sh_del {
                if local_sched.remove(id).is_some() {
                    changed = true;
                }
                sh.schedules.insert(id.to_string(), clean(doc));
                meta.local_at.remove(&format!("schedule/{id}"));
            }
            continue;
        }
        if let Some(sh_doc) = sh.schedules.get(id) {
            if eq(doc, sh_doc) {
                continue;
            }
        }
        let sid = format!("schedule/{id}");
        let local_dirty = meta.local_at.contains_key(&sid)
            && !eq(
                &content_of(proj_before.schedules.get(id)),
                &content_of(sh.schedules.get(id)),
            );
        let local_stamp = local_at_i64(meta, &sid);
        if local_dirty && local_stamp > get_i64(doc, "updatedAt") {
            continue;
        }
        let fields = without_meta(doc);
        let here = local_sched.get(id);
        if here.is_none() || !eq(&content_of(here), &content_of(Some(&fields))) {
            let mut normalized = normalize_sched_value(&fields).unwrap_or(fields);
            if let Some(obj) = normalized.as_object_mut() {
                obj.insert("id".into(), Value::String(id.to_string()));
            }
            local_sched.insert(id.to_string(), normalized);
            changed = true;
        }
        sh.schedules.insert(id.to_string(), clean(doc));
        meta.local_at.remove(&sid);
    }
    let sh_ids: Vec<String> = sh.schedules.keys().cloned().collect();
    for id in sh_ids {
        if remote_schedules.iter().any(|d| get_str(d, "id") == id) {
            continue;
        }
        if sh.schedules.get(&id).map(is_del).unwrap_or(false) {
            continue;
        }
        let sid = format!("schedule/{id}");
        let local_dirty = meta.local_at.contains_key(&sid);
        if local_dirty && local_sched.contains_key(&id) {
            continue;
        }
        if local_sched.remove(&id).is_some() {
            changed = true;
        }
        sh.schedules.remove(&id);
        meta.local_at.remove(&sid);
    }
    if changed {
        next["schedules"] = Value::Array(local_sched.into_values().collect());
    }

    /* sessions (append only) */
    let mut local_sess: BTreeMap<String, Value> = BTreeMap::new();
    if let Some(arr) = next.get("sessions").and_then(Value::as_array) {
        for raw in arr {
            let id = get_str(raw, "id");
            if !id.is_empty() && get_i64(raw, "sec") > 0 {
                local_sess.insert(id.to_string(), raw.clone());
            }
        }
    }
    let mut sessions_changed = false;
    for doc in &remote_sessions {
        let id = get_str(doc, "id");
        if id.is_empty() || is_del(doc) {
            continue;
        }
        let kind = get_str(doc, "kind");
        if !kind.is_empty() && kind != "focus" {
            continue;
        }
        let row = canonical_session(doc);
        if get_i64(&row, "secs") <= 0 {
            continue;
        }
        if !local_sess.contains_key(id) {
            local_sess.insert(id.to_string(), session_from_remote(&row));
            sessions_changed = true;
        }
        if !sh.sessions.contains_key(id) {
            sh.sessions.insert(id.to_string(), row);
        }
    }
    if sessions_changed {
        let mut values: Vec<Value> = local_sess.into_values().collect();
        values.sort_by_key(|s| get_i64(s, "startedAt"));
        if values.len() > 800 {
            values = values.split_off(values.len() - 800);
        }
        next["sessions"] = Value::Array(values);
        changed = true;
    }

    /* desktop-only slice */
    if let Some(rd) = remote_desktop.as_ref() {
        let remote_changed = !opt_eq(Some(rd), sh.desktop.as_ref());
        let proj = project(&next, meta);
        let local_dirty = !eq(&content_of(Some(&proj.desktop)), &content_of(sh.desktop.as_ref()));
        let local_stamp = {
            let lu = local_at_i64(meta, "desktop");
            if lu != 0 { lu } else { get_i64(&proj.desktop, "updatedAt") }
        };
        if remote_changed && (!local_dirty || get_i64(rd, "updatedAt") >= local_stamp) {
            let slice = desktop_slice(rd);
            if let Some(obj) = next.as_object_mut() {
                for key in DESKTOP_FIELDS {
                    if let Some(v) = slice.get(key) {
                        if !obj.get(key).map(|cur| eq(cur, v)).unwrap_or(false) {
                            obj.insert(key.to_string(), v.clone());
                            changed = true;
                        }
                    }
                }
            }
            let mut sd = desktop_slice(rd);
            let du = get_i64(rd, "updatedAt");
            sd.insert("updatedAt".into(), json!(if du != 0 { du } else { now }));
            sh.desktop = Some(Value::Object(sd));
            meta.local_at.remove("desktop");
        }
    }
    let _ = changed;

    /* push whatever the cloud does not have yet (or has older) */
    let local = project(&next, meta);
    let mut updates: Vec<(String, Value)> = Vec::new();
    let mut accepted_profile: Option<Value> = None;
    let mut accepted_schedules: Vec<(String, Value)> = Vec::new();
    let mut accepted_sessions: Vec<(String, Value)> = Vec::new();
    let mut accepted_desktop: Option<Value> = None;

    if local_dirty_for(&local, &sh, "profile") {
        let fields = profile_fields(Some(&local.profile));
        let has_any = PROFILE_FIELDS.iter().any(|k| !fields.get(*k).and_then(Value::as_str).unwrap_or("").is_empty());
        if has_any || sh.profile.is_some() {
            let mut extras = match remote_profile.as_ref().filter(|v| !is_del(v)).and_then(Value::as_object) {
                Some(m) => m.clone(),
                None => Map::new(),
            };
            for k in PROFILE_FIELDS {
                extras.remove(k);
            }
            extras.remove("updatedAt");
            extras.remove("deleted");
            if let Value::Object(fm) = fields {
                for (k, v) in fm {
                    extras.insert(k, v);
                }
            }
            let lu = local_at_i64(meta, "profile");
            let pu = get_i64(&local.profile, "updatedAt");
            extras.insert("updatedAt".into(), json!(if lu != 0 { lu } else if pu != 0 { pu } else { now }));
            let doc = Value::Object(extras);
            updates.push((format!("users/{uid}/profile/main"), doc.clone()));
            accepted_profile = Some(doc);
        }
    }
    for (id, doc) in &local.schedules {
        let sh_doc = sh.schedules.get(id);
        if eq(&content_of(Some(doc)), &content_of(sh_doc)) {
            continue;
        }
        let mut payload = match doc.as_object().cloned() {
            Some(m) => m,
            None => continue,
        };
        let lu = local_at_i64(meta, &format!("schedule/{id}"));
        let du = get_i64(doc, "updatedAt");
        payload.insert("updatedAt".into(), json!(if lu != 0 { lu } else if du != 0 { du } else { now }));
        let val = Value::Object(payload);
        updates.push((format!("users/{uid}/schedules/{id}"), val.clone()));
        accepted_schedules.push((id.clone(), val));
    }
    for (id, doc) in &sh.schedules {
        if is_del(doc) || local.schedules.contains_key(id) {
            continue;
        }
        let lu = local_at_i64(meta, &format!("schedule/{id}"));
        let payload = json!({ "id": id, "deleted": true, "updatedAt": if lu != 0 { lu } else { now } });
        updates.push((format!("users/{uid}/schedules/{id}"), payload.clone()));
        accepted_schedules.push((id.clone(), payload));
    }
    for (id, doc) in &local.sessions {
        if sh.sessions.contains_key(id) {
            continue;
        }
        updates.push((format!("users/{uid}/sessions/{id}"), doc.clone()));
        accepted_sessions.push((id.clone(), doc.clone()));
    }
    if local_dirty_for(&local, &sh, "desktop")
        && (sh.desktop.is_some() || !eq(&content_of(Some(&local.desktop)), &content_of(sh.desktop.as_ref())))
    {
        let mut desktop = desktop_slice(&local.desktop);
        let lu = local_at_i64(meta, "desktop");
        let du = get_i64(&local.desktop, "updatedAt");
        desktop.insert("updatedAt".into(), json!(if lu != 0 { lu } else if du != 0 { du } else { now }));
        let doc = Value::Object(desktop);
        updates.push((format!("users/{uid}/desktop/main"), doc.clone()));
        accepted_desktop = Some(doc);
    }

    if !updates.is_empty() {
        cloud::commit(&updates, &[])?;
        if let Some(p) = accepted_profile {
            sh.profile = Some(p);
            meta.local_at.remove("profile");
        }
        for (id, doc) in accepted_schedules {
            sh.schedules.insert(id.clone(), doc);
            meta.local_at.remove(&format!("schedule/{id}"));
        }
        for (id, doc) in accepted_sessions {
            sh.sessions.insert(id, doc);
        }
        if let Some(d) = accepted_desktop {
            sh.desktop = Some(d);
            meta.local_at.remove("desktop");
        }
    }
    meta.shadow = sh;
    save_meta(meta);
    Ok(next)
}

/* ---------- live space: devices + focus days ---------- */

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub app_version: String,
    pub last_seen: i64,
}

fn blank_day(now: i64) -> Value {
    json!({
        "focusMin": 0, "sessions": 0, "phoneMin": 0, "phoneApps": {},
        "webMin": 0, "webSites": {}, "watchedMin": 0, "updatedAt": now
    })
}

fn normalize_day(raw: &Value, at: i64) -> Value {
    let mut out = match blank_day(at).as_object().cloned() {
        Some(m) => m,
        None => Map::new(),
    };
    let ru = get_i64(raw, "updatedAt");
    out.insert("updatedAt".into(), json!(if ru != 0 { ru } else { at }));
    for field in ["focusMin", "sessions", "phoneMin", "webMin", "watchedMin"] {
        let n = get_i64(raw, field).max(0);
        out.insert(field.into(), json!(n));
    }
    for map_field in ["phoneApps", "webSites"] {
        let mut counter = Map::new();
        if let Some(src) = raw.get(map_field).and_then(Value::as_object) {
            for (k, v) in src {
                let n = v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)).unwrap_or(0).max(0);
                if !k.is_empty() && n > 0 {
                    counter.insert(k.clone(), json!(n));
                }
            }
        }
        out.insert(map_field.into(), Value::Object(counter));
    }
    Value::Object(out)
}

fn grow_day(a: &Value, b: &Value) -> Value {
    let x = normalize_day(a, 0);
    let y = normalize_day(b, 0);
    let mut out = x.as_object().cloned().unwrap_or_default();
    for field in ["focusMin", "sessions", "phoneMin", "webMin", "watchedMin"] {
        let m = get_i64(&x, field).max(get_i64(&y, field));
        out.insert(field.into(), json!(m));
    }
    for map_field in ["phoneApps", "webSites"] {
        let mut merged = x.get(map_field).and_then(Value::as_object).cloned().unwrap_or_default();
        if let Some(ym) = y.get(map_field).and_then(Value::as_object) {
            for (k, v) in ym {
                let cur = merged.get(k).and_then(Value::as_i64).unwrap_or(0);
                let next = v.as_i64().unwrap_or(0);
                merged.insert(k.clone(), json!(cur.max(next)));
            }
        }
        out.insert(map_field.into(), Value::Object(merged));
    }
    let updated = get_i64(&x, "updatedAt").max(get_i64(&y, "updatedAt"));
    out.insert("updatedAt".into(), json!(updated));
    Value::Object(out)
}

fn focus_days(st: &Value, now: i64) -> Map<String, Value> {
    let cutoff = date_key_ms(now - DAYS_BACK * 86_400_000);
    let upper = date_key_ms(now + 86_400_000);
    let mut buckets: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    if let Some(arr) = st.get("sessions").and_then(Value::as_array) {
        for sess in arr {
            let sec = get_i64(sess, "sec");
            if sec <= 0 {
                continue;
            }
            let day_raw = get_str(sess, "day");
            let key = if day_raw.is_empty() {
                let started = get_i64(sess, "startedAt");
                date_key_ms(if started != 0 { started } else { now })
            } else {
                day_raw.to_string()
            };
            if !date_valid(&key) || key < cutoff || key > upper {
                continue;
            }
            let entry = buckets.entry(key).or_insert((0, 0));
            entry.0 += sec;
            entry.1 += 1;
        }
    }
    let mut out = Map::new();
    for (key, (secs, count)) in buckets {
        let mut day = blank_day(now);
        let minutes = ((secs as f64) / 60.0).round() as i64;
        day["focusMin"] = json!(minutes);
        day["sessions"] = json!(count);
        if minutes > 0 || count > 0 {
            out.insert(key, day);
        }
    }
    out
}

fn sync_space(uid: &str, state: &Value, meta: &mut Meta) -> Result<Vec<Device>, String> {
    let now = now_ms();
    let id = device_id();
    if now - meta.last_heartbeat > HEARTBEAT_MS {
        let data = json!({
            "kind": "desktop", "name": "Desktop", "appVersion": "4.0.0", "lastSeen": now
        });
        cloud::set_doc(&format!("spaces/{uid}/devices/{id}"), data)?;
        meta.last_heartbeat = now;
        save_meta(meta);
    }
    let remote_devices: Vec<Value> = cloud::list_docs(&format!("spaces/{uid}/devices"))?.into_iter().map(Value::Object).collect();
    let remote_days: Vec<Value> = cloud::list_docs(&format!("spaces/{uid}/days"))?.into_iter().map(Value::Object).collect();
    let mut devices: Vec<Device> = remote_devices
        .iter()
        .filter(|d| get_i64(d, "lastSeen") != 0 && !get_str(d, "id").is_empty())
        .map(|d| {
            let kind = get_str(d, "kind");
            let name = get_str(d, "name");
            Device {
                id: get_str(d, "id").to_string(),
                kind: if kind.is_empty() { "device".into() } else { kind.to_string() },
                name: if name.is_empty() {
                    if kind.is_empty() { "Device".into() } else { kind.to_string() }
                } else {
                    name.to_string()
                },
                app_version: get_str(d, "appVersion").to_string(),
                last_seen: get_i64(d, "lastSeen"),
            }
        })
        .collect();
    devices.sort_by(|a, b| b.last_seen.cmp(&a.last_seen));

    let mut remote_map: BTreeMap<String, Value> = BTreeMap::new();
    for d in &remote_days {
        let id = get_str(d, "id");
        if !id.is_empty() {
            remote_map.insert(id.to_string(), d.clone());
        }
    }
    let local_days = focus_days(state, now);
    let mut updates: Vec<(String, Value)> = Vec::new();
    for (key, mine) in &local_days {
        let remote = remote_map.get(key);
        let mut base = match remote {
            Some(r) => r.clone(),
            None => blank_day(now),
        };
        if let Some(obj) = base.as_object_mut() {
            obj.remove("id");
        }
        let mut merged = grow_day(&base, mine);
        if let Some(r) = remote {
            let rf = get_i64(r, "focusMin");
            let rs = get_i64(r, "sessions");
            if get_i64(&merged, "focusMin") <= rf && get_i64(&merged, "sessions") <= rs {
                continue;
            }
        }
        let old_u = get_i64(&merged, "updatedAt");
        if let Some(obj) = merged.as_object_mut() {
            obj.insert("updatedAt".into(), json!(old_u.max(now)));
        }
        updates.push((format!("spaces/{uid}/days/{key}"), merged));
    }
    if !updates.is_empty() {
        cloud::commit(&updates, &[])?;
    }
    Ok(devices)
}

/* ---------- engine ---------- */

#[derive(Clone, Debug)]
pub struct Outcome {
    pub state: Value,
    pub devices: Vec<Device>,
}

pub fn sync_now(uid: &str, state: &Value) -> Result<Outcome, String> {
    let mut meta = load_meta(uid);
    note_local_changes(state, &mut meta);
    let mut next = if !meta.initialized {
        initial_pull(uid, state, &mut meta)?
    } else {
        clean(state)
    };
    next = pull_and_push(uid, &next, &mut meta)?;
    let devices = sync_space(uid, &next, &mut meta)?;
    meta.last_sync_at = now_ms();
    save_meta(&meta);
    Ok(Outcome { state: next, devices })
}

pub fn state_from_value(v: &Value) -> Option<lockin_core::State> {
    serde_json::from_value::<lockin_core::State>(v.clone()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_session_maps_phone_and_desktop_fields() {
        let row = canonical_session(&json!({"id":"s1","startedAt":1000,"endedAt":61000,"day":"2027-01-01","sec":60,"endedEarly":true}));
        assert_eq!(row["kind"], "focus");
        assert_eq!(row["secs"], 60);
        assert_eq!(row["completed"], false);
        assert_eq!(row["updatedAt"], 61000);
        let back = session_from_remote(&row);
        assert_eq!(back["startedAt"], 1000);
        assert_eq!(back["sec"], 60);
        assert_eq!(back["endedEarly"], true);
    }

    #[test]
    fn focus_days_sums_and_rounds() {
        let now = 1_800_000_000_000i64;
        let day = date_key_ms(now);
        let st = json!({"sessions":[
            {"id":"a","sec":90,"day":day,"startedAt":now},
            {"id":"b","sec":60,"day":day,"startedAt":now},
            {"id":"c","sec":0,"day":day,"startedAt":now}
        ]});
        let days = focus_days(&st, now);
        let d = days.get(&day).expect("day bucket");
        assert_eq!(get_i64(d, "focusMin"), 3);
        assert_eq!(get_i64(d, "sessions"), 2);
    }

    #[test]
    fn grow_day_keeps_maxima() {
        let a = json!({"focusMin":10,"sessions":2,"phoneMin":4,"webMin":1,"watchedMin":0,"updatedAt":10});
        let b = json!({"focusMin":5,"sessions":3,"phoneMin":4,"webMin":6,"watchedMin":0,"updatedAt":20});
        let g = grow_day(&a, &b);
        assert_eq!(get_i64(&g, "focusMin"), 10);
        assert_eq!(get_i64(&g, "sessions"), 3);
        assert_eq!(get_i64(&g, "webMin"), 6);
        assert_eq!(get_i64(&g, "updatedAt"), 20);
    }

    #[test]
    fn project_keeps_ids_and_uses_created_at_fallback() {
        let meta = Meta::default();
        let st = json!({
            "createdAt": 12345, "profile": {"name":"A","exam":"","examDate":""},
            "schedules": [{"id":"sch_1","name":"Math","start":"09:00","end":"10:00","days":[1]}],
            "sessions": [{"id":"s1","startedAt":1000,"endedAt":61000,"day":"2027-01-01","sec":60}],
            "settings": {}, "tasks": [], "sites": {}, "apps": [], "manualUntil": 0, "ui": {}, "activities": []
        });
        let p = project(&st, &meta);
        assert_eq!(p.profile["updatedAt"], 12345);
        let sched = p.schedules.get("sch_1").unwrap();
        assert_eq!(sched["id"], "sch_1");
        assert_eq!(sched["start"], "09:00");
        assert_eq!(sched["updatedAt"], 12345);
        assert_eq!(p.sessions["s1"]["kind"], "focus");
        assert_eq!(p.desktop["updatedAt"], 12345);
    }
}

