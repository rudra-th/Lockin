/* Lockin — the live space.
 *
 * One document plus a day per document and a device per surface. The account
 * tree in `sync.js` is this device's private archive; the space is the shared
 * surface the browser extension and the Android shell read and write. Both
 * run at once for one release of dual-write, so nothing a downgrade needs is
 * lost while the ecosystem beds in.
 *
 *   spaces/{spaceId}              v, session, policy, settings{ui,focus}, profile, schedule
 *   spaces/{spaceId}/days/{key}   one day aggregate
 *   spaces/{spaceId}/devices/{id} kind, name, appVersion, lastSeen
 *   spaces/{spaceId}/private/pair the extension key's hash, never readable
 *
 * Realtime, not polling: `onSnapshot` is the pull path, and a local change is
 * published a moment later (`setDoc(..., {merge:true})` of only the slices
 * that changed). Every write that matters carries a server timestamp, and the
 * engine floors its next numeric stamp above every stamp it has seen, so a
 * phone with a wrong clock cannot make the next edit lose.
 *
 * Quiet on failure by design: the app works offline, and Settings is where a
 * broken space becomes visible. */

import { Store } from './store.js';
import { loadFirebase } from './firebase.js';
import { dateKey } from '../../shared/core/time.js';
import { normalizeDay, DAY_FIELDS, DAY_MAPS } from '../../shared/core/day.js';
import { mergeDays, mergePolicy, mergeSession } from '../../shared/core/merge.js';
import {
  migrateSpace, normalizePolicy, normalizeSpace, SPACE_VERSION,
} from '../../shared/core/space.js';
import {
  adoptFirst, adoptSpace, dayPayloads, diffSpace, docPayload, fromFirestore,
  maxUpdatedAt, stampSpace,
} from '../../shared/core/space-sync.js';
import { chunks } from '../../shared/core/sync.js';
import { ensureExtKey, sha256Hex } from './pairing.js';

const DEVICE_KEY = 'lockin.device.v1';
const DAY_WINDOW = 120;                 // days the space carries; the tree keeps the archive
const PUBLISH_DEBOUNCE = 1200;
const DEVICE_BEAT = 5 * 60 * 1000;
const RETRY_AFTER_DENIED = 10 * 60 * 1000;

const APP_VERSION = (document.querySelector('meta[name="app-version"]')?.content || '').trim();

let mods = null;
let db = null;
let F = null;
let ref = null;
let uid = '';
let spaceId = '';
let started = false;
let publishing = false;
let publishTimer = 0;
let publishWanted = false;
let applying = false;
let beatTimer = 0;
let deniedUntil = 0;
let lastHash = '';
let docRemote = null;     // last server document, numeric stamps
let dayRemote = {};       // last server days, by key
let shadow = null;        // what the cloud has: remote merged with days
let devices = [];
let status = 'idle';
let lastPublishAt = 0;
let livePolicy = null;    // last policy the cloud showed us; the app never edits it
let retryTimer = 0;
let inboxSeen = new Set();

function native() {
  return Boolean(globalThis.Capacitor?.isNativePlatform?.());
}

function deviceId() {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved && /^[a-z0-9]{8,32}$/.test(saved)) return saved;
  } catch (_) { /* private mode still gets a session id */ }
  const bytes = new Uint8Array(9);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  const id = [...bytes].map((b) => (b % 36).toString(36)).join('');
  try { localStorage.setItem(DEVICE_KEY, id); } catch (_) { /* a new id next launch */ }
  return id;
}

