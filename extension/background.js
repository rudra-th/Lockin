/* Lockin extension — the single writer.
 *
 * The panel, popup, blocked page and options page never touch storage. They
 * send a message; this worker applies the change, recompiles the rule set,
 * publishes to the space through the inbox, and returns the new snapshot.
 *
 *   spaces/{spaceId}                 read every ~30 s
 *   spaces/{spaceId}/days/{key}      read every ~5 min
 *   spaces/{spaceId}/devices/{id}    read every ~5 min
 *   inbox/{spaceId}/tokens/{hash}    the only write; the rules pin the hash
 *
 * Measurement is local: the active tab per window, paused on idle, credited in
 * small slices so a sleep cannot inflate the day. Nothing is sent to Google
 * except the hostname totals and the policy the user already shares. */

import { dateKey } from './core/time.js';
import {
  addWeb, blankDay, growDay, pruneDays,
} from './core/day.js';
import {
  blankPolicy, normalizeDays, normalizePolicy, normalizeSpace, policySites,
} from './core/space.js';
import { mergeCollection, mergeDays, mergePolicy, mergeSession, newer } from './core/merge.js';
import { fromFirestore } from './core/space-sync.js';
import { stableStringify } from './core/sync.js';
import { shouldBlock, ongoingSchedule, reasonLabel, BLOCK } from './core/enforce.js';
import { compileRules, dnrRule, blockedPath } from './core/rules.js';
import { FREE_EXIT_SEC, resumeWindow } from './core/session.js';
import { creditedSeconds, matchSite, normalizeHost } from './core/limits.js';
import { normalizeSchedule } from './core/schedule.js';
import {
  normalizeQuiet, quietDefaults, quietScripts, quietFamily,
} from './core/cosmetics.js';
import {
  CEREMONY_DEFAULTS, addReason, cleanReason, normalizeCeremony,
} from './core/ceremony.js';
import {
  STUDY_DEFAULTS, STUDY_CHANNELS, normalizeStudy, addStudyChannel, removeStudyChannel,
} from './core/study.js';
import { parseOmnibox, omniboxHint } from './core/omnibox.js';
import {
  listCollection, readDocument, sha256Hex, writeDocument,
} from './rest.js';

const KEY = 'lockin.ext.v2';
const LEGACY = 'lockin.ext';
const CLOUD = 'lockin.cloud';
const TICK = 'lockin.tick';
const DEVICE_KEY = 'lockin.device.v2';

const DAY_WINDOW = 120;
const USAGE_DAYS = 90;
const POLL_MS = 30000;
const DAYS_MS = 5 * 60000;
const HEARTBEAT_MS = 20000;
const APP_VERSION = chrome.runtime.getManifest?.().version || '';
const SELF = new Set(['lockin.surge.sh', 'localhost', '127.0.0.1']);

let state = null;
let loading = null;
let polling = false;
let publishing = false;
let publishWanted = false;
let publishTimer = 0;
let lastHeartbeat = 0;

/* ---------- shape ---------- */

function cleanCode(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9]{16,40}$/.test(value) ? value : '';
}

function cleanKey(raw) {
  const value = String(raw || '').trim();
  return /^[a-z0-9]{20,64}$/i.test(value) ? value : '';
}

function deviceId() {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

function blankPair() {
  return { code: '', extKey: '', spaceId: '', mode: '', lastSyncAt: 0, lastError: '', summary: null };
}

function blankState(now = Date.now()) {
  return {
    v: 2,
    rev: 0,
    installedAt: now,
    deviceId: '',
    deviceName: 'Chrome',
    theme: 'dark',
    pair: blankPair(),
    policy: blankPolicy(),
    session: null,
    schedule: [],
    settings: { ui: { updatedAt: 0 }, focus: { updatedAt: 0 } },
    strict: false,
    quiet: quietDefaults(),
    quietState: { count: 0, at: 0, error: '' },
    ceremony: { ...CEREMONY_DEFAULTS },
    reasons: [],
    study: normalizeStudy(STUDY_DEFAULTS),
    studyState: { on: false, at: 0, error: '' },
    days: {},
    usage: {},
    devices: [],
    active: {},
    passes: {},
    rules: { count: 0, total: 0, clipped: false, error: '', at: 0 },
    lastPollAt: 0,
    lastDaysAt: 0,
    lastDevicesAt: 0,
    lastSig: '',
    lastPublishAt: 0,
  };
}

function normalize(raw) {
  const now = Date.now();
  const out = { ...blankState(now), ...(raw && typeof raw === 'object' ? raw : {}) };
  out.v = 2;
  out.pair = { ...blankPair(), ...(out.pair || {}) };
  out.pair.code = cleanCode(out.pair.code);
  out.pair.extKey = cleanKey(out.pair.extKey);
  out.pair.spaceId = String(out.pair.spaceId || '').trim();
  out.pair.mode = out.pair.extKey ? 'write' : 'read';
  out.policy = normalizePolicy(out.policy);
  out.days = normalizeDays(out.days);
  out.schedule = (Array.isArray(out.schedule) ? out.schedule : [])
    .map((row) => normalizeSchedule(row))
    .filter(Boolean);
  out.usage = pruneUsage(out.usage || {}, now);
  out.active = out.active && typeof out.active === 'object' ? out.active : {};
  out.passes = out.passes && typeof out.passes === 'object' ? out.passes : {};
  out.devices = Array.isArray(out.devices) ? out.devices.slice(0, 20) : [];
  out.rules = out.rules && typeof out.rules === 'object' ? out.rules : blankState(now).rules;
  out.quiet = normalizeQuiet(out.quiet);
  out.quietState = out.quietState && typeof out.quietState === 'object'
    ? { count: Number(out.quietState.count) || 0, at: Number(out.quietState.at) || 0, error: String(out.quietState.error || '') }
    : { count: 0, at: 0, error: '' };
  out.ceremony = normalizeCeremony(out.ceremony);
  out.study = normalizeStudy(out.study);
  out.studyState = out.studyState && typeof out.studyState === 'object'
    ? {
      on: out.studyState.on === true,
      at: Number(out.studyState.at) || 0,
      error: String(out.studyState.error || ''),
    }
    : { on: false, at: 0, error: '' };
  out.reasons = Array.isArray(out.reasons)
    ? out.reasons
      .filter((entry) => entry && cleanReason(entry.text))
      .slice(0, 3)
      .map((entry) => ({ at: Number(entry.at) || 0, text: cleanReason(entry.text) }))
    : [];
  out.strict = Boolean(out.strict);
  out.theme = out.theme === 'dim' ? 'dim' : 'dark';
  out.rev = Math.max(0, Number(out.rev) || 0);
  if (!/^[a-z0-9]{8,32}$/.test(out.deviceId || '')) out.deviceId = deviceId();
  if (!out.deviceName) out.deviceName = 'Chrome';
  return out;
}

function pruneUsage(usage, now) {
  const cutoff = dateKey(new Date(now - USAGE_DAYS * 86400000));
  const out = {};
  for (const [key, bucket] of Object.entries(usage)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < cutoff) continue;
    out[key] = bucket && typeof bucket === 'object' ? bucket : {};
  }
  return out;
}

