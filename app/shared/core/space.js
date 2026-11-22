/* Lockin shared core — the space document.
 *
 * One study space per person: `spaces/{uid}` when signed in, `public/{code}`
 * when not. Same shape, same reader, one code path, so the web app, the
 * Android shell and the extension are peers instead of four stores that do
 * not know about each other.
 *
 * Every surface writes only the slices it can observe; `merge.js` combines
 * the rest. The document is deliberately a plain object: Firestore stores it
 * as one doc, the extension stores the same object in `chrome.storage`, and
 * the tests build it with no Firebase at all.
 *
 * Pure: no Firestore, no storage, no clock of its own.
 */

import { dateKey, sessionDay } from './time.js';
import { normalizeHost } from './limits.js';
import { SETTINGS_KEYS, sliceOf } from './sync.js';
import { blankDay, normalizeDay, addFocus, growDay } from './day.js';

export const SPACE_VERSION = 1;

/** Sites the extension ships with before the user edits the list. */
export const DEFAULT_SITES = Object.freeze([
  'youtube.com', 'instagram.com', 'x.com', 'reddit.com', 'tiktok.com', 'netflix.com',
]);

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function bool(value, fallback) {
  return value === undefined || value === null ? fallback : value !== false;
}

function clampMin(value) {
  return Math.max(0, Math.min(1440, Math.round(Number(value) || 0)));
}

/** The signed-in uid wins; the pair code is the signed-out identity. */
export function spaceIdFor({ uid = '', pairCode = '' } = {}) {
  return String(uid || '').trim() || String(pairCode || '').trim();
}

export function blankPolicy() {
  return {
    updatedAt: 0,
    sites: {},
    shorts: { on: true, updatedAt: 0 },
    block: { until: 0, updatedAt: 0 },
  };
}

export function blankSettings() {
  return {
    ui: { updatedAt: 0 },
    focus: { updatedAt: 0 },
    pair: { updatedAt: 0 },
  };
}

/* The slices the space document itself carries. Day aggregates travel as one
   document per day (`spaces/{id}/days/{key}`) so a busy history never pushes a
   single Firestore document toward its 1 MiB limit, and the account's own tree
   keeps the session rows. `pair` is in the shape for symmetry but never leaves
   the device: it holds the pairing code, which is the key to the space. */
export const SPACE_SLICES = Object.freeze(['session', 'policy', 'profile', 'schedule']);
export const SPACE_SETTINGS = Object.freeze(['ui', 'focus']);

export function blankSpace(now = 0) {
  return {
    v: SPACE_VERSION,
    updatedAt: num(now),
    session: null,
    policy: blankPolicy(),
    settings: blankSettings(),
    profile: null,
    schedule: [],
    days: {},
  };
}

export function isSpace(raw) {
  return Boolean(raw && typeof raw === 'object'
    && raw.v === SPACE_VERSION && raw.policy && typeof raw.policy === 'object');
}

/** A site entry is on unless it was explicitly unchecked or deleted. */
function normalizeSite(value, at) {
  if (value === undefined || value === null) {
    return { on: true, min: 0, updatedAt: at };
  }
  if (typeof value === 'boolean') {
    return { on: value, min: 0, updatedAt: at };
  }
  if (typeof value === 'number') {
    return { on: true, min: clampMin(value), updatedAt: at };
  }
  if (typeof value !== 'object') {
    return { on: true, min: 0, updatedAt: at };
  }
  const deleted = value.deleted === true;
  const out = {
    on: !deleted && value.on !== false,
    min: clampMin(value.min),
    until: num(value.until),
    updatedAt: num(value.updatedAt) || at,
  };
  if (deleted) out.deleted = true;
  return out;
}

export function normalizePolicy(raw, at = 0) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const stamp = num(src.updatedAt) || num(at);
  const sites = {};
  for (const [rawHost, value] of Object.entries(src.sites || {})) {
    const host = normalizeHost(rawHost);
    if (!host) continue;
    sites[host] = normalizeSite(value, stamp);
  }
  const shorts = src.shorts && typeof src.shorts === 'object'
    ? { on: bool(src.shorts.on, true), updatedAt: num(src.shorts.updatedAt) || stamp }
    : { on: bool(src.shorts, true), updatedAt: stamp };
  const block = src.block && typeof src.block === 'object'
    ? { until: num(src.block.until), updatedAt: num(src.block.updatedAt) || stamp }
    : { until: num(src.block), updatedAt: stamp };
  return { updatedAt: stamp, sites, shorts, block };
}

