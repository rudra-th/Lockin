/* Lockin core — pure insight math for Progress and the end-of-day debrief.
   No DOM, no storage, no timezone library: tests run it under Node. */

import { addDays, dateKey, parseKey, todayKey } from './time.js';

export const MINUTE = 60_000;

/** Minutes a focus session counts for. */
export function sessionMins(s) {
  if (!s) return 0;
  if (Number.isFinite(Number(s.secs))) return Math.max(0, Number(s.secs) / 60);
  const a = Number(s.start);
  const b = Number(s.end);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, (b - a) / MINUTE);
}

/** Only real, kept focus sessions count anywhere in Insights. */
export function focusSessions(sessions) {
  return (sessions || []).filter((s) => s && s.kind === 'focus' && !s.voided);
}

/**
 * Focus minutes by the hour a session started, 0..23.
 * A session that starts at 18:40 belongs to the 18:00 bin.
 */
export function goldenHours(sessions) {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, mins: 0, count: 0 }));
  for (const s of focusSessions(sessions)) {
    const mins = sessionMins(s);
    if (mins <= 0) continue;
    const at = new Date(Number(s.start));
    if (Number.isNaN(at.getTime())) continue;
    const bin = hours[at.getHours()];
    bin.mins += mins;
    bin.count += 1;
  }
  return hours.map((bin) => ({ ...bin, mins: Math.round(bin.mins) }));
}

/** Peak hour, the top few hours, and whether there is anything to show. */
export function goldenSummary(sessions) {
  const hours = goldenHours(sessions);
  const totalMins = hours.reduce((sum, h) => sum + h.mins, 0);
  const ranked = hours
    .filter((h) => h.mins > 0)
    .slice()
    .sort((a, b) => b.mins - a.mins || a.hour - b.hour);
  const peak = ranked[0] || null;
  return {
    hours,
    totalMins,
    peak,
    top: ranked.slice(0, 3),
    hasData: totalMins > 0,
  };
}

/** "18:00" label for a golden hour bin. */
export function hourLabel(hour) {
  const h = Math.max(0, Math.min(23, Math.round(Number(hour) || 0)));
  return `${String(h).padStart(2, '0')}:00`;
}

/** One planned-vs-actual row: planned and actual minutes. */
export function adherenceRow(row) {
  const planned = Math.max(0, Math.round(Number(row?.planned) || 0));
  const actual = Math.max(0, Math.round(Number(row?.actual) || 0));
  const pct = planned > 0 ? Math.round((actual / planned) * 100) : 0;
  return {
    ...row,
    planned,
    actual,
    pct,
    delta: actual - planned,
    met: planned > 0 && pct >= 80,
  };
}

/** Plan-vs-reality adherence: reality against the block time planned. */
/** Minutes a planned block covers. Store blocks use half-hour slots s/e;
    callers may also pass `mins` directly. */
export function blockMins(b) {
  if (!b) return 0;
  if (Number.isFinite(Number(b.mins))) return Math.max(0, Number(b.mins));
  return Math.max(0, (Number(b.e) - Number(b.s)) * 30) || 0;
}

export function adherenceRows({ days = [], sessions = [], blocksOn = null, day }) {
  const sessionsByDay = new Map();
  for (const s of focusSessions(sessions)) {
    const key = s.day || dateKey(new Date(Number(s.start)));
    sessionsByDay.set(key, (sessionsByDay.get(key) || 0) + sessionMins(s));
  }
  const keys = days.length ? days : [];
  if (!keys.length && day) keys.push(day);
  return keys.map((key) => {
    const dayBlocks = typeof blocksOn === 'function' ? blocksOn(key) || [] : [];
    const planned = dayBlocks
      .filter((b) => b && b.kind !== 'sleep')
      .reduce((sum, b) => sum + blockMins(b), 0);
    const actual = Math.round(sessionsByDay.get(key) || 0);
    return adherenceRow({ day: key, planned, actual });
  });
}

export function adherenceSummary(rows) {
  const list = (rows || []).map(adherenceRow);
  const planned = list.reduce((sum, r) => sum + r.planned, 0);
  const actual = list.reduce((sum, r) => sum + r.actual, 0);
  return {
    rows: list,
    planned,
    actual,
    pct: planned > 0 ? Math.round((actual / planned) * 100) : 0,
    days: list.length,
    metDays: list.filter((r) => r.met).length,
  };
}

/* ---------- monthly wrapped ---------- */

export function monthKeyOf(day = todayKey()) {
  return String(day).slice(0, 7);
}

