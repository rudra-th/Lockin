/* Lockin extension — the one face.
 *
 * Same component at 28 / 96 / 220: a ring that answers "am I blocked, and for
 * how long" before the text is read. Pure SVG, no library, no CSS transition
 * on the arc — the caller drives `progress`, because this is a clock.
 *
 * The track is always drawn. An empty ring is a state; a missing ring would
 * be a layout jump. */

const NS = 'http://www.w3.org/2000/svg';

function clamp(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

/**
 * `ring({ size, stroke, progress, tone })` → a `<span class="ring">` holding
 * one SVG. The caller places the label (time, `round 1 of 3`) inside it.
 */
export function ring({ size = 96, stroke = 2, progress = 0, tone = 'dim' } = {}) {
  const px = Math.max(16, Math.round(Number(size) || 96));
  const width = Math.max(1, Number(stroke) || 2);
  const radius = (px - width) / 2;
  const circumference = 2 * Math.PI * radius;

  const wrap = document.createElement('span');
  wrap.className = 'ring';
  wrap.dataset.tone = tone;
  wrap.dataset.size = String(px);
  wrap.dataset.c = String(circumference);
  wrap.style.setProperty('--ring-size', `${px}px`);
  wrap.style.setProperty('--ring-stroke', `${width}px`);

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${px} ${px}`);
  svg.setAttribute('width', String(px));
  svg.setAttribute('height', String(px));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const track = document.createElementNS(NS, 'circle');
  track.setAttribute('class', 'ring-track');
  track.setAttribute('cx', String(px / 2));
  track.setAttribute('cy', String(px / 2));
  track.setAttribute('r', String(radius));

  const arc = document.createElementNS(NS, 'circle');
  arc.setAttribute('class', 'ring-arc');
  arc.setAttribute('cx', String(px / 2));
  arc.setAttribute('cy', String(px / 2));
  arc.setAttribute('r', String(radius));
  arc.setAttribute('stroke-dasharray', String(circumference));
  arc.setAttribute('transform', `rotate(-90 ${px / 2} ${px / 2})`);

  svg.append(track, arc);
  wrap.append(svg);
  setRing(wrap, progress, tone);
  return wrap;
}

/** Move the arc. The only animated property in the product. */
export function setRing(node, progress, tone) {
  if (!node) return;
  const arc = node.querySelector?.('.ring-arc');
  if (!arc) return;
  const c = Number(node.dataset.c) || 0;
  const p = clamp(progress);
  arc.setAttribute('stroke-dashoffset', String(c * (1 - p)));
  if (tone) node.dataset.tone = tone;
}

/** The text twin. Never a second source of truth: the ring is `aria-hidden`. */
export function ringText(node, text, sub = '') {
  if (!node) return;
  let body = node.querySelector('.ring-body');
  if (!body) {
    body = document.createElement('span');
    body.className = 'ring-body';
    node.append(body);
  }
  body.textContent = '';
  const strong = document.createElement('b');
  strong.textContent = String(text || '');
  body.append(strong);
  if (sub) {
    const small = document.createElement('small');
    small.textContent = sub;
    body.append(small);
  }
}
