//! Plan with AI, pure half: provider presets, request shapes, prompt, reply
//! parsing and gap fitting. Shared by the native desktop dialog and tests.
//! No network, no storage, no clock of its own.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const AI_SLOT: i64 = 15;
pub const AI_DAY: i64 = 1440;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AiProvider {
    pub id: &'static str,
    pub name: &'static str,
    pub base_url: &'static str,
    pub model: &'static str,
    pub key_hint: &'static str,
    pub key_url: &'static str,
}

pub const AI_PROVIDERS: &[AiProvider] = &[
    AiProvider {
        id: "gemini",
        name: "Gemini",
        base_url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        model: "gemini-3.8-flash",
        key_hint: "Free API key from Google AI Studio",
        key_url: "https://aistudio.google.com/apikey",
    },
    AiProvider {
        id: "openrouter",
        name: "OpenRouter",
        base_url: "https://openrouter.ai/api/v1/chat/completions",
        model: "meta-llama/llama-3.3-70b-instruct:free",
        key_hint: "API key from OpenRouter (has free models)",
        key_url: "https://openrouter.ai/keys",
    },
    AiProvider {
        id: "groq",
        name: "Groq",
        base_url: "https://api.groq.com/openai/v1/chat/completions",
        model: "llama-3.3-70b-versatile",
        key_hint: "Free API key from Groq Cloud",
        key_url: "https://console.groq.com/keys",
    },
    AiProvider {
        id: "ollama",
        name: "Ollama",
        base_url: "http://localhost:11434/v1/chat/completions",
        model: "llama3.2",
        key_hint: "No key — runs on your own computer",
        key_url: "",
    },
    AiProvider {
        id: "custom",
        name: "Custom",
        base_url: "",
        model: "",
        key_hint: "Any OpenAI-compatible chat endpoint",
        key_url: "",
    },
];

pub fn ai_provider(id: &str) -> AiProvider {
    AI_PROVIDERS
        .iter()
        .copied()
        .find(|p| p.id == id)
        .unwrap_or(AI_PROVIDERS[0])
}

/// Stored on this machine only (`%APPDATA%\Lockin\ai.json`), never synced.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct AiConfig {
    pub provider: String,
    pub base_url: String,
    pub model: String,
    pub api_key: String,
}

impl Default for AiConfig {
    fn default() -> Self {
        let p = ai_provider("gemini");
        Self {
            provider: p.id.into(),
            base_url: p.base_url.into(),
            model: p.model.into(),
            api_key: String::new(),
        }
    }
}

impl AiConfig {
    /// Drop whitespace and fall back to the provider's preset when empty.
    pub fn clean(&self) -> Self {
        let provider = ai_provider(self.provider.trim()).id.to_string();
        let preset = ai_provider(&provider);
        let base_raw = self.base_url.trim();
        let base_url = if base_raw.is_empty() && provider != "custom" {
            preset.base_url.to_string()
        } else {
            base_raw.to_string()
        };
        let model_raw = self.model.trim();
        let model = if model_raw.is_empty() && provider != "custom" {
            preset.model.to_string()
        } else {
            model_raw.to_string()
        };
        Self {
            provider,
            base_url,
            model,
            api_key: self.api_key.trim().to_string(),
        }
    }
}

/// Parse a URL into (scheme, host) without pulling a URL crate in; enough to
/// enforce the same rule as the web module: https anywhere, http only locally.
fn url_parts(url: &str) -> Option<(String, String)> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let hostport = authority.rsplit('@').next().unwrap_or(authority);
    let host = if hostport.starts_with('[') {
        hostport.split(']').next().map(|h| format!("{h}]"))?
    } else {
        hostport.split(':').next().unwrap_or("").to_string()
    };
    Some((scheme, host.to_ascii_lowercase()))
}

pub fn is_local_url(url: &str) -> bool {
    match url_parts(url) {
        Some((scheme, host)) if scheme == "http" => {
            matches!(host.as_str(), "localhost" | "127.0.0.1" | "10.0.2.2" | "::1" | "[::1]")
        }
        _ => false,
    }
}

/// Only https endpoints, plus plain http on the machine itself.
pub fn is_allowed_ai_url(url: &str) -> bool {
    let Some((scheme, host)) = url_parts(url) else {
        return false;
    };
    if scheme == "https" {
        return !host.is_empty();
    }
    is_local_url(url)
}

pub fn needs_ai_key(url: &str) -> bool {
    !is_local_url(url)
}