function deviceName() {
  if (native()) return 'Phone';
  const ua = navigator.userAgent || '';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\//.test(ua)) return 'Opera';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

function dayFloor(now = Date.now()) {
  return dateKey(new Date(now - DAY_WINDOW * 86400000));
}

function emit() {
  document.dispatchEvent(new CustomEvent('lockin:space', {
    detail: {
      status,
      spaceId,
      deviceId: spaceId ? deviceId() : '',
      devices: devices.slice(),
      lastPublishAt,
    },
  }));
}

/** What Settings shows without waiting for an event. */
export function spaceStatus() {
  return { status, spaceId, deviceId: spaceId ? deviceId() : '', devices: devices.slice(), lastPublishAt };
}

/* ---------- devices ---------- */

async function registerDevice() {
  if (!started || !db) return;
  try {
    await F.setDoc(F.doc(db, 'spaces', spaceId, 'devices', deviceId()), {
      kind: native() ? 'phone' : 'browser',
      name: deviceName(),
      appVersion: APP_VERSION,
      lastSeen: F.serverTimestamp(),
    }, { merge: true });
  } catch (_) { /* a missing device row is cosmetic */ }
}

function onDevices(snap) {
  devices = snap.docs
    .map((doc) => {
      const data = fromFirestore(doc.data());
      return {
        id: doc.id,
        kind: data.kind || 'browser',
        name: data.name || 'Device',
        appVersion: data.appVersion || '',
        lastSeen: Number(data.lastSeen) || 0,
      };
    })
    .sort((a, b) => b.lastSeen - a.lastSeen);
  emit();
}

/**
 * Remove a device from the list. Removing this device also stops publishing
 * here — otherwise the next heartbeat would recreate the row it just deleted.
 */
export async function revokeDevice(id) {
  if (!started || !db || !id) return false;
  try {
    await F.deleteDoc(F.doc(db, 'spaces', spaceId, 'devices', id));
  } catch (_) { /* the row may already be gone */ }
  if (id === deviceId()) stopSpace();
  return true;
}

/* ---------- the extension key ---------- */

async function publishExtToken() {
  if (!started || !db) return;
  const key = ensureExtKey();
  if (!key) return;
  const hash = await sha256Hex(key);
  if (!hash || hash === lastHash) return;
  try {
    await F.setDoc(F.doc(db, 'spaces', spaceId, 'private', 'pair'), {
      extTokenHash: hash,
      updatedAt: F.serverTimestamp(),
    }, { merge: true });
    lastHash = hash;
  } catch (_) { /* rules may not have been deployed yet; retried next publish */ }
}

/* ---------- publish ---------- */

function schedulePublish(wait = PUBLISH_DEBOUNCE) {
  if (!started) return;
  clearTimeout(publishTimer);
  publishTimer = setTimeout(() => {
    publishTimer = 0;
    publishNow('change');
  }, wait);
}

async function publishNow() {
  if (!started || !db) return;
  if (publishing || applying) { publishWanted = true; return; }
  if (Date.now() < deniedUntil) { status = 'denied'; emit(); return; }
  publishing = true;
  try {
    await publishExtToken();
    const now = Math.max(Date.now(), maxUpdatedAt(shadow) + 1);
    const local = migrateLocal(now);
    const dirty = diffSpace(local, shadow, {
      sinceKey: dayFloor(now),
      policy: livePolicy != null,
    });
    if (!dirty.any) {
      status = 'live';
      return;
    }
    const stamped = stampSpace(local, now, dirty, shadow);
    const stamp = () => F.serverTimestamp();
    await F.setDoc(ref, docPayload(stamped, dirty, { serverStamp: stamp }), { merge: true });

    const days = dayPayloads(stamped, dirty, { serverStamp: stamp });
    for (const page of chunks(days, 400)) {
      const batch = F.writeBatch(db);
      for (const row of page) {
        batch.set(F.doc(db, 'spaces', spaceId, 'days', row.key), row.data, { merge: true });
      }
      await batch.commit();
    }

    /* Optimistic shadow: the content is the cloud's now, the stamps resolve a
       moment later in the snapshot that follows. */
    shadow = stamped;
    lastPublishAt = now;
    status = 'live';
    deniedUntil = 0;
  } catch (err) {
    const code = String(err?.code || err?.message || '');
    status = code.includes('permission') ? 'denied' : (navigator.onLine === false ? 'offline' : 'error');
    if (status === 'denied') deniedUntil = Date.now() + RETRY_AFTER_DENIED;
  } finally {
    publishing = false;
    emit();
    if (publishWanted) {
      publishWanted = false;
      schedulePublish(400);
    }
  }
}

/**
 * The local store as a space. The app owns focus, days, profile and schedule;
 * it has no site-policy controls yet, so it carries the policy the cloud last
 * showed instead of inventing a blank one and wiping the browser's limits.
 */
function migrateLocal(now) {
  const local = migrateSpace(Store.state, now);
  if (livePolicy) local.policy = livePolicy;
  /* The app has no session controls of its own; carry the one the cloud
     showed us so a publish cannot erase a browser session with `null`. */
  if (!local.session && docRemote?.session) local.session = docRemote.session;
  return local;
}

/* ---------- pull ---------- */

function applyRemote() {
  if (!started) return;
  const base = docRemote || normalizeSpace(null);
  const remote = {
    ...base,
    days: { ...(base.days || {}), ...dayRemote },
  };
  livePolicy = remote.policy;
  const floor = Math.max(Date.now(), maxUpdatedAt(remote) + 1);
  const { patch } = adoptSpace({
    state: Store.state,
    remote,
    shadow,
    now: floor,
  });
  shadow = { ...remote, days: { ...remote.days } };
  if (Object.keys(patch).length) {
    applying = true;
    try {
      Store.set((state) => Object.assign(state, patch));
    } finally {
      applying = false;
    }
  }
  status = 'live';
  emit();
}

function onDoc(snap) {
  if (!started) return;
  if (!snap.exists()) {
    docRemote = null;
    applyRemote();
    return;
  }
  docRemote = normalizeSpace(fromFirestore(snap.data()));
  applyRemote();
}
function onDays(snap) {
  if (!started) return;
  const days = {};
  for (const doc of snap.docs) {
    const data = fromFirestore(doc.data());
    const key = /^\d{4}-\d{2}-\d{2}$/.test(String(data.day || '')) ? data.day : doc.id;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    days[key] = normalizeDay(data);
  }
  dayRemote = days;
  applyRemote();
}

/* ---------- the browser inbox ----------
 *
 * The extension has no Google session, so it cannot write the space. It
 * writes `inbox/{spaceId}/tokens/{sha256(extKey)}` and the owner forwards the
 * snapshot here: merge the policy and session, fold browser days into the
 * canonical day docs, register the browser as a device, then delete the inbox
 * document. The inbox is a mailbox, not a second source of truth.
 *
 * An ended browser session becomes an ordinary focus row in the store. The
 * app owns focus aggregation, so this is what makes a browser round count in
 * the same day as a phone round — without the extension ever writing
 * `focusMin`. Ids are stable, so a repeated snapshot cannot double-count.
 */

function sparseDay(day) {
  const clean = normalizeDay(day);
  const out = {};
  for (const field of DAY_FIELDS) {
    if (clean[field] > 0) out[field] = clean[field];
  }
  for (const map of DAY_MAPS) {
    if (Object.keys(clean[map]).length) out[map] = { ...clean[map] };
  }
  return out;
}

function appendBrowserSession(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.phase !== 'done' && session.phase !== 'aborted') return false;
  if (!session.id || !Number(session.endedAt)) return false;
  const secs = Math.max(0, Math.round(Number(
    session.secs ?? (Number(session.minutes) || 0) * 60,
  ) || 0));
  if (secs <= 0) return false;
  if ((Store.state.sessions || []).some((row) => row?.id === session.id)) return false;
  const start = Number(session.startedAt) || Number(session.endedAt);
  Store.set((state) => {
    if (!Array.isArray(state.sessions)) state.sessions = [];
    if (state.sessions.some((row) => row?.id === session.id)) return;
    state.sessions.push({
      id: session.id,
      day: dateKey(new Date(start)),
      start,
      end: Number(session.endedAt),
      kind: 'focus',
      completed: !session.discarded,
      secs,
      source: 'browser',
    });
  });
  return true;
}

