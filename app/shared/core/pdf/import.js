/* Map a parsed timetable into the week the user is looking at. Parsed dates
   are display-only: nothing is ever written outside the visible week. */

import {
  inferKind, occurrencesBetween, startOfWeek, toHM, KINDS,
} from '../schedule.js';
import { dateKey } from '../time.js';

function weekdayDate(start, weekday) {
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + ((weekday + 6) % 7));
}

function overlapsWeek(occurrences) {
  const map = new Map();
  for (const occ of occurrences) {
    const key = dateKey(occ.start);
    if (!map.has(key)) map.set(key, []);
    const startMin = occ.start.getHours() * 60 + occ.start.getMinutes();
    const span = Math.round((occ.end - occ.start) / 60000);
    map.get(key).push({ start: startMin, end: startMin + span });
  }
  return map;
}

/** The part of every existing block that falls on one date, overnight carry included. */
function rangesOn(map, date) {
  const out = (map.get(date) || [])
    .map((r) => ({ start: r.start, end: Math.min(r.end, 1440) }))
    .filter((r) => r.end > r.start);
  /* A 23:00–01:00 block is filed under the day it starts; its last hour is
     still hours on the next date, and an import there must see it. */
  const prev = new Date(`${date}T00:00:00`);
  prev.setDate(prev.getDate() - 1);
  for (const r of map.get(dateKey(prev)) || []) {
    if (r.end > 1440) out.push({ start: 0, end: r.end - 1440 });
  }
  return out;
}

/**
 * Map parsed blocks into the visible week. `scope` is 'week' (Every week)
 * or 'this' (This week). Payload kinds win when present and valid.
 */
export function mapImport(parsed, {
  weekStart = startOfWeek(), scope = 'week', schedules = [],
  isSkipped = null, kindOf = inferKind,
} = {}) {
  const start = startOfWeek(weekStart instanceof Date ? weekStart : new Date(`${weekStart}T00:00:00`));
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  const existing = overlapsWeek(occurrencesBetween(schedules, start, end));
  const blocks = [];
  let duplicates = 0;
  let overlaps = 0;

  for (const day of parsed?.days || []) {
    const weekday = Number(day.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) continue;
    const date = dateKey(weekdayDate(start, weekday));
    for (const block of day.blocks || []) {
      const begin = Number(block.start);
      const finish = Number(block.end);
      if (!Number.isFinite(begin) || !Number.isFinite(finish) || begin < 0 || begin >= finish) continue;
      const name = (String(block.name || '').trim().slice(0, 40)) || 'Untitled block';
      const kind = KINDS.includes(block.kind) ? block.kind
        : (KINDS.includes(kindOf(name)) ? kindOf(name) : 'other');
      const startHM = toHM(begin);
      const endHM = toHM(finish % 1440);
      const weekly = scope !== 'this';

      const duplicate = schedules.some((s) => {
        if (String(s.name || '').trim().toLowerCase() !== name.toLowerCase()) return false;
        if (s.start !== startHM || s.end !== endHM) return false;
        return weekly ? (!s.date && Array.isArray(s.days) && s.days.includes(weekday)) : s.date === date;
      });
      if (duplicate) { duplicates += 1; continue; }

      if (scope === 'this') {
        blocks.push({
          name, start: startHM, end: endHM, days: [weekday], date,
          enabled: true, alarm: true, endAlert: true, remind: 0, kind, lock: 'off',
        });
      } else {
        blocks.push({
          name, start: startHM, end: endHM, days: [weekday], date: null,
          enabled: true, alarm: true, endAlert: true, remind: 0, kind, lock: 'off',
        });
      }

      const ranges = rangesOn(existing, date);
      const dayEnd = Math.min(finish, 1440);
      for (const range of ranges) {
        if (begin < range.end && dayEnd > range.start) { overlaps += 1; break; }
      }
    }
  }

  const capped = blocks.slice(0, 200);
  return { blocks: capped, duplicates, overlaps: Math.min(overlaps, capped.length) };
}
