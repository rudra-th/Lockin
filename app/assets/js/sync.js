/* Lockin — cloud sync engine.
   Mirrors the store's synced slices to Firestore: pull (full on first sync,
   incremental after), merge with the pure core, push what changed. A shadow
   snapshot + cursor live in their own localStorage key so the engine knows
   what the cloud already has and nothing ever loops.

   Local-first, always: the store is the truth, sync never blocks the app,
   and every failure is quiet until You asks. */

import { Store } from './store.js';
import {
  COLLECTION_MODES, SCALAR_NAMES, SETTINGS_SLICES,
  diffCollection, diffScalar, mergePulled, mergePulledScalar, mergeSettings, dirtySlices,
  nextCursor, chunks, sliceOf,
} from '../../shared/core/sync.js';
import { loadFirebase } from './firebase.js';
import { publishSummary } from './summary.js';
import { startSpace, stopSpace } from './space.js';
import { pruneSessions } from '../../shared/core/session.js';

const META_KEY = 'lockin.sync.v1';
const DEBOUNCE_MS = 3000;
const MIN_GAP_MS = 30000;          // never auto-sync more than twice a minute
const POLL_MS = 5 * 60 * 1000;     // pick up remote edits while this device is quiet
const SLOW_SYNC_MS = 700;          // only flash "Syncing…" when a cycle is real work
const PAGE = 500; // Firestore query page and write-batch chunk

/* Array slices and how they merge; profile is a single doc, and `settings` is
   three single-doc slices (ui, focus, pair) so two devices editing different
   settings no longer overwrite each other. The names live in core/sync.js so
   a restore stamps the same list. */
const COLLECTIONS = Object.entries(COLLECTION_MODES).map(([name, mode]) => ({ name, mode }));

/* v1.14 removed the honesty log. Slips are not archived: the old cloud
   collection is burned once per account, then never mentioned again. */
const PURGE_KEY = 'lockin.purged.v1';

let mods = null;        // { auth, db, A, F } once the SDK is loaded
let user = null;        // the signed-in Firebase user
let uid = null;         // the account the shadow/cursor belong to
let shadow = null;      // what the cloud last looked like, per slice
let cursor = 0;         // newest updatedAt pulled — advances on pulls only
let started = false;
let busy = false;
let pending = false;    // a change arrived mid-cycle
let applying = false;   // the engine itself is writing the store
let restorePending = false; // a restore landed mid-cycle; pull again from zero
let timer = 0;
let pollTimer = 0;
let statusTimer = 0;
let status = 'idle';    // idle | syncing | offline | error
let lastSyncAt = 0;
let lastError = '';
let lastAutoAt = 0;     // last automatic cycle — keeps quick edits from stacking up

/* ---------- sync metadata (never inside the store) ---------- */

function loadMeta(ownerUid) {
  try {
    const raw = JSON.parse(localStorage.getItem(META_KEY) || 'null');
    if (raw && typeof raw === 'object' && raw.uid === ownerUid) return raw;
  } catch (_) { /* corrupt meta is just a fresh start */ }
  /* A different account gets a clean slate: cursors and shadows are per-uid. */
  return { uid: ownerUid, cursor: 0, shadow: null };
}

function saveMeta() {
  try {
    localStorage.setItem(META_KEY, JSON.stringify({ uid, cursor, shadow }));
  } catch (_) { /* a full storage must never break the app */ }
}

/* ---------- status ---------- */

function emitSync() {
  document.dispatchEvent(new CustomEvent('lockin:sync', {
    detail: { status, lastSyncAt, error: lastError },
  }));
}

function setStatus(next, err = '') {
  clearTimeout(statusTimer);
  /* A healthy cycle is usually a few hundred milliseconds. Showing the
     spinner for that makes the app look permanently busy, so only surface
     "syncing" when the work is actually slow. */
  if (next === 'syncing') {
    lastError = '';
    statusTimer = setTimeout(() => {
      status = 'syncing';
      emitSync();
    }, SLOW_SYNC_MS);
    return;
  }
  status = next;
  lastError = err;
  if (next === 'idle') lastSyncAt = Date.now();
  emitSync();
}

