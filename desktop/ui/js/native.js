/* The thin bridge between the desktop UI and the Rust shell.
   In a plain browser (design preview, screenshots) every call falls back to a
   small in-memory stand-in so the UI still works end to end. */

const T = typeof window !== 'undefined' ? window.__TAURI__ : null;

export const isNative = Boolean(T && T.core && typeof T.core.invoke === 'function');

function localDay() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const preview = {
  enabled: true,
  policy: {
    blocked: [],
    sites: [],
    blockAll: false,
    untilMs: 0,
    reason: '',
    blockedApps: [],
    appsActive: false,
  },
  usage: { 'youtube.com': 1860, 'instagram.com': 640 },
  autostart: false,
};

function previewStatus() {
  const p = preview.policy;
  const now = Date.now();
  const unexpired = !p.untilMs || now < p.untilMs;
  const limitSpent = [];
  for (const s of p.sites || []) {
    if (Number(s.limitMin) > 0 && (preview.usage[s.host] || 0) >= Number(s.limitMin) * 60) {
      limitSpent.push(s.host);
    }
  }
  const blackout = Boolean(p.blockAll && unexpired);
  const active = preview.enabled && unexpired && (Boolean(p.blocked && p.blocked.length) || blackout || limitSpent.length > 0);
  return {
    port: 17321,
    pacUrl: 'http://127.0.0.1:17321/__lockin/proxy.pac',
    proxySet: preview.enabled,
    enabled: preview.enabled,
    active,
    reason: p.reason || '',
    untilMs: p.untilMs || 0,
    blackout,
    usage: { ...preview.usage },
    day: localDay(),
    limitSpent,
    tracked: (p.sites || []).map((s) => s.host),
    appsBlocked: p.appsActive ? (p.blockedApps || []).length : 0,
    killed: 0,
  };
}

function previewInvoke(cmd, args = {}) {
  switch (cmd) {
    case 'get_guard_status':
      return previewStatus();
    case 'set_guard_policy':
      preview.policy = { ...preview.policy, ...(args.policy || {}) };
      return previewStatus();
    case 'set_guard_enabled':
      preview.enabled = Boolean(args.enabled);
      return previewStatus();
    case 'get_app_info':
      return {
        version: '4.0.0',
        platform: 'windows',
        guardSupported: true,
        autostart: preview.autostart,
      };
    case 'set_autostart_enabled':
      preview.autostart = Boolean(args.enabled);
      return preview.autostart;
    case 'set_fullscreen':
    case 'win_set_fullscreen':
      if (args.on) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
      return true;
    case 'notify':
      return true;
    case 'open_url':
      return false;
    case 'google_sign_in':
      throw new Error('Google sign-in needs the Lockin desktop app. Open Settings in the installed app to connect your account.');
    case 'auth_refresh':
      throw new Error('Session refresh needs the Lockin desktop app.');
    case 'cloud_http':
      return cloudPreview(args);
    default:
      return null;
  }
}

async function cloudPreview(args = {}) {
  try {
    const res = await fetch(args.url, {
      method: args.method || 'GET',
      headers: {
        ...(args.token ? { authorization: `Bearer ${args.token}` } : {}),
        ...(args.body ? { 'content-type': 'application/json' } : {}),
      },
      body: args.body || undefined,
    });
    return { ok: res.ok, status: res.status, body: await res.text() };
  } catch (err) {
    throw new Error(`Network error: ${err?.message || err}`, { cause: err });
  }
}

function mockFor(cmd) {
  const hook = typeof window !== 'undefined' ? window.__lockinMock : null;
  return hook && typeof hook[cmd] === 'function' ? hook[cmd] : null;
}

export async function invoke(cmd, args = {}) {
  const mock = mockFor(cmd);
  if (mock) {
    try { return await mock(args); } catch (err) { console.warn(`[native] ${cmd} failed`, err); return null; }
  }
  if (isNative) {
    try {
      return await T.core.invoke(cmd, args);
    } catch (err) {
      console.warn(`[native] ${cmd} failed`, err);
      return null;
    }
  }
  return previewInvoke(cmd, args);
}

/* Like invoke, but errors reach the caller — the account flow needs the real
   reason a sign-in or refresh failed so it can tell the user. */
export async function invokeStrict(cmd, args = {}) {
  const mock = mockFor(cmd);
  if (mock) return mock(args);
  if (isNative) return T.core.invoke(cmd, args);
  return previewInvoke(cmd, args);
}

export async function onNative(name, cb) {
  if (isNative && T.event && typeof T.event.listen === 'function') {
    try {
      await T.event.listen(name, (event) => cb(event.payload));
    } catch (err) {
      console.warn(`[native] listen ${name} failed`, err);
    }
    return;
  }
  window.addEventListener(`native:${name}`, (event) => cb(event.detail));
}
