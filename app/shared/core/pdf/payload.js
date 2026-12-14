/* A one-line, ASCII, base64 payload tucked just under the PDF header. It is
   the exact timetable, not the picture: PDF import prefers it over text. */

import { kindOf } from '../palette.js';
import { bytesToBase64, base64ToBytes, utf8Bytes, utf8Text } from './base64.js';

export const PDF_PAYLOAD_TAG = '%LOCKIN_V1:';

export function timetablePayload(model, exportedAt = Date.now()) {
  return {
    type: 'lockin-timetable',
    v: 1,
    scope: model.scope === 'day' ? 'day' : 'week',
    weekStart: model.weekStart,
    days: (model.days || []).map((day) => ({
      date: day.date,
      blocks: (day.blocks || []).map((block) => ({
        name: String(block.name || '').slice(0, 40),
        start: block.start,
        end: block.end,
        kind: kindOf(block.kind),
      })),
    })),
    exportedAt: Number(exportedAt) || Date.now(),
  };
}

export function encodePayload(payload) {
  return bytesToBase64(utf8Bytes(JSON.stringify(payload)));
}

export function payloadLine(payload) {
  return `${PDF_PAYLOAD_TAG}${encodePayload(payload)}`;
}

function latin1(source) {
  if (source instanceof Uint8Array) {
    let out = '';
    for (let i = 0; i < source.length; i += 1) out += String.fromCharCode(source[i]);
    return out;
  }
  return String(source || '');
}

/** Find and validate a Lockin payload in raw PDF bytes or a latin1 string. */
export function readPayload(source) {
  const text = latin1(source);
  /* The line can be far longer than any fixed window: a full 6-block week
     encodes to well over 4 KB, and truncating it used to return null and drop
     the import into text parsing. The tag is written on its own line directly
     under the header, so search for it and take the whole line. */
  const at = text.indexOf(PDF_PAYLOAD_TAG);
  if (at < 0) return null;
  const eol = text.indexOf('\n', at);
  const line = eol < 0 ? text.slice(at) : text.slice(at, eol);
  const encoded = line.slice(PDF_PAYLOAD_TAG.length).trim();
  if (!encoded || !/^[A-Za-z0-9+/]+=*$/.test(encoded)) return null;

  let raw;
  try {
    raw = JSON.parse(utf8Text(base64ToBytes(encoded)));
  } catch (_) {
    return null;
  }
  if (!raw || raw.type !== 'lockin-timetable' || raw.v !== 1) return null;
  if (raw.scope !== 'week' && raw.scope !== 'day') return null;
  if (typeof raw.weekStart !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.weekStart)) return null;
  if (!Array.isArray(raw.days) || raw.days.length > 7) return null;

  const days = [];
  for (const day of raw.days) {
    if (!day || typeof day.date !== 'string' || !Array.isArray(day.blocks)) return null;
    const blocks = [];
    for (const block of day.blocks) {
      if (!block || typeof block.name !== 'string') return null;
      const start = Number(block.start);
      const end = Number(block.end);
      if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
      if (start < 0 || start >= end || end > 2880) return null;
      blocks.push({
        name: block.name.slice(0, 40),
        start,
        end,
        kind: kindOf(block.kind),
      });
    }
    days.push({ date: day.date, weekday: new Date(`${day.date}T00:00:00`).getDay(), blocks });
  }

  const model = {
    scope: raw.scope,
    weekStart: raw.weekStart,
    selected: raw.scope === 'day' ? days[0]?.date || null : null,
    title: '',
    days,
    legend: [],
    window: { from: 480, to: 1080 },
    total: days.reduce((n, d) => n + d.blocks.length, 0),
  };
  return { payload: { ...raw, days }, model };
}
