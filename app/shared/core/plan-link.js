/* Lockin core — shareable plan links.
   A plan is packed into one compact token carried in the URL hash:
     https://rudra-th.github.io/Lockin/#/schedule?plan=<token>
   Pure, no DOM, no Buffer: works in the browser, the extension and Node. */

import { normalizeSchedule } from './schedule.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/* Standard base64url over raw UTF-8 bytes. */
export function b64urlEncode(text) {
  const bytes = new TextEncoder().encode(String(text));
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < bytes.length) out += ALPHABET[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < bytes.length) out += ALPHABET[c & 63];
  }
  return out;
}

export function b64urlDecode(token) {
  const clean = String(token || '').trim().replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new Error('bad-token');
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = ALPHABET.indexOf(clean[i]);
    const c1 = ALPHABET.indexOf(clean[i + 1] ?? 'A');
    const c2 = i + 2 < clean.length ? ALPHABET.indexOf(clean[i + 2]) : -1;
    const c3 = i + 3 < clean.length ? ALPHABET.indexOf(clean[i + 3]) : -1;
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) bytes.push(((c2 & 3) << 6) | c3);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/* Compact field names keep links short: n=name, s=start, e=end, d=days,
   dt=date, k=kind, l=lock, a=alarm, ea=endAlert, r=remind, en=enabled. */
export function encodePlan(schedules = []) {
  const blocks = schedules
    .filter((s) => s && s.enabled !== false)
    .map((s) => {
      const row = { n: s.name || 'Block', s: s.start, e: s.end };
      if (Array.isArray(s.days) && s.days.length) row.d = s.days;
      if (s.date) row.dt = s.date;
      if (s.kind) row.k = s.kind;
      if (s.lock) row.l = s.lock;
      if (s.alarm === false) row.a = 0;
      if (s.endAlert === false) row.ea = 0;
      if (s.remind != null) row.r = s.remind;
      return row;
    });
  if (!blocks.length) return '';
  return b64urlEncode(JSON.stringify({ v: 1, p: blocks }));
}

/** Decode a token back into normalized schedules. Returns null when unusable. */
export function decodePlan(token) {
  try {
    const raw = b64urlDecode(token);
    const data = JSON.parse(raw);
    if (!data || data.v !== 1 || !Array.isArray(data.p) || !data.p.length) return null;
    if (data.p.length > 200) return null;
    const out = [];
    for (const p of data.p) {
      if (!p || typeof p.n !== 'string') continue;
      const normalized = normalizeSchedule({
        id: undefined,
        name: p.n.slice(0, 80),
        start: p.s,
        end: p.e,
        days: p.d,
        date: p.dt ?? null,
        kind: p.k,
        lock: p.l,
        alarm: p.a !== 0,
        endAlert: p.ea !== 0,
        remind: p.r,
        enabled: true,
      });
      if (normalized) out.push(normalized);
    }
    return out.length ? out : null;
  } catch (_) {
    return null;
  }
}

/** Pull a plan token out of a full link, hash, query string or raw token. */
export function parsePlanToken(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  const m = /[?&#]plan=([A-Za-z0-9_-]+)/.exec(value);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]+$/.test(value)) return value;
  return '';
}

export function buildPlanLink(schedules, base = 'https://rudra-th.github.io/Lockin/') {
  const token = encodePlan(schedules);
  if (!token) return '';
  const root = String(base).replace(/#.*$/, '').replace(/\/?$/, '/');
  return `${root}#/schedule?plan=${token}`;
}

/** Turn route params into importable schedules; null when no plan token. */
export function planFromParams(params) {
  const token = parsePlanToken(params?.plan || '');
  if (!token) return null;
  const schedules = decodePlan(token);
  return schedules ? { token, schedules } : null;
}
