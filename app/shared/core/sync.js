/* Lockin — pure sync math.
   Diffing, last-write-wins merging, tombstones and pull cursors for cloud
   sync. No DOM, no storage, no network: the engine in assets/js/sync.js
   drives it, and the self-check suite runs it under Node. */

/** JSON with sorted keys, so two copies of the same data always compare equal. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** A copy of an entity without sync bookkeeping (updatedAt). */
function strip(entity) {
  if (!entity || typeof entity !== 'object') return entity;
  const rest = { ...entity };
  delete rest.updatedAt;
  return rest;
}

function sameContent(a, b) {
  return stableStringify(strip(a)) === stableStringify(strip(b));
}

/**
 * Diff one collection against its shadow map (id → last-known entity or
 * `{id, deleted:true}` tombstone). Entities whose content changed, or that
 * the shadow has never seen, come back as upserts; ids the shadow holds but
 * the store no longer does come back as removals. `updatedAt` never counts
 * as a change by itself.
 */
export function diffCollection(current, shadow) {
  const upserts = [];
  const present = new Set();
  for (const e of current || []) {
    if (!e || !e.id) continue;
    present.add(e.id);
    const known = shadow[e.id];
    if (!known || known.deleted || !sameContent(e, known)) upserts.push(e);
  }
  const removedIds = Object.keys(shadow || {})
    .filter((id) => !shadow[id].deleted && !present.has(id));
  return { upserts, removedIds };
}

/** True when a scalar slice (profile, settings) changed since the shadow. */
export function diffScalar(current, shadow) {
  return stableStringify(strip(current ?? null)) !== stableStringify(strip(shadow ?? null));
}

/**
 * Ids the local store has changed since its last successful push: the
 * complement of "what the cloud last showed us". A missing shadow means this
 * device has never pushed, so nothing is pending and the cloud may seed it.
 */
export function pendingIds(current, shadow) {
  if (!shadow) return new Set();
  return new Set(diffCollection(current, shadow).upserts.map((e) => e.id));
}

/**
 * Merge remote docs into a local array.
 * 'append' (sessions): union by id — history is immutable, a local
 * copy is never overwritten.
 * 'lww' (tasks, schedules): the newest updatedAt wins; a tie with differing
 * content goes to the remote copy. A tombstone (`deleted: true`) removes the
 * local copy unless the local copy was edited after the tombstone.
 *
 * `protect` is a set of ids the local store has changed since its last
 * successful push. They are left exactly as they are — including against a
 * newer remote edit or a tombstone — because the local copy has no stamp
 * yet, and overwriting it would lose the edit for good.
 */
export function mergeDocs(localArr, remoteDocs, mode, { protect } = {}) {
  const arr = (localArr || []).slice();
  const byId = new Map(arr.map((e) => [e.id, e]));
  let added = 0;
  let updated = 0;
  let deleted = 0;
  for (const doc of remoteDocs || []) {
    if (!doc || !doc.id) continue;
    if (protect && protect.has(doc.id)) continue;
    const local = byId.get(doc.id);
    if (mode === 'append') {
      if (!local) {
        /* A tombstone is not a session: inserting it would make a deleted
           record reappear as a row. */
        if (!doc.deleted) {
          arr.push({ ...doc });
          byId.set(doc.id, arr[arr.length - 1]);
          added += 1;
        }
      } else if (doc.deleted && (doc.updatedAt || 0) >= (local.updatedAt || 0)) {
        /* History is append-only, but a deletion is still the newest fact.
           Without this the local copy survived, then diffCollection saw the
           tombstone in the shadow and pushed the session back. */
        arr.splice(arr.indexOf(local), 1);
        byId.delete(doc.id);
        deleted += 1;
      }
      continue;
    }
    const localAt = local?.updatedAt || 0;
    const remoteAt = doc.updatedAt || 0;
    if (doc.deleted) {
      if (local && remoteAt >= localAt) {
        arr.splice(arr.indexOf(local), 1);
        byId.delete(doc.id);
        deleted += 1;
      }
      continue;
    }
    if (!local) {
      arr.push({ ...doc });
      byId.set(doc.id, arr[arr.length - 1]);
      added += 1;
    } else if (remoteAt >= localAt && !sameContent(local, doc)) {
      /* Identical content is never an update, even when the remote clock is
         newer — replacing it would re-trigger "changed" and sync forever. */
      arr[arr.indexOf(local)] = { ...doc };
      byId.set(doc.id, arr[arr.indexOf(local)]);
      updated += 1;
    }
  }
  return { arr, added, updated, deleted };
}

