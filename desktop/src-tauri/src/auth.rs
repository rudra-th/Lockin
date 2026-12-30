/* Lockin desktop — Google account and cloud transport.
 *
 * Google refuses OAuth inside embedded WebViews, so sign-in runs in the
 * system browser against an ephemeral loopback listener. That local page is
 * the only place the Firebase SDK ever loads; the app then talks to Firestore
 * through `cloud_http`, which keeps the webview free of CORS and keeps remote
 * requests pinned to two hosts. Nothing here stores a token: the webview owns
 * the session. */

use serde_json::Value;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const FIREBASE_CONFIG: &str = r#"{
  apiKey: 'AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY',
  authDomain: 'lockin-29758.firebaseapp.com',
  projectId: 'lockin-29758',
  storageBucket: 'lockin-29758.firebasestorage.app',
  messagingSenderId: '364813854806',
  appId: '1:364813854806:web:c40d79fadb08c4b31033f7',
}"#;

const SIGN_IN_PAGE: &str = r##"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in to Lockin</title>
<style>
  :root { color-scheme: dark; --lime: #c6f24e; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: radial-gradient(640px 420px at 50% 0%, #18201e, #07080a 70%);
    color: #f4f6f8; font-family: "Bahnschrift", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif; }
  .card { width: min(440px, calc(100vw - 40px)); padding: 34px 32px; border-radius: 26px;
    background: linear-gradient(165deg, #12151c, #0a0c10); border: 1px solid rgba(255,255,255,.09);
    box-shadow: 0 30px 90px rgba(0,0,0,.6); }
  .mark { width: 54px; height: 54px; border-radius: 16px; display: grid; place-items: center;
    background: #0e1014; border: 1px solid rgba(198,242,78,.28); margin-bottom: 20px; }
  .mark svg { width: 34px; height: 34px; }
  .eyebrow { font-size: 11px; letter-spacing: .18em; text-transform: uppercase; color: #7c8794; margin: 0 0 6px; }
  h1 { font-size: 26px; margin: 0 0 10px; letter-spacing: -.01em; }
  p { color: #9aa3ae; line-height: 1.55; margin: 0 0 22px; font-size: 14.5px; }
  .spin { width: 30px; height: 30px; border-radius: 50%; border: 3px solid rgba(198,242,78,.18);
    border-top-color: var(--lime); animation: spin .8s linear infinite; margin: 6px 0 18px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  button { appearance: none; border: 0; cursor: pointer; border-radius: 12px; padding: 12px 18px;
    font: inherit; font-weight: 600; background: var(--lime); color: #0b0d11; }
  .ok { color: var(--lime); font-weight: 600; }
  .err { background: rgba(255,93,108,.12); border: 1px solid rgba(255,93,108,.3); color: #ffb3bb;
    padding: 12px 14px; border-radius: 12px; font-size: 13.5px; line-height: 1.45; margin-bottom: 18px; }
  code { font-family: Consolas, monospace; font-size: 12px; color: #d7dde5; }
</style>
</head>
<body>
  <div class="card">
    <div class="mark">
      <svg viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <circle cx="20" cy="20" r="10.6" stroke="rgba(198,242,78,.16)" stroke-width="4.2"/>
        <circle cx="20" cy="20" r="10.6" stroke="#c6f24e" stroke-width="4.4" stroke-linecap="round" stroke-dasharray="50 16.6" transform="rotate(-45 20 20)"/>
        <circle cx="20" cy="9.4" r="2.15" fill="#d9ff6e"/>
        <circle cx="20" cy="20" r="3.7" fill="#c6f24e"/><circle cx="20" cy="20" r="1.45" fill="#0b0d11"/>
      </svg>
    </div>
    <p class="eyebrow">Lockin account</p>
    <h1 id="title">Sign in to Lockin</h1>
    <p id="lead">Choose your Google account in the secure popup. The result comes straight back to this tab.</p>
    <div id="err" class="err" hidden></div>
    <div id="spin" class="spin" hidden></div>
    <button id="go" type="button" autofocus>Continue with Google</button>
  </div>
<script type="module">
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

const CONFIG = __CONFIG__;
const $ = (id) => document.getElementById(id);
const title = $('title'), lead = $('lead'), err = $('err'), spin = $('spin'), go = $('go');
let auth;
let provider;
let busy = false;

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
  busy = false;
  spin.hidden = true;
  title.style.color = '';
  title.textContent = 'Could not sign you in';
  lead.hidden = true;
  err.hidden = false;
  err.textContent = message;
  go.hidden = false;
  go.disabled = false;
  go.textContent = 'Try again';
}

function expiresAt(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(part));
    if (payload.exp) return payload.exp * 1000;
  } catch (_) {}
  return Date.now() + 3000 * 1000;
}

async function handoff(user) {
  try {
    const idToken = await user.getIdToken(true);
    const res = await fetch('/done', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        idToken,
        refreshToken: user.refreshToken || '',
        expiresAt: expiresAt(idToken),
        user: {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || '',
          photoURL: user.photoURL || '',
        },
      }),
    });
    if (!res.ok) throw new Error('Local handoff failed');
    busy = false;
    spin.hidden = true;
    go.hidden = true;
    err.hidden = true;
    title.style.color = 'var(--lime)';
    title.textContent = 'You are signed in';
    lead.hidden = false;
    lead.textContent = 'You can close this tab and return to Lockin.';
  } catch (e) {
    showError(e && e.message ? e.message : 'Could not hand the account back to Lockin.');
  }
}

go.addEventListener('click', async () => {
  if (busy || !auth) return;
  busy = true;
  err.hidden = true;
  go.disabled = true;
  go.hidden = true;
  spin.hidden = false;
  title.style.color = '';
  title.textContent = 'Waiting for Google…';
  lead.hidden = true;
  try {
    const result = await signInWithPopup(auth, provider);
    if (!result || !result.user) throw new Error('Google returned without an account.');
    await handoff(result.user);
  } catch (e) {
    const code = String(e && e.code || '');
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') {
      // Closing the popup is not an error for the app: keep this listener alive
      // so the same tab can try again without restarting from Settings.
      busy = false;
      spin.hidden = true;
      title.textContent = 'Sign in to Lockin';
      lead.hidden = false;
      err.hidden = false;
      err.textContent = 'The Google window closed before you finished. Try again below.';
      go.hidden = false;
      go.disabled = false;
      go.textContent = 'Continue with Google';
      return;
    }
    const message = explain(e);
    try {
      await fetch('/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: false, error: message }) });
    } catch (_) {}
    showError(message);
  }
});

try {
  const app = initializeApp(CONFIG);
  auth = getAuth(app);
  provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  go.focus();
} catch (e) {
  showError(explain(e));
}
</script>
</body>
</html>
"##;

fn send_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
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
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", url]);
        cmd.creation_flags(0x0800_0000);
        let _ = cmd.spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}

/// Runs the loopback OAuth flow in the system browser and returns the signed-in
/// profile plus tokens. Blocks the Tauri command thread for at most ~3 minutes.
fn oauth_flow() -> Result<Value, String> {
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
                    Some(end) if buf.len() >= end => {
                        let h = String::from_utf8_lossy(&buf[..end]).to_string();
                        let b = buf[end..].to_vec();
                        (h, b)
                    }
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
                        return Ok(parsed);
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
    Err("Sign-in timed out — start it again from Settings.".to_string())
}

/// Sign in with Google through the system browser. Returns `{ok, idToken,
/// refreshToken, expiresAt, user}` or an error message.
#[tauri::command]
pub async fn google_sign_in() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(oauth_flow)
        .await
        .map_err(|e| format!("Sign-in task failed: {e}"))?
}

