/* Lockin core — the Plan paint grid.

   The grid is a 24-hour day cut into two 12-hour columns of 15-minute slots.
   This file owns the arithmetic behind a gesture, not the DOM:

   - draft blocks are the day's editable blocks in minutes after midnight;
   - paint / move / resize change a draft list atomically from a base;
   - planDayCommit turns the final draft list back into schedule changes, so
     a weekly block is never rewritten by a day edit: it becomes a one-date
     stand-in and the weekly occurrence is skipped for that day.

   A block that crosses midnight is not editable in the grid; the view shows
   it in two night segments and sends taps to the block editor. */

import { parseHM, toHM, spanMin } from './schedule.js';
import { parseKey } from './time.js';

export const SLOT_MIN = 15;
export const DAY_MIN = 1440;
export const SLOTS = DAY_MIN / SLOT_MIN;
export const COL_MIN = DAY_MIN / 2;
export const COL_SLOTS = COL_MIN / SLOT_MIN;

/** "HH:MM" as minutes after midnight; null when malformed. */
export function hmToMin(value) {
  return parseHM(value);
}

/** Minutes for a block's end, with 00:00 meaning the end of the day. */
export function blockEndMin(schedule) {
  const start = parseHM(schedule?.start);
  if (start == null) return null;
  return start + spanMin(schedule);
}

/** Minutes back to "HH:MM", where 1440 is midnight at the end of the day. */
export function minToHM(minutes) {
  const m = Math.round(Number(minutes) || 0);
  return m >= DAY_MIN ? '00:00' : toHM(m);
}

/** Does this block run past midnight into the next day? */
export function crossesMidnight(schedule) {
  const end = blockEndMin(schedule);
  return end != null && end > DAY_MIN;
}

/** The part of a crossing block that belongs to its own date. */
export function todayPart(schedule) {
  const start = parseHM(schedule?.start);
  if (start == null) return null;
  return { start, end: Math.min(blockEndMin(schedule), DAY_MIN) };
}

/** The part of a crossing block that belongs to the next date, or null. */
export function carryPart(schedule) {
  const end = blockEndMin(schedule);
  if (end == null || end <= DAY_MIN) return null;
  return { start: 0, end: end - DAY_MIN };
}

/** A block's own minutes, clamped to one day, or null when unusable. */
export function blockSpan(schedule) {
  const start = parseHM(schedule?.start);
  const end = blockEndMin(schedule);
  if (start == null || end == null || end <= start) return null;
  return { start, end: Math.min(end, DAY_MIN) };
}

const sortDrafts = (list) => list.slice().sort((a, b) => a.start - b.start || a.end - b.end);

/**
 * Cut [start, end) out of every draft except `keepKey`.
 * A block that straddles the cut is split; the second half gets a new key.
 */
export function cutDraft(list, start, end, keepKey = '') {
  const from = Math.max(0, Math.min(DAY_MIN, Number(start)));
  const to = Math.max(from, Math.min(DAY_MIN, Number(end)));
  if (to <= from) return list;

  const out = [];
  for (const b of list || []) {
    if (b.key === keepKey) { out.push(b); continue; }
    if (b.end <= from || b.start >= to) { out.push(b); continue; }
    if (b.start < from) out.push({ ...b, end: from });
    if (b.end > to) out.push({ ...b, key: `${b.key}@${to}`, start: to });
  }
  return sortDrafts(out);
}

/** Fold touching blocks that are the same brush and safe to merge. */
function mergeDrafts(list) {
  const out = [];
  for (const b of sortDrafts(list)) {
    const prev = out[out.length - 1];
    const mergeable = prev && prev.end === b.start && prev.kind === b.kind
      && prev.name === b.name && (prev.lock || 'off') === (b.lock || 'off')
      && prev.origin !== 'weekly' && b.origin !== 'weekly';
    if (mergeable) {
      /* A new object, never a write into `prev`: the list the gesture started
         from is the same array, and mutating it made planDayCommit see its own
         result as the starting point and emit nothing. */
      out[out.length - 1] = {
        ...prev,
        end: b.end,
        alarm: prev.alarm && b.alarm,
        endAlert: prev.endAlert && b.endAlert,
      };
    } else {
      out.push(b);
    }
  }
  return out;
}

/**
 * Paint every slot from `fromSlot` to `toSlot` with one activity, or erase when
 * `brush` is null. The range is painted from the base list in one go, so a
 * back-and-forth drag always lands on the same result.
 */
