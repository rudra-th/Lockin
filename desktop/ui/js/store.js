/* Lockin desktop — local state, sessions and derived numbers.
 *
 * One local key (`lockin.desktop.v1`). The shared core still owns schedules,
 * blocking rules, limits, time and goal math; this module stores the desktop's
 * own focus record and answers "how much today?" in one place. */

import { dateKey, todayKey, daysUntil } from './core/time.js';

export { todayKey };
import { normalizeSchedule } from './core/schedule.js';
import { normalizeHost } from './core/limits.js';
import { validateActivityName, kindOf, isPaletteActivity } from './core/palette.js';

export const KEY = 'lockin.desktop.v1';
export const MODES = {
  timer: 'Timer',
  pomo: 'Pomodoro',
  stop: 'Stopwatch',
};
export const KINDS = {
  study: { label: 'Study', color: '#c6f24e' },
  sleep: { label: 'Sleep', color: '#8b7cff' },
  rest: { label: 'Rest', color: '#5ed0c4' },
  other: { label: 'Other', color: '#ffb454' },
};
export const SITE_PRESETS = [
  'youtube.com', 'instagram.com', 'x.com', 'reddit.com',
  'tiktok.com', 'facebook.com', 'netflix.com', 'twitch.tv',
];
export const APP_PRESETS = ['Discord', 'Steam', 'Spotify', 'Telegram'];

const listeners = new Set();
let db = load();