/* ---------- storage ---------- */

async function load({ force = false } = {}) {
  if (state && !force) return state;
  if (loading && !force) return loading;
  loading = (async () => {
    const got = await chrome.storage.local.get([KEY, LEGACY, CLOUD, DEVICE_KEY]);
    if (got[KEY]) {
      state = normalize(got[KEY]);
    } else {
      state = normalize(migrate(got));
      await save();
    }
    try {
      const savedId = String(got[DEVICE_KEY] || '');
      if (/^[a-z0-9]{8,32}$/.test(savedId)) state.deviceId = savedId;
      else await chrome.storage.local.set({ [DEVICE_KEY]: state.deviceId });
    } catch (_) { /* the storage key is a convenience */ }
    return state;
  })().finally(() => { loading = null; });
  return loading;
}

function migrate(got) {
  const now = Date.now();
  const legacy = got?.[LEGACY];
  const out = blankState(now);
  if (legacy && typeof legacy === 'object') {
    const space = normalizeSpace({
      v: 1,
      updatedAt: now,
      policy: {
        updatedAt: now,
        sites: Object.fromEntries(
          [...new Set([...(legacy.sites || []), ...Object.keys(legacy.limits || {})])]
            .map((host) => [normalizeHost(host), {
              on: !legacy.off?.[host],
              min: Math.max(0, Number(legacy.limits?.[host]) || 0),
              updatedAt: now,
            }]),
        ),
        shorts: { on: legacy.shorts !== false, updatedAt: now },
        block: { until: Math.max(0, Number(legacy.blockUntil) || 0), updatedAt: now },
      },
      days: legacy.usage || {},
    });
    out.policy = space.policy;
    out.days = space.days;
    out.usage = legacy.usage && typeof legacy.usage === 'object' ? legacy.usage : {};
    out.installedAt = Number(legacy.installedAt) || now;
  }
  const cloud = got?.[CLOUD];
  if (cloud?.code) out.pair.code = cleanCode(cloud.code);
  return out;
}

async function save() {
  if (!state) return;
  state.rev += 1;
  await chrome.storage.local.set({ [KEY]: state });
}

/* ---------- measurement ---------- */

function siteOf(raw) {
  const host = normalizeHost(raw);
  if (!host || SELF.has(host) || host.endsWith('.lockin.surge.sh')) return '';
  return matchSite(host, policySites(state.policy)) || host;
}

function commit(now = Date.now()) {
  const key = dateKey(new Date(now));
  let dirty = false;
  for (const entry of Object.values(state.active || {})) {
    if (!entry || !entry.host) continue;
    const since = Number(entry.since) || now;
    const secs = creditedSeconds(now - since);
    entry.since = now;
    if (secs <= 0) continue;
    const bucket = state.usage[key] || (state.usage[key] = {});
    bucket[entry.host] = Math.round((Number(bucket[entry.host]) || 0) + secs);
    dirty = true;
  }
  if (dirty) foldUsage(now);
  return dirty;
}

function foldUsage(now = Date.now()) {
  for (const [key, bucket] of Object.entries(state.usage)) {
    const total = Object.values(bucket).reduce((sum, n) => sum + Math.max(0, Number(n) || 0), 0);
    if (total <= 0) continue;
    const measured = addWeb(blankDay(now), total, bucket);
    const before = state.days[key];
    const day = growDay(before || blankDay(now), measured);
    if (!before || stableStringify(day) !== stableStringify(before)) {
      day.updatedAt = now;
      state.days[key] = day;
    }
  }
}

async function setActive(windowId, rawHost, when = Date.now()) {
  const host = siteOf(rawHost);
  const before = state.active?.[windowId];
  if (before?.host === host) {
    if (before) before.since = before.since || when;
    return;
  }
  if (before) commit(when);
  if (host) state.active[windowId] = { host, since: when };
  else delete state.active[windowId];
}

async function trackWindow(windowId) {
  try {
    const [tab] = await chrome.tabs.query({ windowId, active: true });
    await setActive(windowId, tab?.url || '');
  } catch (_) { /* a window can vanish mid-query */ }
}

async function trackAll() {
  try {
    const windows = await chrome.windows.getAll({ populate: true });
    const open = new Set();
    for (const win of windows) {
      open.add(win.id);
      const tab = (win.tabs || []).find((item) => item.active);
      await setActive(win.id, tab?.url || '');
    }
    for (const id of Object.keys(state.active || {})) {
      if (!open.has(Number(id))) delete state.active[id];
    }
  } catch (_) { /* no windows permission is needed for this query */ }
}

function stillHere() {
  commit();
  state.active = {};
}

/* ---------- session ---------- */