/** Last-write-wins for a scalar slice; identical content never churns.
 *  `protect` keeps a locally edited slice that has not been pushed yet. */
export function mergeScalar(local, remote, { protect = false } = {}) {
  if (!remote) return local;
  if (protect) return local;
  if (sameContent(local, remote)) return local;
  const localAt = local?.updatedAt || 0;
  const remoteAt = remote.updatedAt || 0;
  return remoteAt >= localAt ? remote : local;
}

/* The slices the engine mirrors, declared once: the engine builds its merge
   plan from this, and a restore stamps exactly these. */
export const COLLECTION_MODES = {
  schedules: 'lww',
  tasks: 'lww',
  sessions: 'append',
  screenTime: 'lww',
};
export const SCALAR_NAMES = ['profile'];

/* The settings document is one LWW value, so two devices changing different
   settings at once lose one change wholesale — the pairing code being the
   costly case. These slices are separate documents (ui, focus, pair) and are
   merged one last-write-wins each. `strictMode`/`lastMode`/`lastMin` and
   `pairCode` are written at runtime, so they are not in SETTINGS_DEFAULTS. */
export const SETTINGS_KEYS = {
  ui: ['theme', 'look', 'accent', 'screenExclude'],
  focus: [
    'wakelock', 'notifs', 'goalMin', 'goalHistory', 'goalRule', 'nudge', 'nudgeAt',
    'scheduleAlarms', 'alarmSound', 'alarmVibrate', 'alarmFullScreen', 'remindDefault', 'betaAlarms', 'pomo', 'kiosk',
    'strictMode', 'lastMode', 'lastMin', 'study', 'soundscape',
    'planOn', 'endAlerts', 'alarmTone', 'tactile', 'planNudge', 'planNudgeAt', 'minimums',
    'planSetupDone', 'planAlertsMigrated',
  ],
  pair: ['pairCode', 'ownerUid', 'extKey'],
};
export const SETTINGS_SLICES = Object.keys(SETTINGS_KEYS);

/** The subset of `settings` that travels in slice `name`. */
export function sliceOf(settings, name) {
  const out = {};
  for (const key of SETTINGS_KEYS[name] || []) {
    if (settings && Object.prototype.hasOwnProperty.call(settings, key)) out[key] = settings[key];
  }
  if (settings && settings.updatedAt !== undefined) out.updatedAt = settings.updatedAt;
  return out;
}

/**
 * A new settings object with slice `name` taken from `value`.
 *
 * A key the incoming slice does not mention keeps its local value. Absence
 * means the writer predates the setting, not that the setting was cleared:
 * a focus document uploaded before Study-only existed has no `study` key, and
 * deleting it here blanked the Study screen on every signed-in device. The
 * next push then publishes the kept key, so the cloud learns it too.
 */
export function applySlice(settings, name, value) {
  const next = { ...(settings || {}) };
  for (const key of SETTINGS_KEYS[name] || []) {
    if (value && Object.prototype.hasOwnProperty.call(value, key)) next[key] = value[key];
  }
  if (value && value.updatedAt !== undefined) next.updatedAt = value.updatedAt;
  return next;
}

/**
 * Take a restored snapshot and mark every synced slice as edited now.
 *
 * A backup can be older than the cloud, so without a stamp its rows would
 * lose every last-write-wins comparison and the restore would silently do
 * nothing. Stamping says "the user chose this state just now", which keeps
 * the restored copy and makes the next cycle publish it. Slices that do not
 * sync (activities, flags) are untouched, and the input is never mutated.
 */