/// A short reason when the config cannot be used, else an empty string.
pub fn ai_config_problem(cfg: &AiConfig) -> String {
    let url = cfg.base_url.trim();
    if url.is_empty() {
        return "Add the endpoint address.".into();
    }
    if !is_allowed_ai_url(url) {
        return "Use an https address (or a local http one).".into();
    }
    if cfg.model.trim().is_empty() {
        return "Add a model name.".into();
    }
    if needs_ai_key(url) && cfg.api_key.trim().is_empty() {
        return "Add your API key.".into();
    }
    String::new()
}

pub const AI_SYSTEM_PROMPT: &str = concat!(
    "You are the day planner in Lockin, a study timer and planner for students. ",
    "You turn a short request into one realistic, well-thought-out day of timed blocks. ",
    "Reply with JSON only: no prose, no markdown, no explanations. ",
    "Shape: {\"blocks\":[{\"name\":\"Maths revision\",\"start\":\"06:30\",\"end\":\"07:30\",\"kind\":\"study\"}]} ",
    "Hard rules for every block: 24-hour HH:MM times on 15-minute marks; end after ",
    "start; no block may cross midnight (write late-night sleep as 23:00-24:00 and ",
    "early sleep as 00:00-06:00); blocks sorted by start and never overlapping; ",
    "name 28 characters or fewer; kind is study (focused study, revision, practice, ",
    "classes), sleep, rest (meals, breaks, travel, free time, exercise) or other. ",
    "Work out the intent before planning: ",
    "1. Whole-day request: ONLY when the user explicitly asks you to plan their ",
    "day, their whole day, a routine, a schedule, or the rest of the day (for ",
    "example \"plan my whole day\", \"plan my day around coaching 1-9\", \"plan the ",
    "rest of today\"). Then build the complete day from 00:00 to 24:00 ",
    "around every fixed time the user gave. Those commitments are anchors, never ",
    "the whole answer. Plan like a thoughtful mentor for a student or exam ",
    "aspirant: 6.5-8 hours of sleep, wake-up and getting ready, meals, travel time ",
    "around coaching or school, focused study blocks in the preferred subjects ",
    "with short breaks between them, a revision and practice/mock-test slot, some ",
    "free time or exercise, and wind-down before bed. Fill the day with useful ",
    "blocks, leave no unexplained gaps and avoid random filler; the result must ",
    "read as a believable timetable that fits the user's own words, fixed times ",
    "and preferences. ",
    "2. Single-block request: the user only describes or asks for a block, a fixed ",
    "commitment, a range or a cutoff WITHOUT asking you to plan the day (for ",
    "example \"coaching 1-9\", \"study from 2 to 4\", \"study till 2pm\", \"add lunch at ",
    "1\"). Then return ONLY that block and leave the rest of the day out; never add ",
    "extra blocks they did not ask for. ",
    "Never add a block the user did not ask for unless this is an explicit ",
    "whole-day request. Do not invent random activities in either mode. ",
    "Blocks already on the plan are fixed: keep them at their stated times in the ",
    "returned day unless the user asks to change or remove them. ",
    "If Preferred activities are listed, name study blocks after them. If Daily ",
    "minimums are listed, the block totals must meet them. ",
    "Before replying, silently check: every fixed time placed, no overlaps, times ",
    "on 15-minute marks, no block crossing midnight, names short, kinds valid, ",
    "valid JSON, and for a whole-day request no unexplained gaps. ",
    "Example for a WHOLE-DAY request only: \"Plan my whole day, including 1-9 ",
    "coaching as an aspirant\" (1-9 pm = 13:00-21:00). A good answer, to adapt to ",
    "the real request, is ",
    "{\"blocks\":[{\"name\":\"Sleep\",\"start\":\"00:00\",\"end\":\"06:00\",\"kind\":\"sleep\"},",
    "{\"name\":\"Wake up\",\"start\":\"06:00\",\"end\":\"06:30\",\"kind\":\"rest\"},",
    "{\"name\":\"Maths revision\",\"start\":\"06:30\",\"end\":\"07:30\",\"kind\":\"study\"},",
    "{\"name\":\"Breakfast\",\"start\":\"07:30\",\"end\":\"08:00\",\"kind\":\"rest\"},",
    "{\"name\":\"Physics self-study\",\"start\":\"08:00\",\"end\":\"10:00\",\"kind\":\"study\"},",
    "{\"name\":\"Break\",\"start\":\"10:00\",\"end\":\"10:15\",\"kind\":\"rest\"},",
    "{\"name\":\"Chemistry practice\",\"start\":\"10:15\",\"end\":\"12:15\",\"kind\":\"study\"},",
    "{\"name\":\"Lunch\",\"start\":\"12:15\",\"end\":\"13:00\",\"kind\":\"rest\"},",
    "{\"name\":\"Coaching\",\"start\":\"13:00\",\"end\":\"21:00\",\"kind\":\"study\"},",
    "{\"name\":\"Dinner\",\"start\":\"21:00\",\"end\":\"21:30\",\"kind\":\"rest\"},",
    "{\"name\":\"Night revision\",\"start\":\"21:30\",\"end\":\"22:30\",\"kind\":\"study\"},",
    "{\"name\":\"Free time\",\"start\":\"22:30\",\"end\":\"23:00\",\"kind\":\"rest\"},",
    "{\"name\":\"Sleep\",\"start\":\"23:00\",\"end\":\"24:00\",\"kind\":\"sleep\"}]}",
);

