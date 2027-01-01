//! Google sign-in (loopback browser flow), session persistence and the two
//! network doors to Firebase: token refresh and Firestore REST.
//!
//! The session lives in %APPDATA%\Lockin\auth.json. Nothing here runs until
//! the user chooses to sign in; a signed-out app makes no network calls.

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, TryRecvError};
use std::sync::{Arc, Mutex, OnceLock};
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

/// Controls a running browser sign-in: cancel it, or reopen the tab if lost.
#[derive(Clone, Default)]
pub struct SignInControl {
    cancel: Arc<AtomicBool>,
    url: Arc<Mutex<Option<String>>>,
}

impl SignInControl {
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    pub fn url(&self) -> Option<String> {
        self.url.lock().ok().and_then(|g| g.clone())
    }

    /// Open the loopback sign-in page again if the browser tab got lost.
    pub fn reopen_browser(&self) -> Result<(), String> {
        let url = self
            .url()
            .ok_or_else(|| "The sign-in page is still starting. Try again in a moment.".to_string())?;
        open_in_browser(&url)
    }

    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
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
button{appearance:none;border:0;cursor:pointer;border-radius:12px;padding:12px 18px;font:inherit;font-weight:600;background:var(--lime);color:#0b0d11;transition:transform .12s ease,filter .12s ease}
button:hover:not(:disabled){filter:brightness(1.06)}button:active:not(:disabled){transform:scale(.98)}
button:disabled{cursor:default;opacity:.55}
button.link{background:none;color:#9aa3ae;padding:10px 0 0;font-weight:500;font-size:13px;text-align:left}
button.link:hover{color:var(--lime)}
.err{background:rgba(255,93,108,.12);border:1px solid rgba(255,93,108,.3);color:#ffb3bb;padding:12px 14px;border-radius:12px;font-size:13.5px;line-height:1.45;margin-bottom:18px}
</style></head><body><div class="card">
<p class="eyebrow">Lockin account</p><h1 id="title">Sign in to Lockin</h1>
<p id="lead">Choose your Google account. You will come straight back here.</p>
<div id="err" class="err" hidden></div><div id="spin" class="spin" hidden></div>
<button id="go" type="button" disabled>Loading Google sign-in…</button>
<button id="reload" type="button" class="link" hidden>Reload page</button>
</div>
<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  $('reload').addEventListener('click', function () { location.reload(); });
  window.__lockin = {
    ready: false,
    fail: function (message) {
      $('title').style.color = '';
      $('title').textContent = 'Could not sign you in';
      $('lead').hidden = true; $('spin').hidden = true;
      $('err').hidden = false; $('err').textContent = message;
      $('go').hidden = false; $('go').disabled = true; $('go').textContent = 'Continue with Google';
      $('reload').hidden = false;
    }
  };
  window.addEventListener('error', function () {
    if (!window.__lockin.ready) window.__lockin.fail('Google sign-in could not load. Check your connection and reload this page.');
  }, true);
  window.addEventListener('unhandledrejection', function () {
    if (!window.__lockin.ready) window.__lockin.fail('Google sign-in could not load. Check your connection and reload this page.');
  });
  setTimeout(function () {
    if (!window.__lockin.ready) window.__lockin.fail('Google sign-in is taking too long to load. Check your connection and reload this page.');
  }, 15000);
})();
</script>
<script type="module">
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithRedirect, getRedirectResult } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
const CONFIG = __CONFIG__;
const $ = (id) => document.getElementById(id);
const title = $('title'), lead = $('lead'), err = $('err'), spin = $('spin'), go = $('go'), reload = $('reload');
let auth, provider, busy = false, ready = false;
function idle(text) {
  busy = false; spin.hidden = true; title.style.color = '';
  title.textContent = 'Sign in to Lockin';
  lead.hidden = false;
  lead.textContent = text || 'Choose your Google account. You will come straight back here.';
  err.hidden = true; reload.hidden = true;
  go.hidden = false; go.disabled = !ready; go.textContent = 'Continue with Google';
}
function waiting(text) {
  busy = true; err.hidden = true; reload.hidden = true;
  go.hidden = true; go.disabled = true; spin.hidden = false;
  title.style.color = ''; title.textContent = text || 'Waiting for Google…'; lead.hidden = true;
}
function showError(message) {
  busy = false; spin.hidden = true; title.style.color = '';
  title.textContent = 'Could not sign you in'; lead.hidden = true;
  err.hidden = false; err.textContent = message;
  go.hidden = false; go.disabled = !ready; go.textContent = 'Try again';
  reload.hidden = ready;
}
function explain(e) {
  const code = String(e && e.code || '');
  if (code === 'auth/popup-blocked' || code === 'auth/popup-blocked-by-browser') return 'Your browser blocked the sign-in window.';
  if (code === 'auth/web-storage-unsupported') return 'Your browser is blocking the storage Google sign-in needs. Allow site data for this page and try again.';
  if (code === 'auth/network-request-failed') return 'The network dropped. Check your connection and try again.';
  if (code === 'auth/operation-not-allowed') return 'Google sign-in is not enabled for this Firebase project.';
  if (code === 'auth/unauthorized-domain') return 'This address is not allowed in the Firebase project.';
  if (code === 'auth/operation-not-supported-in-this-environment') return 'This browser cannot complete Google sign-in.';
  return (e && e.message) || 'Sign-in could not finish.';
}
function expiresAt(token) {
  try { const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); const payload = JSON.parse(atob(part)); if (payload.exp) return payload.exp * 1000; } catch (_) {}
  return Date.now() + 3000 * 1000;
}
async function handoff(user) {
  waiting('Finishing sign-in…');
  try {
    const idToken = await user.getIdToken(true);
    const res = await fetch('/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      ok: true, idToken, refreshToken: user.refreshToken || '', expiresAt: expiresAt(idToken),
      user: { uid: user.uid, email: user.email || '', displayName: user.displayName || '', photoURL: user.photoURL || '' }
    })});
    if (!res.ok) throw new Error('Local handoff failed');
    busy = false; spin.hidden = true; go.hidden = true; go.disabled = true; reload.hidden = true; err.hidden = true;
    title.style.color = 'var(--lime)'; title.textContent = 'You are signed in';
    lead.hidden = false; lead.textContent = 'You can close this tab and return to Lockin.';
  } catch (e) {
    showError('Lockin could not finish sign-in. Start it again from Settings and try once more.');
  }
}
async function startSignIn() {
  if (busy) return;
  if (!auth || !provider) {
    showError(ready ? 'Google sign-in is unavailable in this browser.' : 'Google sign-in is still loading. Give it a moment and try again.');
    return;
  }
  // Same-tab redirect: no popup to block and no opener channel to lose.
  waiting('Opening Google…');
  try {
    await signInWithRedirect(auth, provider);
  } catch (e) {
    showError(explain(e));
    return;
  }
  // Navigation normally replaces this page; if it did not start, let the user retry.
  showError('Could not open Google sign-in. Try again.');
}
go.addEventListener('click', startSignIn);
(async function boot() {
  try {
    const app = initializeApp(CONFIG);
    auth = getAuth(app);
    provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
  } catch (e) {
    ready = true; window.__lockin.ready = true;
    showError(explain(e));
    return;
  }
  ready = true; window.__lockin.ready = true;
  const returning = location.search.length > 1 || location.hash.length > 1;
  if (returning) waiting('Finishing sign-in…'); else busy = true;
  let result = null;
  try {
    result = await getRedirectResult(auth);
  } catch (e) {
    const code = String(e && e.code || '');
    if (code === 'auth/redirect-cancelled-by-user' || code === 'auth/popup-closed-by-user' || code === 'auth/user-cancelled') {
      idle('Sign-in was cancelled before it finished. Try again below.');
    } else {
      showError(explain(e));
    }
    return;
  }
  if (result && result.user) { await handoff(result.user); return; }
  idle();
  go.focus();
})();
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

