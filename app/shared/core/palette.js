/* Lockin — the activity palette.

   A brush is a name, a kind and the alert fields painting copies onto a
   block. Saved activities (`act_…`) are device-local palette entries; the
   five starters always exist so an empty plan can still be painted. Brushes
   dedupe by lowercased name + kind, never by alert settings: two "Classes"
   blocks with different reminders are one colour and one chip. */

import { KINDS, spanMin } from './schedule.js';

export const MAX_ACTIVITY_NAME = 24;

export const STARTERS = [
  { name: 'Study', kind: 'study' },
  { name: 'Classes', kind: 'study' },
  { name: 'Sleep', kind: 'sleep' },
  { name: 'Rest', kind: 'rest' },
  { name: 'Misc', kind: 'other' },
];

function cleanName(raw) {
  return String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ');
}

/** One of the four real kinds; anything else is "other". */
export function kindOf(value) {
  return KINDS.includes(value) ? value : 'other';
}

/** Only act_ entries are palette activities; legacy seeds are ignored. */
export function isPaletteActivity(entry) {
  return Boolean(entry && typeof entry.id === 'string' && entry.id.startsWith('act_'));
}

/** The identity a brush chip is deduped by. */
export function activityKey(entry) {
  return `${cleanName(entry && entry.name).toLowerCase()}|${kindOf(entry && entry.kind)}`;
}

/**
 * Validate a new name against the starters and saved activities.
 * Returns { ok, name, error }; `name` is the trimmed form to save.
 */
export function validateActivityName(raw, activities = []) {
  const name = cleanName(raw);
  if (!name) return { ok: false, name, error: 'Give the activity a name.' };
  if (name.length > MAX_ACTIVITY_NAME) {
    return { ok: false, name, error: 'Keep the name under 24 characters.' };
  }
  const taken = new Set([
    ...STARTERS.map((s) => s.name.toLowerCase()),
    ...(activities || []).filter(isPaletteActivity).map((a) => cleanName(a.name).toLowerCase()),
  ]);
  if (taken.has(name.toLowerCase())) {
    return { ok: false, name, error: 'You already have that activity.' };
  }
  return { ok: true, name, error: '' };
}

/** A brush with the starter defaults. */
export function activityBrush(entry, remind = 0) {
  const name = cleanName(entry && entry.name) || 'Activity';
  const kind = kindOf(entry && entry.kind);
  return {
    id: activityKey({ name, kind }),
    name,
    kind,
    alarm: true,
    endAlert: true,
    remind: Math.max(0, Number(remind) || 0),
    lock: 'off',
  };
}

/** A brush that keeps the alert fields of a real schedule or draft. */
function brushFrom(source) {
  const name = cleanName(source && source.name) || 'Block';
  const kind = kindOf(source && source.kind);
  return {
    id: activityKey({ name, kind }),
    name,
    kind,
    alarm: source?.alarm !== false,
    endAlert: source?.endAlert !== false,
    remind: Math.max(0, Number(source?.remind) || 0),
    lock: source?.lock || 'off',
  };
}

/**
 * The brush row: the plan's own weekly blocks first, then the day's pieces,
 * then saved activities, then the starters, then the active brush if it is
 * no longer otherwise present.
 */
export function paletteBrushes({
  schedules = [], drafts = [], activities = [], remind = 0, active = null,
} = {}) {
  const list = [];
  const seen = new Set();
  const add = (brush) => {
    if (!brush || seen.has(brush.id)) return;
    seen.add(brush.id);
    list.push(brush);
  };

  for (const schedule of schedules || []) {
    if (schedule.date || schedule.enabled === false || spanMin(schedule) <= 0) continue;
    add(brushFrom(schedule));
  }
  for (const draft of drafts || []) {
    if (draft.origin === 'weekly') continue;
    add(brushFrom(draft));
  }
  for (const entry of activities || []) {
    if (!isPaletteActivity(entry)) continue;
    add(activityBrush(entry, remind));
  }
  for (const starter of STARTERS) add(activityBrush(starter, remind));
  if (active) add({ ...active, id: active.id || activityKey(active) });

  return list;
}
