//! Google sign-in (loopback browser flow), session persistence and the two
//! network doors to Firebase: token refresh and Firestore REST.
//!
//! The session lives in %APPDATA%\Lockin\auth.json. Nothing here runs until
//! the user chooses to sign in; a signed-out app makes no network calls.

use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::store;

pub const API_KEY: &str = "AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY";

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct User {
    #[serde(default)]
    pub uid: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub photo_url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at: i64,
    pub user: User,
}

fn session_cell() -> &'static Mutex<Option<Session>> {
    static CELL: OnceLock<Mutex<Option<Session>>> = OnceLock::new();
    CELL.get_or_init(|| {
        let loaded = fs::read_to_string(session_path())
            .ok()
            .and_then(|raw| serde_json::from_str::<Session>(&raw).ok())
            .filter(|s| !s.id_token.is_empty() && !s.user.uid.is_empty());
        Mutex::new(loaded)
    })
}

fn session_path() -> std::path::PathBuf {
    store::data_dir().join("auth.json")
}

fn save_session(session: &Option<Session>) {
    let path = session_path();
    match session {
        Some(s) => {
            if let Some(dir) = path.parent() {
                let _ = fs::create_dir_all(dir);
            }
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, serde_json::to_string_pretty(s).unwrap_or_default()).is_ok() {
                let _ = fs::rename(&tmp, &path);
            }
        }
        None => {
            let _ = fs::remove_file(&path);
        }
    }
}

pub fn account() -> Option<User> {
    session_cell()
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.user.clone()))
}

pub fn sign_out() {
    if let Ok(mut g) = session_cell().lock() {
        *g = None;
    }
    save_session(&None);
}

pub fn auth_error_message(err: &str) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("cancel") || lower.contains("closed") {
        return "Sign-in was closed before it finished.".into();
    }
    if lower.contains("network") || lower.contains("fetch") || lower.contains("timed out") || lower.contains("timeout") {
        return "Could not reach Google. Check your connection and try again.".into();
    }
    if err.trim().is_empty() {
        "Sign-in could not finish.".into()
    } else {
        err.to_string()
    }
}

const FIREBASE_CONFIG: &str = r#"{
  apiKey: 'AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY',
  authDomain: 'lockin-29758.firebaseapp.com',
  projectId: 'lockin-29758',
  storageBucket: 'lockin-29758.firebasestorage.app',
  messagingSenderId: '364813854806',
  appId: '1:364813854806:web:c40d79fadb08c4b31033f7',
}"#;

