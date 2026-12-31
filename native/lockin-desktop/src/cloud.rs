//! Minimal Firestore REST client for desktop sync. Only Firestore is
//! reachable and every call carries a freshly ensured Firebase ID token.

use serde_json::{Map, Value, json};

use crate::auth;

pub const BASE: &str = "https://firestore.googleapis.com/v1/projects/lockin-29758/databases/(default)/documents";
const DOC_ROOT: &str = "projects/lockin-29758/databases/(default)/documents";

pub fn encode_value(value: &Value) -> Value {
    match value {
        Value::Null => json!({ "nullValue": null }),
        Value::Bool(b) => json!({ "booleanValue": b }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                json!({ "integerValue": i.to_string() })
            } else {
                json!({ "doubleValue": n.as_f64().unwrap_or(0.0) })
            }
        }
        Value::String(s) => json!({ "stringValue": s }),
        Value::Array(items) => {
            let values: Vec<Value> = items.iter().map(encode_value).collect();
            json!({ "arrayValue": { "values": values } })
        }
        Value::Object(map) => json!({ "mapValue": { "fields": encode_fields(map) } }),
    }
}

pub fn encode_fields(obj: &Map<String, Value>) -> Value {
    let mut fields = Map::new();
    for (k, v) in obj {
        fields.insert(k.clone(), encode_value(v));
    }
    Value::Object(fields)
}

pub fn decode_value(v: &Value) -> Value {
    let Some(obj) = v.as_object() else { return Value::Null };
    if obj.contains_key("nullValue") {
        return Value::Null;
    }
    if let Some(b) = obj.get("booleanValue").and_then(Value::as_bool) {
        return Value::Bool(b);
    }
    if let Some(s) = obj.get("integerValue").and_then(Value::as_str) {
        if let Ok(i) = s.parse::<i64>() {
            return json!(i);
        }
    }
    if let Some(d) = obj.get("doubleValue") {
        if let Some(f) = d.as_f64().or_else(|| d.as_str().and_then(|s| s.parse().ok())) {
            let as_int = f.fract() == 0.0 && f.abs() < 9e15;
            return if as_int { json!(f as i64) } else { json!(f) };
        }
    }
    if let Some(s) = obj.get("stringValue").and_then(Value::as_str) {
        return Value::String(s.to_string());
    }
    if obj.contains_key("timestampValue") {
        return json!(0);
    }
    if let Some(arr) = obj.get("arrayValue") {
        let vals = arr.get("values").and_then(Value::as_array).cloned().unwrap_or_default();
        return Value::Array(vals.iter().map(decode_value).collect());
    }
    if let Some(m) = obj.get("mapValue") {
        let fields = m.get("fields").and_then(Value::as_object);
        return Value::Object(match fields {
            Some(f) => decode_fields(f),
            None => Map::new(),
        });
    }
    Value::Null
}

pub fn decode_fields(fields: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (k, v) in fields {
        out.insert(k.clone(), decode_value(v));
    }
    out
}

fn encode_segments(path: &str) -> String {
    path.split('/')
        .filter(|s| !s.is_empty())
        .map(auth::url_encode)
        .collect::<Vec<_>>()
        .join("/")
}

fn doc_name(path: &str) -> String {
    format!("{DOC_ROOT}/{}", encode_segments(path))
}

fn doc_url(path: &str) -> String {
    format!("{BASE}/{}?key={}", encode_segments(path), auth::API_KEY)
}

pub struct Reply {
    pub ok: bool,
    pub status: u16,
    pub data: Value,
}

fn request(method: &str, url: &str, body: Option<&Value>) -> Result<Reply, String> {
    let token = auth::ensure_token()?;
    let body_text = body.map(|b| b.to_string());
    let res = auth::cloud_http(method, url, Some(&token), body_text.as_deref())?;
    let data: Value = if res.body.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&res.body).unwrap_or(Value::Null)
    };
    Ok(Reply { ok: res.ok, status: res.status, data })
}

pub fn firestore_error(res: &Reply, verb: &str) -> String {
    let msg = res
        .data
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    match res.status {
        401 | 403 => format!(
            "Permission denied while trying to {verb}. Sign in again if this keeps happening.{}",
            if msg.is_empty() { String::new() } else { format!(" ({msg})") }
        ),
        429 => "Cloud is busy - Lockin will retry on its own.".into(),
        0 => "Could not reach the cloud. Everything stays safe on this machine.".into(),
        code => format!(
            "Could not {verb} cloud data ({code}){}",
            if msg.is_empty() { String::new() } else { format!(": {msg}") }
        ),
    }
}

