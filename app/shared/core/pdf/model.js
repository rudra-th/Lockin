/* The printable timetable model. Pure: a PDF page, an import review and the
   embedded payload all read the same numbers. */

import {
  startOfWeek, weekDates, dayBlocks, spanMin, parseHM,
} from '../schedule.js';
import { dateKey, parseKey } from '../time.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

function monthLabel(date) {
  return MONTHS[date.getMonth()];
}

function weekTitle(start) {
  const a = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) {
    return `${a.getDate()}–${b.getDate()} ${monthLabel(a)} ${a.getFullYear()}`;
  }
  if (a.getFullYear() === b.getFullYear()) {
    return `${a.getDate()} ${monthLabel(a).slice(0, 3)} – ${b.getDate()} ${monthLabel(b).slice(0, 3)} ${a.getFullYear()}`;
  }
  return `${a.getDate()} ${monthLabel(a).slice(0, 3)} ${a.getFullYear()} – ${b.getDate()} ${monthLabel(b).slice(0, 3)} ${b.getFullYear()}`;
}

function dayTitleOf(date) {
  const long = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${long[date.getDay()]} ${date.getDate()} ${monthLabel(date)} ${date.getFullYear()}`;
}

function normalizedStart(weekStart) {
  if (weekStart instanceof Date) return startOfWeek(weekStart);
  if (typeof weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
    return startOfWeek(parseKey(weekStart));
  }
  return startOfWeek();
}

function legendFor(days) {
  const byName = new Map();
  for (const day of days) {
    for (const block of day.blocks) {
      const key = block.name.trim().toLowerCase() || 'untitled block';
      const row = byName.get(key);
      const minutes = block.end - block.start;
      if (row) row.minutes += minutes;
      else byName.set(key, { name: block.name, kind: block.kind, minutes });
    }
  }
  return [...byName.values()].sort((a, b) => b.minutes - a.minutes
    || a.name.localeCompare(b.name));
}

function windowFor(days) {
  let min = Infinity;
  let max = -Infinity;
  for (const day of days) {
    for (const block of day.blocks) {
      min = Math.min(min, block.start);
      max = Math.max(max, Math.min(block.end, 1440));
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return { from: 480, to: 1080 };
  let from = Math.max(0, Math.floor(min / 60) * 60 - 60);
  let to = Math.min(1440, Math.ceil(max / 60) * 60 + 60);
  if (to - from < 360) {
    to = Math.min(1440, from + 360);
    if (to - from < 360) from = Math.max(0, to - 360);
  }
  return { from, to };
}

/**
 * The printable day model. Week to Monday-first 7 days; day to one date.
 * Block minutes can exceed 1440 for a cross-midnight block.
 */
export function pdfModel({
  schedules = [], weekStart = startOfWeek(), scope = 'week',
  selected = null, isSkipped = null,
} = {}) {
  const start = normalizedStart(weekStart);
  const week = weekDates(start);
  const wanted = scope === 'day' && selected
    ? week.filter((d) => dateKey(d) === selected)
    : week;
  const days = (wanted.length ? wanted : week).map((date) => {
    const blocks = dayBlocks(schedules, date, isSkipped).map((occ) => {
      const begin = parseHM(occ.schedule.start);
      return {
        name: String(occ.schedule.name || '').trim().slice(0, 40) || 'Untitled block',
        start: begin,
        end: begin + spanMin(occ.schedule),
        kind: occ.schedule.kind || 'other',
      };
    }).sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
    return { date: dateKey(date), weekday: date.getDay(), blocks };
  });
  const total = days.reduce((n, day) => n + day.blocks.length, 0);
  const title = scope === 'day' && days.length === 1
    ? dayTitleOf(parseKey(days[0].date))
    : weekTitle(start);
  return {
    scope: scope === 'day' ? 'day' : 'week',
    weekStart: dateKey(start),
    selected: scope === 'day' ? days[0]?.date || null : null,
    title,
    days,
    legend: legendFor(days),
    window: windowFor(days),
    total,
  };
}
