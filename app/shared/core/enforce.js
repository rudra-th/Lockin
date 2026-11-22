/* Lockin shared core — the one rule engine.
 *
 * The extension's DNR rules and blocked page, the Android overlay, and the
 * in-app kiosk all ask this function, so "blocked" means one thing on every
 * surface. The rules are intentionally small:
 *
 *   1. a manual block, started from any surface, owns the reason until it ends;
 *   2. a schedule occurrence blocks while it runs — overnight included;
 *   3. a running focus session blocks the listed sites until `plannedEnd`;
 *   4. a spent daily allowance holds until local midnight;
 *   5. short-video feeds are blocked on their own switch, even on a site that
 *      is not on the list.
 *
 * The reason is returned, not just the verdict: the blocked page explains
 * itself and the badge counts down to `until`. `until === 0` means "until the
 * navigation changes" (a Short, which has no end of its own).
 *
 * Pure: no chrome, no storage, no network.
 */

import { matchSite, msUntilReset, normalizeHost, usedSeconds } from './limits.js';
import { occurrenceOn } from './schedule.js';
import { isShortsUrl } from './shorts.js';
import { policySites } from './space.js';

export const BLOCK = Object.freeze({
  MANUAL: 'block',
  SCHEDULE: 'schedule',
  SESSION: 'session',
  LIMIT: 'limit',
  SHORTS: 'shorts',
});

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function unblocked() {
  return { blocked: false, reason: null, until: 0 };
}

function blocked(reason, until) {
  return { blocked: true, reason, until: num(until) };
}

/**
 * A focus round blocks while it is running, and while it is paused: the app
 * keeps its blocking windows up for a pause, so releasing the browser there
 * would be a one-click bypass. A stopwatch has no planned end, so it blocks
 * until it is ended. A break never blocks.
 */
function liveSession(session, at) {
  if (!session) return false;
  if (session.phase !== 'running' && session.phase !== 'paused') return false;
  const start = num(session.startedAt);
  if (start && start > at) return false;
  if (session.cfg?.mode === 'stop') return true;
  const end = num(session.plannedEnd);
  return Boolean(end) && end > at;
}

/**
 * The schedule occurrence covering `at`. An overnight block began yesterday,
 * so both days are checked; overlapping blocks hold until the latest end.
 */
export function ongoingSchedule(schedule, at) {
  if (!Array.isArray(schedule) || !schedule.length) return null;
  const now = new Date(num(at) || Date.now());
  let found = null;
  for (const offset of [-1, 0]) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    for (const entry of schedule) {
      const occ = occurrenceOn(entry, day);
      if (!occ) continue;
      const start = occ.start.getTime();
      const end = occ.end.getTime();
      if (start > now.getTime() || now.getTime() >= end) continue;
      if (!found || end > found.end.getTime()) found = occ;
    }
  }
  return found;
}

/**
 * `shouldBlock({ url, host, path, now, policy, session, schedule, usage })`
 * → `{ blocked, reason, until }`.
 *
 * `url` is preferred because a Short is a path, not a host. `host` is the
 * fallback for callers that already parsed one. A non-http URL never blocks.
 */
export function shouldBlock({
  url = '',
  host = '',
  path = '',
  now = Date.now(),
  policy = null,
  session = null,
  schedule = [],
  usage = null,
} = {}) {
  const at = num(now) || Date.now();
  let rawHost = host;
  let pathname = path;

  if (url) {
    let parsed;
    try {
      parsed = new URL(String(url));
    } catch (_) {
      return unblocked();
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return unblocked();
    rawHost = rawHost || parsed.hostname;
    pathname = pathname || parsed.pathname;
  }

  const clean = normalizeHost(rawHost);
  if (!clean) return unblocked();
  if (pathname && !pathname.startsWith('/')) pathname = `/${pathname}`;
  const fullUrl = url || `https://${clean}${pathname || '/'}`;

  const site = matchSite(clean, policySites(policy));
  if (site) {
    const entry = policy?.sites?.[site];
    const listed = entry && !entry.deleted && entry.on !== false;
    if (listed) {
      /* A per-site block is the browser's "block this one for 25 minutes".
         It is a manual block, so it outranks a schedule or a session for the
         reason label, and it blocks only its own host. */
      const siteUntil = num(entry.until);
      if (siteUntil > at) return blocked(BLOCK.MANUAL, siteUntil);

      const manual = num(policy?.block?.until);
      if (manual > at) return blocked(BLOCK.MANUAL, manual);

      const occ = ongoingSchedule(schedule, at);
      if (occ) return blocked(BLOCK.SCHEDULE, occ.end.getTime());

      if (liveSession(session, at)) return blocked(BLOCK.SESSION, session.plannedEnd);

      const limit = Math.round(Number(entry.min) || 0);
      if (limit > 0 && usedSeconds(usage, site, at) >= limit * 60) {
        return blocked(BLOCK.LIMIT, at + msUntilReset(at));
      }
    }
  }

  /* An unchecked site means "let me use this one", and that includes its
     short-video path. Shorts are a toggle for the sites you did not list,
     not a way around your own off switch. `policySites` hides unchecked
     entries, so look at every configured key for this one decision. */
  const offSite = matchSite(clean, Object.keys(policy?.sites || {})
    .filter((host) => policy.sites[host] && !policy.sites[host].deleted));
  if (offSite && policy.sites[offSite].on === false) return unblocked();

  if (policy?.shorts?.on !== false && isShortsUrl(fullUrl)) {
    return blocked(BLOCK.SHORTS, 0);
  }

  return unblocked();
}

/**
 * Why this fired, in the product's voice: the cause, never the rule id.
 * `until === 0` is a Short, which has no end of its own.
 */
export function reasonLabel(reason, until = 0) {
  const end = num(until);
  const clock = (ms) => {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  switch (reason) {
    case BLOCK.MANUAL:
      return end ? `block ends ${clock(end)}` : 'blocked from Lockin';
    case BLOCK.SCHEDULE:
      return end ? `scheduled until ${clock(end)}` : 'scheduled block';
    case BLOCK.SESSION:
      return end ? `session ends ${clock(end)}` : 'focus session';
    case BLOCK.LIMIT:
      return 'daily limit reached';
    case BLOCK.SHORTS:
      return 'short videos are blocked';
    default:
      return '';
  }
}