async function forwardBrowser(data, now) {
  if (!started || !db) return;
  const stamp = () => F.serverTimestamp();
  const payload = { v: SPACE_VERSION, updatedAt: stamp() };
  const policy = data.policy ? normalizePolicy(data.policy) : null;
  if (policy) payload.policy = { ...policy, updatedAt: now };
  if (data.session && typeof data.session === 'object') {
    payload.session = { ...data.session, updatedAt: now };
  }
  await F.setDoc(ref, payload, { merge: true });

  for (const [key, day] of Object.entries(data.days && typeof data.days === 'object' ? data.days : {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const row = sparseDay(day);
    if (!Object.keys(row).length) continue;
    await F.setDoc(F.doc(db, 'spaces', spaceId, 'days', key), {
      ...row, day: key, updatedAt: stamp(),
    }, { merge: true });
  }

  const device = data.device;
  if (device?.id) {
    await F.setDoc(F.doc(db, 'spaces', spaceId, 'devices', String(device.id)), {
      kind: 'browser',
      name: String(device.name || 'Chrome').slice(0, 40),
      appVersion: String(device.appVersion || '').slice(0, 20),
      lastSeen: stamp(),
    }, { merge: true });
  }
}

async function absorbInbox(id, data, docRef) {
  const now = Math.max(Date.now(), maxUpdatedAt(shadow) + 1);
  const base = docRemote || normalizeSpace(null);
  const policy = data.policy ? mergePolicy(base.policy, data.policy) : base.policy;
  const session = data.session ? mergeSession(base.session, data.session) : base.session;
  const days = data.days && typeof data.days === 'object' ? data.days : {};

  docRemote = { ...base, policy, session };
  dayRemote = mergeDays(dayRemote, days);
  applyRemote();

  /* Forward the merged result, never the raw mailbox: a browser snapshot can
     be older than the phone's day, and `setDoc(merge)` would otherwise lower
     a canonical counter. Only keys the browser actually sent are rewritten. */
  const forwardedDays = {};
  for (const key of Object.keys(days)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key) && dayRemote[key]) forwardedDays[key] = dayRemote[key];
  }

  const appended = appendBrowserSession(data.session);
  await forwardBrowser({ ...data, policy, session, days: forwardedDays }, now);
  try { await F.deleteDoc(docRef); } catch (_) { /* the mailbox row is optional */ }
  livePolicy = policy;
  if (appended) schedulePublish(0);
  else schedulePublish(200);
}

