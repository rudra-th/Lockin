/* Lockin core — the facts the home-screen glance is allowed to store.
   The widget lives outside the WebView, so it cannot read the store. What it
   keeps must be *facts* (dates, per-day numbers, block occurrences), never
   answers the app computed once (a countdown, "next" as a string). The app
   pushes these on every write; Android does the arithmetic at draw time.

   Pure functions: no DOM, no storage, no clock of its own. */

import { addDays, dateKey, daysUntil, parseKey } from './time.js';
import { KINDS, occurrencesBetween } from './schedule.js';

/** The next `days` local dates, today first, as "YYYY-MM-DD". */
function recentDays(now, days) {
  const today = dateKey(now);
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) out.push(addDays(today, -i));
  return out;
}

/**
 * Seven goals indexed 0=Sunday … 6=Saturday. Every weekday is covered by
 * looking at the coming week, so midnight can resolve tomorrow's target
 * without the app being open.
 */
export function goalWeek(now = new Date(), goalForDay = () => 0) {
  const week = new Array(7).fill(0);
  const today = dateKey(now);
  for (let i = 0; i < 7; i += 1) {
    const day = addDays(today, i);
    const weekday = parseKey(day).getDay();
    const min = Math.round(Number(goalForDay(day)) || 0);
    week[weekday] = Math.max(0, min);
  }
  return week;
}

/** Last seven days, oldest first. Each row keeps the goal it was measured against. */
export function days7(now, minutesOn, goalForDay) {
  return recentDays(now, 7).map((day) => ({
    day,
    min: Math.max(0, Math.round(Number(minutesOn(day)) || 0)),
    goal: Math.max(0, Math.round(Number(goalForDay(day)) || 0)),
  }));
}

/**
 * The next two weeks of block occurrences as absolute instants. The widget
 * picks the first one that starts after "now", so a block beginning at 16:30
 * flips the card at 16:30 — not on the next app launch.
 */
export function blockFacts(schedules, now = new Date(), { isSkipped = null, days = 14, cap = 48 } = {}) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const out = [];
  for (const occ of occurrencesBetween(schedules || [], now, end)) {
    if (isSkipped && isSkipped(occ)) continue;
    if (occ.end <= now) continue;
    out.push({
      start: occ.start.getTime(),
      end: occ.end.getTime(),
      name: String(occ.schedule.name || ''),
      kind: KINDS.includes(occ.schedule.kind) ? occ.schedule.kind : 'other',
    });
    if (out.length >= cap) break;
  }
  return out;
}

/** The most tasks one glance carries. The widget draws what fits. */
export const MAX_GLANCE_TASKS = 12;

/** Today's tasks as the widget shows them: just a title and a done flag. */
export function cleanTasks(tasks = []) {
  const out = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const title = String(task?.title ?? '').trim().slice(0, 100);
    if (!title) continue;
    out.push({ title, done: Boolean(task?.done ?? task?.doneAt) });
    if (out.length >= MAX_GLANCE_TASKS) break;
  }
  return out;
}

const IDLE_FOCUS = Object.freeze({
  live: false,
  phase: '',
  mode: '',
  until: 0,
  pausedAt: 0,
  startedAt: 0,
  elapsedMs: 0,
  round: 0,
  rounds: 0,
  breakMin: 0,
});

/**
 * A focus session reduced to facts: which phase, how long is left on the
 * clock (an instant, not a countdown string) and how much is already banked.
 * Returns `live: false` for a finished timer so a stale write never keeps a
 * dead session on the home screen.
 */