function uid(prefix = 'id') {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rnd}`;
}

function defaults() {
  return {
    v: 1,
    createdAt: Date.now(),
    profile: { name: '', exam: '', examDate: '' },
    settings: {
      goalMin: 120,
      sound: true,
      tactile: true,
      alarmTone: 'bell',
      notify: true,
      immersive: true,
      autoFullscreen: true,
      guardOn: true,
      blackout: false,
      blockApps: true,
      weekStart: 1,
      remindBefore: 5,
    },
    schedules: [],
    activities: [],
    tasks: [],
    sessions: [],
    sites: {},
    manualUntil: 0,
    apps: [],
    session: null,
    fired: {},
    ui: { lastMode: 'timer', lastMin: 25, lastPomoMin: 25, lastBreakMin: 5, lastRounds: 4 },
    flags: { onboarded: false },
  };
}

function mergeDefaults(raw) {
  const base = defaults();
  if (!raw || typeof raw !== 'object') return base;
  const profile = { ...base.profile, ...(raw.profile || {}) };
  const settings = { ...base.settings, ...(raw.settings || {}) };
  settings.goalMin = clamp(Number(settings.goalMin) || 120, 15, 720);
  if (!['bell', 'soft', 'pulse'].includes(settings.alarmTone)) settings.alarmTone = 'bell';
  const ui = { ...base.ui, ...(raw.ui || {}) };
  const flags = { ...base.flags, ...(raw.flags && typeof raw.flags === 'object' ? raw.flags : {}) };
  return {
    ...base,
    ...raw,
    profile,
    settings,
    ui,
    flags,
    schedules: Array.isArray(raw.schedules) ? raw.schedules.map((s) => normalizeSchedule(s)).filter(Boolean) : [],
    activities: Array.isArray(raw.activities)
      ? raw.activities
        .filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
        .map((a) => ({ id: a.id, name: a.name, kind: kindOf(a.kind) }))
      : [],
    tasks: Array.isArray(raw.tasks) ? raw.tasks.filter((t) => t && typeof t.text === 'string') : [],
    sessions: Array.isArray(raw.sessions) ? raw.sessions.filter((s) => s && Number(s.sec) > 0) : [],
    sites: raw.sites && typeof raw.sites === 'object' ? raw.sites : {},
    apps: Array.isArray(raw.apps) ? raw.apps.map(String) : [],
    manualUntil: Number(raw.manualUntil) || 0,
    fired: raw.fired && typeof raw.fired === 'object' ? raw.fired : {},
  };
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) return mergeDefaults(raw);
  } catch (_) {
    /* a corrupt local record starts clean instead of blocking boot */
  }
  const fresh = defaults();
  if (typeof location !== 'undefined' && /[?&]demo=1/.test(location.search)) {
    return demoState(fresh);
  }
  return fresh;
}

export function state() {
  return db;
}

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch (_) {
    /* private mode or full storage: the day still runs in memory */
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit() {
  for (const fn of [...listeners]) {
    try {
      fn(db);
    } catch (err) {
      console.error(err);
    }
  }
}

export function commit(mutator, { render = true } = {}) {
  const result = mutator(db);
  save();
  if (render) emit();
  return result;
}

export function replaceState(next) {
  db = mergeDefaults(next);
  save();
  emit();
}

export function resetState() {
  const fresh = defaults();
  if (db.profile.name) fresh.profile.name = '';
  db = fresh;
  save();
  emit();
}

export function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/* ---------- time + goal helpers ---------- */

export function keyOf(date = new Date()) {
  return dateKey(date);
}

export function parseDay(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysKey(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return keyOf(d);
}

export function daySeconds(key) {
  let total = 0;
  for (const s of db.sessions) {
    if (s.day === key) total += Number(s.sec) || 0;
  }
  if (db.session && db.session.phase === 'focus') {
    const d = keyOf(new Date(db.session.startedAt));
    if (d === key) total += liveSeconds(db.session);
  }
  return total;
}

export function liveSeconds(session, now = Date.now()) {
  if (!session || session.phase === 'break') return 0;
  const ref = session.pausedAt || now;
  if (session.plannedEnd && ref > session.plannedEnd && session.mode !== 'pomo') {
    return Math.max(0, Math.floor((session.plannedEnd - session.startedAt) / 1000));
  }
  return Math.max(0, Math.floor((ref - session.startedAt) / 1000));
}

export function remainingSeconds(session, now = Date.now()) {
  if (!session) return 0;
  if (session.phase === 'break') {
    return Math.max(0, Math.ceil(((session.breakEndsAt || now) - now) / 1000));
  }
  if (session.mode === 'stop') return 0;
  const ref = session.pausedAt || now;
  return Math.max(0, Math.ceil(((session.plannedEnd || now) - ref) / 1000));
}

export function todayMinutes() {
  return daySeconds(todayKey()) / 60;
}

export function goalMin() {
  return db.settings.goalMin || 120;
}

export function dayMet(key) {
  return daySeconds(key) >= goalMin() * 60;
}

export function streak() {
  let count = 0;
  let key = todayKey();
  if (!dayMet(key)) key = addDaysKey(key, -1);
  for (let i = 0; i < 400; i += 1) {
    if (!dayMet(key)) break;
    count += 1;
    key = addDaysKey(key, -1);
  }
  return count;
}

export function totalMinutes() {
  let sec = 0;
  for (const s of db.sessions) sec += Number(s.sec) || 0;
  return Math.round(sec / 60);
}

export function examDays() {
  if (!db.profile.examDate) return null;
  const d = daysUntil(db.profile.examDate);
  return Number.isFinite(d) ? d : null;
}

export function weekStartDate(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const offset = db.settings.weekStart === 1 ? (day === 0 ? -6 : 1 - day) : -day;
  d.setDate(d.getDate() + offset);
  return d;
}

/** Seven day keys, Monday-first by default. */
export function weekKeys(offsetWeeks = 0) {
  const start = weekStartDate();
  start.setDate(start.getDate() + offsetWeeks * 7);
  const out = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    out.push(keyOf(d));
  }
  return out;
}

/** The last `n` days ending today, oldest first — for the heatmap. */
export function recentDays(n = 84) {
  const out = [];
  const today = todayKey();
  for (let i = n - 1; i >= 0; i -= 1) out.push(addDaysKey(today, -i));
  return out;
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Still up';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 22) return 'Good evening';
  return 'Still going';
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m`;
}

export function fmtHM(totalMin) {
  const m = Math.max(0, Math.round(totalMin));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h && r) return `${h}h ${String(r).padStart(2, '0')}m`;
  if (h) return `${h}h`;
  return `${r}m`;
}

export function fmtDecimalHours(totalMin) {
  return (Math.max(0, totalMin) / 60).toFixed(1);
}

/* ---------- tasks ---------- */

export function addTask(text) {
  const clean = String(text || '').trim().slice(0, 140);
  if (!clean) return null;
  const task = { id: uid('task'), text: clean, done: false, createdAt: Date.now() };
  commit((s) => s.tasks.push(task));
  return task;
}

export function toggleTask(id) {
  commit((s) => {
    const t = s.tasks.find((x) => x.id === id);
    if (t) t.done = !t.done;
  });
}

export function removeTask(id) {
  commit((s) => {
    s.tasks = s.tasks.filter((t) => t.id !== id);
  });
}

export function clearDoneTasks() {
  commit((s) => {
    s.tasks = s.tasks.filter((t) => !t.done);
  });
}

/* ---------- activities (plan palette presets) ---------- */

export function activity(id) {
  return (db.activities || []).find((a) => a.id === id) || null;
}

