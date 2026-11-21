/* Lockin shared core — the space, on the wire.
 *
 * `space.js` says what a space is; `merge.js` says how two copies combine.
 * This module is the part in between: turning the app's local store into a
 * space, deciding which slices actually changed, building the document the
 * engine writes, and folding a snapshot back into the store without touching
 * a key this device owns privately.
 *
 * Stamps are milliseconds. Firestore hands back a Timestamp object, so
 * `fromFirestore` converts every known stamp key on the way in, and the engine
 * writes `serverTimestamp()` for the slices it owns. Because a numeric local
 * stamp can be behind the server's, the engine floors its next stamp above
 * every stamp it has seen (`maxUpdatedAt`) — the user's next edit always wins
 * on the device that made it.
 *
 * Pure: no Firestore, no storage, no clock of its own.
 */

import { stableStringify, applySlice, sliceOf } from './sync.js';
import {
  SPACE_SETTINGS, SPACE_SLICES, SPACE_VERSION, blankSpace, migrateSpace, normalizeSpace,
} from './space.js';
import { mergeCollection, mergeDays, mergePolicy, mergeSpace } from './merge.js';
import { growDay, normalizeDay } from './day.js';

/** Keys that hold an epoch-millisecond stamp on every surface. */
export const STAMP_KEYS = Object.freeze([
  'updatedAt', 'startedAt', 'plannedEnd', 'pausedAt', 'endedAt', 'lastSnapAt',
  'lastSeen', 'syncedAt',
]);

/** Epoch ms from a number, a Date, a Firestore Timestamp or an ISO string. */
export function toMillis(value) {
  if (value === undefined || value === null) return 0;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  if (value instanceof Date) return Math.max(0, value.getTime());
  if (typeof value === 'object') {
    if (typeof value.toMillis === 'function') {
      const n = Number(value.toMillis());
      return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    }
    const secs = Number(value.seconds ?? value._seconds);
    if (Number.isFinite(secs)) {
      const nanos = Number(value.nanoseconds ?? value._nanoseconds) || 0;
      return Math.max(0, Math.round(secs * 1000 + nanos / 1e6));
    }
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** A snapshot with every known stamp turned into epoch milliseconds. */
export function fromFirestore(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => fromFirestore(item));
  if (!value || typeof value !== 'object') return value;
  if (STAMP_KEYS.includes(key)) return toMillis(value);
  const out = {};
  for (const [name, item] of Object.entries(value)) out[name] = fromFirestore(item, name);
  return out;
}

/** The newest stamp anywhere in a space, used as the floor for the next write. */
export function maxUpdatedAt(value) {
  let max = 0;
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (const [key, item] of Object.entries(node)) {
      if (key === 'updatedAt') max = Math.max(max, toMillis(item));
      else walk(item);
    }
  };
  walk(value);
  return max;
}

/** Content with every stamp removed: "did this actually change?" */
function stripped(value) {
  if (Array.isArray(value)) return value.map(stripped);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key !== 'updatedAt') out[key] = stripped(item);
    }
    return out;
  }
  return value;
}

export function contentOf(value) {
  return stableStringify(stripped(value ?? null));
}

function same(a, b) {
  return contentOf(a) === contentOf(b);
}

function daysOf(space) {
  return space?.days && typeof space.days === 'object' ? space.days : {};
}

/**
 * Which parts of a space differ from the last copy the cloud showed us.
 * Content only: a stamp moving is not a change, or every heartbeat would
 * republish every slice. `sinceKey` windows the day comparison to the shared
 * horizon — the space carries recent days, the account tree keeps the archive.
 */