/** Hosts that are currently part of the policy, most specific match wins. */
export function policySites(policy) {
  return Object.entries(policy?.sites || {})
    .filter(([, entry]) => entry && !entry.deleted && entry.on !== false)
    .map(([host]) => host)
    .sort();
}

/** The listed site for a host and its entry, or null. Callers ask `matchSite`. */
export function policyEntry(policy, site) {
  const entry = policy?.sites?.[site];
  if (!entry || entry.deleted || entry.on === false) return null;
  return entry;
}

function stampCollection(list, at) {
  return (Array.isArray(list) ? list : [])
    .filter((entry) => entry && typeof entry === 'object' && entry.id)
    .map((entry) => ({ ...entry, updatedAt: num(entry.updatedAt) || at }));
}

function normalizeSettings(raw, at) {
  const out = blankSettings();
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const name of Object.keys(out)) {
    const slice = src[name] && typeof src[name] === 'object' ? src[name] : {};
    out[name] = { ...slice, updatedAt: num(slice.updatedAt) || at };
  }
  return out;
}

export function normalizeDays(raw, at) {
  const out = {};
  for (const [key, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!DAY_KEY.test(key)) continue;
    out[key] = normalizeDay(value, at);
  }
  return out;
}

/**
 * Normalise a document that is already a space. Missing fields are filled
 * from the blank shape; nothing is invented beyond a stamp the caller already
 * supplied, so a normalised document is safe to merge.
 */
export function normalizeSpace(raw) {
  const at = num(raw?.updatedAt);
  const base = blankSpace(at);
  return {
    ...base,
    v: SPACE_VERSION,
    updatedAt: at,
    session: raw?.session && typeof raw.session === 'object' ? { ...raw.session } : null,
    /* Missing stamps stay 0: normalising must not invent "edited just now",
       or a second migration would outrank a real edit from another device. */
    policy: normalizePolicy(raw?.policy, 0),
    settings: normalizeSettings(raw?.settings, 0),
    profile: raw?.profile && typeof raw.profile === 'object'
      ? { ...raw.profile, updatedAt: num(raw.profile.updatedAt) }
      : null,
    schedule: stampCollection(raw?.schedule, 0),
    days: normalizeDays(raw?.days, 0),
  };
}

/** Minutes a stored session banked; the stopwatch's seconds win over clock. */
function sessionMins(sess) {
  if (!sess) return 0;
  if (sess.secs !== undefined && sess.secs !== null) {
    return Math.max(0, Number(sess.secs) || 0) / 60;
  }
  return Math.max(0, (Number(sess.end) || 0) - (Number(sess.start) || 0)) / 60000;
}

/**
 * Turn the app's local store into a space. This is the `users/{uid}` shape:
 * one settings document, schedules, append-only sessions and screen time rows.
 * Focus and phone time are folded into `days`, the number every surface needs;
 * the rows themselves stay in the account tree, which is the archive.
 *
 * The Google address is removed: the space is readable by anything holding the
 * pairing code, and the plan promised that address never leaves the private
 * tree.
 */