/// A plain block in minutes, used for prompts, parsing and gap fitting.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiBlock {
    pub name: String,
    pub start: i64,
    pub end: i64,
    pub kind: String,
}

#[derive(Clone, Debug, Default)]
pub struct PlanPromptCtx {
    pub day_label: String,
    pub date: String,
    pub now_label: String,
    pub description: String,
    pub existing: Vec<AiBlock>,
    pub activities: Vec<(String, String)>,
    pub minimums: Option<(i64, i64)>,
}

pub fn clock_of(minutes: i64) -> String {
    let m = ((minutes % AI_DAY) + AI_DAY) % AI_DAY;
    format!("{:02}:{:02}", m / 60, m % 60)
}

fn blocks_for_prompt(blocks: &[AiBlock]) -> Vec<AiBlock> {
    blocks
        .iter()
        .map(|b| AiBlock {
            name: if b.name.is_empty() { "Block".into() } else { b.name.clone() },
            kind: if b.kind.is_empty() { "other".into() } else { b.kind.clone() },
            start: b.start,
            end: b.end,
        })
        .collect()
}

/// Prompt text sent as the user message.
pub fn build_plan_prompt(ctx: &PlanPromptCtx) -> String {
    let mut lines = Vec::new();
    let day = if ctx.day_label.is_empty() { "today" } else { &ctx.day_label };
    lines.push(format!("Day: {} ({})", day, ctx.date));
    if !ctx.now_label.is_empty() {
        lines.push(format!("Current time: {}", ctx.now_label));
    }
    lines.push(format!("What the user wants: {}", ctx.description.trim()));
    let existing = blocks_for_prompt(&ctx.existing);
    if !existing.is_empty() {
        lines.push("Already on the plan (keep these times unless the user asks to change them):".into());
        for b in &existing {
            lines.push(format!(
                "- {}–{} {} ({})",
                clock_of(b.start),
                clock_of(b.end),
                b.name,
                if b.kind.is_empty() { "other" } else { &b.kind }
            ));
        }
    } else {
        lines.push("The day is empty.".into());
    }
    if !ctx.activities.is_empty() {
        let acts: Vec<String> = ctx
            .activities
            .iter()
            .take(12)
            .map(|(name, kind)| {
                if kind.is_empty() {
                    name.clone()
                } else {
                    format!("{name} ({kind})")
                }
            })
            .collect();
        lines.push(format!("Preferred activities: {}", acts.join(", ")));
    }
    if let Some((sleep, study)) = ctx.minimums {
        let hrs = |m: i64| (m as f64 / 60.0 * 10.0).round() / 10.0;
        lines.push(format!(
            "Daily minimums (your block totals must meet these): sleep {}h, study {}h.",
            hrs(sleep),
            hrs(study)
        ));
    }
    lines.push("Return the JSON for this request.".into());
    lines.join("\n")
}

#[derive(Clone, Debug)]
pub struct AiRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

/// Build the URL, headers and body for an OpenAI-compatible chat endpoint.
pub fn build_ai_request(cfg: &AiConfig, prompt: &str) -> AiRequest {
    let mut headers = vec![("Content-Type".to_string(), "application/json".to_string())];
    let key = cfg.api_key.trim();
    if !key.is_empty() {
        headers.push(("Authorization".to_string(), format!("Bearer {key}")));
    }
    let body = json!({
        "model": cfg.model.trim(),
        "messages": [
            { "role": "system", "content": AI_SYSTEM_PROMPT },
            { "role": "user", "content": prompt },
        ],
        "temperature": 0.2,
        "stream": false,
    })
    .to_string();
    AiRequest {
        url: cfg.base_url.trim().to_string(),
        headers,
        body,
    }
}

