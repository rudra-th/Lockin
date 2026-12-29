/* Lockin core — pure schedule math.
   A schedule is a local-time block:

     { id, name, start: '06:30', end: '08:00', days: [1,2,3,4,5],
       enabled: true, alarm: true, endAlert: true, remind: 5,
       date: null, kind: 'study', lock: 'apps' }

   days are 0=Sunday … 6=Saturday. end < start crosses midnight.
   A weekly block recurs on `days`; a one-date block sets `date`
   ("YYYY-MM-DD") and then occurs on that date only.

   No DOM, no storage, no timezone library: this file is shared by the web
   app, the browser extension and the Android shell. */

import { dateKey, fmtMin, parseKey } from './time.js';

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS = [1, 2, 3, 4, 5];
export const WEEKEND = [0, 6];

/** What a block counts toward, and what it is allowed to lock. */
export const KINDS = ['study', 'sleep', 'rest', 'other'];
export const LOCKS = ['off', 'apps', 'phone'];

/** "HH:MM" → minutes after midnight, or null when malformed. */
export function parseHM(value) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** minutes after midnight → "HH:MM" (clamped to a day). */
export function toHM(minutes) {
  const m = Math.max(0, Math.min(1439, Math.round(minutes || 0)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Length of one occurrence in minutes; 0 when the times are unusable. */
export function spanMin(schedule) {
  const start = parseHM(schedule?.start);
  const end = parseHM(schedule?.end);
  if (start == null || end == null || start === end) return 0;
  return end > start ? end - start : end + 1440 - start;
}

/** Does the block begin on this local calendar day? */
export function occursOn(schedule, date) {
  if (!schedule || schedule.enabled === false) return false;
  if (spanMin(schedule) <= 0) return false;
  /* A one-date block is pinned to its date; `days` is only kept so old
     labels and validation keep working. */
  if (schedule.date) return schedule.date === dateKey(date);
  return Array.isArray(schedule.days) && schedule.days.includes(date.getDay());
}

/** Concrete start/end Dates for the occurrence that begins on `date`. */
export function occurrenceOn(schedule, date) {
  if (!occursOn(schedule, date)) return null;
  const startMin = parseHM(schedule.start);
  const endMin = startMin + spanMin(schedule);
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  const start = new Date(y, m, d, Math.floor(startMin / 60), startMin % 60, 0, 0);
  /* The end is built from wall-clock fields too, not by adding milliseconds to
     the start. On a DST change inside the block, adding 120 minutes moved a
     03:00 end to 04:00 and dragged the end alert and the blocking window with
     it; "ends at 03:00" is what the user wrote. */
  const dayShift = Math.floor(endMin / 1440);
  const rest = endMin % 1440;
  const end = new Date(y, m, d + dayShift, Math.floor(rest / 60), rest % 60, 0, 0);
  return { schedule, start, end };
}

/** All occurrences that begin on `date`, earliest first. `isSkipped(occ)` hides one. */
export function occurrencesOn(schedules, date, isSkipped = null) {
  return (schedules || [])
    .map((s) => occurrenceOn(s, date))
    .filter((occ) => occ && !(isSkipped && isSkipped(occ)))
    .sort((a, b) => a.start - b.start);
}

/**
 * Every occurrence that overlaps [from, to), including one that began the day
 * before. Used by the Android bridge to seed app-blocking windows: an overnight
 * block is still a block after midnight, and a window already running when the
 * app goes to the background must not be dropped.
 */
export function occurrencesBetween(schedules, from, to) {
  const out = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate() - 1);
  const last = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);

  for (; cursor <= last; cursor.setDate(cursor.getDate() + 1)) {
    for (const schedule of schedules || []) {
      const occ = occurrenceOn(schedule, cursor);
      if (!occ) continue;
      if (occ.end <= from || occ.start >= to) continue;
      out.push(occ);
    }
  }

  return out.sort((a, b) => a.start - b.start);
}

/**
 * The next block to care about: an ongoing one wins, otherwise the nearest
 * future start within the next eight days. `isSkipped(occ)` can hide a
 * dismissed occurrence without disabling the block itself.
 */
export function nextOccurrence(schedules, now = new Date(), isSkipped = null) {
  let ongoing = null;
  let upcoming = null;
  const skip = (occ) => Boolean(isSkipped && isSkipped(occ));

  for (const schedule of schedules || []) {
    if (!schedule || schedule.enabled === false) continue;

    for (const offset of [-1, 0]) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      const occ = occurrenceOn(schedule, day);
      if (!occ || skip(occ)) continue;
      if (occ.start <= now && now < occ.end) {
        if (!ongoing || occ.start > ongoing.start) ongoing = { ...occ, ongoing: true };
      }
    }

    for (let offset = 0; offset <= 8; offset += 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      const occ = occurrenceOn(schedule, day);
      if (!occ || occ.start <= now || skip(occ)) continue;
      if (!upcoming || occ.start < upcoming.start) upcoming = { ...occ, ongoing: false };
    }
  }

  return ongoing || upcoming;
}

