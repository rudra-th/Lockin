//! Plan with AI on the desktop: local BYOK config (`%APPDATA%\Lockin\ai.json`)
//! and the network calls behind the Plan dialog. The key never enters the
//! synced state and is only sent to the endpoint the user configured.

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use lockin_core::*;
use serde_json::Value;

use crate::store;

#[derive(Clone, Debug)]
pub struct AiHttp {
    pub ok: bool,
    pub status: u16,
    pub body: String,
}

pub fn config_path() -> PathBuf {
    store::data_dir().join("ai.json")
}

pub fn load_config() -> AiConfig {
    let Ok(raw) = fs::read_to_string(config_path()) else {
        return AiConfig::default();
    };
    serde_json::from_str::<AiConfig>(&raw)
        .map(|c| c.clean())
        .unwrap_or_default()
}

pub fn save_config(cfg: &AiConfig) -> std::io::Result<AiConfig> {
    let clean = cfg.clean();
    let path = config_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&clean).unwrap_or_default())?;
    fs::rename(&tmp, &path)?;
    Ok(clean)
}

fn http(method: &str, url: &str, headers: &[(String, String)], body: Option<&str>, timeout_s: u64) -> Result<AiHttp, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(timeout_s))
        .build()
        .map_err(|e| e.to_string())?;
    let m = match method {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err(format!("Unsupported method {method}")),
    };
    let mut req = client.request(m, url);
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    if let Some(b) = body {
        req = req.body(b.to_string());
    }
    let res = req.send().map_err(|e| {
        if e.is_timeout() {
            "The provider took too long to answer.".to_string()
        } else {
            ai_error_text(0, &format!("Could not reach the provider: {e}"))
        }
    })?;
    let status = res.status().as_u16();
    let body = res.text().map_err(|e| e.to_string())?;
    Ok(AiHttp { ok: (200..300).contains(&status), status, body })
}

fn do_request(req: &AiRequest, method: &str, body: Option<&str>) -> Result<AiHttp, String> {
    if !is_allowed_ai_url(&req.url) {
        return Err("Use an https endpoint, or a local http one.".into());
    }
    http(method, &req.url, &req.headers, body, 90)
}

/// List models for the configured provider, trying Gemini's native /models
/// surface as a fallback when its OpenAI-compatible route refuses.
pub fn list_models(cfg: &AiConfig) -> Result<Vec<String>, String> {
    let cfg = cfg.clean();
    let primary = models_request(&cfg, false);
    if primary.url.is_empty() {
        return Err("Add the endpoint address first.".into());
    }
    if needs_ai_key(&primary.url) && cfg.api_key.is_empty() {
        return Err("Add your API key first.".into());
    }
    let mut attempts = vec![primary];
    if cfg.provider == "gemini" {
        let native = models_request(&cfg, true);
        if !native.url.is_empty() && native.url != attempts[0].url {
            attempts.push(native);
        }
    }
    let mut last_status = 0u16;
    let mut last_body = String::new();
    for (i, req) in attempts.iter().enumerate() {
        let res = match do_request(req, "GET", None) {
            Ok(r) => r,
            Err(e) if i + 1 < attempts.len() => {
                let _ = e;
                continue;
            }
            Err(e) => return Err(format!("Could not list models. {e}")),
        };
        if res.ok {
            if let Ok(data) = serde_json::from_str::<Value>(&res.body) {
                let models = parse_models_reply(&data);
                if !models.is_empty() {
                    return Ok(models);
                }
                return Err("No models came back for this key.".into());
            }
            return Err("The provider sent an unreadable model list.".into());
        }
        let can_fallback = i + 1 < attempts.len() && matches!(res.status, 400 | 401 | 404);
        if !can_fallback {
            return Err(ai_error_text(res.status, &res.body));
        }
        last_status = res.status;
        last_body = res.body;
    }
    if last_body.is_empty() {
        Err("The provider sent an unreadable model list.".into())
    } else {
        Err(ai_error_text(last_status, &last_body))
    }
}

/// Ask the configured provider for a day plan. Runs on a worker thread.
pub fn request_plan(cfg: &AiConfig, prompt: &str) -> Result<Vec<AiBlock>, String> {
    let cfg = cfg.clean();
    let problem = ai_config_problem(&cfg);
    if !problem.is_empty() {
        return Err(problem);
    }
    let req = build_ai_request(&cfg, prompt);
    let res = do_request(&req, "POST", Some(&req.body))?;
    if !res.ok {
        return Err(ai_error_text(res.status, &res.body));
    }
    let data: Value = serde_json::from_str(&res.body)
        .map_err(|_| "The provider sent an unreadable reply.".to_string())?;
    let text = extract_ai_text(&data);
    let blocks = parse_plan_reply(&text);
    if blocks.is_empty() {
        return Err("The model did not return usable blocks. Try rephrasing your day.".into());
    }
    Ok(blocks)
}
