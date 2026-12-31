/* Lockin desktop guard (native shell).
 *
 * A local PAC + HTTP proxy that turns the one shared rule engine
 * (`lockin_core::build_native_policy`) into real system-wide blocking on
 * Windows. The shell computes the effective policy and pushes a snapshot
 * here; this module enforces it:
 *
 *   - `/__lockin/proxy.pac` tells browsers to send web traffic to us,
 *   - blocked hosts get a 403 (HTTPS / CONNECT) or a 302 to the Lockin page,
 *   - listed sites are metered so daily allowances survive without a browser
 *     extension, and
 *   - an optional watchdog ends listed desktop apps while a block is up.
 *
 * The system proxy is per-user (HKCU AutoConfigURL), never needs admin, and is
 * restored on exit. If the app dies hard, the PAC fallback is DIRECT, so the
 * web keeps working and the guard simply fails open.
 */

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, Shutdown, TcpListener, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::Duration;

pub const PAC_PATH: &str = "/__lockin/proxy.pac";
const ACTIVE_WINDOW_MS: u64 = 25_000;
const TICK_MS: u64 = 1000;
const APP_SCAN_EVERY: u32 = 2;

const PROTECTED_APPS: &[&str] = &[
    "explorer", "svchost", "system", "system idle process", "csrss", "wininit",
    "winlogon", "services", "lsass", "dwm", "smss", "fontdrvhost", "sihost",
    "ctfmon", "taskhostw", "runtimebroker", "lockin-desktop", "opencode",
];

use lockin_core::{normalize_guard_host as normalize_host, host_matches, NativePolicy, SiteRule};
pub type Policy = NativePolicy;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GuardStatus {
    pub port: u16,
    pub pac_url: String,
    pub proxy_set: bool,
    pub enabled: bool,
    pub active: bool,
    pub blocked: Vec<String>,
    pub reason: String,
    pub until_ms: f64,
    pub blackout: bool,
    pub usage: HashMap<String, f64>,
    pub day: String,
    pub limit_spent: Vec<String>,
    pub tracked: Vec<String>,
    pub apps_blocked: usize,
    pub killed: u32,
}

struct Usage {
    day: String,
    seconds: HashMap<String, f64>,
    seen: HashMap<String, u64>,
}

struct Verdict {
    reason: String,
    until_ms: f64,
}

pub struct Guard {
    port: u16,
    policy: RwLock<Policy>,
    usage: Mutex<Usage>,
    enabled: AtomicBool,
    proxy_set: AtomicBool,
    killed: AtomicU32,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn local_day() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn next_midnight_ms() -> f64 {
    use chrono::{Duration as ChronoDuration, Local, TimeZone};
    let now = Local::now();
    let tomorrow = (now + ChronoDuration::days(1)).date_naive();
    match tomorrow.and_hms_opt(0, 0, 0).and_then(|n| Local.from_local_datetime(&n).single()) {
        Some(dt) => dt.timestamp_millis() as f64,
        None => (now_ms() + 24 * 3600 * 1000) as f64,
    }
}

pub fn is_local_host(raw: &str) -> bool {
    let host = normalize_host(raw);
    if host.is_empty() {
        return true;
    }
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return true;
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                let [a, b, ..] = v4.octets();
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || a == 0
                    || (a == 100 && (64..=127).contains(&b))
            }
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    !host.contains('.')
}

fn split_host_port(target: &str, default_port: u16) -> (String, u16) {
    let t = target.trim();
    if let Some(rest) = t.strip_prefix('[') {
        if let Some((host, tail)) = rest.split_once(']') {
            let port = tail
                .strip_prefix(':')
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(default_port);
            return (host.to_string(), port);
        }
    }
    match t.rsplit_once(':') {
        Some((host, port)) if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) => {
            (host.to_string(), port.parse::<u16>().unwrap_or(default_port))
        }
        _ => (t.to_string(), default_port),
    }
}

fn header(headers: &[(String, String)], name: &str) -> Option<String> {
    headers
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.clone())
}

fn find_double_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn read_http_head(stream: &mut TcpStream) -> std::io::Result<(Vec<u8>, Vec<u8>)> {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 4096];
    loop {
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_double_crlf(&buf) {
            let rest = buf[pos + 4..].to_vec();
            buf.truncate(pos);
            return Ok((buf, rest));
        }
        if buf.len() > 128 * 1024 {
            break;
        }
    }
    Ok((buf, Vec::new()))
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        if bytes[i] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[i]);
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(percent_decode(k), percent_decode(v));
        }
    }
    map
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

struct HttpResponse {
    status: &'static str,
    content_type: &'static str,
    body: String,
}

