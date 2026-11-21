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
export const SCALAR_NAMES = ['profile', 'settings'];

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
