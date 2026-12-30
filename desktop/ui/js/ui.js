/* Lockin desktop — shared DOM helpers: escaping, toasts, modals, rings,
   the flash, and the tiny Web Audio chimes. */

import { state } from './store.js';
import { icon } from './icons.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function $all(sel, root = document) {
  return [...root.querySelectorAll(sel)];
}

/* ---------- toasts ---------- */

export function toast(message, kind = 'info', ms = 2800) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const icons = { info: 'sparkle', good: 'check', warn: 'bell', bad: 'x' };
  const node = el(`<div class="toast toast-${kind}" role="status">
    <span class="toast-ico">${icon(icons[kind] || 'sparkle', 16)}</span>
    <span class="toast-msg">${esc(message)}</span>
  </div>`);
  root.append(node);
  while (root.children.length > 4) root.firstElementChild.remove();
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 320);
  }, ms);
}

/* ---------- modals ---------- */

let openCount = 0;

export function openModal({ title = '', eyebrow = '', body = '', footer = '', width = 520, onMount = null, onClose = null, dismissable = true } = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return null;
  const wrap = el(`<div class="modal-wrap" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-scrim"></div>
    <div class="modal" style="--mw:${width}px">
      <header class="modal-head">
        <div>
          ${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}
          <h3 class="modal-title">${esc(title)}</h3>
        </div>
        <button class="icon-btn" data-modal-close aria-label="Close">${icon('x', 18)}</button>
      </header>
      <div class="modal-body">${body}</div>
      ${footer ? `<footer class="modal-foot">${footer}</footer>` : ''}
    </div>
  </div>`);
  root.append(wrap);
  openCount += 1;
  document.body.classList.add('modal-open');
  tactile('press');
  requestAnimationFrame(() => wrap.classList.add('in'));

  let closed = false;
  const onKey = (event) => {
    if (event.key === 'Escape' && dismissable) {
      event.stopPropagation();
      close();
    }
  };
  function close(result) {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    wrap.classList.remove('in');
    wrap.classList.add('out');
    openCount = Math.max(0, openCount - 1);
    if (!openCount) document.body.classList.remove('modal-open');
    setTimeout(() => wrap.remove(), 240);
    if (onClose) onClose(result);
  }
  wrap.querySelector('[data-modal-close]')?.addEventListener('click', () => close());
  wrap.querySelector('.modal-scrim')?.addEventListener('click', () => { if (dismissable) close(); });
  document.addEventListener('keydown', onKey, true);
  const firstField = wrap.querySelector('input:not([type=hidden]), select, textarea, button.primary');
  setTimeout(() => firstField?.focus?.(), 60);
  const api = { close, wrap, body: wrap.querySelector('.modal-body'), foot: wrap.querySelector('.modal-foot') };
  if (onMount) onMount(wrap, api);
  return api;
}

export function confirmDialog({ title, body, confirm = 'Confirm', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    openModal({
      title,
      width: 440,
      body: `<p class="confirm-body">${esc(body)}</p>`,
      footer: `<button class="btn ghost" data-act="cancel">${esc(cancel)}</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-act="ok">${esc(confirm)}</button>`,
      onMount(wrap, api) {
        wrap.querySelector('[data-act="cancel"]').addEventListener('click', () => api.close(false));
        wrap.querySelector('[data-act="ok"]').addEventListener('click', () => api.close(true));
      },
      onClose(result) {
        if (!answered) {
          answered = true;
          resolve(Boolean(result));
        }
      },
    });
  });
}

/* ---------- rings ---------- */

let ringSeq = 0;

/**
 * A circular progress ring. `pct` is 0..1, arcs run clockwise from 12 o'clock.
 * Keep ids unique so several rings can live on one page.
 */
export function ringSvg({ size = 220, stroke = 10, pct = 0, track = 'rgba(255,255,255,.07)', color = '#c6f24e', color2 = null, className = '', glow = true, rotate = false } = {}) {
  ringSeq += 1;
  const id = `rg${ringSeq}`;
  const r = (size - stroke) / 2 - 1;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, Number(pct) || 0));
  const off = c * (1 - clamped);
  const grad = color2
    ? `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color2}"/><stop offset="1" stop-color="${color}"/></linearGradient>`
    : `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity=".72"/></linearGradient>`;
  return `<svg class="ring ${rotate ? 'ring-rotate ' : ''}${className}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <defs>${grad}${glow ? `<filter id="${id}f" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="${Math.max(2, stroke * 0.55)}" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>` : ''}</defs>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${stroke}"/>
    <circle class="ring-arc" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="url(#${id})" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"
      ${glow ? `filter="url(#${id}f)"` : ''} style="transition: stroke-dashoffset .5s cubic-bezier(.23,1,.32,1)"/>
  </svg>`;
}