fn write_response(stream: &mut TcpStream, resp: &HttpResponse) {
    let head = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        resp.status,
        resp.content_type,
        resp.body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(resp.body.as_bytes());
    let _ = stream.flush();
}

fn pac_script(port: u16) -> String {
    format!(
        "function FindProxyForURL(url, host) {{\n\
  var h = String(host || '').toLowerCase();\n\
  if (isPlainHostName(h) || h === 'localhost' || h === '127.0.0.1' || h === '[::1]' ||\n\
      dnsDomainIs(h, '.localhost') || dnsDomainIs(h, '.local') ||\n\
      shExpMatch(h, '127.*') || shExpMatch(h, '10.*') || shExpMatch(h, '192.168.*') ||\n\
      shExpMatch(h, '172.16.*') || shExpMatch(h, '172.17.*') || shExpMatch(h, '172.18.*') ||\n\
      shExpMatch(h, '172.19.*') || shExpMatch(h, '172.20.*') || shExpMatch(h, '172.21.*') ||\n\
      shExpMatch(h, '172.22.*') || shExpMatch(h, '172.23.*') || shExpMatch(h, '172.24.*') ||\n\
      shExpMatch(h, '172.25.*') || shExpMatch(h, '172.26.*') || shExpMatch(h, '172.27.*') ||\n\
      shExpMatch(h, '172.28.*') || shExpMatch(h, '172.29.*') || shExpMatch(h, '172.30.*') ||\n\
      shExpMatch(h, '172.31.*') || shExpMatch(h, '169.254.*')) return 'DIRECT';\n\
  return 'PROXY 127.0.0.1:{port}; DIRECT';\n\
}}",
        port = port
    )
}