pub(crate) fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let file: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if res as isize > 32 {
            return Ok(());
        }
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", url]);
        cmd.creation_flags(0x0800_0000);
        cmd.spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open your browser ({e}). Open {url} manually."))
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open your browser ({e}). Open {url} manually."))
    }
}

enum SignInEvent {
    Success(Session),
}

fn handle_connection(mut stream: TcpStream, page: Arc<String>, tx: mpsc::Sender<SignInEvent>) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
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
    // Idle preconnect or aborted socket: nothing to answer.
    let Some(end) = header_end else { return };
    if end > buf.len() {
        return;
    }
    let head = String::from_utf8_lossy(&buf[..end]).to_string();
    let body = &buf[end..buf.len().min(end + content_len)];
    let first = head.lines().next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("/");
    if method == "POST" && path.starts_with("/done") {
        let parsed: Value = match serde_json::from_slice(body) {
            Ok(v) => v,
            Err(_) => {
                send_http(&mut stream, "400 Bad Request", "application/json", r#"{"ok":false,"error":"bad payload"}"#);
                return;
            }
        };
        if parsed.get("ok").and_then(Value::as_bool) != Some(true) {
            // The page reports errors inline and keeps listening, so a failed
            // attempt never tears down the loopback flow.
            send_http(&mut stream, "200 OK", "application/json", r#"{"ok":false}"#);
            return;
        }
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
        if user.uid.is_empty() || id_token.is_empty() {
            send_http(&mut stream, "400 Bad Request", "application/json", r#"{"ok":false,"error":"missing account"}"#);
            return;
        }
        let now = now_ms();
        let expires_at = if expires_at > 0 { expires_at } else { now + 3_000_000 };
        send_http(&mut stream, "200 OK", "application/json", r#"{"ok":true}"#);
        let _ = tx.send(SignInEvent::Success(Session { id_token, refresh_token, expires_at, user }));
        return;
    }
    if method == "GET" || method == "HEAD" {
        if path.starts_with("/favicon") || path.starts_with("/apple-touch-icon") {
            send_http(&mut stream, "204 No Content", "text/plain", "");
        } else {
            send_http(&mut stream, "200 OK", "text/html; charset=utf-8", &page);
        }
        return;
    }
    send_http(&mut stream, "405 Method Not Allowed", "text/plain", "Method not allowed");
}

fn oauth_flow(ctrl: &SignInControl) -> Result<Session, String> {
    // Bind IPv4 loopback explicitly and keep the browser URL on `localhost`:
    // browsers resolve localhost to 127.0.0.1 even when ::1 is preferred, and
    // Firebase authorizes the `localhost` domain.
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| format!("loopback bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let url = format!("http://localhost:{port}/");
    if let Ok(mut slot) = ctrl.url.lock() {
        *slot = Some(url.clone());
    }
    open_in_browser(&url)?;
    let page = Arc::new(SIGN_IN_PAGE.replace("__CONFIG__", FIREBASE_CONFIG));
    let (tx, rx) = mpsc::channel();
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if ctrl.cancelled() {
            return Err("Sign-in was cancelled.".into());
        }
        if Instant::now() >= deadline {
            return Err("The sign-in page expired. Start it again from Settings.".into());
        }
        match listener.accept() {
            Ok((stream, _)) => {
                let page = page.clone();
                let tx = tx.clone();
                std::thread::spawn(move || handle_connection(stream, page, tx));
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(e) => return Err(format!("loopback accept failed: {e}")),
        }
        match rx.try_recv() {
            Ok(SignInEvent::Success(session)) => return Ok(session),
            Err(TryRecvError::Empty) => {}
            Err(TryRecvError::Disconnected) => return Err("Sign-in could not finish.".into()),
        }
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Blocking Google sign-in via the system browser. Saves the session locally.
pub fn sign_in_with(ctrl: &SignInControl) -> Result<User, String> {
    match oauth_flow(ctrl) {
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

#[allow(dead_code)]
pub fn sign_in() -> Result<User, String> {
    sign_in_with(&SignInControl::default())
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

#[cfg(test)]
mod tests {
    use super::*;

    fn serve_once(page: &str) -> (u16, mpsc::Receiver<SignInEvent>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let page = Arc::new(page.to_string());
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                handle_connection(stream, page, tx);
            }
        });
        (port, rx)
    }

    fn request(port: u16, raw: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        stream.read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn sign_in_page_has_redirect_fallback_and_no_silent_click() {
        assert!(SIGN_IN_PAGE.contains("signInWithRedirect"));
        assert!(SIGN_IN_PAGE.contains("getRedirectResult"));
        assert!(SIGN_IN_PAGE.contains("Google sign-in could not load"));
        assert!(!SIGN_IN_PAGE.contains("if (busy || !auth) return;"));
    }

    #[test]
    fn sign_in_page_is_served_on_any_path() {
        let (port, _rx) = serve_once("<!doctype html><title>Sign in</title>");
        let out = request(
            port,
            "GET /?state=abc HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        );
        assert!(out.starts_with("HTTP/1.1 200 OK"));
        assert!(out.contains("<title>Sign in</title>"));
        let (port, _rx) = serve_once("ok");
        let out = request(
            port,
            "GET /favicon.ico HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        );
        assert!(out.starts_with("HTTP/1.1 204"));
    }

    #[test]
    fn done_post_returns_session_and_ignores_page_errors() {
        let (port, rx) = serve_once("ok");
        let body = r#"{"ok":false,"error":"popup blocked"}"#;
        let raw = format!(
            "POST /done HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let out = request(port, &raw);
        assert!(out.starts_with("HTTP/1.1 200 OK"));
        assert!(out.contains(r#"{"ok":false}"#));
        assert!(rx.recv_timeout(Duration::from_millis(150)).is_err());

        let body = r#"{"ok":true,"idToken":"id-token","refreshToken":"refresh","expiresAt":123456789,"user":{"uid":"u1","email":"a@b.c","displayName":"Asus","photoURL":""}}"#;
        let (port, rx) = serve_once("ok");
        let raw = format!(
            "POST /done HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let out = request(port, &raw);
        assert!(out.starts_with("HTTP/1.1 200 OK"));
        match rx.recv_timeout(Duration::from_secs(2)).unwrap() {
            SignInEvent::Success(session) => {
                assert_eq!(session.id_token, "id-token");
                assert_eq!(session.refresh_token, "refresh");
                assert_eq!(session.user.uid, "u1");
                assert_eq!(session.user.display_name, "Asus");
            }
        }
    }
}