/** When the "five minutes before" reminder should fire; null when off. */
export function reminderAt(occ, minutes) {
  if (!occ || !minutes) return null;
  return new Date(occ.start.getTime() - minutes * 60000);
}

/**
 * Alarm events between two instants, inclusive of `from`, exclusive of `to`.
 * Used by the web alarm loop and by the Android bridge to seed its alarms.
 * Returns [{ kind: 'remind' | 'start' | 'end', at: Date, occ }] in time order.
 * Per-block choice is applied here: `remind` > 0, `alarm !== false`,
 * `endAlert !== false`. `isSkipped(occ)` drops a dismissed occurrence.
 */
export function eventsBetween(schedules, from, to, isSkipped = null) {
  const events = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate() - 1);
  const last = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);

  for (; cursor <= last; cursor.setDate(cursor.getDate() + 1)) {
    for (const schedule of schedules || []) {
      const occ = occurrenceOn(schedule, cursor);
      if (!occ) continue;
      if (isSkipped && isSkipped(occ)) continue;

      const remind = reminderAt(occ, schedule.remind);
      if (remind && remind >= from && remind < to) {
        events.push({ kind: 'remind', at: remind, occ });
      }
      if (schedule.alarm !== false && occ.start >= from && occ.start < to) {
        events.push({ kind: 'start', at: occ.start, occ });
      }
      if (schedule.endAlert !== false && occ.end >= from && occ.end < to) {
        events.push({ kind: 'end', at: occ.end, occ });
      }
    }
  }

  return events.sort((a, b) => a.at - b.at);
}

/**
 * The newest unfired event of each kind in one batch.
 * The caller defines "fired".
 */
export function pickDueEvents(events, isFired) {
  const due = { start: null, end: null, remind: null };
  for (const ev of events) {
    if (isFired(ev)) continue;
    const slot = ev.kind === 'start' || ev.kind === 'end' ? ev.kind : 'remind';
    if (!due[slot] || ev.at > due[slot].at) due[slot] = ev;
  }
  return due;
}

/**
 * Every event in the batch that belongs to the same occurrence as `chosen`,
 * and is not later than it. A start absorbs the reminder that was already
 * due behind it; it must not absorb the block's own end.
 */
export function sameOccurrence(events, chosen) {
  if (!chosen) return [];
  const id = chosen.occ.schedule.id;
  const startMs = chosen.occ.start.getTime();
  return events.filter((ev) => ev.occ.schedule.id === id
    && ev.occ.start.getTime() === startMs
    && ev.at <= chosen.at);
}

/**
 * Monday 00:00 of the week containing `date`. The plan week is Monday-first
 * everywhere, even where `days` is Sunday-first.
 */