export function diffSpace(local, shadow, { sinceKey = '', policy = true } = {}) {
  const now = local || blankSpace();
  const prev = shadow || null;
  const slices = SPACE_SLICES
    .filter((name) => policy || name !== 'policy')
    .filter((name) => !same(now[name], prev?.[name]));

  const sites = new Set([
    ...Object.keys(now.policy?.sites || {}),
    ...Object.keys(prev?.policy?.sites || {}),
  ]);
  const policySites = policy
    ? [...sites].filter((host) => !same(now.policy?.sites?.[host], prev?.policy?.sites?.[host]))
    : [];

  const days = new Set([...Object.keys(daysOf(now)), ...Object.keys(daysOf(prev))]);
  const dirtyDays = [...days]
    .filter((key) => !sinceKey || key >= sinceKey)
    .filter((key) => !same(daysOf(now)[key], daysOf(prev)[key]));

  const settings = SPACE_SETTINGS.filter((name) => !same(now.settings?.[name], prev?.settings?.[name]));
  const shorts = policy && !same(now.policy?.shorts, prev?.policy?.shorts);
  const block = policy && !same(now.policy?.block, prev?.policy?.block);

  return {
    slices,
    settings,
    days: dirtyDays.sort(),
    policySites,
    shorts,
    block,
    any: Boolean(slices.length || settings.length || dirtyDays.length || policySites.length
      || shorts || block),
  };
}

const has = (list, value) => list.includes(value);

/**
 * Stamp the parts that changed, so a merge on another device keeps them.
 * The input is never mutated. Schedule rows that changed keep a per-row stamp
 * because Firestore cannot resolve a server timestamp inside an array.
 */
export function stampSpace(local, now, dirty, shadow = null) {
  if (!dirty?.any) return local;
  const out = {
    ...local,
    policy: {
      ...local.policy,
      sites: { ...local.policy.sites },
      shorts: { ...local.policy.shorts },
      block: { ...local.policy.block },
    },
    settings: { ...local.settings },
    schedule: (local.schedule || []).map((row) => ({ ...row })),
    days: { ...local.days },
  };
  if (has(dirty.slices, 'session') && out.session) out.session = { ...out.session, updatedAt: now };
  if (has(dirty.slices, 'policy')) out.policy.updatedAt = now;
  if (has(dirty.slices, 'profile') && out.profile) out.profile = { ...out.profile, updatedAt: now };
  for (const host of dirty.policySites) {
    /* A site that disappeared locally is a deletion, not an empty entry:
       sending `{ updatedAt }` would read as "on, no limit" elsewhere. */
    out.policy.sites[host] = out.policy.sites[host]
      ? { ...out.policy.sites[host], updatedAt: now }
      : { deleted: true, updatedAt: now };
  }
  if (dirty.shorts) out.policy.shorts = { ...out.policy.shorts, updatedAt: now };
  if (dirty.block) out.policy.block = { ...out.policy.block, updatedAt: now };
  for (const name of dirty.settings) {
    out.settings[name] = { ...out.settings[name], updatedAt: now };
  }
  for (const key of dirty.days) out.days[key] = { ...out.days[key], updatedAt: now };
  if (has(dirty.slices, 'schedule')) {
    const known = new Map(((shadow?.schedule) || []).map((row) => [row.id, row]));
    out.schedule = out.schedule.map((row) => {
      const old = known.get(row.id);
      return old && same(old, row) ? row : { ...row, updatedAt: now };
    });
  }
  out.updatedAt = now;
  return out;
}

/**
 * The document `setDoc(..., {merge:true})` writes. Only dirty slices are in
 * it, so two devices editing different things never clobber each other; the
 * server timestamp is the writer's clock, not the phone's.
 */
export function docPayload(space, dirty, { serverStamp } = {}) {
  const stamp = () => (typeof serverStamp === 'function' ? serverStamp() : Date.now());
  const data = { v: SPACE_VERSION, updatedAt: stamp() };
  if (has(dirty.slices, 'session')) {
    data.session = space.session ? { ...space.session, updatedAt: space.session.updatedAt || stamp() } : null;
  }
  if (has(dirty.slices, 'policy')) {
    data.policy = {
      updatedAt: stamp(),
      sites: { ...space.policy.sites },
      shorts: { ...space.policy.shorts },
      block: { ...space.policy.block },
    };
  }
  if (has(dirty.slices, 'profile')) data.profile = space.profile ? { ...space.profile } : null;
  if (has(dirty.slices, 'schedule')) data.schedule = (space.schedule || []).map((row) => ({ ...row }));
  if (dirty.settings.length) {
    const settings = {};
    for (const name of dirty.settings) settings[name] = { ...space.settings[name], updatedAt: stamp() };
    data.settings = settings;
  }
  return data;
}

