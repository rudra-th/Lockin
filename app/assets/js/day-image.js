/* Lockin — one-day plan poster. A 1080×1350 (4:5) Canvas image drawn locally
   from the same pdfModel a day PDF uses: date, study total and the day's
   blocks in time order. No week grid, no network. */

import { isNative, shareImage } from './native.js';
import { posterMeta, formatDuration } from '../../shared/core/day-poster.js';

const W = 1080;
const H = 1350;
const PAD = 72;
const EXPORT = 2;

const BG = '#08090b';
const TX = '#f2f6ef';
const MUTED = '#9aa39a';
const DIM = '#7c857d';
const LIME = '#c8f75a';

const SERIF = 'Fraunces, Georgia, serif';
const SANS = 'Inter, system-ui, sans-serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

const KINDS = {
  study: { tint: 'rgba(200,247,90,0.11)', rule: '#c8f75a' },
  sleep: { tint: 'rgba(123,156,255,0.13)', rule: '#7b9cff' },
  rest: { tint: 'rgba(105,230,255,0.11)', rule: '#69e6ff' },
  other: { tint: 'rgba(255,255,255,0.06)', rule: '#9aa39a' },
};

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function hm(min) {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) return lines;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

async function typeReady() {
  if (!document.fonts?.load) return;
  const load = Promise.all([
    document.fonts.load('600 90px Fraunces'),
    document.fonts.load('400 30px Inter'),
    document.fonts.load('500 26px Inter'),
    document.fonts.load('500 22px "Geist Mono"'),
  ]).then(() => document.fonts.ready).catch(() => {});
  await Promise.race([load, new Promise((resolve) => setTimeout(resolve, 900))]);
}