export function stampRestored(state, now = Date.now()) {
  const next = { ...state };
  for (const name of Object.keys(COLLECTION_MODES)) {
    next[name] = (state[name] || []).map((e) => (e && e.id ? { ...e, updatedAt: now } : e));
  }
  for (const name of SCALAR_NAMES) {
    if (state[name] && typeof state[name] === 'object') {
      next[name] = { ...state[name], updatedAt: now };
    }
  }
  /* `settings` is no longer one document, but its container still carries the
     stamp: every slice reads it through sliceOf, so one restore stamp is
     enough for ui, focus and pair alike. */
  if (state.settings && typeof state.settings === 'object') {
    next.settings = { ...state.settings, updatedAt: now };
  }
  return next;
}

/** Advance the incremental-pull cursor to the newest updatedAt seen. */
export function nextCursor(cursor, docs) {
  let next = cursor || 0;
  for (const d of docs || []) {
    const at = d?.updatedAt || 0;
    if (at > next) next = at;
  }
  return next;
}

/** Split a list into batches without dropping or repeating an entry. */
export function chunks(list, size) {
  const out = [];
  const step = Math.max(1, Math.floor(Number(size) || 1));
  const all = list || [];
  for (let i = 0; i < all.length; i += step) out.push(all.slice(i, i + step));
  return out;
}

/**
 * The pull-side entry point: merge remote docs while protecting whatever the
 * local store changed since its last push. `shadow` is what the cloud last
 * showed us — the engine passes its own, so the decision lives here instead of
 * being re-derived (and mis-derived) at the call site.
 */
export function mergePulled(localArr, remoteDocs, mode, shadow) {
  return mergeDocs(localArr, remoteDocs, mode, { protect: pendingIds(localArr, shadow) });
}

/** mergeScalar for the pull path, with the same protection rule. */
export function mergePulledScalar(local, remote, shadow) {
  return mergeScalar(local, remote, { protect: Boolean(shadow) && diffScalar(local, shadow) });
}

/** Names of the settings slices whose content differs from what the cloud has. */
export function dirtySlices(settings, shadow) {
  return SETTINGS_SLICES.filter((name) => diffScalar(sliceOf(settings, name), shadow?.[name]));
}

/**
 * Merge settings on the pull path. The legacy one-document copy seeds a device
 * only when the account has no slice documents yet — once slices exist they
 * are the record, and a stale one-doc copy must not keep reintroducing old
 * settings. Each slice is then merged last-write-wins with the same protection
 * as every other slice. Returns the merged object and whether anything changed.
 */
export function mergeSettings(local, { legacy = null, slices = {}, shadow = null } = {}) {
  let settings = local;
  let touched = false;
  const hasSlices = SETTINGS_SLICES.some((name) => (slices[name] || []).length > 0);
  if (legacy && !hasSlices) {
    const merged = mergePulledScalar(settings, legacy, shadow?.settings);
    if (merged !== settings) {
      /* One document holds every key, so anything it predates (a setting
         added since it was uploaded) exists only here. Keep it. */
      const keep = {};
      for (const key of Object.keys(settings || {})) {
        if (!Object.prototype.hasOwnProperty.call(legacy, key)) keep[key] = settings[key];
      }
      settings = { ...merged, ...keep };
      touched = true;
    }
  }
  for (const name of SETTINGS_SLICES) {
    const doc = (slices[name] || [])[0];
    if (!doc) continue;
    const known = shadow?.[name];
    const localSlice = sliceOf(settings, name);
    /* The local content is as old as the cloud copy it came from, not as old
       as the newest edit to any other slice. Without this, pushing `focus`
       would make an untouched `ui` look newer than a real remote edit. */
    const at = Number.isFinite(known?.updatedAt) ? known.updatedAt : localSlice.updatedAt;
    const candidate = at === undefined ? localSlice : { ...localSlice, updatedAt: at };
    const merged = mergePulledScalar(candidate, doc, known);
    if (merged === candidate) continue;
    settings = applySlice(settings, name, merged);
    touched = true;
  }
  return { settings, touched };
}