export function startOfWeek(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const back = (d.getDay() + 6) % 7; // Mon = 0 … Sun = 6
  d.setDate(d.getDate() - back);
  return d;
}

/** The seven Dates of the week starting at `start`, Monday first. */
export function weekDates(start = startOfWeek()) {
  const base = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    return d;
  });
}

/** One day's blocks: weekly ones that land on it, day blocks pinned to it. */
export function dayBlocks(schedules, date, isSkipped = null) {
  return occurrencesOn(schedules, date, isSkipped);
}

/** The fields a copy carries; id, date and replaces belong to the caller. */
function blockFields(schedule) {
  return {
    name: schedule.name,
    start: schedule.start,
    end: schedule.end,
    enabled: schedule.enabled !== false,
    alarm: schedule.alarm !== false,
    endAlert: schedule.endAlert !== false,
    remind: Math.max(0, Number(schedule.remind) || 0),
    kind: KINDS.includes(schedule.kind) ? schedule.kind : 'other',
    lock: LOCKS.includes(schedule.lock) ? schedule.lock : null,
  };
}

/**
 * Draft day blocks for putting one day onto other dates. Copying is local:
 * every draft is a one-date block, never a template change. A weekly block
 * already covering a destination is not copied, and a day block already there
 * (same name, times and kind) is not doubled. The caller saves the drafts.
 */
export function copyDayBlocks(schedules, from, dates, isSkipped = null) {
  const source = dayBlocks(schedules, from, isSkipped);
  const fromKey = dateKey(from);
  const out = [];

  for (const dest of dates || []) {
    const destKey = dateKey(dest);
    if (destKey === fromKey) continue;
    const existing = dayBlocks(schedules, dest);

    for (const occ of source) {
      const schedule = occ.schedule;
      if (schedule.date) {
        const dup = existing.some((o) => {
          const t = o.schedule;
          return t.name === schedule.name && t.start === schedule.start
            && t.end === schedule.end
            && (t.kind || 'other') === (schedule.kind || 'other');
        });
        if (dup) continue;
      } else if (existing.some((o) => o.schedule.id === schedule.id)) {
        continue; // the template already reaches this date
      }
      out.push({
        ...blockFields(schedule),
        date: destKey,
        days: [dest.getDay()],
        replaces: null,
      });
    }
  }

  return out;
}

/**
 * The structural change behind "repeat this day weekly": strip the weekday
 * from the weekly template, then offer the day's effective blocks as the
 * template's fresh rows. Pure — the caller saves, deletes and clears skips.
 */
export function repeatDayBlocks(schedules, date, isSkipped = null) {  const weekday = date.getDay();
  const occs = dayBlocks(schedules, date, isSkipped);
  const dayBlockIds = occs.filter((o) => o.schedule.date).map((o) => o.schedule.id);

  const updates = [];
  const deletes = [];
  for (const schedule of schedules || []) {
    if (schedule.date || !Array.isArray(schedule.days) || !schedule.days.includes(weekday)) continue;
    const days = schedule.days.filter((d) => d !== weekday);
    if (days.length) updates.push({ id: schedule.id, days });
    else deletes.push(schedule.id);
  }

  const creates = occs.map((occ) => ({
    ...blockFields(occ.schedule),
    date: null,
    days: [weekday],
    replaces: null,
  }));

  return { weekday, updates, deletes, dayBlockIds, creates };
}

/**
 * Promote one day's effective blocks to the seven-day template.
 * Deletes every weekly template, every dated stand-in whose `replaces`
 * points at one of them (all dates), and the source date's dated blocks.
 * Independent dated blocks on other dates stay.
 */