/// GET request listing the models this key can use. `native` selects Gemini's
/// native `/models` surface (v1beta without `/openai`).
pub fn models_request(cfg: &AiConfig, native: bool) -> AiRequest {
    let base = cfg.base_url.trim().trim_end_matches('/');
    let key = cfg.api_key.trim();
    let gemini = cfg.provider == "gemini"
        || base.to_ascii_lowercase().starts_with("https://generativelanguage.googleapis.com/");
    let mut root = base.to_string();
    if root.to_ascii_lowercase().ends_with("/chat/completions") {
        root.truncate(root.len() - "/chat/completions".len());
    }
    let mut headers = Vec::new();
    if gemini && native {
        if root.to_ascii_lowercase().ends_with("/openai") {
            root.truncate(root.len() - "/openai".len());
        }
        if !key.is_empty() {
            headers.push(("x-goog-api-key".to_string(), key.to_string()));
        }
    } else if !key.is_empty() {
        headers.push(("Authorization".to_string(), format!("Bearer {key}")));
    }
    let url = if root.is_empty() { String::new() } else { format!("{root}/models") };
    AiRequest { url, headers, body: String::new() }
}

/// Pick a sensible model from a fetched list, keeping the current one when valid.
pub fn prefer_model(models: &[String], current: &str, provider_id: &str) -> String {
    if models.is_empty() {
        return String::new();
    }
    if !current.is_empty() && models.iter().any(|m| m == current) {
        return current.to_string();
    }
    let usable: Vec<&String> = models
        .iter()
        .filter(|id| {
            let l = id.to_ascii_lowercase();
            !["embedding", "imagen", "veo", "aqa", "learnlm", "whisper", "tts", "dall-e", "moderation"]
                .iter()
                .any(|w| l.contains(w))
        })
        .collect();
    let pick = |needle: &str| -> Option<String> {
        usable
            .iter()
            .find(|id| {
                let l = id.to_ascii_lowercase();
                l.contains(needle)
                    && !["preview", "exp", "image", "vision", "guard", "audio"]
                        .iter()
                        .any(|w| l.contains(w))
            })
            .map(|s| (*s).clone())
    };
    let first_usable = || usable.first().map(|s| (*s).clone());
    match provider_id {
        "gemini" => pick("gemini")
            .filter(|m| m.to_ascii_lowercase().contains("flash"))
            .or_else(|| pick("gemini"))
            .or_else(first_usable)
            .unwrap_or_else(|| models[0].clone()),
        "openrouter" => usable
            .iter()
            .find(|id| id.to_ascii_lowercase().ends_with(":free"))
            .map(|s| (*s).clone())
            .or_else(first_usable)
            .unwrap_or_else(|| models[0].clone()),
        "groq" => pick("llama")
            .or_else(|| pick("gpt-oss"))
            .or_else(first_usable)
            .unwrap_or_else(|| models[0].clone()),
        _ => first_usable().unwrap_or_else(|| models[0].clone()),
    }
}

/// Model ids from either OpenAI `{ data: [{ id }] }` or Gemini `{ models: [...] }`.
pub fn parse_models_reply(data: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if let Some(arr) = data.get("data").and_then(Value::as_array) {
        for m in arr {
            if let Some(id) = m.get("id").and_then(Value::as_str) {
                let id = id.trim();
                if !id.is_empty() {
                    out.push(id.to_string());
                }
            }
        }
    }
    if let Some(arr) = data.get("models").and_then(Value::as_array) {
        for m in arr {
            if let Some(methods) = m.get("supportedGenerationMethods").and_then(Value::as_array) {
                if !methods.iter().any(|v| v.as_str() == Some("generateContent")) {
                    continue;
                }
            }
            let raw = m
                .get("name")
                .and_then(Value::as_str)
                .or_else(|| m.get("id").and_then(Value::as_str))
                .unwrap_or("")
                .trim();
            let id = raw.strip_prefix("models/").unwrap_or(raw);
            if !id.is_empty() {
                out.push(id.to_string());
            }
        }
    }
    let mut seen = BTreeSet::new();
    let mut unique: Vec<String> = out
        .into_iter()
        .filter(|id| {
            let l = id.to_ascii_lowercase();
            !["embedding", "imagen", "veo", "aqa", "learnlm"].iter().any(|w| l.contains(w))
        })
        .filter(|id| seen.insert(id.clone()))
        .collect();
    unique.sort();
    unique
}