/** One document per day; the key is the id, so a busy history never bloats. */
export function dayPayloads(space, dirty, { serverStamp } = {}) {
  const stamp = () => (typeof serverStamp === 'function' ? serverStamp() : Date.now());
  return dirty.days.map((key) => ({
    key,
    data: { ...normalizeDay(space.days[key]), day: key, updatedAt: stamp() },
  }));
}

/**
 * The store patch for a merged space: only the keys that actually differ.
 * `pair` never comes from the space (it holds the pairing code) and the
 * Google address is preserved from the local profile, not copied back.
 */
export function statePatch(space, state) {
  const current = state || {};
  const patch = {};

  if (space.settings) {
    let settings = current.settings || {};
    let touched = false;
    for (const name of SPACE_SETTINGS) {
      const remote = space.settings[name];
      if (!remote) continue;
      const localSlice = sliceOf(settings, name);
      if (same(localSlice, remote)) continue;
      settings = applySlice(settings, name, remote);
      touched = true;
    }
    if (touched) patch.settings = settings;
  }

  if (space.profile) {
    const mergedProfile = { ...space.profile, email: String(current.profile?.email || '') };
    if (!same(mergedProfile, current.profile)) patch.profile = mergedProfile;
  }

  if (Array.isArray(space.schedule)) {
    const live = mergeCollection(current.schedules || [], space.schedule)
      .filter((row) => row && !row.deleted);
    if (!same(live, current.schedules || [])) patch.schedules = live;
  }

  if (space.session !== undefined && !same(space.session, current.session)) {
    /* A stale `armed` snapshot is never adopted: it would put another
       surface's setup screen on this device. */
    if (!space.session || space.session.phase !== 'armed') patch.session = space.session;
  }

  const days = {};
  for (const [key, remote] of Object.entries(daysOf(space))) {
    const local = current.days?.[key];
    const grown = growDay(local, remote);
    if (!same(grown, local)) days[key] = grown;
  }
  if (Object.keys(days).length) patch.days = { ...(current.days || {}), ...days };

  return patch;
}

/**
 * Fold a snapshot into this device. Local edits that have not been published
 * are stamped first, so the merge cannot silently discard them; everything
 * else follows the per-key rules in `merge.js`.
 *
 * `ownsPolicy` is false for the app, which has no policy controls yet: an old
 * local policy must never be stamped newer than the browser's edit.
 */
export function adoptSpace({ state, remote, shadow, now = Date.now(), ownsPolicy = false }) {
  const local = migrateSpace(state, now);
  const dirty = diffSpace(local, shadow, { policy: ownsPolicy });
  const mine = stampSpace(local, now, dirty, shadow);
  const merged = mergeSpace(mine, normalizeSpace(remote));
  return { space: merged, patch: statePatch(merged, state), dirty };
}

function hasContent(slice) {
  return Boolean(slice && typeof slice === 'object'
    && Object.keys(slice).some((key) => key !== 'updatedAt'));
}

/**
 * The first time this device joins a space: the account seeds the device.
 * That is the same promise the ownership sheet makes ("Keep this account
 * replaces this device"), and the device still contributes what the account
 * cannot know — its own phone days. A slice the account has never written
 * keeps the local copy instead of being blanked.
 */
export function adoptFirst({ state, remote, now = Date.now() }) {
  const local = migrateSpace(state, now);
  const server = normalizeSpace(remote);
  const merged = {
    ...local,
    v: SPACE_VERSION,
    updatedAt: Math.max(local.updatedAt, server.updatedAt),
    session: server.session || local.session,
    policy: mergePolicy(local.policy, server.policy),
    settings: {
      ui: hasContent(server.settings?.ui) ? server.settings.ui : local.settings.ui,
      focus: hasContent(server.settings?.focus) ? server.settings.focus : local.settings.focus,
      pair: local.settings.pair,
    },
    profile: server.profile || local.profile,
    schedule: (server.schedule || []).length ? server.schedule : local.schedule,
    days: mergeDays(local.days, server.days),
  };
  return { space: merged, patch: statePatch(merged, state) };
}
