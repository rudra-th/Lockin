/* Lockin shared core — per-key merge for a space document.
 *
 * Conflicts resolve per key, not per document:
 *   · policy  — each site, the shorts switch and the manual block are their
 *               own last-write-wins values, so editing a limit on the phone
 *               and a different one in the browser keeps both.
 *   · session — owned by the device that started it; a later `startedAt` wins,
 *               and the same id follows its newest heartbeat or end marker.
 *   · days    — monotonic per field: a bigger number wins, never a smaller one,
 *               because every writer only ever adds time.
 *
 * Equal stamps break by content, not by which side is called "local", so two
 * devices merging in opposite directions land on the same document. Without
 * that, a tie could split the space in two until someone wrote again.
 *
 * Pure: no storage, no network, no clock.
 */

import { stableStringify } from './sync.js';
import { normalizeDay, DAY_FIELDS, DAY_MAPS } from './day.js';
import { normalizePolicy, SPACE_VERSION } from './space.js';

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function content(value) {
  return stableStringify(value ?? null);
}

/**
 * Pick the copy with the newer stamp. An equal stamp is broken by stable
 * content order — the same answer whichever copy the caller passes first.
 */
export function newer(local, remote, key = 'updatedAt') {
  if (local === undefined || local === null) return remote ?? null;
  if (remote === undefined || remote === null) return local;
  const a = num(local?.[key]);
  const b = num(remote?.[key]);
  if (a !== b) return a > b ? local : remote;
  return content(local) <= content(remote) ? local : remote;
}

/** Last-write-wins for a scalar slice (settings ui/focus/pair, profile). */
export function mergeSlice(local, remote) {
  return newer(local, remote);
}

/** Per-site policy merge. Deletions stay as tombstones so they cannot return. */
export function mergePolicy(local, remote) {
  const a = normalizePolicy(local);
  const b = normalizePolicy(remote);
  const sites = { ...a.sites };
  for (const [host, entry] of Object.entries(b.sites)) {
    sites[host] = sites[host] ? newer(sites[host], entry) : entry;
  }
  return {
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    sites,
    shorts: newer(a.shorts, b.shorts),
    block: newer(a.block, b.block),
  };
}

/**
 * One session per space. The same id is a heartbeat or an end marker, so the
 * newest stamp wins. Two different ids are two starts: the later one owns the
 * room. A missing remote session never erases a live local one — absence is
 * indistinguishable from "not published yet" and the cost of guessing wrong
 * is a session that vanishes mid-round.
 */
export function mergeSession(local, remote) {
  if (!local) return remote ?? null;
  if (!remote) return local;
  const li = String(local.id || '');
  const ri = String(remote.id || '');
  if (li && li === ri) return newer(local, remote);
  const ls = num(local.startedAt);
  const rs = num(remote.startedAt);
  if (ls !== rs) return rs > ls ? remote : local;
  return newer(local, remote);
}

/** Monotonic per field, unioned per key: time is only ever added. */
export function mergeDay(local, remote) {
  const a = normalizeDay(local);
  const b = normalizeDay(remote);
  const out = { ...a };
  for (const field of DAY_FIELDS) out[field] = Math.max(a[field], b[field]);
  for (const map of DAY_MAPS) {
    const merged = { ...a[map] };
    for (const [key, value] of Object.entries(b[map])) {
      merged[key] = Math.max(num(merged[key]), num(value));
    }
    out[map] = merged;
  }
  out.updatedAt = Math.max(a.updatedAt, b.updatedAt);
  return out;
}

export function mergeDays(local, remote) {
  const out = {};
  for (const [key, value] of Object.entries(local || {})) out[key] = normalizeDay(value);
  for (const [key, value] of Object.entries(remote || {})) {
    out[key] = out[key] ? mergeDay(out[key], value) : normalizeDay(value);
  }
  return out;
}

/** Settings travel as independent slices, merged one last-write-wins each. */
export function mergeSettings(local, remote) {
  const a = local && typeof local === 'object' ? local : {};
  const b = remote && typeof remote === 'object' ? remote : {};
  const out = {};
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    out[name] = newer(a[name], b[name]);
  }
  return out;
}

/**
 * Collections merge by id. A tombstone is kept in the document so it can keep
 * winning after the row is gone; callers that render a list filter `deleted`.
 */
export function mergeCollection(local, remote) {
  const out = new Map();
  for (const entry of local || []) {
    if (entry && entry.id) out.set(entry.id, entry);
  }
  for (const entry of remote || []) {
    if (!entry || !entry.id) continue;
    const mine = out.get(entry.id);
    out.set(entry.id, mine ? newer(mine, entry) : entry);
  }
  return [...out.values()];
}

/** Merge a whole space, slice by slice. */
export function mergeSpace(local, remote) {
  if (!local) return remote || null;
  if (!remote) return local;
  return {
    v: Math.max(num(local.v), num(remote.v)) || SPACE_VERSION,
    updatedAt: Math.max(num(local.updatedAt), num(remote.updatedAt)),
    session: mergeSession(local.session, remote.session),
    policy: mergePolicy(local.policy, remote.policy),
    settings: mergeSettings(local.settings, remote.settings),
    profile: newer(local.profile, remote.profile),
    schedule: mergeCollection(local.schedule, remote.schedule),
    tasks: mergeCollection(local.tasks, remote.tasks),
    sessions: mergeCollection(local.sessions, remote.sessions),
    screenTime: mergeCollection(local.screenTime, remote.screenTime),
    days: mergeDays(local.days, remote.days),
  };
}