/** Current engine state for the account card. */
export function syncStatus() {
  return { status, lastSyncAt, error: lastError };
}

/* ---------- pull ---------- */

async function pullCollection(F, db, uid, name) {
  const col = F.collection(db, 'users', uid, name);
  if (cursor <= 0) {
    const snap = await F.getDocs(col);
    return snap.docs.map((d) => d.data());
  }
  const docs = [];
  let at = cursor;
  for (;;) {
    const q = F.query(
      col,
      F.where('updatedAt', '>', at),
      F.orderBy('updatedAt'),
      F.limit(PAGE),
    );
    const snap = await F.getDocs(q);
    const page = snap.docs.map((d) => d.data());
    docs.push(...page);
    if (page.length < PAGE) break;
    at = page[page.length - 1].updatedAt || at;
  }
  return docs;
}

/** Apply pulled docs to the store only when the merge actually changed something. */
function mergeRemote(pulled) {
  const s = Store.state;
  const next = {};
  let touched = 0;
  for (const { name, mode } of COLLECTIONS) {
    const docs = pulled[name] || [];
    if (!docs.length) continue;
    /* Anything the local store changed since the last push has no stamp yet,
       so a newer remote copy would otherwise overwrite it and the edit would
       be gone. mergePulled protects those ids; the push below sends them. */
    const out = mergePulled(s[name], docs, mode, shadow?.[name]);
    const changes = out.added + out.updated + out.deleted;
    if (!changes) continue;
    next[name] = out.arr;
    touched += changes;
  }
  for (const name of SCALAR_NAMES) {
    const doc = (pulled[name] || [])[0];
    if (!doc) continue;
    const merged = mergePulledScalar(s[name], doc, shadow?.[name]);
    if (merged === s[name]) continue;
    next[name] = merged;
    touched += 1;
  }

  /* Settings: the legacy one-document copy seeds a device only when the
     account has no slice documents yet; after that the slices are the record,
     so a stale one-doc copy cannot undo a newer edit. */
  const mergedSettings = mergeSettings(s.settings, {
    legacy: pulled.legacySettings,
    slices: pulled,
    shadow,
  });
  if (mergedSettings.touched) {
    next.settings = mergedSettings.settings;
    touched += 1;
  }

  if (!touched) return;
  /* Data just arrived on a device that never met the owner: skip the film. */
  if (!s.flags.onboarded) next.flags = { ...s.flags, onboarded: true };

  applying = true;
  try {
    Store.set((st) => Object.assign(st, next));
  } finally {
    applying = false;
  }
}

/** Remember pulled docs in the shadow so they are never pushed back. */
function absorbPulled(pulled) {
  shadow = shadow || {};
  for (const name of SCALAR_NAMES) {
    const doc = (pulled[name] || [])[0];
    if (doc) shadow[name] = { ...doc };
  }
  /* Kept so a device that has already synced cannot mistake the old document
     for new work; it is never written again. */
  if (pulled.legacySettings) shadow.settings = { ...pulled.legacySettings };
  for (const name of SETTINGS_SLICES) {
    const doc = (pulled[name] || [])[0];
    if (doc) shadow[name] = { ...doc };
  }
  for (const { name } of COLLECTIONS) {
    shadow[name] = shadow[name] || {};
    for (const doc of pulled[name] || []) shadow[name][doc.id] = { ...doc };
  }
}

/** Drop sessions past the retention window.
 *  Runs after absorbPulled on purpose: the shadow then knows the pulled old
 *  sessions, so buildWrites tombstones them instead of leaving them to return
 *  on the next pull. */