function liveSession(session, now = Date.now()) {
  if (!session) return false;
  if (session.phase !== 'running' && session.phase !== 'paused') return false;
  if (session.cfg?.mode === 'stop') return true;
  return Number(session.plannedEnd) > now;
}

function stopwatchMs(session, now = Date.now()) {
  const saved = Math.max(0, Number(session?.savedMs) || 0);
  const running = session?.phase === 'running' ? Math.max(0, now - (Number(session.startedAt) || now)) : 0;
  return saved + running;
}

function startSession({ min = 25, mode = 'timer', rounds = 1, breakMin = 5 } = {}) {
  const now = Date.now();
  if (liveSession(state.session, now)) return { error: 'A session is already running.' };
  const focus = mode === 'stop' ? 0 : Math.max(1, Math.min(180, Math.round(Number(min) || 25)));
  const total = Math.max(1, Math.min(9, Math.round(Number(rounds) || 1)));
  const rest = Math.max(0, Math.min(60, Math.round(Number(breakMin) || 0)));
  state.session = {
    id: `b-${state.deviceId}-${now.toString(36)}`,
    by: state.deviceId,
    source: 'browser',
    phase: 'running',
    cfg: { min: focus || 25, rounds: total, breakMin: rest, mode },
    startedAt: now,
    plannedEnd: mode === 'stop' ? 0 : now + (focus || 25) * 60000,
    roundIdx: 1,
    bankedMin: 0,
    savedMs: 0,
    pausedAt: 0,
    watchStart: now,
    lastSnapAt: now,
    updatedAt: now,
  };
  return { ok: true };
}

function advanceSession(now = Date.now()) {
  const session = state.session;
  if (!session) return false;
  if (session.phase === 'break') {
    if (Number(session.plannedEnd) > now) return false;
    const min = Math.max(1, Number(session.cfg?.min) || 25);
    session.phase = 'running';
    session.startedAt = now;
    session.plannedEnd = now + min * 60000;
    session.pausedAt = 0;
    session.updatedAt = now;
    return true;
  }
  if (session.phase !== 'running' || session.cfg?.mode === 'stop') return false;
  if (Number(session.plannedEnd) > now) return false;

  const min = Math.max(1, Number(session.cfg?.min) || 25);
  const rounds = Math.max(1, Number(session.cfg?.rounds) || 1);
  session.bankedMin = Math.max(0, Number(session.bankedMin) || 0) + min;
  if (Number(session.roundIdx) >= rounds) {
    session.phase = 'done';
    session.endedAt = now;
    session.secs = Math.round(session.bankedMin * 60);
    session.minutes = session.bankedMin;
    session.updatedAt = now;
    return true;
  }
  session.roundIdx = Math.max(1, Number(session.roundIdx) || 1) + 1;
  session.rounds = rounds;
  const rest = Math.max(0, Number(session.cfg?.breakMin) || 0);
  session.phase = rest > 0 ? 'break' : 'running';
  session.breakKind = rest;
  session.startedAt = now;
  session.plannedEnd = now + (rest > 0 ? rest : min) * 60000;
  session.updatedAt = now;
  return true;
}

function pauseSession() {
  const session = state.session;
  const now = Date.now();
  if (!session || session.phase !== 'running') return { error: 'Nothing is running.' };
  if (session.cfg?.mode === 'stop') session.savedMs = stopwatchMs(session, now);
  session.phase = 'paused';
  session.pausedAt = now;
  session.updatedAt = now;
  return { ok: true };
}

function resumeSession() {
  const session = state.session;
  const now = Date.now();
  if (!session || session.phase !== 'paused') return { error: 'Nothing is paused.' };
  if (session.cfg?.mode === 'stop') {
    session.startedAt = now;
    session.pausedAt = 0;
  } else {
    Object.assign(session, resumeWindow({ ...session, now }));
  }
  session.phase = 'running';
  session.updatedAt = now;
  return { ok: true };
}

function endSession({ reason = 'aborted' } = {}) {
  const session = state.session;
  const now = Date.now();
  if (!session || (session.phase !== 'running' && session.phase !== 'paused' && session.phase !== 'break')) {
    return { error: 'No live session.' };
  }
  const mine = String(session.by || '') === state.deviceId;
  if (state.strict && !mine) return { error: 'Only the phone can end a strict session.' };

  const elapsedRound = Math.max(0, now - (Number(session.startedAt) || now));
  const discard = session.phase !== 'break' && elapsedRound < FREE_EXIT_SEC * 1000;
  const banked = Math.max(0, Number(session.bankedMin) || 0);
  let minutes = 0;
  if (!discard) {
    if (session.cfg?.mode === 'stop') minutes = Math.round(stopwatchMs(session, now) / 60000);
    else if (session.phase === 'break') minutes = banked;
    else if (state.strict && mine) minutes = banked;
    else minutes = banked + Math.round(elapsedRound / 60000);
  }
  session.phase = reason === 'done' ? 'done' : 'aborted';
  session.endedAt = now;
  session.minutes = Math.max(0, minutes);
  session.secs = Math.max(0, Math.round(minutes * 60));
  session.discarded = discard;
  session.updatedAt = now;
  return { ok: true, minutes: session.minutes };
}

function skipBreak() {
  const session = state.session;
  if (!session || session.phase !== 'break') return { error: 'No break.' };
  const now = Date.now();
  session.phase = 'running';
  session.startedAt = now;
  session.plannedEnd = now + Math.max(1, Number(session.cfg?.min) || 25) * 60000;
  session.updatedAt = now;
  return { ok: true };
}

/* ---------- policy edits ---------- */

function touchPolicy() {
  state.policy.updatedAt = Date.now();
}

function toggleSite(host, on) {
  const clean = normalizeHost(host);
  if (!clean) return { error: 'That does not look like a site.' };
  const now = Date.now();
  const entry = state.policy.sites[clean] || { on: true, min: 0, updatedAt: 0 };
  state.policy.sites[clean] = { ...entry, on: Boolean(on), deleted: false, updatedAt: now };
  touchPolicy();
  return { ok: true };
}