const SIGN_IN_PAGE: &str = r##"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in to Lockin</title>
<style>
:root{color-scheme:dark;--lime:#c6f24e}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(640px 420px at 50% 0%,#18201e,#07080a 70%);color:#f4f6f8;font-family:"Bahnschrift","Segoe UI",system-ui,sans-serif}
.card{width:min(440px,calc(100vw - 40px));padding:34px 32px;border-radius:26px;background:linear-gradient(165deg,#12151c,#0a0c10);border:1px solid rgba(255,255,255,.09);box-shadow:0 30px 90px rgba(0,0,0,.6)}
.eyebrow{font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#7c8794;margin:0 0 6px}
h1{font-size:26px;margin:0 0 10px}p{color:#9aa3ae;line-height:1.55;margin:0 0 22px;font-size:14.5px}
.spin{width:30px;height:30px;border-radius:50%;border:3px solid rgba(198,242,78,.18);border-top-color:var(--lime);animation:spin .8s linear infinite;margin:6px 0 18px}
@keyframes spin{to{transform:rotate(360deg)}}
button{appearance:none;border:0;cursor:pointer;border-radius:12px;padding:12px 18px;font:inherit;font-weight:600;background:var(--lime);color:#0b0d11}
.err{background:rgba(255,93,108,.12);border:1px solid rgba(255,93,108,.3);color:#ffb3bb;padding:12px 14px;border-radius:12px;font-size:13.5px;line-height:1.45;margin-bottom:18px}
.ok{color:var(--lime);font-weight:600}
</style></head><body><div class="card">
<p class="eyebrow">Lockin account</p><h1 id="title">Sign in to Lockin</h1>
<p id="lead">Choose your Google account in the secure popup. The result comes straight back to this tab.</p>
<div id="err" class="err" hidden></div><div id="spin" class="spin" hidden></div>
<button id="go" type="button" autofocus>Continue with Google</button>
</div><script type="module">
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
const CONFIG = __CONFIG__;
const $ = (id) => document.getElementById(id);
const title = $('title'), lead = $('lead'), err = $('err'), spin = $('spin'), go = $('go');
let auth, provider, busy = false;
function explain(e) {
  const code = String(e && e.code || '');
  if (code === 'auth/popup-blocked' || code === 'auth/popup-blocked-by-browser') return 'Your browser blocked the sign-in popup. Allow popups for this page, then try again.';
  if (code === 'auth/web-storage-unsupported') return 'Your browser is blocking the site storage Google sign-in needs.';
  if (code === 'auth/network-request-failed') return 'The network dropped. Check your connection and try again.';
  if (code === 'auth/operation-not-allowed') return 'Google sign-in is not enabled for this Firebase project.';
  if (code === 'auth/unauthorized-domain') return 'This address is not allowed in the Firebase project.';
  return (e && e.message) || 'Sign-in could not finish.';
}
function showError(message) {
  busy = false; spin.hidden = true; title.style.color = '';
  title.textContent = 'Could not sign you in'; lead.hidden = true;
  err.hidden = false; err.textContent = message; go.hidden = false; go.disabled = false; go.textContent = 'Try again';
}
function expiresAt(token) {
  try { const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); const payload = JSON.parse(atob(part)); if (payload.exp) return payload.exp * 1000; } catch (_) {}
  return Date.now() + 3000 * 1000;
}
async function handoff(user) {
  try {
    const idToken = await user.getIdToken(true);
    const res = await fetch('/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      ok: true, idToken, refreshToken: user.refreshToken || '', expiresAt: expiresAt(idToken),
      user: { uid: user.uid, email: user.email || '', displayName: user.displayName || '', photoURL: user.photoURL || '' }
    })});
    if (!res.ok) throw new Error('Local handoff failed');
    busy = false; spin.hidden = true; go.hidden = true; err.hidden = true;
    title.style.color = 'var(--lime)'; title.textContent = 'You are signed in';
    lead.hidden = false; lead.textContent = 'You can close this tab and return to Lockin.';
  } catch (e) { showError(e && e.message ? e.message : 'Could not hand the account back to Lockin.'); }
}
go.addEventListener('click', async () => {
  if (busy || !auth) return;
  busy = true; err.hidden = true; go.disabled = true; go.hidden = true; spin.hidden = false;
  title.textContent = 'Waiting for Google…'; lead.hidden = true;
  try {
    const result = await signInWithPopup(auth, provider);
    if (!result || !result.user) throw new Error('Google returned without an account.');
    await handoff(result.user);
  } catch (e) {
    const code = String(e && e.code || '');
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') {
      busy = false; spin.hidden = true; title.textContent = 'Sign in to Lockin'; lead.hidden = false;
      err.hidden = false; err.textContent = 'The Google window closed before you finished. Try again below.';
      go.hidden = false; go.disabled = false; go.textContent = 'Continue with Google'; return;
    }
    const message = explain(e);
    try { await fetch('/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: false, error: message }) }); } catch (_) {}
    showError(message);
  }
});
try {
  const app = initializeApp(CONFIG); auth = getAuth(app); provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' }); go.focus();
} catch (e) { showError(explain(e)); }
</script></body></html>
"##;

fn send_http(stream: &mut std::net::TcpStream, status: &str, content_type: &str, body: &str) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
}

fn open_in_browser(url: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", url]);
        cmd.creation_flags(0x0800_0000);
        let _ = cmd.spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

fn oauth_flow() -> Result<Session, String> {
    let listener = TcpListener::bind(("localhost", 0)).map_err(|e| format!("loopback bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let page = SIGN_IN_PAGE.replace("__CONFIG__", FIREBASE_CONFIG);
    open_in_browser(&format!("http://localhost:{port}/"));
    let deadline = Instant::now() + Duration::from_secs(240);
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let mut header_end = None;
                let mut content_len = 0usize;
                loop {
                    match stream.read(&mut chunk) {
                        Ok(0) => break,
                        Ok(n) => {
                            buf.extend_from_slice(&chunk[..n]);
                            if header_end.is_none() {
                                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                    header_end = Some(pos + 4);
                                    let head = String::from_utf8_lossy(&buf[..pos]).to_ascii_lowercase();
                                    for line in head.lines() {
                                        if let Some(v) = line.strip_prefix("content-length:") {
                                            content_len = v.trim().parse().unwrap_or(0);
                                        }
                                    }
                                }
                            }
                            if let Some(end) = header_end {
                                if buf.len() >= end + content_len {
                                    break;
                                }
                            }
                            if buf.len() > 256 * 1024 {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                let (head, body) = match header_end {
                    Some(end) if buf.len() >= end => (
                        String::from_utf8_lossy(&buf[..end]).to_string(),
                        buf[end..].to_vec(),
                    ),
                    _ => (String::from_utf8_lossy(&buf).to_string(), Vec::new()),
                };
                let first = head.lines().next().unwrap_or("").to_string();
                let mut parts = first.split_whitespace();
                let method = parts.next().unwrap_or("");
                let path = parts.next().unwrap_or("/");
                if method == "POST" && path.starts_with("/done") {
                    let parsed: Value = serde_json::from_slice(&body)
                        .map_err(|e| format!("bad sign-in payload: {e}"))?;
                    if parsed.get("ok").and_then(Value::as_bool) == Some(true) {
                        send_http(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#);
                        let id_token = parsed.get("idToken").and_then(Value::as_str).unwrap_or("").to_string();
                        let refresh_token = parsed.get("refreshToken").and_then(Value::as_str).unwrap_or("").to_string();
                        let expires_at = parsed.get("expiresAt").and_then(Value::as_i64).unwrap_or(0);
                        let u = parsed.get("user").cloned().unwrap_or(Value::Null);
                        let user = User {
                            uid: u.get("uid").and_then(Value::as_str).unwrap_or("").to_string(),
                            email: u.get("email").and_then(Value::as_str).unwrap_or("").to_string(),
                            display_name: u.get("displayName").and_then(Value::as_str).unwrap_or("").to_string(),
                            photo_url: u.get("photoURL").and_then(Value::as_str).unwrap_or("").to_string(),
                        };
                        if user.uid.is_empty() {
                            return Err("Google returned no account id.".into());
                        }
                        let now = now_ms();
                        let expires_at = if expires_at > 0 { expires_at } else { now + 3_000_000 };
                        return Ok(Session { id_token, refresh_token, expires_at, user });
                    }
                    let message = parsed
                        .get("error")
                        .and_then(Value::as_str)
                        .unwrap_or("Sign-in was cancelled")
                        .to_string();
                    send_http(&mut stream, "200 OK", "application/json", r#"{"ok":false}"#);
                    return Err(message);
                }
                if path.starts_with("/favicon") {
                    send_http(&mut stream, "204 No Content", "text/plain", "");
                } else {
                    send_http(&mut stream, "200 OK", "text/html; charset=utf-8", &page);
                }
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(format!("loopback accept failed: {e}")),
        }
    }
    Err("Sign-in timed out - start it again from Settings.".to_string())
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Blocking Google sign-in via the system browser. Saves the session locally.
pub fn sign_in() -> Result<User, String> {
    match oauth_flow() {
        Ok(session) => {
            let user = session.user.clone();
            save_session(&Some(session.clone()));
            if let Ok(mut g) = session_cell().lock() {
                *g = Some(session);
            }
            Ok(user)
        }
        Err(e) => Err(auth_error_message(&e)),
    }
}

fn refresh_session() -> Result<String, String> {
    let mut current = session_cell()
        .lock()
        .map_err(|_| "Session state unavailable".to_string())?
        .clone()
        .ok_or_else(|| "Not signed in".to_string())?;
    if current.refresh_token.trim().is_empty() {
        return Err("This session cannot be refreshed. Sign in again.".into());
    }
    let url = format!("https://securetoken.googleapis.com/v1/token?key={API_KEY}");
    let body = format!(
        "grant_type=refresh_token&refresh_token={}",
        url_encode(&current.refresh_token)
    );
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .map_err(|e| format!("Could not refresh the session: {e}"))?;
    let status = res.status();
    let text = res.text().map_err(|e| e.to_string())?;
    if !status.is_success() {
        let lower = text.to_ascii_lowercase();
        if status.as_u16() == 400
            || status.as_u16() == 401
            || status.as_u16() == 403
            || lower.contains("invalid_grant")
            || lower.contains("user_disabled")
            || lower.contains("user_not_found")
            || lower.contains("token_expired")
        {
            sign_out();
            return Err("Your Google session expired. Sign in again.".into());
        }
        return Err(format!("Session refresh failed ({status})"));
    }
    let data: Value = serde_json::from_str(&text).map_err(|e| format!("Bad refresh response: {e}"))?;
    let id_token = data.get("id_token").and_then(Value::as_str).unwrap_or("").to_string();
    if id_token.is_empty() {
        return Err("Could not refresh the session. Sign in again.".into());
    }
    let expires_in = data.get("expires_in").and_then(|v| v.as_str()).and_then(|s| s.parse::<i64>().ok())
        .or_else(|| data.get("expires_in").and_then(Value::as_i64))
        .unwrap_or(3000);
    let refresh_token = data
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| current.refresh_token.clone());
    current.id_token = id_token.clone();
    current.refresh_token = refresh_token;
    current.expires_at = now_ms() + expires_in * 1000;
    save_session(&Some(current.clone()));
    if let Ok(mut g) = session_cell().lock() {
        *g = Some(current);
    }
    Ok(id_token)
}

/// A valid ID token, refreshing quietly when it is close to expiring.
pub fn ensure_token() -> Result<String, String> {
    let token = {
        let g = session_cell().lock().map_err(|_| "Session state unavailable".to_string())?;
        let s = g.as_ref().ok_or_else(|| "Not signed in".to_string())?;
        if !s.id_token.is_empty() && s.expires_at > now_ms() + 60_000 {
            Some(s.id_token.clone())
        } else {
            None
        }
    };
    if let Some(t) = token {
        return Ok(t);
    }
    refresh_session()
}

pub fn url_encode(input: &str) -> String {
    let mut out = String::new();
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[derive(Clone, Debug)]
pub struct CloudRes {
    pub ok: bool,
    pub status: u16,
    pub body: String,
}

/// Narrow path to Firestore: only HTTPS Firestore requests are allowed.
pub fn cloud_http(method: &str, url: &str, token: Option<&str>, body: Option<&str>) -> Result<CloudRes, String> {
    if !url.starts_with("https://firestore.googleapis.com/") {
        return Err("cloud_http only talks to Firestore".into());
    }
    let m = match method.to_ascii_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PATCH" => reqwest::Method::PATCH,
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        other => return Err(format!("Unsupported method {other}")),
    };
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.request(m, url);
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        req = req.bearer_auth(t);
    }
    if let Some(b) = body {
        req = req.header("content-type", "application/json").body(b.to_string());
    }
    let res = req.send().map_err(|e| format!("Network error: {e}"))?;
    let status = res.status();
    let text = res.text().map_err(|e| e.to_string())?;
    Ok(CloudRes { ok: status.is_success(), status: status.as_u16(), body: text })
}

#[allow(dead_code)]
pub fn debug_value() -> Value {
    json!({ "uid": account().map(|u| u.uid).unwrap_or_default() })
}