/// Pull the assistant text out of common chat-completions replies.
pub fn extract_ai_text(data: &Value) -> String {
    let Some(obj) = data.as_object() else {
        return String::new();
    };
    if let Some(choice) = obj.get("choices").and_then(Value::as_array).and_then(|a| a.first()) {
        let content = choice
            .get("message")
            .and_then(|m| m.get("content"))
            .or_else(|| choice.get("text"))
            .unwrap_or(&Value::Null);
        if let Some(s) = content.as_str() {
            return s.to_string();
        }
        if let Some(parts) = content.as_array() {
            return parts
                .iter()
                .map(|p| p.as_str().or_else(|| p.get("text").and_then(Value::as_str)).unwrap_or(""))
                .collect::<Vec<_>>()
                .join("");
        }
    }
    if let Some(s) = obj.get("message").and_then(|m| m.get("content")).and_then(Value::as_str) {
        return s.to_string();
    }
    if let Some(parts) = obj
        .get("candidates")
        .and_then(Value::as_array)
        .and_then(|a| a.first())
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(Value::as_array)
    {
        return parts
            .iter()
            .map(|p| p.get("text").and_then(Value::as_str).unwrap_or(""))
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

fn parse_clock_value(value: Option<&Value>) -> Option<i64> {
    let s = value?.as_str()?.trim();
    let (h, m) = s.split_once(':').or_else(|| s.split_once('.'))?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 {
        return None;
    }
    if !h.chars().all(|c| c.is_ascii_digit()) || !m.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let h: i64 = h.parse().ok()?;
    let min: i64 = m.parse().ok()?;
    if min > 59 {
        return None;
    }
    if h == 24 && min == 0 {
        return Some(AI_DAY);
    }
    if h > 23 {
        return None;
    }
    Some(h * 60 + min)
}

fn clean_kind(value: &str) -> &'static str {
    let k = value.trim().to_ascii_lowercase();
    match k.as_str() {
        "study" => return "study",
        "sleep" => return "sleep",
        "rest" => return "rest",
        "other" => return "other",
        _ => {}
    }
    let has = |words: &[&str]| words.iter().any(|w| k.contains(w));
    if has(&["sleep", "nap", "bed", "rest night"]) {
        "sleep"
    } else if has(&[
        "break", "meal", "lunch", "dinner", "breakfast", "rest", "free", "relax", "walk", "gym",
        "exercise", "workout",
    ]) {
        "rest"
    } else if has(&["study", "learn", "read", "revise", "homework", "practice", "class", "lecture", "focus", "work"]) {
        "study"
    } else {
        "other"
    }
}

fn fallback_name(kind: &str) -> &'static str {
    match kind {
        "study" => "Study",
        "sleep" => "Sleep",
        "rest" => "Break",
        _ => "Block",
    }
}

fn snap_start(min: i64) -> i64 {
    ((min as f64 / AI_SLOT as f64).round() as i64 * AI_SLOT).clamp(0, AI_DAY - AI_SLOT)
}

fn snap_end(min: i64) -> i64 {
    ((min as f64 / AI_SLOT as f64).ceil() as i64 * AI_SLOT).clamp(AI_SLOT, AI_DAY)
}

fn json_clock_candidates(text: &str) -> Vec<String> {
    let mut candidates = Vec::new();
    let bytes = text.as_bytes();
    // Fenced blocks: ```json ... ``` or ``` ... ```.
    let mut i = 0;
    while i < bytes.len() {
        if text[i..].starts_with("```") {
            let start = i + 3;
            let rest = &text[start..];
            let skip = if rest.to_ascii_lowercase().starts_with("json") { 4 } else { 0 };
            if let Some(end_rel) = text[start + skip..].find("```") {
                let inner = text[start + skip..start + skip + end_rel].trim();
                if !inner.is_empty() {
                    candidates.push(inner.to_string());
                }
                i = start + skip + end_rel + 3;
                continue;
            }
        }
        i += 1;
    }
    let stripped = text.trim();
    let stripped = stripped
        .strip_prefix("```json")
        .or_else(|| stripped.strip_prefix("```JSON"))
        .or_else(|| stripped.strip_prefix("```"))
        .unwrap_or(stripped)
        .trim();
    let stripped = stripped.strip_suffix("```").unwrap_or(stripped).trim();
    if !stripped.is_empty() {
        candidates.push(stripped.to_string());
    }
    // Balanced braces/brackets, so prose around the JSON cannot swallow it.
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut idx = 0;
    while idx < chars.len() {
        let (byte_i, open) = chars[idx];
        if open != '{' && open != '[' {
            idx += 1;
            continue;
        }
        let close = if open == '{' { '}' } else { ']' };
        let mut depth = 0i32;
        let mut in_str = false;
        let mut esc = false;
        let mut j = idx;
        while j < chars.len() {
            let ch = chars[j].1;
            if in_str {
                if esc {
                    esc = false;
                } else if ch == '\\' {
                    esc = true;
                } else if ch == '"' {
                    in_str = false;
                }
            } else if ch == '"' {
                in_str = true;
            } else if ch == open {
                depth += 1;
            } else if ch == close {
                depth -= 1;
                if depth == 0 {
                    let end_byte = chars.get(j + 1).map(|(b, _)| *b).unwrap_or(text.len());
                    candidates.push(text[byte_i..end_byte].to_string());
                    idx = j;
                    break;
                }
            }
            j += 1;
        }
        idx += 1;
    }
    candidates
}