export function repeatDayEveryDay(schedules, date, isSkipped = null) {
  const source = dayBlocks(schedules, date, isSkipped);
  const weekday = date.getDay();
  if (!source.length) return { weekday, deletes: [], creates: [], sourceCount: 0 };

  /* Only the weekly rows that actually shape a day are replaced. A weekly
     block the user switched off is not part of this day, so it is not part of
     this decision either. */
  const oldWeekly = new Set((schedules || [])
    .filter((s) => !s.date && s.enabled !== false)
    .map((s) => s.id));
  const sourceKey = dateKey(date);
  const deletes = [];
  for (const s of schedules || []) {
    if ((!s.date && oldWeekly.has(s.id))
      || (s.replaces && oldWeekly.has(s.replaces))
      || s.date === sourceKey) deletes.push(s.id);
  }

  const creates = source.map((occ) => ({
    ...blockFields(occ.schedule),
    date: null,
    days: [...EVERY_DAY],
    replaces: null,
  }));

  return { weekday, deletes: [...new Set(deletes)], creates, sourceCount: source.length };
}

/** Every weekday index, Sunday-first like `days`. */
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** The date/days pair one editor scope writes. */
export function scopedScheduleFields(scope, { subject, weekday, days = [] } = {}) {
  if (scope === 'every') return { date: null, days: [...EVERY_DAY] };
  if (scope === 'day') return { date: subject, days: [weekday] };
  return {
    date: null,
    days: [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b),
  };
}

/** Minutes covered by a set of occurrences, with overlaps counted once. */
function unionMinutes(occs) {
  const spans = (occs || [])
    .filter((o) => o && o.start instanceof Date && o.end instanceof Date)
    .map((o) => [o.start.getTime(), o.end.getTime()])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);

  let total = 0;
  let from = null;
  let to = null;
  for (const [a, b] of spans) {
    if (from == null) { from = a; to = b; continue; }
    if (a > to) { total += to - from; from = a; to = b; } else if (b > to) to = b;
  }
  if (from != null) total += to - from;
  return Math.round(total / 60000);
}

/** Planned minutes for a day, however many blocks overlap. */
export function plannedMinutes(occs) {
  return unionMinutes(occs);
}

/** Planned minutes of one kind, so a floor can not be met by double-counting. */
export function kindMinutes(occs, kind) {
  return unionMinutes((occs || []).filter((o) => (o.schedule?.kind || 'other') === kind));
}

/** True when tomorrow has no enabled, unskipped block. */
export function tomorrowUnplanned(schedules, today = new Date(), isSkipped = null) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  return occurrencesOn(schedules, t, isSkipped).length === 0;
}

const SLEEP_NAME = /sleep|bed|night|nap/i;
const STUDY_NAME = /study|revis|homework|lecture|class|lesson|course|exam|paper|essay|read|math|chem|phys|bio|english|history|geography|science|art|music|business|economics|psychology|law|computing|\bwork\b|\bfocus\b/i;

/**
 * A conservative first guess for a block's kind, used once on migration and
 * as the editor's default. Always editable; never trusted over a real value.
 */
export function inferKind(name) {
  const s = String(name || '');
  if (SLEEP_NAME.test(s)) return 'sleep';
  if (STUDY_NAME.test(s)) return 'study';
  return 'other';
}

/** Human label for a day set: "Every day", "Weekdays", "Mon–Sat", "Mon · Wed · Fri". */
export function daysLabel(days) {
  const set = [...new Set((days || []).filter((d) => d >= 0 && d <= 6))].sort();
  if (!set.length) return 'No days';
  if (set.length === 7) return 'Every day';
  if (set.length === 5 && WEEKDAYS.every((d) => set.includes(d))) return 'Weekdays';
  if (set.length === 2 && WEEKEND.every((d) => set.includes(d))) return 'Weekends';
  /* Consecutive days read as a range; a run of four names wraps mid-row. */
  const runs = [];
  for (const d of set) {
    const last = runs[runs.length - 1];
    if (last && d === last[1] + 1) last[1] = d;
    else runs.push([d, d]);
  }
  return runs.map(([a, b]) => (a === b ? DAYS[a] : `${DAYS[a]}–${DAYS[b]}`)).join(' · ');
}