export function paintDraft(list, brush, fromSlot, toSlot, key = 'paint') {
  const lo = Math.max(0, Math.min(SLOTS - 1, Math.min(fromSlot, toSlot)));
  const hi = Math.max(0, Math.min(SLOTS - 1, Math.max(fromSlot, toSlot)));
  const start = lo * SLOT_MIN;
  const end = (hi + 1) * SLOT_MIN;
  const cut = cutDraft(list, start, end);
  if (!brush) return cut;

  cut.push({
    key,
    origin: 'new',
    scheduleId: null,
    name: brush.name,
    kind: brush.kind,
    start,
    end,
    alarm: brush.alarm !== false,
    endAlert: brush.endAlert !== false,
    remind: Math.max(0, Number(brush.remind) || 0),
    lock: brush.lock || 'off',
  });
  return mergeDrafts(cut);
}

/** Move a block to a new start, keeping its length and cutting what it lands on. */
export function moveDraft(list, key, start) {
  const b = (list || []).find((x) => x.key === key);
  if (!b) return list;
  const len = b.end - b.start;
  const next = Math.max(0, Math.min(DAY_MIN - len, Math.round(Number(start) / SLOT_MIN) * SLOT_MIN));
  if (next === b.start) return list;
  const cut = cutDraft(list, next, next + len, key);
  return sortDrafts(cut.map((x) => (x.key === key ? { ...x, start: next, end: next + len } : x)));
}

/** Drag one edge to a new minute; a block keeps at least one slot. */
export function resizeDraft(list, key, edge, minute) {
  const b = (list || []).find((x) => x.key === key);
  if (!b) return list;
  const value = Math.round(Number(minute) / SLOT_MIN) * SLOT_MIN;
  const start = edge === 'start'
    ? Math.max(0, Math.min(b.end - SLOT_MIN, value))
    : b.start;
  const end = edge === 'end'
    ? Math.max(b.start + SLOT_MIN, Math.min(DAY_MIN, value))
    : b.end;
  if (start === b.start && end === b.end) return list;
  const cut = cutDraft(list, start, end, key);
  return sortDrafts(cut.map((x) => (x.key === key ? { ...x, start, end } : x)));
}

/** The block covering a minute, if any. */
export function blockAt(list, minute) {
  return sortDrafts(list || []).find((b) => minute >= b.start && minute < b.end) || null;
}

function createFields(draft, date, weekday, replaces) {
  return {
    name: draft.name,
    start: minToHM(draft.start),
    /* A draft painted across the whole day would end as "00:00", which the
       store reads as a zero-length block and rejects without a word. One
       minute short of midnight is the honest representation. */
    end: draft.start <= 0 && draft.end >= DAY_MIN ? '23:59' : minToHM(draft.end),
    days: [weekday],
    date,
    enabled: true,
    alarm: draft.alarm !== false,
    endAlert: draft.endAlert !== false,
    remind: Math.max(0, Number(draft.remind) || 0),
    kind: draft.kind || 'other',
    lock: draft.lock || 'off',
    replaces,
  };
}

/**
 * Turn the final draft list into the smallest set of schedule changes.
 *
 * `before` is the draft list the gesture started with. Dated blocks are
 * updated or deleted in place. A weekly block that changed or vanished is
 * skipped for the date; every surviving piece of it becomes a one-date
 * stand-in, so the weekly template is never touched.
 */
export function planDayCommit(date, drafts, before) {
  const weekday = parseKey(date).getDay();
  const updates = [];
  const creates = [];
  const deletes = [];
  const skips = new Set();

  const partsOf = (origin, id) => (drafts || [])
    .filter((d) => d.origin === origin && d.scheduleId === id)
    .sort((a, b) => a.start - b.start);

  for (const b of before || []) {
    const parts = partsOf(b.origin, b.scheduleId);

    if (b.origin === 'dated') {
      if (!parts.length) {
        deletes.push(b.scheduleId);
        /* A stand-in that disappears must not silently reveal the weekly
           occurrence it stood in for; the occurrence stays skipped. */
        if (b.replaces) skips.add(b.replaces);
        continue;
      }
      const first = parts[0];
      if (first.start !== b.start || first.end !== b.end) {
        updates.push({
          id: b.scheduleId,
          start: minToHM(first.start),
          end: minToHM(first.end),
        });
      }
      for (let i = 1; i < parts.length; i += 1) {
        creates.push(createFields(parts[i], date, weekday, b.replaces || null));
      }
      continue;
    }

    /* Weekly: an untouched block stays a template occurrence. */
    if (!parts.length) {
      skips.add(b.scheduleId);
      continue;
    }
    const unchanged = parts.length === 1
      && parts[0].start === b.start && parts[0].end === b.end;
    if (unchanged) continue;

    skips.add(b.scheduleId);
    for (const part of parts) {
      creates.push(createFields(part, date, weekday, b.scheduleId));
    }
  }

  for (const d of drafts || []) {
    if (d.origin === 'new') creates.push(createFields(d, date, weekday, null));
  }

  return { updates, creates, deletes, skips: [...skips] };
}
