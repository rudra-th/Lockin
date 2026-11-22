/* Lockin extension — the day line.
 *
 * 24 hours as a 1px rule, block windows as lime segments, now as a tick. It
 * appears under "next block" and on the blocked page as the "why". Identical
 * on the phone; this is the ecosystem made visible without a chart. */

import { occurrenceOn } from '../core/schedule.js';
import { h } from './dom.js';

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function minutesOf(date) {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/** Block windows for the local day containing `now`, as 0..1 spans. */
export function windowsFor(schedule, now = Date.now()) {
  const at = new Date(Number(now) || Date.now());
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const out = [];
  for (const offset of [-1, 0]) {
    const date = new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset);
    for (const entry of Array.isArray(schedule) ? schedule : []) {
      const occ = occurrenceOn(entry, date);
      if (!occ) continue;
      const start = occ.start < day ? 0 : minutesOf(occ.start);
      const end = occ.end > new Date(day.getTime() + 86400000) ? 1440 : minutesOf(occ.end);
      if (end <= 0 || start >= 1440 || end <= start) continue;
      out.push({
        start: clamp01(start / 1440),
        end: clamp01(end / 1440),
        label: `${String(occ.start.getHours()).padStart(2, '0')}:${String(occ.start.getMinutes()).padStart(2, '0')}–${String(occ.end.getHours()).padStart(2, '0')}:${String(occ.end.getMinutes()).padStart(2, '0')}`,
      });
    }
  }
  return out;
}

/**
 * `dayline({ schedule, now, wide })` → a 24-hour rule. `wide` adds the 6/12/18
 * hour marks; the popup hides them because 320px is not enough room.
 */
export function dayline({ schedule = [], now = Date.now(), wide = false } = {}) {
  const at = Number(now) || Date.now();
  const windows = windowsFor(schedule, at);
  const d = new Date(at);
  const nowFraction = clamp01((d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400);
  const label = windows.length
    ? `Blocks today: ${windows.map((w) => w.label).join(', ')}. Now ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}.`
    : 'No blocks today.';

  const line = h('div', {
    class: `dayline${wide ? ' is-wide' : ''}`,
    role: 'img',
    'aria-label': label,
  });
  if (wide) {
    for (const hour of [6, 12, 18]) {
      line.append(h('i', { class: 'dayline-mark', style: { left: `${(hour / 24) * 100}%` } }));
    }
  }
  for (const window of windows) {
    line.append(h('i', {
      class: 'dayline-block',
      style: { left: `${window.start * 100}%`, width: `${(window.end - window.start) * 100}%` },
    }));
  }
  line.append(h('i', { class: 'dayline-now', style: { left: `${nowFraction * 100}%` } }));
  return line;
}