/* ---------- flash ---------- */

export function flash(kind = 'go') {
  const node = document.getElementById('flash');
  if (!node) return;
  node.className = '';
  // force the animation to restart
  void node.offsetWidth;
  node.className = `flash-${kind}`;
  setTimeout(() => { if (node.className === `flash-${kind}`) node.className = ''; }, 1000);
}

/* ---------- countdown text ---------- */

export function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

export function fmtUntil(ms) {
  const s = Math.max(0, Math.round(ms / 60000));
  if (s < 1) return 'under a minute';
  if (s < 60) return `${s} min`;
  const h = Math.floor(s / 60);
  const m = s % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/* ---------- sound ---------- */

let audioCtx = null;

function ctx() {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    audioCtx = new AC();
  } catch (_) {
    audioCtx = null;
  }
  return audioCtx;
}

export function chime(kind = 'done', force = false) {
  if (!force && state().settings.sound === false) return;
  const ac = ctx();
  if (!ac) return;
  try {
    if (ac.state === 'suspended') ac.resume();
    const now = ac.currentTime + 0.02;
    const tone = state().settings.alarmTone || 'bell';
    let notes = {
      start: [[523.25, 0], [783.99, 0.09]],
      tick: [[880, 0]],
      break: [[659.25, 0], [493.88, 0.16]],
      resume: [[493.88, 0], [659.25, 0.1]],
      done: [[523.25, 0], [659.25, 0.11], [783.99, 0.22], [1046.5, 0.36]],
    }[kind] || [[660, 0]];
    if (tone === 'soft' && kind !== 'tick') {
      notes = kind === 'done'
        ? [[440, 0], [554.37, 0.14], [659.25, 0.3]]
        : [[392, 0], [523.25, 0.13]];
    } else if (tone === 'pulse' && kind !== 'tick') {
      notes = kind === 'done'
        ? [[659.25, 0], [659.25, 0.12], [659.25, 0.24], [783.99, 0.4]]
        : [[659.25, 0], [659.25, 0.12]];
    }
    for (const [freq, at] of notes) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(0.14, now + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.55);
      osc.connect(gain).connect(ac.destination);
      osc.start(now + at);
      osc.stop(now + at + 0.6);
    }
  } catch (_) {
    /* audio is a nicety, never a blocker */
  }
}

/* A whisper of physical feedback for every control — a tiny pitched tick,
   not a melody. Deliberately quiet, throttled, and switchable in Settings. */
let lastTactile = 0;
const TACTILE = {
  tap: { f: 1500, to: 880, gain: 0.032, len: 0.042, type: 'sine' },
  press: { f: 640, to: 420, gain: 0.036, len: 0.058, type: 'triangle' },
  snap: { f: 1900, to: 1250, gain: 0.05, len: 0.05, type: 'sine' },
  knock: { f: 230, to: 150, gain: 0.05, len: 0.07, type: 'sine' },
};

export function tactile(kind = 'tap') {
  const settings = state().settings;
  if (settings.tactile === false) return;
  const at = performance.now();
  if (kind === 'tap' && at - lastTactile < 34) return;
  lastTactile = at;
  const ac = ctx();
  if (!ac) return;
  const spec = TACTILE[kind] || TACTILE.tap;
  try {
    if (ac.state === 'suspended') ac.resume();
    const t = ac.currentTime + 0.006;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.f, t);
    osc.frequency.exponentialRampToValueAtTime(spec.to, t + spec.len);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(spec.gain, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + spec.len);
    osc.connect(gain).connect(ac.destination);
    osc.start(t);
    osc.stop(t + spec.len + 0.02);
  } catch (_) {
    /* audio is a nicety, never a blocker */
  }
}

/* ---------- misc ---------- */

export function weekdayShort(d) {
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
}

export function monthShort(d) {
  return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
}

export function timeAgo(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

export function hhmm(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function switchHtml(attrs, on, label = '') {
  return `<label class="switch ${label ? 'switch-labeled' : ''}">
    <input type="checkbox" ${attrs} ${on ? 'checked' : ''}>
    <span class="switch-track"><span class="switch-thumb"></span></span>
    ${label ? `<span class="switch-text">${esc(label)}</span>` : ''}
  </label>`;
}