function pruneHistory() {
  const { keep, removed } = pruneSessions(Store.state.sessions || []);
  if (!removed.length) return;
  applying = true;
  try {
    Store.set((st) => { st.sessions = keep; });
  } finally {
    applying = false;
  }
}

/* ---------- push ---------- */

function buildWrites(uid, db, F) {
  const s = Store.state;
  const now = Date.now();
  const scalarNames = SCALAR_NAMES.filter((name) => diffScalar(s[name], shadow?.[name]));
  const sliceNames = dirtySlices(s.settings, shadow);
  const plans = [];
  for (const { name } of COLLECTIONS) {
    const { upserts, removedIds } = diffCollection(s[name] || [], shadow?.[name] || {});
    if (upserts.length || removedIds.length) plans.push({ name, upserts, removedIds });
  }
  const total = scalarNames.length + sliceNames.length
    + plans.reduce((n, p) => n + p.upserts.length + p.removedIds.length, 0);
  if (!total) return [];

  /* Stamp the local copies so a later pull compares fairly against the cloud. */
  applying = true;
  try {
    Store.set((st) => {
      for (const name of scalarNames) st[name].updatedAt = now;
      /* One stamp for the settings container: sliceOf hands it to every slice
         it ships, so ui, focus and pair cannot disagree about "now". */
      if (sliceNames.length) st.settings.updatedAt = now;
      for (const { name, upserts } of plans) {
        for (const e of upserts) {
          const target = (st[name] || []).find((x) => x.id === e.id);
          if (target) target.updatedAt = now;
        }
      }
    });
  } finally {
    applying = false;
  }

  const writes = [];
  for (const name of scalarNames) {
    writes.push({
      name, id: 'main', scalar: true,
      ref: F.doc(db, 'users', uid, name, 'main'),
      data: { ...s[name], updatedAt: now },
    });
  }
  for (const name of sliceNames) {
    writes.push({
      name, id: 'main', scalar: true,
      ref: F.doc(db, 'users', uid, name, 'main'),
      data: { ...sliceOf(s.settings, name), updatedAt: now },
    });
  }
  for (const { name, upserts, removedIds } of plans) {
    for (const e of upserts) {
      writes.push({
        name, id: e.id,
        ref: F.doc(db, 'users', uid, name, e.id),
        data: { ...e, updatedAt: now },
      });
    }
    for (const id of removedIds) {
      writes.push({
        name, id,
        ref: F.doc(db, 'users', uid, name, id),
        data: { id, deleted: true, updatedAt: now },
      });
    }
  }
  return writes;
}

/** Remember written docs in the shadow so they are never written twice. */
function absorbPushed(writes) {
  shadow = shadow || {};
  for (const w of writes) {
    /* A single-document slice is remembered flat, exactly as pull stores it;
       nesting it under its id made diffScalar disagree with itself and pushed
       profile/settings again on every cycle. */
    if (w.scalar) {
      shadow[w.name] = { ...w.data };
      continue;
    }
    shadow[w.name] = shadow[w.name] || {};
    shadow[w.name][w.id] = { ...w.data };
  }
}

/* ---------- one-time removal of retired slices ---------- */

function purgeDone(ownerUid) {
  try {
    const raw = JSON.parse(localStorage.getItem(PURGE_KEY) || '{}');
    return Boolean(raw && raw[ownerUid]?.slips);
  } catch (_) {
    return false;
  }
}

function markPurged(ownerUid) {
  try {
    const raw = JSON.parse(localStorage.getItem(PURGE_KEY) || '{}') || {};
    raw[ownerUid] = { ...(raw[ownerUid] || {}), slips: true };
    localStorage.setItem(PURGE_KEY, JSON.stringify(raw));
  } catch (_) { /* private mode: retry next cycle */ }
}

