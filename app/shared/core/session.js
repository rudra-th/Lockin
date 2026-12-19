/* Lockin core — session rules that do not need a browser. */

/** A session ended inside this many seconds is an accident, not avoidance. */
export const FREE_EXIT_SEC = 20;

/** How much focus history the store keeps. */
export const HISTORY_MONTHS = 24;

/** Split sessions into what stays and what falls out of the window. */
export function pruneSessions(sessions, now = Date.now()) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - HISTORY_MONTHS);
  const limit = cutoff.getTime();
  const keep = [];
  const removed = [];
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const at = Number(s?.start);
    /* An entry with no usable start is kept: guessing a date could delete
       real history, and every session the app writes carries one. */
    if (Number.isFinite(at) && at > 0 && at < limit) removed.push(s);
    else keep.push(s);
  }
  return { keep, removed };
}

/** Hold this long on the end control to leave a running session. */
export const END_HOLD_MS = 1400;

/**
 * Seconds left on a timed session, frozen while it is paused.
 *
 * `pausedAt` is the instant the clock stopped, or 0 while running. Reading the
 * wall clock during a pause would drain a session the user deliberately
 * stopped; reading the pause instant keeps the number exactly where they left
 * it, including after a reload.
 */
export function remainingSec(plannedEnd, pausedAt = 0, now = Date.now()) {
  const end = Number(plannedEnd);
  if (!Number.isFinite(end)) return 0;
  const at = Number(pausedAt) > 0 ? Number(pausedAt) : Number(now) || 0;
  return Math.max(0, (end - at) / 1000);
}

/**
 * Resuming a paused timed session shifts the whole window forward by the
 * length of the pause, so `startedAt` and `plannedEnd` stay the same distance
 * apart and no second is gained or lost. A missing pause or a clock set back
 * mid-pause leaves the window untouched.
 */
export function resumeWindow({ startedAt = 0, plannedEnd = 0, pausedAt = 0, now = 0 } = {}) {
  const start = Number(startedAt) || 0;
  const end = Number(plannedEnd) || 0;
  const paused = Number(pausedAt) || 0;
  const shift = paused > 0 ? Math.max(0, (Number(now) || 0) - paused) : 0;
  return { startedAt: start + shift, plannedEnd: end + shift, pausedAt: 0 };
}

export function freeExit(elapsedSec, freeSec = FREE_EXIT_SEC) {
  return Number(elapsedSec) < Number(freeSec);
}

/**
 * How long a session launched from a schedule block should run: the rest of
 * the occurrence, rounded up, clamped to something a person can finish.
 */
export function blockSessionMin(nowMs, startMs, endMs) {
  const end = Number(endMs);
  if (!Number.isFinite(end)) return 25;
  const from = Math.max(Number(nowMs) || 0, Number(startMs) || 0);
  const mins = Math.ceil((end - from) / 60000);
  return Math.max(5, Math.min(180, mins || 0));
}

/**
 * Minutes from rounds that finished before the current one. Each completed
 * round is already banked on its own; this is only the total to show when a
 * session ends mid-round (a break, or a strict session forfeiting the segment).
 */
export function completedRoundMinutes(minPerRound, roundIdx) {
  const min = Math.max(0, Number(minPerRound) || 0);
  const done = Math.max(0, (Number(roundIdx) || 1) - 1);
  return Math.round(min * done);
}

/**
 * What happens when a focus round ends.
 *
 * The chain is focus · break · focus · break · …, and the last round ends the
 * session instead of opening a break. One break length, one cycle count: a
 * Pomodoro is three numbers, not five. A session with no rounds (a plain timer)
 * finishes on its first round.
 */
export function afterRound({ rounds = 1, roundIdx = 1, breakMin = 0 } = {}) {
  const total = Math.max(1, Math.round(Number(rounds) || 1));
  const idx = Math.max(1, Math.round(Number(roundIdx) || 1));
  if (idx >= total) return { done: true, round: idx, breakMin: 0 };
  return {
    done: false,
    round: idx + 1,
    breakMin: Math.max(0, Math.round(Number(breakMin) || 0)),
  };
}

/**
 * How long the whole chain runs: every focus round plus the breaks between
 * them. The last round has no break after it, so a 3×25·5 Pomodoro is 85m, not
 * 90m. This is what the setup screen promises before you start.
 */
export function chainMinutes({ min = 0, breakMin = 0, rounds = 1 } = {}) {
  const total = Math.max(1, Math.round(Number(rounds) || 1));
  const focus = Math.max(0, Number(min) || 0);
  const rest = Math.max(0, Number(breakMin) || 0);
  return Math.round(focus * total + rest * (total - 1));
}

/**
 * The Pomodoro settings, migrated in one place. 1.28 dropped the short/long
 * pair for a single break, so a store written before it keeps its short break
 * and gains the default cycle count.
 */
export function pomoConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const focus = Math.max(1, Math.min(180, Math.round(Number(src.focus) || 25)));
  const rest = Math.max(1, Math.min(60, Math.round(Number(src.break ?? src.short) || 5)));
  const cycles = Math.max(1, Math.min(9, Math.round(Number(src.cycles) || 3)));
  return { focus, break: rest, cycles };
}

/**
 * What ending a session banks.
 *
 * A stopwatch has no round in progress — the run itself is the work — so its
 * seconds are never forfeited, not even in strict mode. A timed session keeps
 * every round it finished; strict forfeits only the round in progress. The
 * 20-second accident window (`discard`) writes nothing at all.
 */
export function sessionEnd({
  mode = 'timer',
  finished = false,
  discard = false,
  forfeit = false,
  breakEnd = false,
  seconds = 0,
  elapsedMs = 0,
  minPerRound = 0,
  roundIdx = 1,
} = {}) {
  const stop = mode === 'stop';
  const secs = stop ? Math.max(0, Math.round(Number(seconds) || 0)) : null;
  const banked = completedRoundMinutes(minPerRound, roundIdx);
  /* Strict only has a round to take back when the session is a timed round. */
  const strictForfeit = Boolean(forfeit) && !stop;
  let minutes;
  if (discard) minutes = 0;
  else if (stop) minutes = Math.round(secs / 60);
  else if (breakEnd || strictForfeit) minutes = banked;
  else if (finished) minutes = Math.round((Number(minPerRound) || 0) * Math.max(1, roundIdx));
  else minutes = Math.max(0, Math.round((Number(elapsedMs) || 0) / 60000));
  return {
    writeRecord: stop && !discard && !breakEnd,
    secs,
    minutes,
    discarded: Boolean(discard) || (strictForfeit && banked === 0),
    forfeited: strictForfeit && banked > 0,
    breakEnd: Boolean(breakEnd) && !discard,
  };
}