fn block_page(host: &str, reason: &str, until_ms: f64, port: u16) -> String {
    let host_js = serde_json::to_string(host).unwrap_or_else(|_| "\"\"".to_string());
    let when = if until_ms > 0.0 {
        "Lifts on its own".to_string()
    } else {
        "Until the session ends".to_string()
    };
    let reload = format!("http://127.0.0.1:{}/", port);
    format!(
        r##"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Locked — {host_esc}</title>
<style>
  :root {{ color-scheme: dark; }}
  * {{ box-sizing: border-box; }}
  html, body {{ height: 100%; margin: 0; }}
  body {{
    background: radial-gradient(900px 600px at 50% -10%, rgba(198,242,78,.16), transparent 60%), #07080a;
    color: #f4f6f8; font: 16px/1.5 "Segoe UI", system-ui, sans-serif;
    display: grid; place-items: center; overflow: hidden;
  }}
  main {{ text-align: center; padding: 48px 28px; max-width: 720px; }}
  .ring {{ width: 148px; height: 148px; margin: 0 auto 30px; display: block; }}
  .ring .track {{ stroke: #1e2229; }}
  .ring .arc {{ stroke: #c6f24e; stroke-linecap: round; transform-origin: 50% 50%; animation: spin 14s linear infinite; }}
  @keyframes spin {{ to {{ transform: rotate(360deg); }} }}
  .kicker {{ margin: 0 0 10px; font-size: 12px; letter-spacing: .32em; text-transform: uppercase; color: #c6f24e; }}
  h1 {{ margin: 0; font-size: clamp(34px, 7vw, 64px); line-height: 1.02; letter-spacing: -.03em; font-weight: 700; word-break: break-word; }}
  .why {{ margin: 18px 0 0; color: #b8c0ca; font-size: 18px; }}
  .when {{ margin: 26px 0 0; display: inline-flex; padding: 10px 18px; border-radius: 999px; border: 1px solid #2b303a; background: #0e1014; color: #f4f6f8; font-variant-numeric: tabular-nums; font-size: 14px; }}
  .hint {{ margin: 22px 0 0; color: #7d8794; font-size: 13px; }}
  .back {{ display: inline-block; margin-top: 30px; color: #0a1004; background: #c6f24e; text-decoration: none; font-weight: 650; padding: 12px 22px; border-radius: 999px; }}
  .mark {{ position: fixed; bottom: 22px; left: 0; right: 0; color: #4d5560; font-size: 11px; letter-spacing: .28em; text-transform: uppercase; }}
</style>
</head>
<body>
  <main>
    <svg class="ring" viewBox="0 0 120 120" aria-hidden="true">
      <circle class="track" cx="60" cy="60" r="48" fill="none" stroke-width="8"></circle>
      <circle class="arc" cx="60" cy="60" r="48" fill="none" stroke-width="8" stroke-dasharray="226 302"></circle>
      <circle cx="60" cy="60" r="12" fill="#c6f24e"></circle>
      <circle cx="60" cy="60" r="5" fill="#07080a"></circle>
    </svg>
    <p class="kicker">Locked in</p>
    <h1>{host_esc}</h1>
    <p class="why">{reason_esc}</p>
    <p class="when" id="when">{when}</p>
    <p class="hint">Not now. Close this tab, or finish what you said you would.</p>
    <a class="back" href="{reload}">Open Lockin</a>
  </main>
  <div class="mark">Lockin · desktop guard</div>
  <script>
    const host = {host_js};
    const when = document.getElementById('when');
    const pad = (n) => String(n).padStart(2, '0');
    let ticking = false;
    async function tick() {{
      if (ticking) return;
      ticking = true;
      try {{
        const r = await fetch('/__lockin/blocked-info?host=' + encodeURIComponent(host), {{ cache: 'no-store' }}).then((x) => x.json());
        if (!r.blocked) {{
          when.textContent = 'Unlocked — reloading';
          setTimeout(() => {{ location.href = 'https://' + host; }}, 650);
          return;
        }}
        if (r.reason && r.untilMs === 0) when.textContent = r.reason;
        else if (r.untilMs) {{
          const s = Math.max(0, Math.ceil((r.untilMs - Date.now()) / 1000));
          when.textContent = 'Lifts in ' + pad(Math.floor(s / 3600)) + ':' + pad(Math.floor((s % 3600) / 60)) + ':' + pad(s % 60);
        }}
      }} catch (e) {{}}
      ticking = false;
      setTimeout(tick, 1000);
    }}
    tick();
  </script>
</body>
</html>"##,
        host_esc = html_escape(host),
        reason_esc = html_escape(reason),
        when = when,
        reload = reload,
        host_js = host_js,
    )
}

impl Guard {
    pub fn start() -> std::io::Result<Arc<Guard>> {
        cleanup_stale_proxy();
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let port = listener.local_addr()?.port();
        let guard = Arc::new(Guard {
            port,
            policy: RwLock::new(Policy::default()),
            usage: Mutex::new(Usage {
                day: local_day(),
                seconds: HashMap::new(),
                seen: HashMap::new(),
            }),
            enabled: AtomicBool::new(false),
            proxy_set: AtomicBool::new(false),
            killed: AtomicU32::new(0),
        });

        let server_guard = guard.clone();
        thread::Builder::new()
            .name("lockin-guard-proxy".into())
            .spawn(move || {
                for incoming in listener.incoming() {
                    let stream = match incoming {
                        Ok(s) => s,
                        Err(_) => continue,
                    };
                    let g = server_guard.clone();
                    let _ = thread::Builder::new()
                        .name("lockin-guard-conn".into())
                        .spawn(move || handle_connection(stream, g));
                }
            })?;

        let ticker_guard = guard.clone();
        thread::Builder::new()
            .name("lockin-guard-ticker".into())
            .spawn(move || {
                let mut ticks: u32 = 0;
                loop {
                    thread::sleep(Duration::from_millis(TICK_MS));
                    ticker_guard.meter_tick();
                    ticks = ticks.wrapping_add(1);
                    if ticks % APP_SCAN_EVERY == 0 {
                        ticker_guard.sweep_apps();
                    }
                }
            })?;

        Ok(guard)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn pac_url(&self) -> String {
        format!("http://127.0.0.1:{}{}", self.port, PAC_PATH)
    }

    pub fn set_policy(&self, mut policy: Policy) {
        let mut blocked: Vec<String> = Vec::new();
        for h in policy.blocked.drain(..) {
            let n = normalize_host(&h);
            if !n.is_empty() && !is_local_host(&n) && !blocked.contains(&n) {
                blocked.push(n);
            }
        }
        let mut sites: Vec<SiteRule> = Vec::new();
        for s in policy.sites.drain(..) {
            let host = normalize_host(&s.host);
            if host.is_empty() || is_local_host(&host) {
                continue;
            }
            let limit_min = if s.limit_min.is_finite() {
                s.limit_min.clamp(0.0, 1440.0)
            } else {
                0.0
            };
            if let Some(existing) = sites.iter_mut().find(|x| x.host == host) {
                existing.limit_min = limit_min;
            } else {
                sites.push(SiteRule { host, limit_min });
            }
        }
        let apps: Vec<String> = policy
            .blocked_apps
            .drain(..)
            .map(|a| {
                a.trim()
                    .to_ascii_lowercase()
                    .trim_end_matches(".exe")
                    .rsplit(['\\', '/'])
                    .next()
                    .unwrap_or("")
                    .to_string()
            })
            .filter(|a| !a.is_empty() && !PROTECTED_APPS.contains(&a.as_str()))
            .collect();
        let mut apps_dedup = apps;
        apps_dedup.sort();
        apps_dedup.dedup();

        let mut p = self.policy.write().unwrap();
        p.blocked = blocked;
        p.sites = sites;
        p.block_all = policy.block_all;
        p.until_ms = if policy.until_ms.is_finite() && policy.until_ms > 0.0 {
            policy.until_ms
        } else {
            0.0
        };
        p.reason = policy.reason.chars().take(120).collect();
        p.blocked_apps = apps_dedup;
        p.apps_active = policy.apps_active;
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::SeqCst);
        if enabled {
            self.enable_proxy();
        } else {
            self.disable_proxy();
        }
    }

    fn enable_proxy(&self) {
        if self.proxy_set.swap(true, Ordering::SeqCst) {
            return;
        }
        if !proxy_supported() {
            self.proxy_set.store(false, Ordering::SeqCst);
            return;
        }
        let previous = read_autoconfig().filter(|v| !is_ours(v));
        save_previous(previous);
        write_autoconfig(Some(&self.pac_url()));
        notify_wininet();
    }

    fn disable_proxy(&self) {
        if !self.proxy_set.swap(false, Ordering::SeqCst) {
            return;
        }
        self.restore_proxy();
    }

    fn restore_proxy(&self) {
        if !proxy_supported() {
            return;
        }
        let current = read_autoconfig();
        if current.as_deref().map(is_ours).unwrap_or(false) {
            restore_from_state();
        }
        notify_wininet();
    }

    pub fn shutdown(&self) {
        self.enabled.store(false, Ordering::SeqCst);
        self.disable_proxy();
        if proxy_supported() {
            if read_autoconfig().as_deref().map(is_ours).unwrap_or(false) {
                restore_from_state();
            }
        }
    }

    fn verdict(&self, raw_host: &str, now: u64) -> Option<Verdict> {
        if !self.enabled.load(Ordering::Relaxed) {
            return None;
        }
        let host = normalize_host(raw_host);
        if host.is_empty() || is_local_host(&host) {
            return None;
        }
        let p = self.policy.read().unwrap();
        let unexpired = p.until_ms <= 0.0 || (now as f64) < p.until_ms;
        if unexpired {
            if p.blocked.iter().any(|b| host_matches(&host, b)) {
                let reason = if p.reason.is_empty() {
                    "Locked by Lockin".to_string()
                } else {
                    p.reason.clone()
                };
                return Some(Verdict { reason, until_ms: p.until_ms });
            }
            if p.block_all {
                let reason = if p.reason.is_empty() {
                    "Blackout is on".to_string()
                } else {
                    format!("{} · all sites", p.reason)
                };
                return Some(Verdict { reason, until_ms: p.until_ms });
            }
        }
        let usage = self.usage.lock().unwrap();
        for s in &p.sites {
            if s.limit_min > 0.0 && host_matches(&host, &s.host) {
                let used = usage.seconds.get(&s.host).copied().unwrap_or(0.0);
                if used >= s.limit_min * 60.0 {
                    return Some(Verdict {
                        reason: format!("Daily allowance spent on {}", s.host),
                        until_ms: next_midnight_ms(),
                    });
                }
            }
        }
        None
    }

    fn tracked_site(&self, raw_host: &str) -> Option<String> {
        let host = normalize_host(raw_host);
        let p = self.policy.read().unwrap();
        p.sites
            .iter()
            .filter(|s| host_matches(&host, &s.host))
            .max_by_key(|s| s.host.len())
            .map(|s| s.host.clone())
    }

    fn touch(&self, raw_host: &str) {
        if let Some(site) = self.tracked_site(raw_host) {
            let mut u = self.usage.lock().unwrap();
            u.seen.insert(site, now_ms());
        }
    }

    fn meter_tick(&self) {
        let now = now_ms();
        let day = local_day();
        let mut u = self.usage.lock().unwrap();
        if u.day != day {
            u.day = day;
            u.seconds.clear();
        }
        let cutoff = now.saturating_sub(ACTIVE_WINDOW_MS);
        let seen: Vec<(String, u64)> = u.seen.iter().map(|(k, v)| (k.clone(), *v)).collect();
        for (site, ts) in seen {
            if ts >= cutoff {
                *u.seconds.entry(site).or_insert(0.0) += 1.0;
            }
        }
    }

    fn sweep_apps(&self) {
        let names: Vec<String> = {
            let p = self.policy.read().unwrap();
            if !p.apps_active || p.blocked_apps.is_empty() {
                return;
            }
            p.blocked_apps.clone()
        };
        use sysinfo::{ProcessesToUpdate, System};
        let Ok(mut sys) = System::new() else {
            return;
        };
        sys.refresh_processes(ProcessesToUpdate::All, true);
        for (_pid, process) in sys.processes() {
            let raw = process.name().to_string_lossy().to_ascii_lowercase();
            let name = raw.trim_end_matches(".exe");
            if !names.iter().any(|n| n == name) {
                continue;
            }
            if PROTECTED_APPS.contains(&name) {
                continue;
            }
            if process.kill() {
                self.killed.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn status(&self) -> GuardStatus {
        let p = self.policy.read().unwrap();
        let u = self.usage.lock().unwrap();
        let now = now_ms();
        let mut limit_spent = Vec::new();
        for s in &p.sites {
            if s.limit_min > 0.0 {
                let used = u.seconds.get(&s.host).copied().unwrap_or(0.0);
                if used >= s.limit_min * 60.0 {
                    limit_spent.push(s.host.clone());
                }
            }
        }
        let unexpired = p.until_ms <= 0.0 || (now as f64) < p.until_ms;
        let enabled = self.enabled.load(Ordering::SeqCst);
        let active = enabled
            && unexpired
            && (p.block_all || !p.blocked.is_empty() || !limit_spent.is_empty());
        GuardStatus {
            port: self.port,
            pac_url: self.pac_url(),
            proxy_set: self.proxy_set.load(Ordering::SeqCst),
            enabled,
            active,
            blocked: p.blocked.clone(),
            reason: p.reason.clone(),
            until_ms: p.until_ms,
            blackout: p.block_all,
            usage: u.seconds.clone(),
            day: u.day.clone(),
            limit_spent,
            tracked: p.sites.iter().map(|s| s.host.clone()).collect(),
            apps_blocked: if p.apps_active { p.blocked_apps.len() } else { 0 },
            killed: self.killed.load(Ordering::Relaxed),
        }
    }
}

fn handle_connection(mut stream: TcpStream, guard: Arc<Guard>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));
    let (head, rest) = match read_http_head(&mut stream) {
        Ok(v) => v,
        Err(_) => return,
    };
    if head.is_empty() {
        return;
    }
    let head_text = String::from_utf8_lossy(&head).to_string();
    let mut lines = head_text.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("").to_string();
    let version = parts.next().unwrap_or("HTTP/1.1").to_string();
    if method.is_empty() || target.is_empty() {
        return;
    }
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }

    if target.starts_with('/') {
        handle_local(&mut stream, &target, &guard);
        return;
    }

    if method.eq_ignore_ascii_case("CONNECT") {
        let (raw_host, port) = split_host_port(&target, 443);
        let host = normalize_host(&raw_host);
        if !is_local_host(&host) {
            if let Some(v) = guard.verdict(&host, now_ms()) {
                let body = format!("Lockin: {} — {}", host, v.reason);
                let resp = format!(
                    "HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                return;
            }
            guard.touch(&host);
        }
        let addr = match (raw_host.as_str(), port).to_socket_addrs().ok().and_then(|mut it| it.next()) {
            Some(a) => a,
            None => {
                let _ = stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                return;
            }
        };
        let upstream = match TcpStream::connect_timeout(&addr, Duration::from_secs(10)) {
            Ok(s) => s,
            Err(_) => {
                let _ = stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                return;
            }
        };
        let _ = stream.set_read_timeout(None);
        let _ = stream.set_write_timeout(None);
        if stream
            .write_all(b"HTTP/1.1 200 Connection Established\r\nProxy-Agent: Lockin/4.0\r\n\r\n")
            .is_err()
        {
            return;
        }
        tunnel(stream, upstream, guard, host);
        return;
    }

    // Plain HTTP forwarding (the proxy may be reached either through the PAC
    // or as a normal system proxy).
    let (host, port, path) = parse_http_target(&target, &headers);
    let clean = normalize_host(&host);
    if clean.is_empty() {
        let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }
    if !is_local_host(&clean) {
        if guard.verdict(&clean, now_ms()).is_some() {
            let location = format!(
                "http://127.0.0.1:{}/__lockin/blocked?host={}",
                guard.port(),
                percent_encode(&clean)
            );
            let resp = format!(
                "HTTP/1.1 302 Found\r\nLocation: {}\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                location
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
            return;
        }
        guard.touch(&clean);
    }
    let addr = match (host.as_str(), port).to_socket_addrs().ok().and_then(|mut it| it.next()) {
        Some(a) => a,
        None => {
            let _ = stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            return;
        }
    };
    let mut upstream = match TcpStream::connect_timeout(&addr, Duration::from_secs(10)) {
        Ok(s) => s,
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            return;
        }
    };
    let mut req = format!("{} {} {}\r\n", method, path, version);
    for (k, v) in &headers {
        if matches!(k.as_str(), "proxy-connection" | "connection" | "proxy-authorization") {
            continue;
        }
        req.push_str(&format!("{}: {}\r\n", k, v));
    }
    req.push_str("Connection: close\r\n\r\n");
    if upstream.write_all(req.as_bytes()).is_err() {
        return;
    }
    if !rest.is_empty() && upstream.write_all(&rest).is_err() {
        return;
    }
    let _ = stream.set_read_timeout(None);
    let _ = stream.set_write_timeout(None);
    let mut client_read = match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let mut upstream_write = match upstream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let _ = client_read.set_read_timeout(None);
    let upload = thread::spawn(move || {
        let _ = std::io::copy(&mut client_read, &mut upstream_write);
        let _ = upstream_write.shutdown(Shutdown::Write);
    });
    let mut client_write = match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let _ = std::io::copy(&mut upstream, &mut client_write);
    let _ = client_write.flush();
    let _ = client_write.shutdown(Shutdown::Write);
    let _ = upload.join();
}

fn parse_http_target(target: &str, headers: &[(String, String)]) -> (String, u16, String) {
    let mut host = header(headers, "host").unwrap_or_default();
    let mut port = 80u16;
    let mut path = "/".to_string();
    if let Some(rest) = target.strip_prefix("http://") {
        let (authority, p) = match rest.find('/') {
            Some(i) => (&rest[..i], rest[i..].to_string()),
            None => (rest, "/".to_string()),
        };
        let authority = authority.rsplit('@').next().unwrap_or(authority);
        let (h, pt) = split_host_port(authority, 80);
        host = h;
        port = pt;
        path = p;
    } else if let Some(rest) = target.strip_prefix("https://") {
        // Rare: absolute https in a plain request. Treat as CONNECT-like.
        let (authority, p) = match rest.find('/') {
            Some(i) => (&rest[..i], rest[i..].to_string()),
            None => (rest, "/".to_string()),
        };
        let (h, pt) = split_host_port(authority, 443);
        host = h;
        port = pt;
        path = p;
    } else if !target.starts_with('/') {
        path = format!("/{}", target);
    }
    if host.contains(':') && !host.starts_with('[') {
        let (h, pt) = split_host_port(&host, port);
        host = h;
        port = pt;
    }
    (host, port, path)
}

fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn tunnel(client: TcpStream, upstream: TcpStream, guard: Arc<Guard>, host: String) {
    let (c_read, c_write) = match (client.try_clone(), client.try_clone()) {
        (Ok(a), Ok(b)) => (a, b),
        _ => return,
    };
    let (u_read, u_write) = match (upstream.try_clone(), upstream) {
        (Ok(a), b) => (a, b),
        _ => return,
    };
    let g1 = guard.clone();
    let h1 = host.clone();
    let up = thread::spawn(move || pipe(c_read, u_write, g1, h1));
    pipe(u_read, c_write, guard, host);
    let _ = up.join();
}

fn pipe(mut from: TcpStream, mut to: TcpStream, guard: Arc<Guard>, host: String) {
    let _ = from.set_read_timeout(None);
    let _ = to.set_write_timeout(None);
    let mut buf = [0u8; 16 * 1024];
    let mut last_touch = 0u64;
    loop {
        match from.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if to.write_all(&buf[..n]).is_err() {
                    break;
                }
                let now = now_ms();
                if now.saturating_sub(last_touch) > 500 {
                    guard.touch(&host);
                    last_touch = now;
                }
            }
        }
    }
    let _ = to.shutdown(Shutdown::Write);
}

fn handle_local(stream: &mut TcpStream, target: &str, guard: &Guard) {
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target, ""),
    };
    let resp = match path {
        PAC_PATH => HttpResponse {
            status: "200 OK",
            content_type: "application/x-ns-proxy-autoconfig",
            body: pac_script(guard.port()),
        },
        "/__lockin/health" => HttpResponse {
            status: "200 OK",
            content_type: "text/plain; charset=utf-8",
            body: "ok".to_string(),
        },
        "/__lockin/blocked" => {
            let q = parse_query(query);
            let host = q.get("host").cloned().unwrap_or_default();
            let verdict = guard.verdict(&host, now_ms());
            let reason = verdict
                .as_ref()
                .map(|v| v.reason.clone())
                .unwrap_or_else(|| "Locked by Lockin".to_string());
            let until = verdict.as_ref().map(|v| v.until_ms).unwrap_or(0.0);
            HttpResponse {
                status: "200 OK",
                content_type: "text/html; charset=utf-8",
                body: block_page(&host, &reason, until, guard.port()),
            }
        }
        "/__lockin/blocked-info" => {
            let q = parse_query(query);
            let host = q.get("host").cloned().unwrap_or_default();
            let verdict = guard.verdict(&host, now_ms());
            let body = match verdict {
                Some(v) => serde_json::json!({
                    "blocked": true,
                    "host": normalize_host(&host),
                    "reason": v.reason,
                    "untilMs": v.until_ms,
                }),
                None => serde_json::json!({
                    "blocked": false,
                    "host": normalize_host(&host),
                    "reason": "",
                    "untilMs": 0,
                }),
            };
            HttpResponse {
                status: "200 OK",
                content_type: "application/json",
                body: body.to_string(),
            }
        }
        "/__lockin/dev-test" => HttpResponse {
            status: "200 OK",
            content_type: "application/json",
            body: guard.status_json(),
        },
        _ => HttpResponse {
            status: "404 Not Found",
            content_type: "text/plain; charset=utf-8",
            body: "not found".to_string(),
        },
    };
    write_response(stream, &resp);
}

impl Guard {
    pub fn status_json(&self) -> String {
        serde_json::to_string(&self.status()).unwrap_or_else(|_| "{}".to_string())
    }
}

/* ---------- platform proxy + startup ---------- */

fn proxy_supported() -> bool {
    // Headless QA (`LOCKIN_SHOT`) and explicit dry runs keep the proxy
    // in-memory only: the local listener and policy still work, but the
    // user's HKCU AutoConfigURL is never touched.
    let dry = |name: &str| {
        std::env::var(name)
            .map(|v| !v.is_empty())
            .unwrap_or(false)
    };
    cfg!(windows) && !dry("LOCKIN_SHOT") && !dry("LOCKIN_GUARD_DRY")
}

fn is_ours(value: &str) -> bool {
    value.starts_with("http://127.0.0.1:") && value.ends_with(PAC_PATH)
}

fn state_file() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("Lockin").join("desktop-guard.json")
}

fn save_previous(previous: Option<String>) {
    let path = state_file();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let payload = serde_json::json!({ "previous": previous });
    let _ = fs::write(path, payload.to_string());
}

fn restore_from_state() {
    let path = state_file();
    let previous: Option<String> = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|v| v.get("previous").and_then(|p| p.as_str()).map(|s| s.to_string()));
    match previous {
        Some(v) if !v.is_empty() => write_autoconfig(Some(&v)),
        _ => write_autoconfig(None),
    }
    let _ = fs::remove_file(path);
}

fn cleanup_stale_proxy() {
    if !proxy_supported() {
        return;
    }
    if let Some(current) = read_autoconfig() {
        if is_ours(&current) {
            restore_from_state();
            notify_wininet();
        }
    }
}

#[cfg(windows)]
fn read_autoconfig() -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
        .ok()
        .and_then(|k| k.get_value::<String, _>("AutoConfigURL").ok())
        .filter(|s| !s.is_empty())
}

#[cfg(windows)]
fn write_autoconfig(value: Option<&str>) {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    use winreg::RegKey;
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        KEY_SET_VALUE,
    ) else {
        return;
    };
    match value {
        Some(v) if !v.is_empty() => {
            let _ = key.set_value("AutoConfigURL", &v);
        }
        _ => {
            let _ = key.delete_value("AutoConfigURL");
        }
    }
}

#[cfg(not(windows))]
fn read_autoconfig() -> Option<String> {
    None
}

#[cfg(not(windows))]
fn write_autoconfig(_value: Option<&str>) {}

#[cfg(windows)]
fn notify_wininet() {
    use windows_sys::Win32::Networking::WinInet::{
        InternetSetOptionW, INTERNET_OPTION_REFRESH, INTERNET_OPTION_SETTINGS_CHANGED,
    };
    unsafe {
        InternetSetOptionW(std::ptr::null_mut(), INTERNET_OPTION_SETTINGS_CHANGED, std::ptr::null_mut(), 0);
        InternetSetOptionW(std::ptr::null_mut(), INTERNET_OPTION_REFRESH, std::ptr::null_mut(), 0);
    }
}

#[cfg(not(windows))]
fn notify_wininet() {}

/* ---------- launch at login ---------- */

const AUTOSTART_VALUE: &str = "Lockin";

#[cfg(windows)]
pub fn autostart_enabled() -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .ok()
        .and_then(|k| k.get_value::<String, _>(AUTOSTART_VALUE).ok())
        .map(|v| !v.is_empty())
        .unwrap_or(false)
}

#[cfg(windows)]
pub fn set_autostart(enabled: bool) -> bool {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    use winreg::RegKey;
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Run", KEY_SET_VALUE)
    else {
        return false;
    };
    if enabled {
        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        let value = format!("\"{}\"", exe.display());
        key.set_value(AUTOSTART_VALUE, &value).is_ok()
    } else {
        let _ = key.delete_value(AUTOSTART_VALUE);
        true
    }
}

#[cfg(not(windows))]
pub fn autostart_enabled() -> bool {
    false
}

#[cfg(not(windows))]
pub fn set_autostart(_enabled: bool) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_normalisation_handles_urls_and_ports() {
        assert_eq!(normalize_host("https://www.YouTube.com:443/watch?v=1"), "youtube.com");
        assert_eq!(normalize_host("Reddit.com."), "reddit.com");
        assert_eq!(normalize_host("  m.twitter.com "), "m.twitter.com");
    }

    #[test]
    fn local_hosts_are_bypassed() {
        assert!(is_local_host("localhost"));
        assert!(is_local_host("127.0.0.1"));
        assert!(is_local_host("192.168.1.20"));
        assert!(is_local_host("printer.local"));
        assert!(!is_local_host("youtube.com"));
        assert!(!is_local_host("8.8.8.8"));
    }

    #[test]
    fn subdomains_match_their_site() {
        assert!(host_matches("music.youtube.com", "youtube.com"));
        assert!(host_matches("youtube.com", "youtube.com"));
        assert!(!host_matches("notyoutube.com", "youtube.com"));
    }

    #[test]
    fn verdict_respects_expiry_and_rules() {
        let guard = Guard {
            port: 1,
            policy: RwLock::new(Policy {
                blocked: vec!["youtube.com".into()],
                block_all: false,
                until_ms: 5_000.0,
                reason: "Focus session".into(),
                ..Policy::default()
            }),
            usage: Mutex::new(Usage {
                day: local_day(),
                seconds: HashMap::new(),
                seen: HashMap::new(),
            }),
            enabled: AtomicBool::new(true),
            proxy_set: AtomicBool::new(false),
            killed: AtomicU32::new(0),
        };
        assert!(guard.verdict("www.youtube.com", 1_000).is_some());
        assert!(guard.verdict("youtube.com", 6_000).is_none());
        assert!(guard.verdict("example.com", 1_000).is_none());
    }

    #[test]
    fn local_endpoints_answer_and_policy_normalizes() {
        let guard = Guard::start().expect("guard starts");
        assert!(guard.port() > 0);
        assert!(guard.pac_url().ends_with(PAC_PATH));
        guard.set_policy(Policy {
            blocked: vec!["https://www.YouTube.com:443/watch".into(), "localhost".into()],
            sites: vec![
                SiteRule { host: "YouTube.com".into(), limit_min: 2000.0 },
                SiteRule { host: "10.0.0.1".into(), limit_min: 5.0 },
            ],
            block_all: true,
            until_ms: 9_000.0,
            reason: "Physics".into(),
            blocked_apps: vec!["Steam.exe".into(), "C:\\Games\\Discord.exe".into()],
            apps_active: true,
        });
        let st = guard.status();
        assert_eq!(st.blocked, vec!["youtube.com".to_string()]);
        assert_eq!(st.tracked, vec!["youtube.com".to_string()]);
        assert_eq!(st.reason, "Physics");
        assert_eq!(st.apps_blocked, 2);
        assert_eq!(st.limit_spent.len(), 0);

        let port = guard.port();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        stream
            .write_all(b"GET /__lockin/health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        assert!(resp.contains("200 OK"));
        assert!(resp.ends_with("ok"));

        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        stream
            .write_all(b"GET /__lockin/proxy.pac HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).unwrap();
        assert!(resp.contains("FindProxyForURL"));
        assert!(resp.contains(&format!("PROXY 127.0.0.1:{port}")));
        guard.shutdown();
    }

    #[test]
    fn daily_limit_blocks_and_reports_midnight() {
        let guard = Guard {
            port: 1,
            policy: RwLock::new(Policy {
                sites: vec![SiteRule { host: "reddit.com".into(), limit_min: 10.0 }],
                until_ms: 0.0,
                ..Policy::default()
            }),
            usage: Mutex::new(Usage {
                day: local_day(),
                seconds: HashMap::from([("reddit.com".to_string(), 600.0)]),
                seen: HashMap::new(),
            }),
            enabled: AtomicBool::new(true),
            proxy_set: AtomicBool::new(false),
            killed: AtomicU32::new(0),
        };
        let v = guard.verdict("old.reddit.com", now_ms()).expect("should be blocked");
        assert!(v.reason.contains("Daily allowance"));
        assert!(v.until_ms > now_ms() as f64);
    }
}
