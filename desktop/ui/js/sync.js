/* Lockin desktop — cloud sync.
 *
 * Two layers, same as the phone:
 *   · the private archive (users/{uid}) holds the profile, the weekly plan,
 *     focus sessions in the phone's canonical row shape, and a desktop-only
 *     document for settings, tasks, sites and apps — a phone never reads it.
 *   · the live space (spaces/{uid}) is the shared surface: this desktop adds
 *     its own device row and its focus minutes to the per-day documents, the
 *     same numbers the phone and extension read. It never overwrites the
 *     space's plan, policy or session: those belong to the phone.
 *
 * Local-first: the store stays the truth, every failure is quiet, and a
 * signed-out app never touches the network. */

import { state, subscribe, replaceState } from './store.js';
import * as cloud from './cloud.js';
import { stableStringify } from './core/sync.js';
import { normalizeSchedule } from './core/schedule.js';
import { blankDay, growDay } from './core/day.js';
import { dateKey } from './core/time.js';

const META_KEY = 'lockin.desktop.sync.v1';
const DEVICE_KEY = 'lockin.desktop.device.v1';
const POLL_MS = 60 * 1000;
const DEBOUNCE_MS = 2500;
const HEARTBEAT_MS = 4 * 60 * 1000;
const DAYS_BACK = 120;
const PROFILE_FIELDS = ['name', 'exam', 'examDate'];
const DESKTOP_FIELDS = ['settings', 'tasks', 'sites', 'apps', 'manualUntil', 'ui', 'activities'];

let started = false;
let uid = '';
let meta = blankMeta();
let inflight = null;
let queued = false;
let pushTimer = null;
let pollTimer = null;
let unsubscribe = null;
let applying = false;
let listenersBound = false;
let devices = [];
let status = { syncing: false, error: '', lastSyncAt: 0, reason: '' };

function blankMeta() {
  return {
    v: 1, uid: '', initialized: false, lastSyncAt: 0, lastHeartbeat: 0,
    shadow: { profile: null, schedules: {}, sessions: {}, desktop: null },
    localAt: {},
  };
}

function loadMeta(owner) {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY) || 'null');
    if (raw && raw.v === 1 && raw.uid === owner) {
      const shadow = raw.shadow && typeof raw.shadow === 'object' ? raw.shadow : {};
      return {
        ...blankMeta(),
        ...raw,
        shadow: {
          profile: shadow.profile || null,
          schedules: shadow.schedules && typeof shadow.schedules === 'object' ? shadow.schedules : {},
          sessions: shadow.sessions && typeof shadow.sessions === 'object' ? shadow.sessions : {},
          desktop: shadow.desktop || null,
        },
        localAt: raw.localAt && typeof raw.localAt === 'object' ? raw.localAt : {},
      };
    }
  } catch (_) { /* corrupt metadata simply starts a fresh sync */ }
  return blankMeta();
}