/// Parse a model reply into clean blocks in minutes, sorted, snapped to 15
/// minutes and made non-overlapping. Empty when the reply holds nothing usable.
pub fn parse_plan_reply(text: &str) -> Vec<AiBlock> {
    let raw = text.trim();
    if raw.is_empty() {
        return Vec::new();
    }
    let mut parsed: Option<Value> = None;
    for candidate in json_clock_candidates(raw) {
        if let Ok(v) = serde_json::from_str::<Value>(candidate.trim()) {
            if v.is_object() || v.is_array() {
                parsed = Some(v);
                break;
            }
        }
    }
    let Some(parsed) = parsed else {
        return Vec::new();
    };
    let list: Vec<Value> = if let Some(arr) = parsed.as_array() {
        arr.clone()
    } else if let Some(arr) = parsed.get("blocks").and_then(Value::as_array) {
        arr.clone()
    } else if let Some(arr) = parsed.get("plan").and_then(Value::as_array) {
        arr.clone()
    } else if let Some(obj) = parsed.get("blocks").and_then(Value::as_object) {
        obj.values().cloned().collect()
    } else {
        return Vec::new();
    };

    let mut blocks: Vec<AiBlock> = Vec::new();
    for item in list.iter().take(60) {
        if !item.is_object() {
            continue;
        }
        let start_raw = parse_clock_value(
            item.get("start").or_else(|| item.get("from")).or_else(|| item.get("begin")),
        );
        let end_val = item
            .get("end")
            .or_else(|| item.get("to"))
            .or_else(|| item.get("finish"));
        let end_raw = parse_clock_value(end_val);
        let (Some(start_raw), Some(mut end_raw)) = (start_raw, end_raw) else {
            continue;
        };
        if start_raw >= AI_DAY {
            continue;
        }
        if end_raw == 0 && start_raw > 0 {
            end_raw = AI_DAY;
        }
        if end_raw <= start_raw {
            continue;
        }
        let start = snap_start(start_raw);
        let end = snap_end(end_raw);
        if end - start < AI_SLOT {
            continue;
        }
        let kind_raw = item
            .get("kind")
            .or_else(|| item.get("type"))
            .or_else(|| item.get("category"))
            .and_then(|v| {
                v.as_str()
                    .map(|s| s.to_string())
                    .or_else(|| v.as_number().map(|n| n.to_string()))
            })
            .unwrap_or_default();
        let kind = clean_kind(&kind_raw);
        let name_raw = item
            .get("name")
            .or_else(|| item.get("title"))
            .or_else(|| item.get("label"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        let name: String = name_raw.chars().take(32).collect();
        let name = if name.is_empty() { fallback_name(kind).to_string() } else { name };
        blocks.push(AiBlock { name, start, end, kind: kind.to_string() });
    }
    blocks.sort_by(|a, b| a.start.cmp(&b.start).then(a.end.cmp(&b.end)));
    let mut out: Vec<AiBlock> = Vec::new();
    let mut prev_end = 0i64;
    for mut b in blocks {
        let start = b.start.max(prev_end);
        if b.end - start < AI_SLOT {
            continue;
        }
        b.start = start;
        b.end = b.end.max(start + AI_SLOT);
        prev_end = b.end;
        out.push(b);
    }
    out
}

/// Remove the parts of proposed blocks that collide with busy intervals.
pub fn fit_blocks_to_gaps(blocks: &[AiBlock], busy: &[AiBlock]) -> Vec<AiBlock> {
    let mut taken: Vec<(i64, i64)> = busy
        .iter()
        .filter(|b| b.end > b.start)
        .map(|b| (b.start, b.end))
        .collect();
    taken.sort_by_key(|b| b.0);
    let mut out: Vec<AiBlock> = Vec::new();
    for block in blocks {
        let mut segs = vec![(block.start, block.end)];
        for &(bs, be) in &taken {
            let mut next = Vec::new();
            for (s, e) in segs {
                if be <= s || bs >= e {
                    next.push((s, e));
                    continue;
                }
                if bs > s {
                    next.push((s, bs));
                }
                if be < e {
                    next.push((be, e));
                }
            }
            segs = next;
        }
        for (s, e) in segs {
            if e - s >= AI_SLOT {
                out.push(AiBlock { start: s, end: e, ..block.clone() });
            }
        }
    }
    out.sort_by(|a, b| a.start.cmp(&b.start).then(a.end.cmp(&b.end)));
    out
}

/// Friendly message for a failed provider call.
pub fn ai_error_text(status: u16, body: &str) -> String {
    let text: String = body.chars().take(500).collect();
    let detail = match serde_json::from_str::<Value>(&text) {
        Ok(data) => {
            let s = |v: Option<&Value>| {
                v.and_then(Value::as_str).map(|x| x.trim().to_string()).unwrap_or_default()
            };
            let a = s(data.get("error").and_then(|e| e.get("message")));
            let b = s(data.get("message"));
            let c = s(data.get("error"));
            if !a.is_empty() { a } else if !b.is_empty() { b } else { c }
        }
        Err(_) => {
            let mut out = String::new();
            let mut in_tag = false;
            for ch in text.chars() {
                match ch {
                    '<' => in_tag = true,
                    '>' => {
                        in_tag = false;
                        out.push(' ');
                    }
                    _ if !in_tag => out.push(ch),
                    _ => {}
                }
            }
            out.split_whitespace().collect::<Vec<_>>().join(" ")
        }
    };
    match status {
        401 | 403 => "The provider rejected the key. Check it in AI setup.".into(),
        404 => "The endpoint or model was not found. Check the endpoint and model name, or fetch models in AI setup.".into(),
        429 => "The provider is rate-limiting this key. Try again in a minute.".into(),
        500..=599 => "The provider had a server error. Try again shortly.".into(),
        0 => {
            if detail.is_empty() {
                "Could not reach the provider. Check the connection.".into()
            } else {
                detail
            }
        }
        _ => {
            if detail.is_empty() {
                format!("The provider refused the request ({status}).")
            } else {
                let trimmed: String = detail.chars().take(180).collect();
                format!("The provider said: {trimmed}")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_rules_allow_https_and_local_http_only() {
        assert!(is_allowed_ai_url("https://api.groq.com/openai/v1/chat/completions"));
        assert!(is_allowed_ai_url("http://localhost:11434/v1/chat/completions"));
        assert!(is_allowed_ai_url("http://127.0.0.1:1234/v1/chat/completions"));
        assert!(is_allowed_ai_url("http://[::1]:11434/v1"));
        assert!(!is_allowed_ai_url("http://api.example.com/v1"));
        assert!(!is_allowed_ai_url("javascript:alert(1)"));
        assert!(!is_allowed_ai_url(""));
        assert!(needs_ai_key("https://api.groq.com"));
        assert!(!needs_ai_key("http://localhost:11434"));
    }

    #[test]
    fn config_problem_names_what_is_missing() {
        let mut cfg = AiConfig::default();
        assert_eq!(ai_config_problem(&cfg), "Add your API key.");
        cfg.api_key = "k".into();
        assert_eq!(ai_config_problem(&cfg), "");
        cfg.base_url = "http://example.com".into();
        assert!(ai_config_problem(&cfg).contains("https"));
        cfg.base_url = "".into();
        assert!(ai_config_problem(&cfg).contains("endpoint"));
    }

    #[test]
    fn prompt_includes_day_existing_blocks_and_minimums() {
        let ctx = PlanPromptCtx {
            day_label: "Monday".into(),
            date: "2026-12-31".into(),
            now_label: "09:15".into(),
            description: " plan around coaching ".into(),
            existing: vec![AiBlock {
                name: "Coaching".into(),
                start: 13 * 60,
                end: 21 * 60,
                kind: "study".into(),
            }],
            activities: vec![("Maths".into(), "study".into())],
            minimums: Some((420, 240)),
        };
        let p = build_plan_prompt(&ctx);
        assert!(p.contains("Day: Monday (2026-12-31)"));
        assert!(p.contains("What the user wants: plan around coaching"));
        assert!(p.contains("- 13:00–21:00 Coaching (study)"));
        assert!(p.contains("Preferred activities: Maths (study)"));
        assert!(p.contains("sleep 7h, study 4h"));
        let req = build_ai_request(&AiConfig::default(), &p);
        let body: Value = serde_json::from_str(&req.body).unwrap();
        assert_eq!(body["messages"][0]["content"], AI_SYSTEM_PROMPT);
        assert_eq!(body["messages"][1]["content"], p);
        assert!(req.headers.iter().any(|(k, _)| k == "Content-Type"));
    }

    #[test]
    fn parses_fenced_and_prose_json_replies() {
        let reply = "Here you go:\n```json\n{\"blocks\":[{\"name\":\"Maths\",\"start\":\"6:30\",\"end\":\"07:45\",\"kind\":\"study\"},{\"name\":\"Sleep\",\"start\":\"23:00\",\"end\":\"24:00\",\"kind\":\"sleep\"},{\"name\":\"Late\",\"start\":\"00:00\",\"end\":\"06:00\",\"kind\":\"nap\"}]}\n```\nEnjoy!";
        let blocks = parse_plan_reply(reply);
        assert_eq!(blocks.len(), 3);
        assert_eq!(blocks[0], AiBlock { name: "Late".into(), start: 0, end: 360, kind: "sleep".into() });
        assert_eq!(blocks[1], AiBlock { name: "Maths".into(), start: 390, end: 465, kind: "study".into() });
        assert_eq!(blocks[2].start, 1380);
        assert_eq!(blocks[2].end, 1440);
    }

    #[test]
    fn parse_handles_array_plan_and_drops_overlaps() {
        let reply = r#"{"plan":[{"title":"A","from":"09:00","to":"10:00"},{"title":"B","start":"09:30","end":"10:30","kind":"break"},{"start":"10:00","end":"10:00"}]}"#;
        let blocks = parse_plan_reply(reply);
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].start, 540);
        assert_eq!(blocks[1].start, 600);
        assert_eq!(blocks[1].kind, "rest");
        assert_eq!(blocks[1].name, "B");
    }

    #[test]
    fn fit_blocks_splits_around_busy_intervals() {
        let proposed = vec![AiBlock { name: "Study".into(), start: 480, end: 720, kind: "study".into() }];
        let busy = vec![AiBlock { name: "Lunch".into(), start: 600, end: 630, kind: "rest".into() }];
        let out = fit_blocks_to_gaps(&proposed, &busy);
        assert_eq!(out.len(), 2);
        assert_eq!((out[0].start, out[0].end), (480, 600));
        assert_eq!((out[1].start, out[1].end), (630, 720));
    }

    #[test]
    fn models_reply_parses_both_shapes_and_prefers_flash() {
        let openai = json!({"data":[{"id":"gpt-4o"},{"id":"text-embedding-3"}]});
        assert_eq!(parse_models_reply(&openai), vec!["gpt-4o".to_string()]);
        let gemini = json!({"models":[
            {"name":"models/gemini-3.8-pro","supportedGenerationMethods":["generateContent"]},
            {"name":"models/gemini-3.8-flash","supportedGenerationMethods":["generateContent"]},
            {"name":"models/embedding-001","supportedGenerationMethods":["generateContent"]}
        ]});
        let list = parse_models_reply(&gemini);
        assert_eq!(list, vec!["gemini-3.8-flash".to_string(), "gemini-3.8-pro".to_string()]);
        assert_eq!(prefer_model(&list, "", "gemini"), "gemini-3.8-flash");
        assert_eq!(prefer_model(&list, "gemini-3.8-pro", "gemini"), "gemini-3.8-pro");
    }

    #[test]
    fn extracts_text_from_all_common_reply_shapes() {
        assert_eq!(extract_ai_text(&json!({"choices":[{"message":{"content":"hi"}}]})), "hi");
        assert_eq!(
            extract_ai_text(&json!({"choices":[{"message":{"content":[{"type":"text","text":"a"},"b"]}}]})),
            "ab"
        );
        assert_eq!(extract_ai_text(&json!({"candidates":[{"content":{"parts":[{"text":"ok"}]}}]})), "ok");
        assert_eq!(extract_ai_text(&json!({"message":{"content":"m"}})), "m");
    }

    #[test]
    fn errors_become_readable_messages() {
        assert!(ai_error_text(401, "{}").contains("rejected the key"));
        assert!(ai_error_text(429, "").contains("rate-limiting"));
        assert!(ai_error_text(503, "").contains("server error"));
        assert!(ai_error_text(400, r#"{"error":{"message":"bad model"}}"#).contains("bad model"));
        assert!(ai_error_text(0, "<b>nope</b>").contains("nope"));
    }

    #[test]
    fn requests_strip_native_gemini_openai_suffix() {
        let cfg = AiConfig {
            provider: "gemini".into(),
            base_url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions".into(),
            model: "m".into(),
            api_key: "k".into(),
        };
        let std = models_request(&cfg, false);
        assert_eq!(std.url, "https://generativelanguage.googleapis.com/v1beta/openai/models");
        let native = models_request(&cfg, true);
        assert_eq!(native.url, "https://generativelanguage.googleapis.com/v1beta/models");
        assert_eq!(native.headers, vec![("x-goog-api-key".to_string(), "k".to_string())]);
    }
}