function drawPoster(model) {
  const canvas = document.createElement('canvas');
  canvas.width = W * EXPORT;
  canvas.height = H * EXPORT;
  const ctx = canvas.getContext('2d');
  ctx.scale(EXPORT, EXPORT);

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, W);
  glow.addColorStop(0, 'rgba(200,247,90,0.18)');
  glow.addColorStop(0.45, 'rgba(200,247,90,0.04)');
  glow.addColorStop(1, 'rgba(200,247,90,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H * 0.7);

  const meta = posterMeta(model);
  const day = { ...(model.days[0] || { date: '', weekday: 0, blocks: [] }), blocks: meta.blocks };
  const weekday = meta.weekday;
  const restDate = meta.dateLine;

  /* Header */
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TX;
  ctx.font = `600 30px ${SANS}`;
  ctx.fillText('Lockin', PAD, 84);
  ctx.fillStyle = MUTED;
  ctx.font = `500 18px ${MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText('DAILY PLAN', W - PAD, 82);
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fillRect(PAD, 108, W - PAD * 2, 2);

  /* Date */
  ctx.fillStyle = TX;
  ctx.font = `400 96px ${SERIF}`;
  ctx.fillText(weekday.charAt(0) + weekday.slice(1).toLowerCase(), PAD, 218);
  ctx.fillStyle = MUTED;
  const dateSize = (() => {
    let s = 44;
    ctx.font = `400 ${s}px ${SERIF}`;
    while (s > 26 && ctx.measureText(restDate).width > W - PAD * 2 - 300) {
      s -= 2;
      ctx.font = `400 ${s}px ${SERIF}`;
    }
    return s;
  })();
  ctx.font = `400 ${dateSize}px ${SERIF}`;
  ctx.fillText(restDate, PAD, 272);

  /* Study total, right */
  ctx.textAlign = 'right';
  ctx.fillStyle = DIM;
  ctx.font = `600 16px ${MONO}`;
  ctx.fillText('STUDY PLANNED', W - PAD, 190);
  ctx.fillStyle = LIME;
  ctx.font = `600 54px ${MONO}`;
  ctx.fillText(meta.studyLabel, W - PAD, 252);
  ctx.fillStyle = MUTED;
  ctx.font = `500 20px ${SANS}`;
  ctx.fillText(meta.blockLabel, W - PAD, 282);
  ctx.textAlign = 'left';

  /* Blocks */
  const list = day.blocks.slice(0, 10);
  const top = 326;
  const bottom = H - 110;
  if (!list.length) {
    ctx.fillStyle = MUTED;
    ctx.font = `500 30px ${SANS}`;
    ctx.fillText('Nothing planned for this day.', PAD, top + 60);
  } else {
    const rowGap = 12;
    const rowsFit = Math.min(list.length, 10);
    const rowH = Math.min(104, (bottom - top - rowGap * (rowsFit - 1)) / rowsFit);
    list.forEach((block, index) => {
      const y = top + index * (rowH + rowGap);
      const tone = KINDS[block.kind] || KINDS.other;
      roundRect(ctx, PAD, y, W - PAD * 2, rowH, 24);
      ctx.fillStyle = tone.tint;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2;
      ctx.stroke();

      roundRect(ctx, PAD + 20, y + 20, 8, rowH - 40, 4);
      ctx.fillStyle = tone.rule;
      ctx.fill();

      /* Time column */
      const ty = rowH >= 86 ? y + 44 : y + rowH / 2 + 8;
      ctx.fillStyle = TX;
      ctx.font = `500 ${rowH >= 86 ? 26 : 22}px ${MONO}`;
      ctx.fillText(hm(block.start), PAD + 48, ty);
      ctx.fillStyle = DIM;
      ctx.font = `500 ${rowH >= 86 ? 18 : 16}px ${MONO}`;
      ctx.fillText(hm(block.end > 1440 ? block.end - 1440 : block.end), PAD + 48, ty + (rowH >= 86 ? 28 : 22));

      /* Name */
      const nameX = PAD + 206;
      const nameMax = W - PAD * 2 - 206 - 170;
      const size = rowH >= 86 ? 32 : 26;
      ctx.font = `500 ${size}px ${SANS}`;
      const lines = wrapLines(ctx, block.name, nameMax, rowH >= 86 ? 2 : 1);
      ctx.fillStyle = TX;
      ctx.font = `500 ${size}px ${SANS}`;
      const lineGap = size + 6;
      const startY = rowH >= 86
        ? y + rowH / 2 - ((lines.length - 1) * lineGap) / 2 + 10
        : y + rowH / 2 + 9;
      lines.forEach((line, i) => ctx.fillText(line, nameX, startY + i * lineGap));

      /* Duration right */
      ctx.textAlign = 'right';
      ctx.fillStyle = MUTED;
      ctx.font = `500 22px ${MONO}`;
      ctx.fillText(formatDuration(block.end - block.start), W - PAD - 28, startY);
      ctx.textAlign = 'left';
    });
    if (day.blocks.length > list.length) {
      ctx.fillStyle = MUTED;
      ctx.font = `500 22px ${SANS}`;
      ctx.fillText(`+${day.blocks.length - list.length} more`, PAD + 8, bottom + 26);
    }
  }

  /* Footer */
  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fillRect(PAD, H - 76, W - PAD * 2, 2);
  ctx.fillStyle = DIM;
  ctx.font = `500 20px ${MONO}`;
  ctx.fillText('lockin.surge.sh', PAD, H - 40);
  ctx.textAlign = 'right';
  ctx.fillText('made with Lockin', W - PAD, H - 40);
  ctx.textAlign = 'left';

  return canvas;
}

/** Build the PNG for one day's plan. Returns { blob, file }. */
export async function makeDayPlanFile(model, selected) {
  await typeReady();
  const canvas = drawPoster(model);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return {
    blob,
    file: blob ? new File([blob], `lockin-day-${selected}.png`, { type: 'image/png' }) : null,
  };
}

/** Native shares the image; desktop downloads it. */
export async function deliverDayPlan(made, selected) {
  if (!made.blob) return false;
  if (isNative) {
    const dataURL = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(made.blob);
    });
    if (dataURL) return shareImage({
      dataURL,
      name: `lockin-day-${selected}.png`,
      text: 'My plan for the day — made with Lockin',
    });
  }
  const url = URL.createObjectURL(made.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `lockin-day-${selected}.png`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}
