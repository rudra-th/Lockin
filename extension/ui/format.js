/* Lockin extension — the few formatters every view shares.
 *
 * One rule from the design spec: a number always carries its unit. `18m`,
 * `1h 04m`, never `18` or `90`. Hostnames are middle-truncated, because the
 * last two labels are the identity (`m.youtube.com` must not become
 * `m.youtub…`).
 *
 * Pure: no DOM, no storage. */

/** 0 → `0m`, 45 → `45m`, 64 → `1h 04m`, 120 → `2h`. */
export function mins(value) {
  const m = Math.max(0, Math.round(Number(value) || 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}h ${String(rest).padStart(2, '0')}m` : `${h}h`;
}

/** Seconds → the same minute vocabulary. */
export function secs(value) {
  return mins(Math.round((Number(value) || 0) / 60));
}

/** `18:42` — a clock face, local time, zero-padded. */
export function clock(ms) {
  const d = new Date(Number(ms) || 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `18:42` or `1:04:11` — a countdown, not a clock face. */
export function countdown(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** Time left, rounded up: `19m`, `1h 04m`, `less than a minute`. */
export function left(ms) {
  const total = Math.max(0, Number(ms) || 0);
  if (total <= 0) return 'now';
  if (total < 60000) return 'less than a minute';
  return mins(Math.ceil(total / 60000));
}

/** `just now`, `2m ago`, `3h ago`, `2d ago`, or `offline`. */
export function ago(ts, now = Date.now(), offline = false) {
  if (offline) return 'offline';
  const at = Number(ts) || 0;
  if (!at) return 'never';
  const diff = Math.max(0, now - at);
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.round(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.round(diff / 3600000)}h ago`;
  return `${Math.round(diff / 86400000)}d ago`;
}

/**
 * Middle truncation for hostnames: keep the first label's head and the last
 * two labels. `m.youtube.com` at 11 chars → `m.…tube.com`? No: short hosts
 * are returned untouched; only long ones lose their middle.
 */
export function truncateHost(host, max = 22) {
  const clean = String(host || '').trim();
  const width = Math.max(8, Math.round(Number(max) || 22));
  if (clean.length <= width) return clean;
  const labels = clean.split('.');
  const tail = labels.length > 2 ? labels.slice(-2).join('.') : labels[labels.length - 1];
  if (tail.length >= width - 1) return `${clean.slice(0, 1)}…${clean.slice(-(width - 2))}`;
  const head = labels.length > 2 ? labels.slice(0, -2).join('.') : labels[0];
  const room = Math.max(1, width - tail.length - 1);
  return `${head.slice(0, room)}…${tail}`;
}

/** `1 site`, `3 sites`; `1 minute`, `4 minutes`. */
export function plural(n, word, many = `${word}s`) {
  return `${n} ${Number(n) === 1 ? word : many}`;
}

/** Today's split for the bar: focus, browser, phone. */
export function daySplit(day) {
  const focusMin = Math.max(0, Math.round(Number(day?.focusMin) || 0));
  const webSeconds = Object.values(day?.webSites || {})
    .reduce((sum, n) => sum + Math.max(0, Number(n) || 0), 0);
  const webMin = webSeconds > 0
    ? Math.round(webSeconds / 60)
    : Math.max(0, Math.round(Number(day?.webMin) || 0));
  const phoneMin = Math.max(0, Math.round(Number(day?.phoneMin) || 0));
  return { focusMin, webMin, phoneMin, totalMin: focusMin + webMin + phoneMin };
}

/** Percent of a daily target, 0–100, never NaN. */
export function percent(value, target) {
  const t = Number(target) || 0;
  if (t <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(value) || 0) / t * 100)));
}

/** The minute-of-day fraction for a moment, 0..1. */
export function dayFraction(ms) {
  const d = new Date(Number(ms) || 0);
  return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
}