/// One document, decoded, or None when it does not exist.
pub fn get_doc(path: &str) -> Result<Option<Map<String, Value>>, String> {
    let res = request("GET", &doc_url(path), None)?;
    if res.status == 404 {
        return Ok(None);
    }
    if !res.ok {
        return Err(firestore_error(&res, "read"));
    }
    let fields = res.data.get("fields").and_then(Value::as_object);
    Ok(Some(match fields {
        Some(f) => decode_fields(f),
        None => Map::new(),
    }))
}

/// Every document in a collection, decoded with its id injected.
pub fn list_docs(collection: &str) -> Result<Vec<Map<String, Value>>, String> {
    let mut out = Vec::new();
    let mut page_token = String::new();
    for _ in 0..40 {
        let extra = if page_token.is_empty() {
            String::new()
        } else {
            format!("&pageToken={}", auth::url_encode(&page_token))
        };
        let url = format!(
            "{BASE}/{}?key={}&pageSize=300{extra}",
            encode_segments(collection),
            auth::API_KEY
        );
        let res = request("GET", &url, None)?;
        if res.status == 404 {
            return Ok(out);
        }
        if !res.ok {
            return Err(firestore_error(&res, "list"));
        }
        if let Some(docs) = res.data.get("documents").and_then(Value::as_array) {
            for doc in docs {
                let id = doc
                    .get("name")
                    .and_then(Value::as_str)
                    .and_then(|n| n.rsplit('/').next())
                    .unwrap_or("")
                    .to_string();
                let mut row = match doc.get("fields").and_then(Value::as_object) {
                    Some(f) => decode_fields(f),
                    None => Map::new(),
                };
                row.insert("id".into(), Value::String(id));
                out.push(row);
            }
        }
        page_token = res
            .data
            .get("nextPageToken")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if page_token.is_empty() {
            break;
        }
    }
    Ok(out)
}

/// Atomic commit of updates and deletes, chunked under Firestore's 500 cap.
pub fn commit(updates: &[(String, Value)], deletes: &[String]) -> Result<(), String> {
    if updates.is_empty() && deletes.is_empty() {
        return Ok(());
    }
    let mut writes: Vec<Value> = Vec::new();
    for (path, data) in updates {
        let fields = match data.as_object() {
            Some(m) => encode_fields(m),
            None => Value::Object(Map::new()),
        };
        writes.push(json!({ "update": { "name": doc_name(path), "fields": fields } }));
    }
    for path in deletes {
        writes.push(json!({ "delete": doc_name(path) }));
    }
    let url = format!("{BASE}:commit?key={}", auth::API_KEY);
    for chunk in writes.chunks(400) {
        let body = json!({ "writes": chunk });
        let res = request("POST", &url, Some(&body))?;
        if !res.ok {
            return Err(firestore_error(&res, "commit"));
        }
    }
    Ok(())
}

pub fn set_doc(path: &str, data: Value) -> Result<(), String> {
    commit(&[(path.to_string(), data)], &[])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn firestore_codec_round_trips() {
        let original = json!({
            "name": "Aarav", "n": 42, "f": 3.5, "ok": true, "none": null,
            "arr": [1, "two", false], "map": { "x": 7, "y": { "z": "deep" } }
        });
        let fields = encode_fields(original.as_object().unwrap());
        let decoded = decode_fields(fields.as_object().unwrap());
        let back = Value::Object(decoded);
        assert_eq!(back["name"], "Aarav");
        assert_eq!(back["n"], 42);
        assert_eq!(back["f"], 3.5);
        assert_eq!(back["ok"], true);
        assert!(back["none"].is_null());
        assert_eq!(back["arr"][1], "two");
        assert_eq!(back["map"]["y"]["z"], "deep");
        assert_eq!(encode_value(&json!(12))["integerValue"], "12");
    }

    #[test]
    fn doc_segments_are_url_encoded() {
        assert_eq!(encode_segments("users/uid/schedules/a b"), "users/uid/schedules/a%20b");
    }
}