function fromApp(raw, now) {
  const at = num(raw.settings?.updatedAt) || num(raw.updatedAt) || now;
  const space = blankSpace(at);
  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const claimed = new Set();

  for (const name of Object.keys(SETTINGS_KEYS)) {
    const slice = { ...sliceOf(settings, name), updatedAt: at };
    if (SPACE_SETTINGS.includes(name)) space.settings[name] = slice;
    for (const key of SETTINGS_KEYS[name]) claimed.add(key);
  }
  /* A setting added by a newer build but not yet assigned to a slice still
     travels — in `focus`, the slice that owns session behaviour — instead of
     disappearing on upgrade. */
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'updatedAt' || claimed.has(key)) continue;
    space.settings.focus[key] = value;
  }

  if (raw.profile && typeof raw.profile === 'object') {
    /* The space is readable by anything holding the pairing code, so the
       Google address stays in the private account tree. */
    const profile = { ...raw.profile };
    delete profile.email;
    space.profile = { ...profile, updatedAt: num(raw.profile.updatedAt) || at };
  }
  space.schedule = stampCollection(raw.schedules, at);

  /* Days are computed from the app's own records into a fresh map, then grown
     against whatever a browser already reported. Growing (max per field) makes
     this idempotent: folding the same sessions twice changes nothing. */
  space.days = normalizeDays(raw.days, 0);
  const computed = {};
  for (const sess of Array.isArray(raw.sessions) ? raw.sessions : []) {
    if (!sess || sess.kind !== 'focus') continue;
    const mins = sessionMins(sess);
    if (mins <= 0) continue;
    const key = typeof sess.day === 'string' && DAY_KEY.test(sess.day)
      ? sess.day
      : sessionDay(sess.start);
    const bucket = computed[key] || (computed[key] = { mins: 0, sessions: 0 });
    bucket.mins += mins;
    bucket.sessions += 1;
  }
  for (const [key, bucket] of Object.entries(computed)) {
    space.days[key] = growDay(space.days[key] || blankDay(at), addFocus(blankDay(at), bucket.mins, bucket.sessions));
  }

  for (const row of Array.isArray(raw.screenTime) ? raw.screenTime : []) {
    const key = row?.day;
    if (typeof key !== 'string' || !DAY_KEY.test(key)) continue;
    const day = blankDay(at);
    day.phoneMin = Math.max(0, Math.round(Number(row.mins) || 0));
    for (const app of Array.isArray(row.apps) ? row.apps : []) {
      const label = String(app?.label || app?.package || '').trim().slice(0, 48);
      const mins = Math.max(0, Math.round(Number(app?.mins) || 0));
      if (label && mins) day.phoneApps[label] = Math.max(day.phoneApps[label] || 0, mins);
    }
    space.days[key] = growDay(space.days[key] || blankDay(at), day);
  }

  return space;
}

/**
 * Turn the extension's single storage object into a space. `usage` is the
 * browser half of the day; `sites`/`off`/`limits` are the policy half.
 */
function fromExtension(raw, now) {
  const at = num(raw.updatedAt) || now;
  const space = blankSpace(at);
  const listed = new Set();
  for (const host of raw.sites || []) {
    const clean = normalizeHost(host);
    if (clean) listed.add(clean);
  }
  for (const host of Object.keys(raw.limits || {})) {
    const clean = normalizeHost(host);
    if (clean) listed.add(clean);
  }
  for (const host of listed) {
    space.policy.sites[host] = {
      on: !raw.off?.[host],
      min: clampMin(raw.limits?.[host]),
      updatedAt: at,
    };
  }
  space.policy.shorts = { on: bool(raw.shorts, true), updatedAt: at };
  space.policy.block = { until: num(raw.blockUntil), updatedAt: at };
  space.policy.updatedAt = at;

  for (const [key, value] of Object.entries(raw.usage || {})) {
    if (!DAY_KEY.test(key) || !value || typeof value !== 'object') continue;
    const day = blankDay(at);
    let seconds = 0;
    for (const [rawHost, secs] of Object.entries(value)) {
      const host = normalizeHost(rawHost);
      const n = Math.max(0, Math.round(Number(secs) || 0));
      if (!host || !n) continue;
      day.webSites[host] = (day.webSites[host] || 0) + n;
      seconds += n;
    }
    day.webMin = Math.round(seconds / 60);
    space.days[key] = day;
  }
  return space;
}

/**
 * The one entry point for old data: a space document, the app's `users/{uid}`
 * tree, or the extension's storage. Idempotent — migrating a migrated space
 * changes nothing a merge could see.
 */
export function migrateSpace(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return blankSpace();
  if (isSpace(raw)) return normalizeSpace(raw);
  if (Array.isArray(raw.sites) || raw.usage && typeof raw.usage === 'object' && !raw.settings) {
    return fromExtension(raw, now);
  }
  return fromApp(raw, now);
}

/** The local date key a moment belongs to. Re-exported for space writers. */
export function spaceDay(now = Date.now()) {
  return dateKey(new Date(now));
}