function addSite(raw) {
  const clean = normalizeHost(raw);
  if (!clean || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(clean)) {
    return { error: 'Try a domain like youtube.com.' };
  }
  const now = Date.now();
  const entry = state.policy.sites[clean] || { min: 0 };
  state.policy.sites[clean] = { ...entry, on: true, deleted: false, updatedAt: now };
  touchPolicy();
  return { ok: true, host: clean };
}

function removeSite(host) {
  const clean = normalizeHost(host);
  if (!clean) return { error: 'No such site.' };
  state.policy.sites[clean] = { deleted: true, on: false, min: 0, updatedAt: Date.now() };
  touchPolicy();
  return { ok: true };
}

function setLimit(host, minutes) {
  const clean = normalizeHost(host);
  if (!clean) return { error: 'No such site.' };
  const now = Date.now();
  const min = Math.max(0, Math.min(1440, Math.round(Number(minutes) || 0)));
  const entry = state.policy.sites[clean] || { on: true };
  state.policy.sites[clean] = { ...entry, min, deleted: false, on: entry.on !== false, updatedAt: now };
  touchPolicy();
  return { ok: true };
}

function toggleShorts() {
  const now = Date.now();
  state.policy.shorts = { on: state.policy.shorts?.on === false, updatedAt: now };
  touchPolicy();
  return { ok: true };
}

function blockFor(minutes) {
  const now = Date.now();
  const min = Math.max(1, Math.min(1440, Math.round(Number(minutes) || 25)));
  state.policy.block = { until: now + min * 60000, updatedAt: now };
  touchPolicy();
  return { ok: true };
}

function endBlock(payload = {}) {
  const now = Date.now();
  if (state.strict && liveSession(state.session, now)) {
    return { error: 'Only the phone can end a strict session.' };
  }
  const reason = cleanReason(payload.reason);
  if (reason) state.reasons = addReason(state.reasons, reason, now);
  state.policy.block = { until: 0, updatedAt: now };
  /* Per-site blocks are manual blocks too; `lock off` releases both. Only the
     hosts that actually carry one are stamped, so the rest of the list is not
     rewritten on every release. */
  for (const [host, entry] of Object.entries(state.policy.sites || {})) {
    if (!entry || !(Number(entry.until) > 0)) continue;
    state.policy.sites[host] = { ...entry, until: 0, updatedAt: now };
  }
  touchPolicy();
  return { ok: true };
}

/** Block one host until a deadline. The list itself is untouched. */
function blockSite(raw, minutes = 25) {
  const clean = normalizeHost(raw);
  if (!clean || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(clean)) {
    return { error: 'Try a domain like youtube.com.' };
  }
  const now = Date.now();
  const min = Math.max(1, Math.min(240, Math.round(Number(minutes) || 25)));
  const entry = state.policy.sites[clean] || { on: true, min: 0 };
  state.policy.sites[clean] = {
    ...entry, on: true, deleted: false, until: now + min * 60000, updatedAt: now,
  };
  touchPolicy();
  return { ok: true, host: clean };
}

function setQuiet(raw, on) {
  const family = quietFamily(raw);
  if (!family) return { error: 'No such filter.' };
  state.quiet = { ...state.quiet, [family.id]: Boolean(on) };
  return { ok: true };
}

function setStudy(on, floorMin) {
  state.study = normalizeStudy({
    ...state.study,
    youtube: Boolean(on),
    floorMin: floorMin === undefined ? state.study.floorMin : floorMin,
  });
  return { ok: true };
}

function studyAllow(raw) {
  const list = addStudyChannel(state.study.channels, raw);
  if (!list.length || list.length === state.study.channels.length) {
    return { error: 'That channel is already on the list.' };
  }
  state.study = normalizeStudy({ ...state.study, channels: list });
  return { ok: true };
}

function studyRemove(raw) {
  state.study = normalizeStudy({
    ...state.study,
    channels: removeStudyChannel(state.study.channels, raw),
  });
  return { ok: true };
}

function studyReset() {
  state.study = normalizeStudy({ ...state.study, channels: STUDY_CHANNELS });
  return { ok: true };
}

function passHost(host, minutes = 5) {
  const clean = normalizeHost(host);
  const now = Date.now();
  if (!clean) return { error: 'No such site.' };
  if (state.strict && liveSession(state.session, now)) {
    return { error: 'Only the phone can end a strict session.' };
  }
  const verdict = shouldBlock({
    host: clean, now, policy: state.policy, session: state.session,
    schedule: state.schedule, usage: state.usage,
  });
  if (!verdict.blocked) return { error: 'That block is already over.' };
  const min = Math.max(1, Math.min(30, Math.round(Number(minutes) || 5)));
  state.passes[clean] = now + min * 60000;
  return { ok: true, until: state.passes[clean] };
}

/* ---------- compile ---------- */

async function compile(now = Date.now()) {
  for (const [host, until] of Object.entries(state.passes || {})) {
    if (Number(until) <= now) delete state.passes[host];
  }
  const result = compileRules({
    policy: state.policy,
    session: state.session,
    schedule: state.schedule,
    usage: state.usage,
    now,
    passes: state.passes,
    study: state.study,
    page: 'blocked/index.html',
  });
  const addRules = result.rules.map(dnrRule);
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map((rule) => rule.id),
      addRules,
    });
    state.rules = {
      count: result.count,
      total: result.total,
      clipped: result.clipped,
      byReason: result.byReason,
      error: '',
      at: now,
    };
  } catch (err) {
    state.rules = {
      ...state.rules,
      error: String(err?.message || 'Could not install the rule set.').slice(0, 180),
      at: now,
    };
  }
  return state.rules;
}

/* ---------- quiet ---------- */

let quietSig = '';

/**
 * Register exactly the cosmetic filters the user turned on. The scripts are
 * CSS-only: no content script reads the page, so "quiet" cannot leak anything.
 * Registration is idempotent — the wanted set is compared first, and stale
 * `quiet-*` ids are removed even if the registry renamed an entry.
 */
