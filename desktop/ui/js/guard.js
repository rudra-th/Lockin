/* The guard bridge: one rule engine, one native snapshot.
 *
 * Every tick the desktop asks the shared core (`app/shared/core/enforce.js`)
 * which listed sites are blocked right now, then hands Rust a compact policy:
 * the blocked host list, whether total blackout is on, when the block lifts,
 * and which apps to end. Rust enforces it at the socket. Per-site daily limits
 * are enforced inside Rust against its own metering, so a limit still holds
 * even if this page is throttled in the background. */

import { shouldBlock, ongoingSchedule, BLOCK } from './core/enforce.js';
import { dateKey } from './core/time.js';
import { invoke } from './native.js';
import { state } from './store.js';

let status = null;
let lastKey = '';
let lastEnabled = null;
let lastDayKey = '';
let usageSnapshot = {};

function corePolicy(s) {
  const sites = {};
  for (const [host, entry] of Object.entries(s.sites || {})) {
    sites[host] = {
      on: entry.on !== false,
      min: Number(entry.min) || 0,
      until: Number(entry.until) || 0,
    };
  }
  return {
    sites,
    block: { until: Number(s.manualUntil) || 0 },
    shorts: { on: false },
  };
}

/** Translate the desktop session into the shape the shared core enforces. */
export function sessionForCore(session, now = Date.now()) {
  if (!session) return null;
  const mode = session.mode === 'stop' ? 'stop' : 'timer';
  if (session.phase === 'break') return { phase: 'break', cfg: { mode } };
  if (session.pausedAt) {
    // A paused focus round keeps its block up regardless of how long the pause
    // lasts; the shared core only needs to see a live, far-from-over session.
    return {
      phase: 'running',
      startedAt: session.startedAt,
      plannedEnd: now + 24 * 3600 * 1000,
      cfg: { mode },
    };
  }
  return {
    phase: 'running',
    startedAt: session.startedAt,
    plannedEnd: mode === 'stop' ? 0 : session.plannedEnd,
    cfg: { mode },
  };
}

export function usageForCore() {
  const day = status?.day || dateKey(new Date());
  return { [day]: { ...usageSnapshot } };
}

export function guardStatus() {
  return status;
}

export function updateUsageFromStatus(next) {
  if (!next) return;
  const day = next.day || dateKey(new Date());
  if (day !== lastDayKey) {
    lastDayKey = day;
    usageSnapshot = {};
  }
  usageSnapshot = { ...(next.usage || {}) };
}

export async function refreshGuard() {
  const res = await invoke('get_guard_status');
  if (res && typeof res === 'object') {
    status = res;
    updateUsageFromStatus(res);
  }
  return status;
}

/** What the shared core says about one listed site, for the UI. */
export function siteVerdict(host, now = Date.now()) {
  const s = state();
  const entry = s.sites?.[host];
  if (!entry || entry.on === false) {
    return { blocked: false, reason: null, until: 0 };
  }
  return shouldBlock({
    host,
    now,
    policy: corePolicy(s),
    session: sessionForCore(s.session, now),
    schedule: activeSchedules(s),
    usage: usageForCore(),
  });
}

function activeSchedules(s) {
  return (s.schedules || []).filter((b) => b && b.enabled !== false);
}

export function activeContext(now = Date.now()) {
  const s = state();
  const focusing = Boolean(s.session && s.session.phase === 'focus');
  const occ = ongoingSchedule(activeSchedules(s), now);
  const manual = Number(s.manualUntil) > now;
  return { focusing, occ, manual, context: focusing || Boolean(occ) || manual };
}

export function buildNativePolicy(now = Date.now()) {
  const s = state();
  const policy = corePolicy(s);
  const session = sessionForCore(s.session, now);
  const schedules = activeSchedules(s);
  const usage = usageForCore();

  const blocked = new Set();
  const ends = [];
  for (const [host, entry] of Object.entries(s.sites || {})) {
    if (entry.on === false) continue;
    const verdict = shouldBlock({ host, now, policy, session, schedule: schedules, usage });
    if (!verdict.blocked) continue;
    // Limits are metered and enforced by Rust itself (usage lives there).
    if (verdict.reason === BLOCK.LIMIT) continue;
    blocked.add(host);
    if (verdict.until) ends.push(verdict.until);
  }

  const focusing = Boolean(s.session && s.session.phase === 'focus');
  const occ = ongoingSchedule(schedules, now);
  const manual = Number(s.manualUntil) > now;
  const blackout = Boolean(s.settings.blackout) && (focusing || Boolean(occ) || manual);

  if (blackout) {
    if (s.session && s.session.mode !== 'stop' && s.session.plannedEnd) ends.push(s.session.plannedEnd);
    if (occ) ends.push(occ.end.getTime());
    if (manual) ends.push(Number(s.manualUntil));
  }

  let reason = '';
  if (focusing) reason = s.session.label || (s.session.mode === 'pomo' ? 'Pomodoro' : s.session.mode === 'stop' ? 'Stopwatch' : 'Focus session');
  else if (occ) reason = occ.schedule?.name || 'Plan block';
  else if (manual) reason = 'Sites locked';
  else if (blocked.size) reason = 'Listed site';

  const appsActive = Boolean(s.settings.blockApps) && (focusing || Boolean(occ)) && s.apps.length > 0;
  const until = ends.length ? Math.max(...ends) : 0;

  return {
    blocked: [...blocked],
    sites: Object.entries(s.sites || {})
      .filter(([, e]) => e.on !== false)
      .map(([host, e]) => ({ host, limitMin: Number(e.min) || 0 })),
    blockAll: blackout,
    untilMs: until,
    reason,
    blockedApps: [...s.apps],
    appsActive,
  };
}

/** Push the current rules to Rust when they changed, and mirror guard on/off. */
export async function syncGuard(now = Date.now()) {
  const s = state();
  const enabled = s.settings.guardOn !== false;
  if (lastEnabled !== enabled || lastEnabled === null) {
    lastEnabled = enabled;
    lastKey = '';
    const res = await invoke('set_guard_enabled', { enabled });
    if (res && typeof res === 'object') {
      status = res;
      updateUsageFromStatus(res);
    }
  }
  const policy = buildNativePolicy(now);
  const key = JSON.stringify(policy);
  if (key !== lastKey) {
    lastKey = key;
    const res = await invoke('set_guard_policy', { policy });
    if (res && typeof res === 'object') {
      status = res;
      updateUsageFromStatus(res);
    }
  } else {
    // usage keeps moving in Rust even when the rules did not change
    await refreshGuard();
  }
  return status;
}

export function forceGuardResync() {
  lastKey = '';
  lastEnabled = null;
}