/** Delete `users/{uid}/slips` forever. Best-effort: a failure retries later. */
async function purgeSlips(F, db, ownerUid) {
  if (purgeDone(ownerUid)) return;
  try {
    const snap = await F.getDocs(F.collection(db, 'users', ownerUid, 'slips'));
    /* Batches of PAGE, not the first PAGE every time: the old slice stopped at
       PAGE for every iteration, so a large collection either looped forever or
       left most of it behind. */
    for (const page of chunks(snap.docs, PAGE)) {
      const batch = F.writeBatch(db);
      for (const doc of page) batch.delete(doc.ref);
      await batch.commit();
    }
    markPurged(ownerUid);
  } catch (_) { /* offline or denied: try again on the next sync */ }
}

/* ---------- the cycle ---------- */

export async function syncNow(reason = 'manual') {
  if (!started || !user) return;
  if (busy) { pending = true; return; }
  busy = true;
  const owner = user;
  setStatus('syncing');
  try {
    if (!mods) mods = await loadFirebase();
    if (!started || user?.uid !== owner.uid) return; // signed out mid-load
    const { db, F } = mods;
    const ownerId = owner.uid;

    await purgeSlips(F, db, ownerId);

    /* Pull first: the cloud wins nothing by surprise, the merge is fair. */
    const pulled = {};
    let maxAt = cursor;
    for (const { name } of COLLECTIONS) {
      const docs = await pullCollection(F, db, ownerId, name);
      pulled[name] = docs;
      maxAt = nextCursor(maxAt, docs);
    }
    for (const name of SCALAR_NAMES) {
      const docs = (await pullCollection(F, db, ownerId, name))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      pulled[name] = docs;
      maxAt = nextCursor(maxAt, docs);
    }
    for (const name of SETTINGS_SLICES) {
      const docs = (await pullCollection(F, db, ownerId, name))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      pulled[name] = docs;
      maxAt = nextCursor(maxAt, docs);
    }
    /* Settings used to be one document. Read it only on this device's first
       sync for the account — from then on the slices are the record, so a
       stale one-doc copy cannot keep resurrecting old settings. */
    if (!shadow) {
      const docs = (await pullCollection(F, db, ownerId, 'settings'))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      pulled.legacySettings = docs[0] || null;
      maxAt = nextCursor(maxAt, docs);
    }
    /* The account can change while a cycle is in flight. Merging the old
       account's rows — and then saving its cursor — into the new session would
       hand the new account someone else's data and skip its own. */
    if (!started || user?.uid !== owner.uid || uid !== ownerId) return;
    mergeRemote(pulled);
    absorbPulled(pulled);
    pruneHistory();
    cursor = maxAt; // pulled docs only — a push stamp must never hide remote work

    /* Ownership is a local fact, not a last-write-wins setting: whoever is
       signed in on this device owns its data, even if an older cloud copy
       carries a blank owner. The push below publishes the correction. */
    if (Store.state.settings?.ownerUid !== ownerId) {
      applying = true;
      try {
        Store.set((st) => { st.settings.ownerUid = ownerId; });
      } finally {
        applying = false;
      }
    }

    /* Then push whatever the pull left unknown to the shadow. */
    const writes = buildWrites(ownerId, db, F);
    for (let i = 0; i < writes.length; i += PAGE) {
      const batch = F.writeBatch(db);
      for (const w of writes.slice(i, i + PAGE)) batch.set(w.ref, w.data);
      await batch.commit();
    }
    absorbPushed(writes);
    /* Keep the phone-readable summary current for the browser extension.
       It is best-effort and never lets a summary write fail the sync. */
    await publishSummary({ db, F, uid: ownerId });

    if (uid === ownerId) saveMeta();
    setStatus('idle');
  } catch (err) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    setStatus(offline ? 'offline' : 'error',
      offline ? '' : String(err?.code || err?.message || 'sync failed'));
  } finally {
    busy = false;
    /* A restore landed mid-cycle: the cycle just saved a shadow and cursor
       for the state it was syncing, not the restored one. Drop both again so
       the follow-up pull starts clean — otherwise the restored rows the
       backup lacks would be tombstoned against the old shadow. */
    if (restorePending) {
      restorePending = false;
      cursor = 0;
      shadow = null;
      saveMeta();
      pending = true;
    }
    if (pending && started) {
      pending = false;
      /* A queued event is not always local dirt: a manual sync, a restore or a
         second device's edit asks for a pull, which schedulePush would drop
         because nothing local changed. Run the cycle again. */
      syncNow('pending');
    }
  }
}