/** Saved palette entries only (the five starters live in core/palette.js). */
export function activitiesList() {
  return (db.activities || []).filter(isPaletteActivity);
}

/** Returns the new id, or null when the name is empty, long or taken. */
export function addActivity({ name, kind = 'other' } = {}) {
  const check = validateActivityName(name, db.activities);
  if (!check.ok) return null;
  const id = uid('act');
  commit((s) => {
    if (!Array.isArray(s.activities)) s.activities = [];
    s.activities.push({ id, name: check.name, kind: kindOf(kind) });
  });
  return id;
}

/** Only act_ entries; painted blocks are never touched. */
export function removeActivity(id) {
  const entry = (db.activities || []).find((a) => a.id === id);
  if (!entry || !isPaletteActivity(entry)) return false;
  commit((s) => {
    s.activities = (s.activities || []).filter((a) => a.id !== id);
  });
  return true;
}

/** Put a removed preset back (undo from the activity sheet). */
export function setActivities(list) {
  commit((s) => {
    s.activities = Array.isArray(list)
      ? list.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
        .map((a) => ({ id: a.id, name: a.name, kind: kindOf(a.kind) }))
      : [];
  });
}

/* ---------- plan ---------- */

export function saveBlock(raw) {
  const clean = normalizeSchedule({ ...raw, id: raw.id || uid('sch') });
  if (!clean) return null;
  clean.id = raw.id || clean.id || uid('sch');
  clean.kind = KINDS[raw.kind] ? raw.kind : (clean.kind || 'study');
  clean.createdAt = raw.createdAt || Date.now();
  commit((s) => {
    const i = s.schedules.findIndex((x) => x.id === clean.id);
    if (i >= 0) s.schedules[i] = { ...s.schedules[i], ...clean };
    else s.schedules.push(clean);
  });
  return clean;
}

export function deleteBlock(id) {
  commit((s) => {
    s.schedules = s.schedules.filter((x) => x.id !== id);
  });
}

export function toggleBlock(id) {
  commit((s) => {
    const b = s.schedules.find((x) => x.id === id);
    if (b) b.enabled = b.enabled === false;
  });
}

/* ---------- blocking ---------- */

export function addSite(raw, { limitMin = 0 } = {}) {
  const host = normalizeHost(raw);
  if (!host || !host.includes('.') || host.includes(' ')) return null;
  commit((s) => {
    if (!s.sites[host]) s.sites[host] = { on: true, min: 0, until: 0, addedAt: Date.now() };
    s.sites[host].on = true;
    if (limitMin) s.sites[host].min = clamp(Number(limitMin) || 0, 0, 1440);
  });
  return host;
}

export function removeSite(host) {
  commit((s) => {
    delete s.sites[host];
  });
}

export function toggleSite(host) {
  commit((s) => {
    const e = s.sites[host];
    if (e) e.on = e.on === false;
  });
}

export function updateSite(host, patch) {
  commit((s) => {
    const e = s.sites[host];
    if (!e) return;
    Object.assign(e, patch);
    if ('min' in patch) e.min = clamp(Number(patch.min) || 0, 0, 1440);
  });
}

export function blockAllSites(min) {
  commit((s) => {
    s.manualUntil = Date.now() + Math.max(1, Number(min) || 25) * 60000;
  });
}

export function clearManualBlock() {
  commit((s) => {
    s.manualUntil = 0;
    for (const host of Object.keys(s.sites)) s.sites[host].until = 0;
  });
}

export function blockSite(host, min = 25) {
  commit((s) => {
    const e = s.sites[host];
    if (e) e.until = Date.now() + min * 60000;
  });
}

export function addApp(raw) {
  let name = String(raw || '').trim().replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
  if (!name) return null;
  const known = APP_PRESETS.find((p) => p.toLowerCase() === name.toLowerCase());
  if (known) name = known;
  commit((s) => {
    if (!s.apps.some((a) => a.toLowerCase() === name.toLowerCase())) s.apps.push(name);
  });
  return name;
}

export function removeApp(name) {
  commit((s) => {
    s.apps = s.apps.filter((a) => a !== name);
  });
}

export function setProfile(patch) {
  commit((s) => {
    Object.assign(s.profile, patch);
  });
}

export function setSettings(patch) {
  commit((s) => {
    Object.assign(s.settings, patch);
    if ('goalMin' in patch) s.settings.goalMin = clamp(Number(patch.goalMin) || 120, 15, 720);
  });
}

export function setUi(patch) {
  db.ui = { ...db.ui, ...patch };
  save();
}

