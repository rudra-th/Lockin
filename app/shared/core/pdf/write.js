/* A dependency-free A4 landscape timetable page. Every byte is ASCII (or a
   single WinAnsi byte), the payload is built from the same model, and the
   xref is real: tests open the file, not just the string. */

import { payloadLine, timetablePayload } from './payload.js';

const TONES = {
  study: { fill: '#EFF4DC', rule: '#6C8A00' },
  sleep: { fill: '#E7EBF6', rule: '#5470B8' },
  rest: { fill: '#E4F2EC', rule: '#2E8062' },
  other: { fill: '#EEF0F2', rule: '#6B7280' },
};

const INK = '#1A1D21';
const MUTED = '#6B7280';
const HAIR = '#DCE1E6';
const WHITE = '#FFFFFF';

const WIN_ANSI = new Map([
  ['–', 0x96], ['—', 0x97], ['‘', 0x91], ['’', 0x92],
  ['“', 0x93], ['”', 0x94], ['·', 0xB7], ['…', 0x85],
]);

/** One char → one byte. Everything the base-14 fonts may not have is a dot. */
function winAnsi(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (WIN_ANSI.has(ch)) out += String.fromCharCode(WIN_ANSI.get(ch));
    else if (code >= 32 && code <= 126) out += ch;
    else if (code === 9 || code === 10 || code === 13) out += ' ';
    else out += String.fromCharCode(0xB7);
  }
  return out;
}

function escapeText(text) {
  return winAnsi(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgb(hex) {
  return hexToRgb(hex).map((v) => v.toFixed(3)).join(' ');
}

function rect(x, y, w, h, fill) {
  return `${rgb(fill)} ${x.toFixed(2)} ${(595 - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`;
}

function text(x, baseline, size, font, fill, str) {
  if (!str) return '';
  return `BT /${font} ${size} Tf ${rgb(fill)} rg ${x.toFixed(2)} ${(595 - baseline).toFixed(2)} Td (${escapeText(str)}) Tj ET\n`;
}

function rightText(xRight, baseline, size, font, fill, str) {
  const width = winAnsi(str).length * size * 0.5;
  return text(xRight - width, baseline, size, font, fill, str);
}

/** Greedy word wrap by estimated Helvetica width, at most `maxLines`. */
function wrap(str, size, width, maxLines) {
  const per = Math.max(1, Math.floor(width / (size * 0.5)));
  const words = winAnsi(str).split(' ').filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let line = words[0];
  for (const word of words.slice(1)) {
    if ((line + ' ' + word).length <= per) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) return lines;
    }
  }
  if (lines.length < maxLines) lines.push(line);
  return lines.slice(0, maxLines);
}

function clip(str, size, width) {
  const per = Math.max(1, Math.floor(width / (size * 0.5)));
  const clean = winAnsi(str);
  return clean.length > per ? `${clean.slice(0, Math.max(1, per - 1))}…` : clean;
}