function saveMeta() {
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch (_) { /* storage full */ }
}

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[a-z0-9_]{6,64}$/i.test(id)) {
      id = `desk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch (_) {
    return 'desk_local';
  }
}

function clean(value) {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

function eq(a, b) {
  return stableStringify(a ?? null) === stableStringify(b ?? null);
}

function contentOf(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const out = { ...doc };
  delete out.updatedAt;
  delete out.deleted;
  return out;
}

function withoutMeta(doc) {
  const out = clean(doc);
  delete out.updatedAt;
  delete out.deleted;
  return out;
}

function announce() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('lockin:desktop-sync'));
}

function setError(message) {
  status = { ...status, error: message || '' };
}

export function syncStatus() {
  return {
    signedIn: cloud.hasSession(),
    user: cloud.currentUser(),
    syncing: Boolean(status.syncing),
    error: status.error || '',
    lastSyncAt: Number(status.lastSyncAt) || 0,
    devices: devices.map((d) => ({ ...d })),
  };
}

/* ---------- canonical projections ---------- */

function canonicalSession(sess) {
  const startedAt = Number(sess.startedAt) || Number(sess.start) || 0;
  const endedAt = Number(sess.endedAt) || Number(sess.end) || startedAt;
  const secs = Number(sess.sec) || Number(sess.secs) || 0;
  return clean({
    id: String(sess.id || ''),
    day: sess.day || dateKey(new Date(startedAt)),
    start: startedAt,
    end: endedAt,
    kind: 'focus',
    secs: Math.max(0, Math.round(secs)),
    completed: sess.endedEarly === undefined ? (sess.completed !== false) : !sess.endedEarly,
    updatedAt: Number(sess.updatedAt) || endedAt || startedAt || Date.now(),
  });
}

function sessionFromRemote(doc) {
  const row = canonicalSession(doc);
  return {
    id: row.id,
    startedAt: row.start,
    endedAt: row.end,
    day: row.day,
    sec: row.secs,
    mode: 'timer',
    label: 'Focus',
    taskIds: [],
    endedEarly: row.completed === false,
    updatedAt: row.updatedAt,
  };
}

function profileFields(p) {
  const out = {};
  for (const key of PROFILE_FIELDS) out[key] = String(p?.[key] || '');
  return out;
}

function desktopSlice(st) {
  const out = {};
  for (const key of DESKTOP_FIELDS) out[key] = st?.[key];
  return out;
}

function project(st, m) {
  const createdAt = Number(st.createdAt) || Date.now();
  const sh = m.shadow;
  const profile = {
    ...profileFields(st.profile),
    updatedAt: Number(m.localAt.profile) || Number(sh.profile?.updatedAt) || createdAt,
  };
  const schedules = {};
  for (const raw of st.schedules || []) {
    if (!raw || !raw.id) continue;
    const norm = normalizeSchedule(raw) || raw;
    const sid = `schedule/${raw.id}`;
    schedules[raw.id] = clean({
      ...norm,
      id: raw.id,
      updatedAt: Number(m.localAt[sid]) || Number(sh.schedules[raw.id]?.updatedAt) || createdAt,
    });
  }
  const sessions = {};
  for (const raw of st.sessions || []) {
    if (!raw || !raw.id || !(Number(raw.sec) > 0)) continue;
    const doc = canonicalSession({
      ...raw,
      updatedAt: Number(sh.sessions[raw.id]?.updatedAt) || raw.updatedAt || raw.endedAt || raw.startedAt || createdAt,
    });
    if (doc.secs > 0) sessions[raw.id] = doc;
  }
  const desktop = clean({
    ...desktopSlice(st),
    updatedAt: Number(m.localAt.desktop) || Number(sh.desktop?.updatedAt) || createdAt,
  });
  return { profile, schedules, sessions, desktop };
}

/** Record when local things changed, so a later conflict can pick a side. */
function noteLocalChanges() {
  if (!meta.initialized) return;
  const st = state();
  const local = project(st, meta);
  const sh = meta.shadow;
  const now = Date.now();
  let dirty = false;
  if (!eq(profileFields(local.profile), profileFields(sh.profile))) {
    if (!meta.localAt.profile) { meta.localAt.profile = now; dirty = true; }
  } else if (meta.localAt.profile) {
    delete meta.localAt.profile; dirty = true;
  }
  for (const id of Object.keys(local.schedules)) {
    const sid = `schedule/${id}`;
    if (!eq(contentOf(local.schedules[id]), contentOf(sh.schedules[id]))) {
      if (!meta.localAt[sid]) { meta.localAt[sid] = now; dirty = true; }
    } else if (meta.localAt[sid]) {
      delete meta.localAt[sid]; dirty = true;
    }
  }
  for (const id of Object.keys(sh.schedules)) {
    if (local.schedules[id] || sh.schedules[id]?.deleted) continue;
    const sid = `schedule/${id}`;
    if (!meta.localAt[sid]) { meta.localAt[sid] = now; dirty = true; }
  }
  if (!eq(contentOf(local.desktop), contentOf(sh.desktop))) {
    if (!meta.localAt.desktop) { meta.localAt.desktop = now; dirty = true; }
  } else if (meta.localAt.desktop) {
    delete meta.localAt.desktop; dirty = true;
  }
  if (dirty) saveMeta();
}

/* ---------- first sync: adopt what the cloud already has ---------- */

async function initialPull() {
  const [remoteProfile, remoteSchedules, remoteSessions, remoteDesktop] = await Promise.all([
    cloud.getDoc(`users/${uid}/profile/main`),
    cloud.listDocs(`users/${uid}/schedules`),
    cloud.listDocs(`users/${uid}/sessions`),
    cloud.getDoc(`users/${uid}/desktop/main`),
  ]);
  const next = clean(state());
  const sh = { profile: null, schedules: {}, sessions: {}, desktop: null };
  const now = Date.now();

  if (remoteProfile && !remoteProfile.deleted) {
    const fields = profileFields(remoteProfile);
    if (PROFILE_FIELDS.some((k) => fields[k])) next.profile = { ...(next.profile || {}), ...fields };
    sh.profile = { ...remoteProfile, ...fields, updatedAt: Number(remoteProfile.updatedAt) || now };
  }

  const localSched = {};
  for (const raw of next.schedules || []) if (raw?.id) localSched[raw.id] = raw;
  const mergedSched = {};
  for (const doc of remoteSchedules) {
    if (!doc?.id) continue;
    if (doc.deleted) {
      sh.schedules[doc.id] = clean(doc);
      delete localSched[doc.id];
      continue;
    }
    const cleanDoc = clean({ ...(normalizeSchedule(doc) || doc), ...doc, updatedAt: Number(doc.updatedAt) || now });
    sh.schedules[doc.id] = cleanDoc;
    mergedSched[doc.id] = clean(withoutMeta(cleanDoc));
  }
  for (const [id, raw] of Object.entries(localSched)) {
    if (mergedSched[id]) continue;
    mergedSched[id] = raw;
    meta.localAt[`schedule/${id}`] = Number(raw.createdAt) || now;
  }
  next.schedules = Object.values(mergedSched);

  const localSess = {};
  for (const raw of next.sessions || []) if (raw?.id && Number(raw.sec) > 0) localSess[raw.id] = raw;
  for (const doc of remoteSessions) {
    if (!doc?.id || doc.deleted) continue;
    if (doc.kind && doc.kind !== 'focus') continue;
    const row = canonicalSession(doc);
    if (row.secs <= 0) continue;
    sh.sessions[doc.id] = row;
    if (!localSess[doc.id]) localSess[doc.id] = sessionFromRemote(row);
  }
  next.sessions = Object.values(localSess).sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0)).slice(-800);

  if (remoteDesktop) {
    const slice = desktopSlice(remoteDesktop);
    for (const key of DESKTOP_FIELDS) if (slice[key] !== undefined) next[key] = slice[key];
    sh.desktop = clean({ ...slice, updatedAt: Number(remoteDesktop.updatedAt) || now });
  }

  meta.shadow = sh;
  meta.initialized = true;
  saveMeta();
  applying = true;
  try {
    replaceState(next);
  } finally {
    applying = false;
  }
}

/* ---------- merge + push ---------- */

function localDirtyFor(local, sh, key) {
  if (key === 'profile') return !eq(profileFields(local.profile), profileFields(sh.profile));
  if (key === 'desktop') return !eq(contentOf(local.desktop), contentOf(sh.desktop));
  return false;
}

async function pullAndPush() {
  const [remoteProfile, remoteSchedules, remoteSessions, remoteDesktop] = await Promise.all([
    cloud.getDoc(`users/${uid}/profile/main`),
    cloud.listDocs(`users/${uid}/schedules`),
    cloud.listDocs(`users/${uid}/sessions`),
    cloud.getDoc(`users/${uid}/desktop/main`),
  ]);
  const sh = meta.shadow;
  const now = Date.now();
  const next = clean(state());
  let changed = false;

  /* profile — last write wins, preserving fields only the phone knows */
  if (remoteProfile && !remoteProfile.deleted) {
    const remoteChanged = !eq(remoteProfile, sh.profile);
    const localDirty = localDirtyFor(project(state(), meta), sh, 'profile');
    const localStamp = Number(meta.localAt.profile) || Number(project(state(), meta).profile.updatedAt);
    if (remoteChanged) {
      if (!localDirty || Number(remoteProfile.updatedAt) >= localStamp) {
        const fields = profileFields(remoteProfile);
        if (!eq(profileFields(next.profile), fields)) {
          next.profile = { ...(next.profile || {}), ...fields };
          changed = true;
        }
        sh.profile = clean(remoteProfile);
        delete meta.localAt.profile;
      }
    }
  }

  /* schedules — per-row last write wins, tombstones respected */
  const localSched = {};
  for (const raw of next.schedules || []) if (raw?.id) localSched[raw.id] = raw;
  const localProjSched = project(state(), meta).schedules;
  for (const doc of remoteSchedules) {
    if (!doc?.id) continue;
    if (doc.deleted) {
      if (!sh.schedules[doc.id] || !sh.schedules[doc.id].deleted) {
        if (localSched[doc.id]) { delete localSched[doc.id]; changed = true; }
        sh.schedules[doc.id] = clean(doc);
        delete meta.localAt[`schedule/${doc.id}`];
      }
      continue;
    }
    if (eq(doc, sh.schedules[doc.id])) continue;
    const sid = `schedule/${doc.id}`;
    const localDirty = Boolean(meta.localAt[sid]) && !eq(contentOf(localProjSched[doc.id]), contentOf(sh.schedules[doc.id]));
    const localStamp = Number(meta.localAt[sid]) || 0;
    if (localDirty && localStamp > (Number(doc.updatedAt) || 0)) continue;
    const fields = withoutMeta(doc);
    const here = localSched[doc.id];
    if (!here || !eq(contentOf(here), contentOf(fields))) {
      localSched[doc.id] = clean({ ...(normalizeSchedule(fields) || fields), id: doc.id });
      changed = true;
    }
    sh.schedules[doc.id] = clean(doc);
    delete meta.localAt[sid];
  }
  for (const id of Object.keys(sh.schedules)) {
    if (remoteSchedules.some((d) => d?.id === id)) continue;
    if (sh.schedules[id]?.deleted) continue;
    // Missing remotely: a deletion unless this desktop edited it more recently.
    const sid = `schedule/${id}`;
    const localDirty = Boolean(meta.localAt[sid]);
    if (localDirty && localSched[id]) continue;
    if (localSched[id]) { delete localSched[id]; changed = true; }
    delete sh.schedules[id];
    delete meta.localAt[sid];
  }
  if (changed) next.schedules = Object.values(localSched);

  /* sessions — append only; remote rows never disappear */
  const localSess = {};
  for (const raw of next.sessions || []) if (raw?.id && Number(raw.sec) > 0) localSess[raw.id] = raw;
  let sessionsChanged = false;
  for (const doc of remoteSessions) {
    if (!doc?.id || doc.deleted) continue;
    if (doc.kind && doc.kind !== 'focus') continue;
    const row = canonicalSession(doc);
    if (row.secs <= 0) continue;
    if (!localSess[doc.id]) {
      localSess[doc.id] = sessionFromRemote(row);
      sessionsChanged = true;
    }
    if (!sh.sessions[doc.id]) sh.sessions[doc.id] = row;
  }
  if (sessionsChanged) {
    next.sessions = Object.values(localSess).sort((a, b) => (Number(a.startedAt) || 0) - (Number(b.startedAt) || 0)).slice(-800);
    changed = true;
  }

  /* desktop-only slice */
  if (remoteDesktop) {
    const remoteChanged = !eq(remoteDesktop, sh.desktop);
    const localDirty = localDirtyFor(project(state(), meta), sh, 'desktop');
    const localStamp = Number(meta.localAt.desktop) || Number(project(state(), meta).desktop.updatedAt);
    if (remoteChanged && (!localDirty || Number(remoteDesktop.updatedAt) >= localStamp)) {
      const slice = desktopSlice(remoteDesktop);
      for (const key of DESKTOP_FIELDS) {
        if (slice[key] !== undefined && !eq(next[key], slice[key])) { next[key] = slice[key]; changed = true; }
      }
      sh.desktop = clean({ ...desktopSlice(remoteDesktop), updatedAt: Number(remoteDesktop.updatedAt) || now });
      delete meta.localAt.desktop;
    }
  }

  if (changed) {
    applying = true;
    try { replaceState(next); } finally { applying = false; }
  }

  /* push whatever the cloud does not have yet (or has older) */
  const local = project(state(), meta);
  const updates = [];
  const deletes = [];
  const accepted = { profile: null, schedules: [], sessions: [], desktop: null, clearedSchedules: [] };

  if (localDirtyFor(local, sh, 'profile')) {
    const fields = profileFields(local.profile);
    const hasAny = PROFILE_FIELDS.some((k) => fields[k]);
    if (hasAny || sh.profile) {
      const base = remoteProfile && !remoteProfile.deleted ? remoteProfile : {};
      const extras = { ...base };
      for (const k of [...PROFILE_FIELDS, 'updatedAt', 'deleted']) delete extras[k];
      const doc = clean({ ...extras, ...fields, updatedAt: Number(meta.localAt.profile) || local.profile.updatedAt || now });
      updates.push({ path: `users/${uid}/profile/main`, data: doc });
      accepted.profile = doc;
    }
  }
  for (const [id, doc] of Object.entries(local.schedules)) {
    if (eq(contentOf(doc), contentOf(sh.schedules[id]))) continue;
    const payload = clean({ ...doc, updatedAt: Number(meta.localAt[`schedule/${id}`]) || doc.updatedAt || now });
    updates.push({ path: `users/${uid}/schedules/${id}`, data: payload });
    accepted.schedules.push([id, payload]);
  }
  for (const [id, doc] of Object.entries(sh.schedules)) {
    if (doc?.deleted || local.schedules[id]) continue;
    // Tombstone, matching the phone's archive: a hard delete would make the
    // phone think the document is missing and push its copy back.
    const payload = clean({ id, deleted: true, updatedAt: Number(meta.localAt[`schedule/${id}`]) || now });
    updates.push({ path: `users/${uid}/schedules/${id}`, data: payload });
    accepted.schedules.push([id, payload]);
  }
  for (const [id, doc] of Object.entries(local.sessions)) {
    if (sh.sessions[id]) continue;
    const payload = clean({ ...doc });
    updates.push({ path: `users/${uid}/sessions/${id}`, data: payload });
    accepted.sessions.push([id, payload]);
  }
  if (localDirtyFor(local, sh, 'desktop') && (sh.desktop || eq(contentOf(local.desktop), contentOf(sh.desktop)) === false)) {
    const doc = clean({ ...desktopSlice(local.desktop), updatedAt: Number(meta.localAt.desktop) || local.desktop.updatedAt || now });
    updates.push({ path: `users/${uid}/desktop/main`, data: doc });
    accepted.desktop = doc;
  }

  if (updates.length || deletes.length) {
    await cloud.commit({ updates, deletes });
    if (accepted.profile) { sh.profile = accepted.profile; delete meta.localAt.profile; }
    for (const [id, doc] of accepted.schedules) { sh.schedules[id] = doc; delete meta.localAt[`schedule/${id}`]; }
    for (const id of accepted.clearedSchedules) { delete sh.schedules[id]; delete meta.localAt[`schedule/${id}`]; }
    for (const [id, doc] of accepted.sessions) sh.sessions[id] = doc;
    if (accepted.desktop) { sh.desktop = accepted.desktop; delete meta.localAt.desktop; }
  }
  saveMeta();
}

/* ---------- live space: devices + focus days ---------- */

function focusDays(st, now) {
  const cutoff = dateKey(new Date(now - DAYS_BACK * 86400000));
  const buckets = new Map();
  for (const sess of st.sessions || []) {
    if (!sess || !(Number(sess.sec) > 0)) continue;
    const key = sess.day || dateKey(new Date(Number(sess.startedAt) || now));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < cutoff || key > dateKey(new Date(now + 86400000))) continue;
    const bucket = buckets.get(key) || { secs: 0, count: 0 };
    bucket.secs += Number(sess.sec) || 0;
    bucket.count += 1;
    buckets.set(key, bucket);
  }
  const out = {};
  for (const [key, bucket] of buckets) {
    const day = blankDay(now);
    day.focusMin = Math.round(bucket.secs / 60);
    day.sessions = bucket.count;
    if (day.focusMin > 0 || day.sessions > 0) out[key] = day;
  }
  return out;
}

async function syncSpace() {
  const now = Date.now();
  const id = deviceId();
  if (now - (Number(meta.lastHeartbeat) || 0) > HEARTBEAT_MS) {
    await cloud.setDoc(`spaces/${uid}/devices/${id}`, {
      kind: 'desktop',
      name: 'Desktop',
      appVersion: '4.0.0',
      lastSeen: now,
    });
    meta.lastHeartbeat = now;
    saveMeta();
  }
  const [remoteDevices, remoteDays] = await Promise.all([
    cloud.listDocs(`spaces/${uid}/devices`),
    cloud.listDocs(`spaces/${uid}/days`),
  ]);
  devices = remoteDevices
    .filter((d) => d && d.id && d.lastSeen)
    .map((d) => ({
      id: d.id,
      kind: String(d.kind || 'device'),
      name: String(d.name || d.kind || 'Device'),
      appVersion: String(d.appVersion || ''),
      lastSeen: Number(d.lastSeen) || 0,
    }))
    .sort((a, b) => b.lastSeen - a.lastSeen);

  const remoteMap = new Map(remoteDays.filter((d) => d?.id).map((d) => [d.id, d]));
  const localDays = focusDays(state(), now);
  const updates = [];
  for (const [key, mine] of Object.entries(localDays)) {
    const remote = remoteMap.get(key);
    const base = remote ? { ...remote } : blankDay(now);
    delete base.id;
    const merged = growDay(base, mine);
    if (remote && merged.focusMin <= (Number(remote.focusMin) || 0) && merged.sessions <= (Number(remote.sessions) || 0)) continue;
    merged.updatedAt = Math.max(Number(merged.updatedAt) || 0, now);
    updates.push({ path: `spaces/${uid}/days/${key}`, data: merged });
  }
  if (updates.length) await cloud.commit({ updates });
}

/* ---------- engine ---------- */

async function doSync(reason) {
  if (!cloud.hasSession()) return;
  if (!meta.initialized) await initialPull();
  await pullAndPush();
  await syncSpace();
  meta.lastSyncAt = Date.now();
  saveMeta();
  status = { syncing: false, error: '', lastSyncAt: meta.lastSyncAt, reason };
}

export async function syncNow(reason = 'manual') {
  if (!cloud.hasSession()) {
    status = { ...status, syncing: false, error: '' };
    announce();
    return syncStatus();
  }
  if (inflight) {
    queued = true;
    return inflight;
  }
  status = { ...status, syncing: true, error: '' };
  announce();
  inflight = (async () => {
    try {
      await doSync(reason);
    } catch (err) {
      const message = String(err?.message || err || 'Sync failed');
      setError(message);
      status.syncing = false;
      if (/session expired|sign in again/i.test(message)) cloud.signOut();
      if (reason === 'manual') console.warn('[sync]', message);
    } finally {
      status.syncing = false;
      announce();
    }
    return syncStatus();
  })().finally(() => {
    inflight = null;
    if (queued) {
      queued = false;
      if (started && cloud.hasSession()) schedulePush(1200);
    }
  });
  return inflight;
}

function schedulePush(delay = DEBOUNCE_MS) {
  if (!started) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    if (started && cloud.hasSession()) syncNow('change');
  }, delay);
}

function bindAccount() {
  if (listenersBound) return;
  listenersBound = true;
  window.addEventListener('lockin:desktop-account', () => {
    if (cloud.hasSession() && !started) startSync();
    else if (!cloud.hasSession() && started) stopSync();
  });
  window.addEventListener('online', () => { if (started && cloud.hasSession()) syncNow('online'); });
}

export function startSync(reason = 'start') {
  const user = cloud.currentUser();
  if (!user?.uid) return;
  bindAccount();
  if (started && uid === user.uid) return;
  if (started) stopSync();
  uid = user.uid;
  meta = loadMeta(uid);
  started = true;
  status = { syncing: false, error: '', lastSyncAt: Number(meta.lastSyncAt) || 0, reason };
  unsubscribe = subscribe(() => {
    if (applying || !started) return;
    noteLocalChanges();
    schedulePush();
  });
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (started && cloud.hasSession() && document.visibilityState !== 'hidden') syncNow('poll');
  }, POLL_MS);
  syncNow(reason);
}

export function stopSync() {
  started = false;
  clearInterval(pollTimer);
  clearTimeout(pushTimer);
  pollTimer = null;
  pushTimer = null;
  if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  uid = '';
  devices = [];
  status = { syncing: false, error: '', lastSyncAt: 0, reason: '' };
  announce();
}

/** Restore the account and start syncing if the machine remembers a session. */
export function initSync() {
  bindAccount();
  if (cloud.hasSession()) startSync('restore');
}

/* exported for tests / diagnostics */
export const _internals = { canonicalSession, sessionFromRemote, focusDays, project };