/* ---------- focus sessions ---------- */

function recordSegment(s, sec, completed, now) {
  const seconds = Math.max(1, Math.floor(sec));
  const rec = {
    id: uid('ses'),
    startedAt: s.startedAt,
    endedAt: now,
    day: keyOf(new Date(s.startedAt)),
    sec: seconds,
    mode: s.mode,
    label: s.label || '',
    taskIds: [...(s.taskIds || [])],
    endedEarly: !completed,
  };
  db.sessions.push(rec);
  if (db.sessions.length > 800) db.sessions = db.sessions.slice(-800);
  return rec;
}

export function startSession({ mode = 'timer', min = 25, breakMin = 5, rounds = 4, label = '', taskIds = [] } = {}) {
  if (db.session) return null;
  const now = Date.now();
  const timedMode = mode !== 'stop';
  const focusMin = clamp(Number(min) || 25, 1, 240);
  const roundCount = mode === 'pomo' ? clamp(Number(rounds) || 4, 1, 10) : 1;
  const brk = clamp(Number(breakMin) || 5, 1, 60);
  const session = {
    id: uid('live'),
    mode,
    min: focusMin,
    breakMin: brk,
    rounds: roundCount,
    round: 1,
    phase: 'focus',
    startedAt: now,
    plannedEnd: timedMode ? now + focusMin * 60000 : 0,
    pausedAt: 0,
    breakEndsAt: 0,
    label: String(label || '').trim().slice(0, 80),
    taskIds: [...taskIds],
  };
  db.session = session;
  save();
  emit();
  return session;
}

export function pauseSession(now = Date.now()) {
  const s = db.session;
  if (!s || s.phase !== 'focus' || s.pausedAt) return;
  s.pausedAt = now;
  save();
  emit();
}

export function resumeSession(now = Date.now()) {
  const s = db.session;
  if (!s || !s.pausedAt) return;
  const shift = Math.max(0, now - s.pausedAt);
  s.startedAt += shift;
  if (s.plannedEnd) s.plannedEnd += shift;
  s.pausedAt = 0;
  save();
  emit();
}

export function endSession(now = Date.now()) {
  const s = db.session;
  if (!s) return null;
  let record = null;
  let discarded = false;
  if (s.phase === 'focus') {
    const sec = liveSeconds(s, now);
    if (sec < 20) discarded = true;
    else record = recordSegment(s, sec, false, s.pausedAt || now);
  }
  db.session = null;
  save();
  emit();
  return { discarded, record };
}

export function skipBreak(now = Date.now()) {
  const s = db.session;
  if (!s || s.phase !== 'break') return;
  s.round = Math.min(s.rounds, s.round + 1);
  s.phase = 'focus';
  s.startedAt = now;
  s.plannedEnd = s.mode === 'stop' ? 0 : now + s.min * 60000;
  s.pausedAt = 0;
  s.breakEndsAt = 0;
  save();
  emit();
}

/**
 * Wall-clock session transitions. Called once a second by the shell; never
 * needs a background interval to stay correct, because every deadline is
 * computed from timestamps.
 */
export function advanceSession(now = Date.now()) {
  const s = db.session;
  if (!s || s.pausedAt) return null;

  if (s.phase === 'break') {
    if (now < (s.breakEndsAt || 0)) return null;
    s.round = Math.min(s.rounds, s.round + 1);
    s.phase = 'focus';
    s.startedAt = now;
    s.plannedEnd = s.mode === 'stop' ? 0 : now + s.min * 60000;
    s.pausedAt = 0;
    s.breakEndsAt = 0;
    save();
    emit();
    return { type: 'focus-start', round: s.round };
  }

  if (s.mode === 'stop' || !s.plannedEnd || now < s.plannedEnd) return null;

  const planned = Math.max(1, Math.round((s.plannedEnd - s.startedAt) / 1000));
  const record = recordSegment(s, planned, true, s.plannedEnd);

  if (s.mode === 'pomo' && s.round < s.rounds) {
    s.phase = 'break';
    s.breakEndsAt = now + s.breakMin * 60000;
    s.pausedAt = 0;
    save();
    emit();
    return { type: 'break-start', round: s.round, record };
  }

  db.session = null;
  save();
  emit();
  return { type: 'ended', completed: true, record };
}

export function sessionLabel(s) {
  if (!s) return '';
  if (s.mode === 'pomo') return `Pomodoro · Round ${s.round} of ${s.rounds}`;
  return MODES[s.mode] || 'Focus';
}

export function activeTaskList() {
  const ids = db.session?.taskIds || [];
  return db.tasks.filter((t) => ids.includes(t.id));
}