async function applyQuiet(force = false) {
  const scripts = quietScripts(state.quiet);
  const sig = stableStringify(scripts);
  if (!force && sig === quietSig) return state.quietState;
  try {
    if (!chrome.scripting?.registerContentScripts) throw new Error('This Chrome cannot register filters.');
    const existing = await chrome.scripting.getRegisteredContentScripts();
    const stale = existing.map((script) => script.id).filter((id) => String(id).startsWith('quiet-'));
    if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
    if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
    quietSig = sig;
    state.quietState = { count: scripts.length, at: Date.now(), error: '' };
  } catch (err) {
    quietSig = '';
    state.quietState = {
      ...state.quietState,
      error: String(err?.message || 'Could not install the quiet filters.').slice(0, 180),
      at: Date.now(),
    };
  }
  return state.quietState;
}

/* ---------- study-only ---------- */

let studySig = '';

/**
 * Register the study content script only while the toggle is on. Unlike Quiet
 * this one runs JavaScript, because a channel is not in the URL. It reads a
 * channel link and the player duration, never text; the trust page says so.
 */
async function applyStudy(force = false) {
  const want = state.study.youtube === true;
  const sig = want ? `on:${state.study.floorMin}:${state.study.channels.length}` : 'off';
  if (!force && sig === studySig) return state.studyState;
  try {
    if (!chrome.scripting?.registerContentScripts) throw new Error('This Chrome cannot register the study filter.');
    const existing = await chrome.scripting.getRegisteredContentScripts();
    const stale = existing.map((script) => script.id).filter((id) => id === 'study-youtube');
    if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
    if (want) {
      await chrome.scripting.registerContentScripts([{
        id: 'study-youtube',
        matches: ['*://*.youtube.com/*'],
        js: ['study/youtube.js'],
        css: ['study/youtube.css'],
        runAt: 'document_idle',
        allFrames: false,
        persistAcrossSessions: true,
      }]);
    }
    studySig = sig;
    state.studyState = { on: want, at: Date.now(), error: '' };
  } catch (err) {
    studySig = '';
    state.studyState = {
      on: want,
      at: Date.now(),
      error: String(err?.message || 'Could not install the study filter.').slice(0, 180),
    };
  }
  return state.studyState;
}

async function enforceTabs(now = Date.now()) {
  let tabs;
  try {
    tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  } catch (_) {
    return;
  }
  for (const tab of tabs) {
    if (!tab?.id || !tab.url) continue;
    const verdict = shouldBlock({
      url: tab.url, now, policy: state.policy, session: state.session,
      schedule: state.schedule, usage: state.usage,
    });
    if (!verdict.blocked) continue;
    const host = normalizeHost(new URL(tab.url).hostname);
    const path = blockedPath(host, verdict.reason, 'blocked/index.html');
    const [file, query] = path.slice(1).split('?');
    const url = `${chrome.runtime.getURL(file)}${query ? `?${query}` : ''}`;
    try {
      await chrome.tabs.update(tab.id, { url });
    } catch (_) { /* the tab closed mid-loop */ }
  }
}

/* ---------- badge ---------- */

function badgeText(now = Date.now()) {
  const session = state.session;
  if (liveSession(session, now)) {
    const left = session.cfg?.mode === 'stop'
      ? 0
      : Math.max(0, Number(session.plannedEnd) - now);
    if (left > 0) return left >= 3600000 ? `${Math.ceil(left / 3600000)}h` : `${Math.max(1, Math.ceil(left / 60000))}m`;
  }
  const blockUntil = Number(state.policy.block?.until) || 0;
  if (blockUntil > now) {
    const left = blockUntil - now;
    return left >= 3600000 ? `${Math.ceil(left / 3600000)}h` : `${Math.max(1, Math.ceil(left / 60000))}m`;
  }
  const goal = Math.max(0, Number(state.pair.summary?.goalMin) || 0);
  const focus = Math.max(0, Number(state.days[dateKey(new Date(now))]?.focusMin) || 0);
  if (goal > 0 && focus > 0) return `${Math.min(100, Math.round(focus / goal * 100))}%`;
  return '';
}

async function paintBadge(now = Date.now()) {
  const text = badgeText(now);
  try {
    await chrome.action.setBadgeText({ text });
    if (!text) return;
    await chrome.action.setBadgeBackgroundColor({ color: '#C6F24E' });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#0A1004' });
  } catch (_) { /* badge is cosmetic */ }
}

/* ---------- the space ---------- */

function normalizeDevices(list) {
  return (Array.isArray(list) ? list : [])
    .filter((row) => row && row.id)
    .map((row) => ({
      id: String(row.id),
      kind: row.kind === 'phone' ? 'phone' : 'browser',
      name: String(row.name || (row.kind === 'phone' ? 'Phone' : 'Browser')).slice(0, 40),
      appVersion: String(row.appVersion || '').slice(0, 20),
      lastSeen: Number(row.lastSeen) || 0,
    }))
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .slice(0, 20);
}

function mergeSettings(remote) {
  for (const name of ['ui', 'focus']) {
    const slice = remote?.settings?.[name];
    if (!slice) continue;
    const local = state.settings?.[name];
    state.settings = { ...(state.settings || {}), [name]: newer(local, slice) };
  }
  state.strict = Boolean(state.settings?.focus?.strictMode);
}