const SHORT_DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function hhmm(min) {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function fmtDur(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function stamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `D:${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`
    + `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/**
 * Split a day's blocks into up to three painted lanes. The first lane whose
 * last end is at or before the start wins; a fourth block reuses lane 2.
 */
function laneAssignment(blocks) {
  const lanes = [];
  const rows = [];
  for (const block of blocks) {
    let lane = lanes.findIndex((last) => last <= block.start);
    if (lane === -1) {
      if (lanes.length < 3) {
        lane = lanes.length;
        lanes.push(block.end);
      } else {
        lane = 2;
      }
    } else {
      lanes[lane] = block.end;
    }
    rows.push({ block, lane });
  }
  return { rows, laneCount: Math.max(1, lanes.length) };
}

/** Minutes of a kind across the model's days. */
function kindMinutes(days, kind) {
  let mins = 0;
  for (const day of days) {
    for (const block of day.blocks) {
      if ((block.kind || 'other') === kind) mins += block.end - block.start;
    }
  }
  return mins;
}

/**
 * One date, one page: a rail with the date, totals and legend, and a full
 * vertical timeline on the right. Nothing here is a week column.
 */
function renderDay(model, now) {
  const W = 842;
  const H = 595;
  const day = model.days[0];
  const blocks = day.blocks;
  const body = [];
  body.push(rect(0, 0, W, H, WHITE));

  /* Top rule */
  body.push(text(36, 48, 10, 'F2', INK, 'LOCKIN'));
  const made = `Made ${now.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][now.getMonth()]}`;
  body.push(rightText(806, 48, 8, 'F1', MUTED, made));
  body.push(rect(36, 58, 770, 0.7, HAIR));

  /* Left rail: date */
  const [weekday, ...rest] = winAnsi(model.title).split(' ');
  body.push(text(36, 84, 8, 'F2', TONES.study.rule, 'DAILY PLAN'));
  body.push(text(36, 118, 30, 'F2', INK, weekday || 'Day'));
  body.push(text(36, 144, 14, 'F1', INK, rest.join(' ')));

  const planned = kindMinutes([day], 'study');
  const covered = blocks.reduce((n, b) => n + (b.end - b.start), 0);
  body.push(rect(36, 162, 202, 0.6, HAIR));
  body.push(text(36, 186, 8, 'F2', MUTED, 'STUDY PLANNED'));
  body.push(text(36, 214, 24, 'F2', INK, fmtDur(planned)));
  body.push(text(36, 238, 8, 'F2', MUTED, 'DAY COVERED'));
  body.push(text(36, 260, 11, 'F1', INK, fmtDur(covered)));
  body.push(text(36, 275, 8, 'F1', MUTED, `${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}`));

  /* Legend in the rail */
  body.push(rect(36, 296, 202, 0.6, HAIR));
  body.push(text(36, 318, 8, 'F2', MUTED, 'BLOCKS'));
  let ly = 338;
  const entries = model.legend.slice(0, 9);
  for (const entry of entries) {
    if (ly > 528) break;
    const tone = TONES[entry.kind] || TONES.other;
    body.push(rect(36, ly - 7, 7, 7, tone.rule));
    body.push(text(49, ly, 8.5, 'F2', INK, clip(entry.name, 8.5, 142)));
    body.push(text(49, ly + 11, 7, 'F1', MUTED, fmtDur(entry.minutes)));
    ly += 25;
  }
  if (model.legend.length > entries.length) {
    body.push(text(36, ly, 7.5, 'F1', MUTED, `+${model.legend.length - entries.length} more`));
  }

  body.push(text(36, 548, 7, 'F1', MUTED, 'A4 landscape · one page'));
  body.push(text(36, 560, 7, 'F1', MUTED, 'Lockin · daily plan'));

  /* Timeline */
  const tLeft = 264;
  const tRight = 806;
  const timeX = 302;
  const cardX = 316;
  const top = 86;
  const bottom = 524;
  const { from, to } = model.window;
  const yOf = (min) => top + ((min - from) / Math.max(1, to - from)) * (bottom - top);
  const hourH = ((bottom - top) / Math.max(1, to - from)) * 60;

  body.push(text(tLeft, 72, 8, 'F2', MUTED, 'TIMELINE'));

  if (!blocks.length) {
    body.push(rect(tLeft, top + 40, tRight - tLeft, 0.6, HAIR));
    body.push(text(timeX, top + 78, 13, 'F2', INK, 'Nothing planned yet'));
    body.push(text(timeX, top + 96, 9, 'F1', MUTED, 'Add a block in Lockin and save this day again.'));
  }

  const step = hourH < 26 ? 120 : 60;
  for (let min = from; min <= to; min += step) {
    const y = yOf(min);
    if (y > bottom + 1) break;
    body.push(rect(cardX, y, tRight - cardX, 0.5, HAIR));
    body.push(rightText(timeX, y + 2.5, 7.5, 'F1', MUTED, hhmm(min)));
  }

  const { rows, laneCount } = laneAssignment(blocks);
  const laneGap = 6;
  const laneW = (tRight - cardX - laneGap * (laneCount - 1)) / laneCount;
  for (const { block, lane } of rows) {
    const tone = TONES[block.kind] || TONES.other;
    const y1 = yOf(block.start);
    const y2 = yOf(Math.min(block.end, 1440));
    const x = cardX + lane * (laneW + laneGap);
    const h = Math.max(8, y2 - y1 - 2);
    body.push(rect(x, y1 + 1, laneW, h, tone.fill));
    body.push(rect(x, y1 + 1, 3, h, tone.rule));
    const inner = laneW - 18;
    const range = `${hhmm(block.start)} – ${hhmm(block.end > 1440 ? block.end - 1440 : block.end)} · ${fmtDur(block.end - block.start)}`;
    if (h >= 30) {
      body.push(text(x + 11, y1 + 14, 10, 'F2', INK, clip(block.name, 10, inner)));
      body.push(text(x + 11, y1 + 14 + h - 9, 7.5, 'F1', MUTED, clip(range, 7.5, inner)));
    } else if (h >= 16) {
      body.push(text(x + 11, y1 + 4 + Math.min(h - 3, 12), 8.5, 'F2', INK, clip(block.name, 8.5, inner)));
    } else {
      body.push(text(x + 11, y1 + 4 + Math.min(h - 2, 8), 7, 'F1', MUTED, clip(`${hhmm(block.start)} ${block.name}`, 7, inner)));
    }
  }

  return body;
}

export function writePdf(model, { now = new Date() } = {}) {
  const W = 842;
  const H = 595;
  const laneLeft = 70;
  const laneRight = 806;
  const gap = 4;
  const laneW = (laneRight - laneLeft - gap * 6) / 7;
  const { from, to } = model.window;
  const hourY = (min) => 108 + ((min - from) / Math.max(1, to - from)) * 402;
  const hourH = (402 / Math.max(1, to - from)) * 60;
  const body = [];
  if (model.scope === 'day' && model.days.length === 1) {
    return finalize(model, renderDay(model, now), now);
  }

  /* Header */
  body.push(rect(0, 0, W, H, WHITE));
  body.push(text(36, 56, 10, 'F2', INK, 'LOCKIN'));
  const titleWidth = winAnsi(model.title).length * 15 * 0.5;
  body.push(text(421 - titleWidth / 2, 56, 15, 'F2', INK, model.title));
  const made = `Made ${now.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][now.getMonth()]}`;
  body.push(rightText(806, 56, 8, 'F1', MUTED, made));

  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  /* Day headers and lanes */
  model.days.forEach((day, index) => {
    const x = laneLeft + index * (laneW + gap);
    const weekday = SHORT_DAYS[day.weekday];
    const label = `${weekday} ${Number(day.date.slice(8, 10))}`;
    body.push(text(x, 99, 8, 'F2', INK, label));
    if (day.date === todayKey) {
      body.push(rightText(x + laneW, 99, 6.5, 'F2', TONES.study.rule, 'TODAY'));
    }
    body.push(rect(x, 104, laneW, 0.5, HAIR));
  });

  /* Hour rules and labels */
  const step = hourH < 22 ? 120 : 60;
  for (let min = from; min <= to; min += step) {
    const y = hourY(min);
    if (y > 510.5) break;
    body.push(rect(laneLeft, y, laneRight - laneLeft, 0.5, HAIR));
    body.push(rightText(64, y + 2.5, 7, 'F1', MUTED, hhmm(min)));
  }

  /* Blocks */
  for (const [index, day] of model.days.entries()) {
    const x = laneLeft + index * (laneW + gap);
    const { rows, laneCount } = laneAssignment(day.blocks);
    const blockW = (laneW - gap * (laneCount - 1)) / laneCount;
    for (const { block, lane } of rows) {
      const tone = TONES[block.kind] || TONES.other;
      const top = hourY(block.start);
      const bottom = hourY(Math.min(block.end, 1440));
      const height = Math.max(3, bottom - top - 2);
      const bx = x + lane * (blockW + gap);
      const by = top + 1;
      body.push(rect(bx, by, blockW, height, tone.fill));
      body.push(rect(bx, by, 2, height, tone.rule));

      const pad = 3;
      const inner = blockW - pad * 2 - 1;
      if (height >= 24) {
        const lines = wrap(block.name, 8, inner, 2);
        lines.forEach((line, i) => body.push(text(bx + pad + 1, by + 10 + i * 9, 8, 'F2', INK, line)));
        const endLabel = block.end > 1440 ? `${hhmm(block.end)}` : hhmm(block.end);
        const time = `${hhmm(block.start)} – ${endLabel} · ${fmtDur(block.end - block.start)}`;
        body.push(text(bx + pad + 1, by + height - 3, 6.5, 'F1', MUTED, clip(time, 6.5, inner)));
      } else if (height >= 16) {
        body.push(text(bx + pad + 1, by + Math.min(height - 3, 8), 8, 'F2', INK, clip(block.name, 8, inner)));
      } else {
        body.push(text(bx + pad + 1, by + Math.min(height, 8), 6.5, 'F1', MUTED, clip(hhmm(block.start), 6.5, inner)));
      }
    }
  }

  /* Legend */
  let lx = 36;
  const entries = model.legend.slice(0, 8);
  for (const entry of entries) {
    const tone = TONES[entry.kind] || TONES.other;
    body.push(rect(lx, 521, 4, 4, tone.rule));
    body.push(text(lx + 8, 526, 7.5, 'F2', INK, clip(entry.name, 7.5, 110)));
    const shown = clip(entry.name, 7.5, 110);
    const nameW = winAnsi(shown).length * 7.5 * 0.5;
    body.push(text(lx + 8 + nameW + 4, 526, 7, 'F1', MUTED, fmtDur(entry.minutes)));
    lx += 8 + nameW + 4 + winAnsi(fmtDur(entry.minutes)).length * 3.5 + 14;
    if (lx > 700) break;
  }
  if (model.legend.length > entries.length) {
    body.push(text(lx, 526, 7, 'F1', MUTED, `+${model.legend.length - entries.length} more`));
  }

  /* Footer */
  body.push(text(36, 548, 7, 'F1', MUTED, 'A4 landscape · one page'));
  body.push(rightText(806, 548, 7, 'F1', MUTED,
    `Lockin · ${model.scope === 'day' ? 'daily' : 'weekly'} plan`));

  return finalize(model, body, now);
}

/** Wrap one rendered page body into a real PDF file with its payload line. */
function finalize(model, body, now) {
  const content = Array.isArray(body) ? body.join('') : body;
  const payload = payloadLine(timetablePayload(model, now.getTime()));

  const objects = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objects[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] '
    + '/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>';
  objects[4] = `<< /Length ${content.length} >>\nstream\n${content}endstream`;
  objects[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objects[7] = `<< /Title (Lockin ${model.scope === 'day' ? 'day' : 'week'}) /Author (Lockin) `
    + '/Subject (Lockin timetable) /Creator (Lockin) '
    + `/CreationDate (${stamp(now)}) >>`;

  let out = `%PDF-1.4\n${payload}\n%${String.fromCharCode(226, 227, 207, 211)}\n`;
  const offsets = [];
  for (let i = 1; i <= 7; i += 1) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefAt = out.length;
  out += 'xref\n0 8\n0000000000 65535 f \n';
  for (let i = 1; i <= 7; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size 8 /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 255;
  return bytes;
}