/* ---------- import / export ---------- */

export function exportJSON() {
  return JSON.stringify(db, null, 2);
}

export function importJSON(text) {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sessions)) {
    throw new Error('Not a Lockin backup');
  }
  db = mergeDefaults(raw);
  save();
  emit();
}

/* ---------- demo state for visual QA only (?demo=1) ---------- */

function demoState(base) {
  const now = new Date();
  const demo = mergeDefaults(base);
  demo.flags.onboarded = true;
  demo.profile = {
    name: 'Aarav',
    exam: 'JEE Advanced',
    examDate: dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 132)),
  };
  demo.settings.goalMin = 240;
  demo.schedules = [
    { id: 'demo1', name: 'Deep work', start: '06:30', end: '08:30', days: [1, 2, 3, 4, 5, 6], kind: 'study', enabled: true, alarm: true, remind: 5 },
    { id: 'demo2', name: 'Lectures', start: '10:00', end: '12:30', days: [1, 3, 5], kind: 'study', enabled: true, alarm: false, remind: 0 },
    { id: 'demo3', name: 'Coaching', start: '16:00', end: '18:30', days: [1, 2, 3, 4, 5, 6], kind: 'other', enabled: true, alarm: true, remind: 10 },
    { id: 'demo4', name: 'Revision', start: '21:00', end: '22:15', days: [0, 1, 2, 3, 4, 5, 6], kind: 'study', enabled: true, alarm: false, remind: 0 },
    { id: 'demo5', name: 'Sleep', start: '23:00', end: '06:00', days: [0, 1, 2, 3, 4, 5, 6], kind: 'sleep', enabled: true, alarm: false, remind: 0 },
    { id: 'demo6', name: 'Lunch + reset', start: '12:30', end: '13:30', days: [0, 1, 2, 3, 4, 5, 6], kind: 'rest', enabled: true, alarm: false, remind: 0 },
  ].map((s) => normalizeSchedule(s));
  demo.tasks = [
    { id: 't1', text: 'Rotational motion — PYQs 2019–2024', done: true, createdAt: Date.now() - 9e6 },
    { id: 't2', text: 'Organic chemistry: reaction mechanisms', done: false, createdAt: Date.now() - 8e6 },
    { id: 't3', text: 'Revise thermodynamics formulas', done: false, createdAt: Date.now() - 7e6 },
    { id: 't4', text: 'Mock test — Physics section', done: false, createdAt: Date.now() - 6e6 },
  ];
  demo.sites = {
    'youtube.com': { on: true, min: 30, until: 0, addedAt: 1 },
    'instagram.com': { on: true, min: 15, until: 0, addedAt: 2 },
    'x.com': { on: true, min: 10, until: 0, addedAt: 3 },
    'reddit.com': { on: true, min: 0, until: 0, addedAt: 4 },
    'tiktok.com': { on: true, min: 0, until: 0, addedAt: 5 },
  };
  demo.apps = ['Discord', 'Steam'];
  demo.activities = [
    { id: 'act_demo1', name: 'Gym', kind: 'rest' },
    { id: 'act_demo2', name: 'Mock test', kind: 'study' },
  ];
  demo.ui = { ...demo.ui, lastMode: 'pomo', lastMin: 45, lastPomoMin: 50, lastBreakMin: 10, lastRounds: 4 };

  const sessions = [];
  for (let off = 83; off >= 0; off -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off);
    const wd = d.getDay();
    const wave = 0.5 + 0.5 * Math.sin(off * 0.31 + 1.2);
    const rest = wd === 0 ? 0.72 : 1;
    let target = Math.round((110 + wave * 175) * rest);
    if ((off * 7) % 11 === 3) target = Math.round(target * 0.35);
    if (off === 0) target = 168;
    let left = target;
    let idx = 0;
    while (left > 0) {
      const chunk = Math.min(left, 25 + ((off + idx * 17) % 4) * 10);
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 7 + (idx * 3) % 13, (idx * 17) % 55);
      sessions.push({
        id: `demo_${off}_${idx}`,
        startedAt: start.getTime(),
        endedAt: start.getTime() + chunk * 60000,
        day: dateKey(d),
        sec: chunk * 60,
        mode: idx % 3 === 0 ? 'pomo' : 'timer',
        label: idx % 3 === 0 ? 'Pomodoro' : 'Deep work',
        taskIds: [],
        endedEarly: false,
      });
      left -= chunk;
      idx += 1;
    }
  }
  demo.sessions = sessions;
  return demo;
}