async function syncNow({ force = false } = {}) {
  const now = Date.now();
  if (!state.pair.code) {
    state.pair.lastError = '';
    state.pair.mode = state.pair.extKey ? 'write' : 'read';
    return { ok: true, skipped: true };
  }
  if (polling) return { ok: true, busy: true };
  if (!force && now - (state.lastPollAt || 0) < POLL_MS) return { ok: true, recent: true };
  polling = true;
  try {
    const summaryDoc = await readDocument(['public', state.pair.code]);
    if (!summaryDoc) {
      state.pair.lastError = 'No summary yet. Open Lockin on your phone.';
      state.pair.summary = null;
      state.pair.mode = state.pair.extKey ? 'write' : 'read';
      return { ok: false };
    }
    state.pair.summary = fromFirestore(summaryDoc.data);
    state.pair.spaceId = String(summaryDoc.data.spaceId || '').trim();
    if (!state.pair.spaceId) {
      state.pair.lastError = 'Sign in on the phone to share a space.';
      state.pair.mode = 'read';
      return { ok: false };
    }

    const spaceDoc = await readDocument(['spaces', state.pair.spaceId]);
    const remote = normalizeSpace(spaceDoc ? fromFirestore(spaceDoc.data) : {});
    if (now - (state.lastDaysAt || 0) > DAYS_MS || force) {
      const docs = await listCollection(['spaces', state.pair.spaceId, 'days'], { pageSize: DAY_WINDOW });
      const days = {};
      for (const doc of docs) {
        const data = fromFirestore(doc.data);
        const key = /^\d{4}-\d{2}-\d{2}$/.test(String(data.day || '')) ? data.day : doc.id;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
        days[key] = data;
      }
      remote.days = mergeDays(remote.days, days);
      state.lastDaysAt = now;
    }
    if (now - (state.lastDevicesAt || 0) > DAYS_MS || force) {
      const rows = await listCollection(['spaces', state.pair.spaceId, 'devices'], { pageSize: 20 });
      state.devices = normalizeDevices(rows.map((row) => ({ id: row.id, ...fromFirestore(row.data) })));
      state.lastDevicesAt = now;
    }

    state.policy = mergePolicy(state.policy, remote.policy);
    state.session = mergeSession(state.session, remote.session);
    state.schedule = mergeCollection(state.schedule, remote.schedule)
      .filter((row) => row && !row.deleted);
    state.days = mergeDays(state.days, remote.days);
    mergeSettings(remote);
    state.pair.lastSyncAt = now;
    state.pair.lastError = '';
    state.pair.mode = state.pair.extKey ? 'write' : 'read';
    state.lastPollAt = now;
    foldUsage(now);
    return { ok: true };
  } catch (err) {
    state.pair.lastError = String(err?.message || 'Could not reach the space.').slice(0, 180);
    return { ok: false, error: state.pair.lastError };
  } finally {
    polling = false;
  }
}

function vibePayload(now = Date.now()) {
  const keys = Object.keys(state.days || {})
    .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key))
    .sort()
    .slice(-14);
  const days = {};
  for (const key of keys) days[key] = state.days[key];
  return {
    kind: 'browser',
    at: now,
    device: {
      id: state.deviceId,
      kind: 'browser',
      name: state.deviceName,
      appVersion: APP_VERSION,
    },
    policy: state.policy,
    session: state.session,
    days,
  };
}

async function publish({ force = false } = {}) {
  if (!state.pair.spaceId || !state.pair.extKey) return false;
  if (publishing) { publishWanted = true; return false; }
  const payload = vibePayload();
  const signature = stableStringify({ ...payload, at: 0 });
  if (!force && signature === state.lastSig) return false;
  publishing = true;
  try {
    const hash = await sha256Hex(state.pair.extKey);
    await writeDocument(['inbox', state.pair.spaceId, 'tokens', hash], payload);
    state.lastSig = signature;
    state.lastPublishAt = Date.now();
    if (state.pair.lastError.startsWith('Could not publish')) state.pair.lastError = '';
    return true;
  } catch (err) {
    state.pair.lastError = `Could not publish: ${String(err?.message || 'denied').slice(0, 140)}`;
    return false;
  } finally {
    publishing = false;
    if (publishWanted) {
      publishWanted = false;
      schedulePublish(800);
    }
  }
}

function schedulePublish(wait = 1500) {
  clearTimeout(publishTimer);
  publishTimer = setTimeout(() => {
    publishTimer = 0;
    publish().catch(() => {});
  }, wait);
}

/* ---------- the tick ---------- */

async function tick() {
  await load();
  const now = Date.now();
  commit(now);
  if (advanceSession(now)) {
    schedulePublish(0);
  }
  for (const [key] of Object.entries(state.days || {})) {
    const cutoff = dateKey(new Date(now - DAY_WINDOW * 86400000));
    if (key < cutoff) delete state.days[key];
  }
  const pruned = pruneDays(state.days, now, 4);
  state.days = pruned.days;

  const session = state.session;
  if (liveSession(session, now) && now - lastHeartbeat > HEARTBEAT_MS) {
    session.updatedAt = now;
    session.lastSnapAt = now;
    lastHeartbeat = now;
    schedulePublish(0);
  }

  await syncNow();
  if (now - (state.lastPublishAt || 0) > 60000) await publish();
  await compile(now);
  await paintBadge(now);
  if (sessionLiveOrBlocked(now)) await enforceTabs(now);
  await save();
}

function sessionLiveOrBlocked(now) {
  return liveSession(state.session, now) || Number(state.policy.block?.until) > now
    || state.rules.count > 0;
}

/* ---------- boot ---------- */

let booted = false;

async function boot() {
  await load();
  if (!booted) {
    booted = true;
    const alarm = chrome.alarms.create(TICK, { periodInMinutes: 0.5 });
    if (alarm?.catch) alarm.catch(() => {});
    try { chrome.idle.setDetectionInterval(60); } catch (_) { /* no idle permission */ }
    await installSidePanel();
    await installContextMenu();
  }
  await syncNow({ force: true });
  await compile();
  await applyQuiet(true);
  await applyStudy(true);
  await trackAll();
  await publish({ force: true });
  await paintBadge();
  await save();
}

async function installSidePanel() {
  if (!chrome.sidePanel) return;
  try {
    await chrome.action.setPopup({ popup: '' });
  } catch (_) { /* older builds keep the fallback popup */ }
}