/** "06:30 – 08:00 · 1h 30m" for rows and sheets. */
export function spanLabel(schedule) {
  const span = spanMin(schedule);
  return `${schedule.start} – ${schedule.end}${span ? ` · ${fmtMin(span)}` : ''}`;
}

/** Is `date` one of the schedule's days, or its pinned date? (enabled state ignored) */
export function dayOn(schedule, date) {
  if (schedule?.date) return schedule.date === dateKey(date);
  return Array.isArray(schedule?.days) && schedule.days.includes(date.getDay());
}

/** "YYYY-MM-DD" when it is a real local date, otherwise null. */
function cleanDateKey(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dateKey(d) === `${m[1]}-${m[2]}-${m[3]}` ? dateKey(d) : null;
}

/**
 * First existing block that would overlap `candidate` on any of `dates`.
 * Checked across midnight from the day before and into the day after, so a
 * block that crosses midnight blocks its morning and evening edges too.
 * `ignoreIds` covers the block being edited and any stand-in it replaces;
 * `isSkipped(occ)` lets a skipped occurrence stop counting. Returns
 * `{ schedule, date }` or null. Touching edges are not an overlap.
 */
export function findScheduleOverlap(schedules, candidate, dates, { ignoreIds = [], isSkipped = null } = {}) {
  if (!candidate || parseHM(candidate.start) == null || spanMin(candidate) <= 0) return null;
  const ignore = new Set(ignoreIds.filter(Boolean));
  if (candidate.id) ignore.add(candidate.id);
  for (const when of dates || []) {
    const d = when instanceof Date ? when : parseKey(when);
    if (!d || Number.isNaN(d.getTime())) continue;
    const key = dateKey(d);
    const cand = occurrenceOn({ ...candidate, id: '', date: key, days: [d.getDay()], enabled: true }, d);
    if (!cand) continue;
    for (const shift of [-1, 0, 1]) {
      const anchor = new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift);
      for (const s of schedules || []) {
        if (!s || s.enabled === false || ignore.has(s.id)) continue;
        const occ = occurrenceOn(s, anchor);
        if (!occ || (isSkipped && isSkipped(occ))) continue;
        if (occ.start < cand.end && occ.end > cand.start) {
          return { schedule: s, date: key };
        }
      }
    }
  }
  return null;
}

/**
 * Clean untrusted input (old backups, hand-edited JSON) into a schedule.
 * Returns null when the times or days cannot work. An empty id is left for
 * the store to fill, so this stays free of storage concerns.
 */
export function normalizeSchedule(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const start = parseHM(raw.start);
  const end = parseHM(raw.end);
  if (start == null || end == null || start === end) return null;

  const name = String(raw.name || '').trim().slice(0, 40) || 'Untitled block';

  /* A one-date block is pinned to its date and its weekday follows from it.
     A bad date falls back to the weekly days rather than losing the block. */
  const date = cleanDateKey(raw.date);
  let days;
  if (date) {
    days = [parseKey(date).getDay()];
  } else {
    days = [...new Set((Array.isArray(raw.days) ? raw.days : [])
      .map(Number)
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
      .sort();
    if (!days.length) return null;
  }

  const remind = Math.round(Number(raw.remind));
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    name,
    start: toHM(start),
    end: toHM(end),
    days,
    date,
    enabled: raw.enabled !== false,
    alarm: raw.alarm !== false,
    endAlert: raw.endAlert !== false,
    remind: Number.isFinite(remind) ? Math.max(0, Math.min(60, remind)) : 5,
    kind: KINDS.includes(raw.kind) ? raw.kind : inferKind(name),
    /* null means "predates per-block locks": keep the old global blocking. */
    lock: LOCKS.includes(raw.lock) ? raw.lock : null,
    replaces: typeof raw.replaces === 'string' && raw.replaces ? raw.replaces : null,
    createdAt: Number(raw.createdAt) || Date.now(),
  };
}