function inboxKey(id, data) {
  /* The extension reuses one document per token and overwrites it. Identity
     is therefore the snapshot stamp, not the path: dedupe a replay, but never
     swallow the next publish. */
  return `${id}:${Number(data?.at) || 0}`;
}

function onInbox(snap) {
  if (!started) return;
  const pending = [];
  for (const change of snap.docChanges()) {
    if (change.type === 'removed') continue;
    const data = fromFirestore(change.doc.data());
    if (data.kind !== 'browser') continue;
    const key = inboxKey(change.doc.id, data);
    if (inboxSeen.has(key)) continue;
    inboxSeen.add(key);
    if (inboxSeen.size > 64) inboxSeen.delete(inboxSeen.values().next().value);
    pending.push({ id: change.doc.id, key, data, docRef: change.doc.ref });
  }
  if (!pending.length) return;
  (async () => {
    for (const item of pending) {
      try {
        await absorbInbox(item.id, item.data, item.docRef);
      } catch (_) {
        inboxSeen.delete(item.key);
      }
    }
  })();
}

/* ---------- lifecycle ---------- */

let unsubDoc = null;
let unsubDays = null;
let unsubDevices = null;
let unsubInbox = null;

/**
 * Try again after a failure that may heal itself. The account, not the tab,
 * is the unit that retries: a phone that booted offline joins as soon as the
 * network is back, without waiting for a reload.
 */
function retryLater(owner, wait = 30000) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = 0;
    if (!started || uid !== owner) return;
    started = false;
    uid = '';
    spaceId = '';
    startSpace({ uid: owner });
  }, wait);
}

/**
 * Join the signed-in account's space. Safe to call repeatedly: a second call
 * for the same account is a no-op, a different account tears the first down.
 */