async function installContextMenu() {
  if (!chrome.contextMenus) return;
  try {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: 'lockin-block',
      title: 'Block this site',
      contexts: ['page', 'link'],
    });
    chrome.contextMenus.create({
      id: 'lockin-focus',
      title: 'Start a 25m focus',
      contexts: ['page'],
    });
  } catch (_) { /* the menu is a shortcut, not the product */ }
}

/* ---------- messages ---------- */

function publicState() {
  return {
    rev: state.rev,
    deviceId: state.deviceId,
    deviceName: state.deviceName,
    theme: state.theme,
    pair: {
      code: state.pair.code,
      spaceId: state.pair.spaceId,
      mode: state.pair.mode,
      lastSyncAt: state.pair.lastSyncAt,
      lastError: state.pair.lastError,
      summary: state.pair.summary,
    },
    policy: state.policy,
    session: state.session,
    schedule: state.schedule,
    settings: state.settings,
    strict: state.strict,
    quiet: state.quiet,
    quietState: state.quietState,
    ceremony: state.ceremony,
    reasons: state.reasons,
    study: state.study,
    studyState: state.studyState,
    days: state.days,
    usage: state.usage,
    devices: state.devices,
    passes: state.passes,
    rules: state.rules,
    goalMin: Math.max(0, Number(state.pair.summary?.goalMin) || 0),
    status: state.pair.lastError ? 'error' : state.pair.spaceId ? 'live' : 'local',
  };
}

function reasonFrom(reason, now) {
  if (reason === BLOCK.SESSION) {
    return Number(state.session?.startedAt || state.session?.pausedAt) || 0;
  }
  if (reason === BLOCK.SCHEDULE) {
    const occ = ongoingSchedule(state.schedule, now);
    return occ ? occ.start.getTime() : 0;
  }
  if (reason === BLOCK.LIMIT) return new Date(now).setHours(0, 0, 0, 0);
  if (reason === BLOCK.MANUAL) return Number(state.policy.block?.updatedAt) || 0;
  return 0;
}

function reasonFor(host, hinted = '') {
  const now = Date.now();
  const clean = normalizeHost(host);
  const verdict = shouldBlock({
    host: clean, now, policy: state.policy, session: state.session,
    schedule: state.schedule, usage: state.usage,
  });
  if (verdict.blocked) {
    return {
      host: clean,
      blocked: true,
      reason: verdict.reason,
      from: reasonFrom(verdict.reason, now),
      until: verdict.until,
      label: reasonLabel(verdict.reason, verdict.until),
      strict: state.strict && liveSession(state.session, now),
      ceremony: state.ceremony,
      passUntil: Number(state.passes[clean]) || 0,
    };
  }
  /* A shorts redirect cannot be recomputed from the host alone, so its hint
     is accepted only when the toggle is on and the matched site is not
     unchecked. `m.youtube.com/shorts` must consult the `youtube.com` entry. */
  const listed = matchSite(clean, Object.keys(state.policy.sites || {}));
  const entry = listed ? state.policy.sites?.[listed] : null;
  const off = entry && (entry.deleted || entry.on === false);
  if (hinted === BLOCK.SHORTS && state.policy.shorts?.on !== false && !off) {
    return {
      host: clean,
      blocked: true,
      reason: BLOCK.SHORTS,
      from: 0,
      until: 0,
      label: reasonLabel(BLOCK.SHORTS, 0),
      strict: state.strict && liveSession(state.session, now),
      passUntil: Number(state.passes[clean]) || 0,
    };
  }
  return {
    host: clean,
    blocked: false,
    reason: null,
    until: 0,
    label: '',
    strict: false,
    passUntil: Number(state.passes[clean]) || 0,
  };
}

async function mutate(fn, message = '') {
  const result = fn() || { ok: true };
  if (result.error) return { ok: false, error: result.error, state: publicState() };
  commit();
  await compile();
  await enforceTabs();
  await applyQuiet();
  await applyStudy();
  await paintBadge();
  schedulePublish(result.publish === false ? 0 : 500);
  await save();
  return { ok: true, message, host: result.host, state: publicState() };
}

async function handle(message = {}) {
  await load();
  switch (message.type) {
    case 'state':
      commit();
      await paintBadge();
      return { ok: true, state: publicState() };
    case 'sync':
      await syncNow({ force: true });
      await compile();
      await save();
      return { ok: true, state: publicState() };
    case 'why':
      return { ok: true, ...reasonFor(message.host, message.reason) };
    case 'session':
      return sessionAction(message.action, message.payload || {});
    case 'action':
      return action(message.action, message.payload || {});
    case 'mutate':
      return mutatePatch(message.patch || {});
    default:
      return { ok: false, error: 'Unknown message.' };
  }
}

async function sessionAction(action, payload) {
  let result;
  if (action === 'start') result = startSession(payload);
  else if (action === 'pause') result = pauseSession();
  else if (action === 'resume') result = resumeSession();
  else if (action === 'end') result = endSession(payload);
  else if (action === 'skipBreak') result = skipBreak();
  else result = { error: 'Unknown session action.' };
  return mutate(() => result, action);
}