export function focusFacts(session, now = new Date()) {
  if (!session || !['running', 'paused', 'break'].includes(session.phase)) return { ...IDLE_FOCUS };
  const phase = session.phase;
  const mode = session.cfg?.mode === 'stop' ? 'stop' : 'timer';
  const until = Math.max(0, Math.round(Number(session.plannedEnd) || 0));
  const pausedAt = Math.max(0, Math.round(Number(session.pausedAt) || 0));
  const startedAt = Math.max(0, Math.round(Number(session.startedAt) || 0));
  const savedMs = Math.max(0, Math.round(Number(session.savedMs) || 0));
  const at = now.getTime();
  const live = phase === 'paused' || mode === 'stop' || until > at;
  if (!live) return { ...IDLE_FOCUS };

  const round = Math.max(0, Math.round(Number(session.roundIdx) || 0));
  const rounds = Math.max(0, Math.round(Number(session.cfg?.rounds) || 0));
  const breakMin = Math.max(0, Math.round(Number(session.breakKind) || 0));
  let elapsedMs;
  if (mode === 'stop') {
    elapsedMs = phase === 'running' ? savedMs + Math.max(0, at - (startedAt || at)) : savedMs;
  } else if (phase === 'paused') {
    elapsedMs = pausedAt > 0 && startedAt > 0 ? Math.max(0, pausedAt - startedAt) : 0;
  } else if (phase === 'break') {
    const total = breakMin * 60000;
    elapsedMs = Math.min(total, Math.max(0, at - (until - total)));
  } else {
    elapsedMs = startedAt > 0 ? Math.max(0, at - startedAt) : 0;
  }

  return {
    live: true,
    phase,
    mode,
    until: mode === 'stop' ? 0 : until,
    pausedAt,
    startedAt,
    elapsedMs: Math.round(elapsedMs),
    round,
    rounds,
    breakMin,
  };
}

/**
 * The whole snapshot. `profile` contributes the exam date (a fact); the
 * legacy answer-shaped fields are kept for one release so an APK that has not
 * updated still draws something real.
 */
export function glanceFacts({
  now = new Date(),
  schedules = [],
  isSkipped = null,
  minutesOn = () => 0,
  goalForDay = () => 0,
  streak = 0,
  profile = {},
  session = false,
  until = 0,
  focus = null,
  tasks = [],
  screenMinutes = 0,
} = {}) {
  const today = dateKey(now);
  const week = goalWeek(now, goalForDay);
  const rows = days7(now, minutesOn, goalForDay);
  const blocks = blockFacts(schedules, now, { isSkipped });
  const next = blocks.find((b) => b.start > now.getTime()) || null;

  const examDate = /^\d{4}-\d{2}-\d{2}$/.test(profile.examDate || '') ? profile.examDate : '';
  const examName = String(profile.exam || '');

  const liveFocus = focusFacts(focus, now);
  const hasFocus = focus !== null && focus !== undefined;
  const focusLive = hasFocus ? liveFocus.live : Boolean(session);

  let weekMinutes = 0;
  let weekMetDays = 0;
  for (const row of rows) {
    weekMinutes += row.min;
    if (row.min > 0 && row.min >= row.goal) weekMetDays += 1;
  }

  return {
    day: today,
    minutes: Math.max(0, Math.round(Number(minutesOn(today)) || 0)),
    goal: Math.max(1, Math.round(Number(goalForDay(today)) || 1)),
    streak: Math.max(0, Math.round(Number(streak) || 0)),
    goalWeek: week,
    examDate,
    examName,
    examWhen: examDate ? monthLabel(examDate) : '',
    screenDay: today,
    screenMinutes: Math.min(1440, Math.max(0, Math.round(Number(screenMinutes) || 0))),
    tasks: cleanTasks(tasks),
    days7: rows,
    blocks,
    session: Boolean(focusLive),
    until: hasFocus
      ? liveFocus.until
      : Math.max(0, Math.round(Number(until) || 0)),
    sessionPhase: focusLive ? liveFocus.phase : '',
    sessionMode: focusLive ? liveFocus.mode : '',
    sessionPausedAt: focusLive ? liveFocus.pausedAt : 0,
    sessionStartedAt: focusLive ? liveFocus.startedAt : 0,
    sessionElapsedMs: focusLive ? liveFocus.elapsedMs : 0,
    sessionRound: focusLive ? liveFocus.round : 0,
    sessionRounds: focusLive ? liveFocus.rounds : 0,
    sessionBreakMin: focusLive ? liveFocus.breakMin : 0,
    /* legacy answers, for an old APK — the new one ignores these */
    next: next ? `${next.name} · ${clockOf(next.start)}` : '',
    nextName: next ? next.name : '',
    nextStart: next ? clockOf(next.start) : '',
    nextEnd: next ? clockOf(next.end) : '',
    examDays: examDate ? daysUntil(examDate, now) : -1,
    weekMinutes,
    weekMetDays,
  };
}

function clockOf(at) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "January 2027" — the exam's month, a fact that never decays. */
function monthLabel(day) {
  return parseKey(day).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