export async function startSpace(fbUser) {
  const owner = String(fbUser?.uid || '');
  if (!owner) return;
  if (started && uid === owner) return;
  stopSpace();
  uid = owner;
  spaceId = owner;
  started = true;
  status = 'loading';
  emit();
  /* Registered before the SDK loads, so a boot with no network can still
     join the moment the connection returns. */
  addEventListener('online', onOnline);
  try {
    if (!mods) mods = await loadFirebase();
    if (!started || uid !== owner) return;
    ({ db, F } = mods);
    ref = F.doc(db, 'spaces', spaceId);

    const snap = await F.getDoc(ref);
    if (!started) return;
    if (snap.exists()) {
      docRemote = normalizeSpace(fromFirestore(snap.data()));
      /* First join: the account seeds the device. Grab the days first so a
         phone that has been measuring phone time still contributes them. */
      const daySnap = await F.getDocs(F.query(
        F.collection(db, 'spaces', spaceId, 'days'),
        F.where('day', '>=', dayFloor()),
      ));
      dayRemote = {};
      for (const doc of daySnap.docs) {
        const data = fromFirestore(doc.data());
        const key = /^\d{4}-\d{2}-\d{2}$/.test(String(data.day || '')) ? data.day : doc.id;
        if (/^\d{4}-\d{2}-\d{2}$/.test(key)) dayRemote[key] = normalizeDay(data);
      }
      shadow = { ...docRemote, days: { ...dayRemote } };
      const seeded = adoptFirst({
        state: Store.state,
        remote: shadow,
        now: Math.max(Date.now(), maxUpdatedAt(shadow) + 1),
      });
      if (Object.keys(seeded.patch).length) {
        applying = true;
        try { Store.set((state) => Object.assign(state, seeded.patch)); } finally { applying = false; }
      }
    } else {
      shadow = null;
    }

    unsubDoc = F.onSnapshot(ref, onDoc, () => { /* errors surface on publish */ });
    unsubDays = F.onSnapshot(
      F.query(
        F.collection(db, 'spaces', spaceId, 'days'),
        F.where('day', '>=', dayFloor()),
      ),
      onDays,
      () => { /* a missing days collection is a blank space */ },
    );
    unsubDevices = F.onSnapshot(
      F.collection(db, 'spaces', spaceId, 'devices'),
      onDevices,
      () => { /* devices are cosmetic */ },
    );
    unsubInbox = F.onSnapshot(
      F.collection(db, 'inbox', spaceId, 'tokens'),
      onInbox,
      () => { /* no mailbox yet is a normal first run */ },
    );

    document.addEventListener('lockin:changed', onLocalChange);
    document.addEventListener('lockin:restored', onRestore);

    await registerDevice();
    clearInterval(beatTimer);
    beatTimer = setInterval(registerDevice, DEVICE_BEAT);

    await publishNow('start');
  } catch (err) {
    const code = String(err?.code || err?.message || '');
    if (code.includes('permission')) {
      status = 'denied';
      deniedUntil = Date.now() + RETRY_AFTER_DENIED;
      retryLater(owner, RETRY_AFTER_DENIED);
    } else if (navigator.onLine === false) {
      status = 'offline';
    } else {
      status = 'error';
      retryLater(owner);
    }
    emit();
  }
}

/** Leave the space. Local data is untouched; publishing just stops. */
export function stopSpace() {
  started = false;
  clearTimeout(publishTimer);
  clearTimeout(retryTimer);
  clearInterval(beatTimer);
  publishTimer = 0;
  retryTimer = 0;
  beatTimer = 0;
  publishWanted = false;
  publishing = false;
  try { unsubDoc?.(); } catch (_) { /* already released */ }
  try { unsubDays?.(); } catch (_) { /* already released */ }
  try { unsubDevices?.(); } catch (_) { /* already released */ }
  try { unsubInbox?.(); } catch (_) { /* already released */ }
  unsubDoc = null;
  unsubDays = null;
  unsubDevices = null;
  unsubInbox = null;
  document.removeEventListener('lockin:changed', onLocalChange);
  document.removeEventListener('lockin:restored', onRestore);
  removeEventListener('online', onOnline);
  if (!started) {
    uid = '';
    spaceId = '';
    docRemote = null;
    dayRemote = {};
    shadow = null;
    devices = [];
    lastHash = '';
    lastPublishAt = 0;
    livePolicy = null;
    inboxSeen = new Set();
    status = 'idle';
    emit();
  }
}

function onLocalChange() {
  if (applying || !started) return;
  schedulePublish();
}

function onRestore() {
  /* A restore is an explicit "make this the state": nothing may claim to be
     already published, so everything (windowed) is written again. */
  shadow = null;
  schedulePublish(0);
}

function onOnline() {
  if (!started) return;
  deniedUntil = 0;
  if (!db) { retryLater(uid, 0); return; }
  schedulePublish(0);
}

/** Settings' "Sync now". */
export function syncSpaceNow() {
  return publishNow('manual');
}