async function action(name, payload) {
  switch (name) {
    case 'addSite': return mutate(() => addSite(payload.host));
    case 'removeSite': return mutate(() => removeSite(payload.host));
    case 'toggleSite': return mutate(() => toggleSite(payload.host, payload.on));
    case 'setLimit': return mutate(() => setLimit(payload.host, payload.min));
    case 'toggleShorts': return mutate(() => toggleShorts());
    case 'block': return mutate(() => blockFor(payload.min));
    case 'blockSite': return mutate(() => blockSite(payload.host, payload.min));
    case 'endBlock': return mutate(() => endBlock(payload));
    case 'pass': return mutate(() => passHost(payload.host, payload.min));
    case 'setQuiet': return mutate(() => setQuiet(payload.family, payload.on));
    case 'setStudy': return mutate(() => setStudy(payload.on, payload.floorMin));
    case 'studyAllow': return mutate(() => studyAllow(payload.channel));
    case 'studyRemove': return mutate(() => studyRemove(payload.channel));
    case 'studyReset': return mutate(() => studyReset());
    case 'setCeremony':
      state.ceremony = normalizeCeremony(payload);
      await save();
      return { ok: true, state: publicState() };
    case 'pair': {
      const code = cleanCode(payload.code);
      const key = cleanKey(payload.extKey);
      if (!code) return { ok: false, error: 'That pairing code does not look right.', state: publicState() };
      state.pair = {
        ...blankPair(), code, extKey: key, mode: key ? 'write' : 'read',
      };
      state.lastSig = '';
      await syncNow({ force: true });
      await compile();
      await enforceTabs();
      await paintBadge();
      await save();
      schedulePublish(0);
      return { ok: true, state: publicState() };
    }
    case 'unpair':
      state.pair = blankPair();
      await save();
      return { ok: true, state: publicState() };
    case 'theme':
      state.theme = payload.theme === 'dim' ? 'dim' : 'dark';
      await save();
      return { ok: true, state: publicState() };
    case 'deleteToday': {
      const key = dateKey(new Date());
      delete state.usage[key];
      if (state.days[key]) {
        state.days[key] = {
          ...state.days[key],
          webMin: 0,
          webSites: {},
          updatedAt: Date.now(),
        };
      }
      return mutate(() => ({ ok: true, publish: true }));
    }
    case 'deleteEverything': {
      const device = state.deviceId;
      const theme = state.theme;
      const installedAt = state.installedAt;
      /* Unpair as well: keeping the key would publish a blank policy over the
         phone's list, and the note promises this browser only. */
      state = normalize({
        ...blankState(),
        deviceId: device, theme, installedAt,
      });
      return mutate(() => ({ ok: true, publish: false }));
    }
    case 'resetRules':
      return mutate(() => ({ ok: true }));
    default:
      return { ok: false, error: 'Unknown action.', state: publicState() };
  }
}

async function mutatePatch(patch) {
  return mutate(() => {
    if (patch.policy) state.policy = normalizePolicy(patch.policy);
    if (patch.schedule) {
      state.schedule = (Array.isArray(patch.schedule) ? patch.schedule : [])
        .map((row) => normalizeSchedule(row))
        .filter(Boolean);
    }
    if ('session' in patch) state.session = patch.session;
    return { ok: true };
  });
}

/* ---------- lifecycle ---------- */

chrome.runtime.onInstalled.addListener(() => { boot().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { boot().catch(() => {}); });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== TICK) return;
  tick().catch(() => {});
});

chrome.alarms.create(TICK, { periodInMinutes: 0.5 })?.catch?.(() => {});

chrome.tabs.onActivated.addListener(({ windowId }) => {
  load().then(() => trackWindow(windowId)).catch(() => {});
});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!tab?.active) return;
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  load()
    .then(() => setActive(tab.windowId, tab.url || ''))
    .then(() => enforceTabs())
    .catch(() => {});
});
chrome.tabs.onRemoved.addListener((_tabId, info) => {
  if (!state) return;
  load().then(() => { delete state.active[info.windowId]; }).catch(() => {});
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  load().then(() => {
    if (windowId === chrome.windows.WINDOW_ID_NONE) return stillHere();
    return trackWindow(windowId);
  }).catch(() => {});
});
chrome.windows.onRemoved.addListener((windowId) => {
  if (!state) return;
  delete state.active[windowId];
});

if (chrome.idle?.onStateChanged) {
  chrome.idle.onStateChanged.addListener((idleState) => {
    load().then(() => {
      if (idleState === 'active') return trackAll();
      stillHere();
      return null;
    }).catch(() => {});
  });
}

chrome.action.onClicked?.addListener((tab) => {
  if (!chrome.sidePanel?.open || tab?.windowId === undefined) return;
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});

chrome.contextMenus?.onClicked.addListener((info) => {
  load().then(async () => {
    if (info.menuItemId === 'lockin-block' && info.pageUrl) {
      const host = hostOf(info.pageUrl);
      if (host) await mutate(() => blockSite(host, 25));
      return;
    }
    if (info.menuItemId === 'lockin-focus') await mutate(() => startSession({ min: 25 }));
  }).catch(() => {});
});

/* ---------- the address bar and the keyboard ---------- */

function hostOf(url) {
  try {
    return normalizeHost(new URL(String(url)).hostname);
  } catch (_) {
    return '';
  }
}

async function activeTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab || null;
  } catch (_) {
    return null;
  }
}

async function commandRun(command) {
  if (command === 'open-panel') {
    const tab = await activeTab();
    if (chrome.sidePanel?.open && tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      return;
    }
    await chrome.action.openPopup?.();
    return;
  }
  if (command === 'block-site') {
    const tab = await activeTab();
    const host = hostOf(tab?.url);
    if (host) await mutate(() => blockSite(host, 25));
    return;
  }
  if (command === 'start-focus') await mutate(() => startSession({ min: 25 }));
}

chrome.commands?.onCommand.addListener((command) => {
  load().then(() => commandRun(command)).catch(() => {});
});

chrome.omnibox?.onInputChanged.addListener((text) => {
  chrome.omnibox.setDefaultSuggestion({ description: omniboxHint(parseOmnibox(text)) })
    ?.catch?.(() => {});
});

chrome.omnibox?.onInputEntered.addListener((text) => {
  const parsed = parseOmnibox(text);
  if (parsed.kind === 'hint' || parsed.kind === 'error') return;
  load().then(async () => {
    if (parsed.kind === 'block') await mutate(() => blockSite(parsed.host, parsed.min));
    if (parsed.kind === 'end-block') await mutate(() => endBlock());
    if (parsed.kind === 'focus') await mutate(() => startSession({ min: parsed.min }));
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handle(message)
    .then((result) => sendResponse(result))
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true;
});

chrome.runtime.onSuspend?.addListener(() => {
  if (!state) return;
  commit();
  state.active = {};
  save().catch(() => {});
});