/* ---------- triggers ---------- */

/** True when a synced slice differs from what the cloud already has. */
function localDirty() {
  const s = Store.state;
  if (SCALAR_NAMES.some((name) => diffScalar(s[name], shadow?.[name]))) return true;
  if (dirtySlices(s.settings, shadow).length) return true;
  return COLLECTIONS.some(({ name }) => {
    const d = diffCollection(s[name] || [], shadow?.[name] || {});
    return d.upserts.length > 0 || d.removedIds.length > 0;
  });
}

function schedulePush() {
  if (!started || applying) return;
  clearTimeout(timer);
  /* Edits queued close together ride one cycle; the app never sits in a
     permanent "Syncing…" state because quiet changes are skipped entirely. */
  const wait = Math.max(DEBOUNCE_MS, MIN_GAP_MS - (Date.now() - lastAutoAt));
  timer = setTimeout(() => {
    timer = 0;
    if (!started || busy || applying) return;
    if (!localDirty()) return;
    lastAutoAt = Date.now();
    syncNow('change');
  }, wait);
}

function onChange() {
  if (!started || applying) return;
  if (busy) { pending = true; return; }
  if (!localDirty()) return;
  schedulePush();
}

function onVisible() {
  if (!document.hidden) syncNow('visible');
}

function onOnline() {
  syncNow('online');
}

function onPoll() {
  if (!document.hidden) syncNow('poll');
}

/* ---------- lifecycle ---------- */

/** Own the store's sync for this user. Called by account.js on sign-in. */
export function startSync(fbUser) {
  if (started && uid === fbUser.uid) { user = fbUser; return; }
  if (started) stopSync(); // a different account takes over cleanly
  uid = fbUser.uid;
  user = fbUser;
  const meta = loadMeta(uid);
  cursor = meta.cursor || 0;
  shadow = meta.shadow || null;
  started = true;
  document.addEventListener('lockin:changed', onChange);
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('online', onOnline);
  clearInterval(pollTimer);
  pollTimer = setInterval(onPoll, POLL_MS);
  syncNow('start');
  /* The shared space runs beside the account mirror: the extension and the
     shell live there, this device's private archive stays here. */
  startSpace(fbUser);
}

/** Release the store. Local data is untouched; the cloud mirror just stops. */
export function stopSync() {
  if (!started && !user) return;
  started = false;
  user = null;
  stopSpace();
  clearTimeout(timer);
  clearInterval(pollTimer);
  clearTimeout(statusTimer);
  pollTimer = 0;
  pending = false;
  document.removeEventListener('lockin:changed', onChange);
  document.removeEventListener('visibilitychange', onVisible);
  removeEventListener('online', onOnline);
  saveMeta();
  status = 'idle';
  lastError = '';
  emitSync();
}

/** Wipe the engine's bookkeeping — used when the cloud copy is deleted. */
export function resetSyncMeta() {
  cursor = 0;
  shadow = null;
  saveMeta();
}

/* A restored backup invalidates the cursor and the shadow: the store is no
   longer the state the cloud last showed us. The restored rows carry a fresh
   stamp (store.js), so a full pull lets them win the merge and then publishes
   them, while absent rows are never tombstoned because the shadow that knew
   them is gone. */
document.addEventListener('lockin:restored', () => {
  cursor = 0;
  shadow = null;
  saveMeta();
  if (!started) return;
  if (busy) {
    restorePending = true;
    pending = true;
  } else {
    syncNow('restore');
  }
});