/// Exchange a refresh token for a fresh ID token.
#[tauri::command]
pub async fn auth_refresh(refresh_token: String) -> Result<Value, String> {
    if refresh_token.trim().is_empty() {
        return Err("No refresh token".into());
    }
    let url = "https://securetoken.googleapis.com/v1/token?key=AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY";
    let body = format!("grant_type=refresh_token&refresh_token={}", refresh_token);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Could not refresh the session: {e}"))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("Session refresh failed ({status})"));
    }
    serde_json::from_str(&text).map_err(|e| format!("Bad refresh response: {e}"))
}

/// The app's narrow path to Firestore. Only HTTPS Firestore requests are
/// allowed, so a compromised webview cannot turn this into an open proxy.
#[tauri::command]
pub async fn cloud_http(
    method: String,
    url: String,
    token: Option<String>,
    body: Option<String>,
) -> Result<Value, String> {
    let clean = url.trim().to_string();
    if !clean.starts_with("https://firestore.googleapis.com/") {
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
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.request(m, &clean);
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        req = req.bearer_auth(t);
    }
    if let Some(b) = body {
        req = req.header("content-type", "application/json").body(b);
    }
    let res = req.send().await.map_err(|e| format!("Network error: {e}"))?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "ok": status.is_success(),
        "status": status.as_u16(),
        "body": text,
    }))
}