export function monthRange(monthKey) {
  const key = /^\d{4}-\d{2}$/.test(String(monthKey)) ? String(monthKey) : monthKeyOf();
  const [y, m] = key.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(y, m, 0).getDate();
  const end = `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
  return { monthKey: key, start, end, days: last };
}

export function shiftMonth(monthKey, n) {
  const { monthKey: key } = monthRange(monthKey);
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(monthKey) {
  const { start } = monthRange(monthKey);
  return parseKey(start).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/**
 * A month of focus, rolled into one card.
 * `goalFor(day)` (or goalMin) gives the day's target; today and future days are
 * not counted as missed target days.
 */
export function monthWrapped({
  monthKey = monthKeyOf(),
  today = todayKey(),
  sessions = [],
  tasks = [],
  goalFor = null,
  goalMin = 120,
} = {}) {
  const range = monthRange(monthKey);
  const goalOn = typeof goalFor === 'function'
    ? (day) => Math.max(1, Math.round(Number(goalFor(day)) || Number(goalMin) || 120))
    : () => Math.max(1, Math.round(Number(goalMin) || 120));

  const byDay = new Map();
  for (const s of focusSessions(sessions)) {
    const key = s.day || dateKey(new Date(Number(s.start)));
    if (key < range.start || key > range.end) continue;
    byDay.set(key, (byDay.get(key) || 0) + sessionMins(s));
  }

  const elapsedEnd = today < range.end ? today : range.end;
  const elapsedDays = today < range.start ? 0 : Math.max(0, dayCount(range.start, elapsedEnd));
  let total = 0;
  let focusDays = 0;
  let targetDays = 0;
  let bestDay = null;
  let bestMins = 0;
  let streak = 0;
  let running = 0;

  for (let key = range.start; key <= range.end; key = addDays(key, 1)) {
    const mins = Math.round(byDay.get(key) || 0);
    const met = mins > 0 && mins >= goalOn(key);
    const counted = key <= today;
    total += counted ? mins : 0;
    if (counted) {
      if (mins > 0) focusDays += 1;
      if (met) {
        targetDays += 1;
        running += 1;
        if (running > streak) streak = running;
      } else if (key < today) {
        running = 0;
      }
    }
    if (counted && mins > bestMins) {
      bestMins = mins;
      bestDay = key;
    }
  }

  const prevRange = monthRange(shiftMonth(range.monthKey, -1));
  const prevTotal = sessions
    .filter((s) => s && s.kind === 'focus' && !s.voided)
    .filter((s) => {
      const key = s.day || dateKey(new Date(Number(s.start)));
      return key >= prevRange.start && key <= prevRange.end;
    })
    .reduce((sum, s) => sum + sessionMins(s), 0);

  const doneTasks = (tasks || [])
    .filter((t) => t && t.doneAt && String(t.date || '').slice(0, 7) === range.monthKey)
    .sort((a, b) => Number(b.doneAt) - Number(a.doneAt));

  const golden = goldenSummary(sessions.filter((s) => {
    const key = s.day || dateKey(new Date(Number(s.start)));
    return key >= range.start && key <= range.end;
  }));

  const prev = Math.round(prevTotal);
  return {
    ...range,
    label: monthLabel(range.monthKey),
    today,
    elapsedDays,
    total: Math.round(total),
    minsByDay: Object.fromEntries(byDay),
    focusDays,
    targetDays,
    average: elapsedDays > 0 ? Math.round(total / elapsedDays) : 0,
    bestDay,
    bestMins: Math.round(bestMins),
    streak,
    bestHour: golden.peak ? golden.peak.hour : null,
    bestHourMins: golden.peak ? golden.peak.mins : 0,
    prevTotal: prev,
    changePct: prev > 0 ? Math.round(((total - prev) / prev) * 100) : null,
    tasksDone: doneTasks.length,
    topTask: doneTasks[0]?.title || null,
    hasData: total > 0,
  };
}

function dayCount(start, end) {
  const a = parseKey(start).getTime();
  const b = parseKey(end).getTime();
  return Math.round((b - a) / 86_400_000) + 1;
}

/* ---------- end-of-day reflection ---------- */

export function daySummary({ day = todayKey(), sessions = [], blocks = [], tasks = [] } = {}) {
  const actual = Math.round(focusSessions(sessions)
    .filter((s) => (s.day || dateKey(new Date(Number(s.start)))) === day)
    .reduce((sum, s) => sum + sessionMins(s), 0));
  const planned = (blocks || [])
    .filter((b) => b && b.kind !== 'sleep')
    .reduce((sum, b) => sum + blockMins(b), 0);
  const done = (tasks || []).filter((t) => t && t.date === day && t.doneAt).length;
  const open = (tasks || []).filter((t) => t && t.date === day && !t.doneAt).length;
  return {
    day,
    actual,
    planned,
    pct: planned > 0 ? Math.round((actual / planned) * 100) : 0,
    met: planned > 0 && actual >= planned * 0.8,
    tasksDone: done,
    tasksOpen: open,
  };
}
