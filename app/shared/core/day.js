/* Lockin shared core — one day in a study space.
 *
 * A day is the meeting point of four surfaces: focus banked by the phone app,
 * phone screen time from the Android shell, browser seconds from the
 * extension, and short-video minutes that belong to the phone total. They are
 * separate fields on purpose — screen time is one number with a split, and
 * focus is not screen time at all.
 *
 * Units: every field ending in `Min` is minutes. `webSites` is seconds, the
 * unit the extension measures in, and wins over `webMin` when it is present.
 * `phoneApps` is labelled minutes (a display aggregate, not an identity).
 *
 * Pure: no storage, no clock, no browser. `now` and `at` are parameters.
 */

import { dateKey, sessionDay } from './time.js';
import { HISTORY_MONTHS } from './session.js';

export const DAY_FIELDS = Object.freeze([
  'focusMin', 'sessions', 'phoneMin', 'webMin', 'watchedMin',
]);

export const DAY_MAPS = Object.freeze(['phoneApps', 'webSites']);

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function counter(raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const n = Math.max(0, Math.round(num(value)));
    if (key && n > 0) out[key] = n;
  }
  return out;
}

export function blankDay(updatedAt = 0) {
  return {
    focusMin: 0,
    sessions: 0,
    phoneMin: 0,
    phoneApps: {},
    webMin: 0,
    webSites: {},
    watchedMin: 0,
    updatedAt: num(updatedAt),
  };
}

/** A day with every field present, clamped and rounded. */
export function normalizeDay(raw, at = 0) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = blankDay(num(src.updatedAt) || at);
  for (const field of DAY_FIELDS) {
    out[field] = Math.max(0, Math.round(num(src[field])));
  }
  out.phoneApps = counter(src.phoneApps);
  out.webSites = counter(src.webSites);
  return out;
}

/** The day's entry, or a blank one — never a shared mutable default. */
export function dayAt(days, key, at = 0) {
  return normalizeDay(days && typeof days === 'object' ? days[key] : null, at);
}

/** Add banked focus. `minutes` may be fractional; the total is minutes. */
export function addFocus(day, minutes, sessions = 1) {
  const out = normalizeDay(day);
  out.focusMin = Math.round(out.focusMin + Math.max(0, num(minutes)));
  out.sessions += Math.max(0, Math.round(num(sessions)));
  return out;
}

/** Add a phone-time delta and the per-app deltas that explain it. */
export function addPhone(day, minutes, apps = {}) {
  const out = normalizeDay(day);
  out.phoneMin = Math.round(out.phoneMin + Math.max(0, num(minutes)));
  for (const [label, mins] of Object.entries(apps && typeof apps === 'object' ? apps : {})) {
    const n = Math.max(0, Math.round(num(mins)));
    if (!label || !n) continue;
    out.phoneApps[label] = (out.phoneApps[label] || 0) + n;
  }
  return out;
}

/**
 * Add browser time. `sites` is `{ host: seconds }`; when it is given it is the
 * source of truth and `webMin` is derived from it. Without it, `seconds` is
 * added to the minute total alone.
 */
export function addWeb(day, seconds, sites = {}) {
  const out = normalizeDay(day);
  const map = sites && typeof sites === 'object' ? sites : {};
  for (const [host, secs] of Object.entries(map)) {
    const n = Math.max(0, Math.round(num(secs)));
    if (!host || !n) continue;
    out.webSites[host] = (out.webSites[host] || 0) + n;
  }
  if (Object.keys(map).length) {
    const total = Object.values(out.webSites).reduce((sum, n) => sum + num(n), 0);
    out.webMin = Math.round(total / 60);
  } else {
    out.webMin = Math.round((out.webMin * 60 + Math.max(0, num(seconds))) / 60);
  }
  return out;
}

/** Add watched short-video minutes. They are a part of the phone total. */
export function addWatched(day, minutes) {
  const out = normalizeDay(day);
  out.watchedMin = Math.round(out.watchedMin + Math.max(0, num(minutes)));
  return out;
}

/**
 * The monotonically larger of two copies of a day: every field takes its max,
 * every map takes the max per key. Time is only ever added, so this is the one
 * merge rule a day needs — and it is idempotent, so folding the same records
 * twice cannot inflate the day.
 */
export function growDay(a, b) {
  const x = normalizeDay(a);
  const y = normalizeDay(b);
  const out = { ...x };
  for (const field of DAY_FIELDS) out[field] = Math.max(x[field], y[field]);
  for (const map of DAY_MAPS) {
    const merged = { ...x[map] };
    for (const [key, value] of Object.entries(y[map])) {
      merged[key] = Math.max(num(merged[key]), num(value));
    }
    out[map] = merged;
  }
  out.updatedAt = Math.max(x.updatedAt, y.updatedAt);
  return out;
}

/**
 * The one screen-time number and its split. A browser total always includes
 * the sites it was measured from; `webMin` is the fallback for a day written
 * by a surface that only reported minutes.
 */
export function screenSplit(day) {
  const d = normalizeDay(day);
  const webSeconds = Object.values(d.webSites).reduce((sum, n) => sum + num(n), 0);
  const webMin = webSeconds > 0 ? Math.round(webSeconds / 60) : d.webMin;
  return {
    focusMin: d.focusMin,
    sessions: d.sessions,
    phoneMin: d.phoneMin,
    webMin,
    watchedMin: d.watchedMin,
    totalMin: d.phoneMin + webMin,
  };
}

/** The day a session belongs to, even when it crossed midnight. */
export function dayKeyOf(startMs) {
  return sessionDay(startMs);
}

/**
 * Drop day entries past the retention window. Day keys are ISO dates, so
 * string order is date order and no timezone arithmetic is involved.
 */
export function pruneDays(days, now = Date.now(), months = HISTORY_MONTHS) {
  const cutoff = new Date(num(now) || Date.now());
  cutoff.setMonth(cutoff.getMonth() - Math.max(1, Math.round(num(months))));
  const limit = dateKey(cutoff);
  const keep = {};
  const removed = [];
  for (const [key, value] of Object.entries(days && typeof days === 'object' ? days : {})) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key) && key < limit) removed.push(key);
    else keep[key] = value;
  }
  return { days: keep, removed };
}
