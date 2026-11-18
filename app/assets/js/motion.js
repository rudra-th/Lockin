/* Lockin — motion primitives.
   Four durations and three curves live in CSS; this module is the part that
   needs to know where a finger is. Everything here is interruptible, reads the
   current on-screen value, and does nothing at all when the user has asked for
   reduced motion. */

import { el } from './util.js';

const reduceQuery = typeof matchMedia === 'function'
  ? matchMedia('(prefers-reduced-motion: reduce)')
  : null;

export function reducedMotion() {
  return Boolean(reduceQuery?.matches);
}

/** A short tick under the finger. Android only; silently ignored elsewhere. */
export function haptic(ms = 5) {
  try {
    navigator.vibrate?.(ms);
  } catch (_) { /* no permission, no problem */ }
}

/* ---------- segmented controls ---------- */

/**
 * Give a segmented control a thumb that travels instead of a border that
 * snaps. The active button is the source of truth, so this stays correct no
 * matter who changed the selection.
 */
export function slideThumb(seg) {
  if (!seg) return;
  let thumb = null;
  for (const child of seg.children) {
    if (child.classList?.contains('seg-thumb')) { thumb = child; break; }
  }
  if (!thumb) {
    thumb = el('i', { class: 'seg-thumb', 'aria-hidden': 'true' });
    seg.prepend(thumb);
    thumb.classList.add('is-static');
  }

  const place = () => {
    const btn = seg.querySelector('button[aria-pressed="true"], button.is-on')
      || seg.querySelector('button');
    if (!btn) return;
    const box = seg.getBoundingClientRect();
    const rect = btn.getBoundingClientRect();
    /* Detached or not laid out yet; the observer below will come back. */
    if (!rect.width || !box.width) return;
    const cs = getComputedStyle(seg);
    const inset = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
    thumb.style.width = `${rect.width}px`;
    thumb.style.transform = `translateX(${Math.round(rect.left - box.left - inset)}px)`;
    if (thumb.classList.contains('is-static')) {
      requestAnimationFrame(() => thumb.classList.remove('is-static'));
    }
  };

  /* The control is usually built before it is in the document, so the first
     measurement is zero. A resize observer fires once it is laid out - and
     again on rotation, font load or a label that changes width. */
  if (!seg.__thumbWatch && typeof ResizeObserver === 'function') {
    seg.__thumbWatch = new ResizeObserver(() => place());
    seg.__thumbWatch.observe(seg);
  }

  place();
  requestAnimationFrame(place);
}

/* ---------- bottom sheet drag ---------- */

/**
 * Drag a sheet down to dismiss. 1:1 with the finger, rubber-banded upward,
 * and released with velocity: a flick closes even from a short distance, a
 * slow short drag springs back. The handle and the title row are the grab
 * area, so the body still scrolls normally.
 */
export function dragSheet(sheet, { backdrop, onDismiss } = {}) {
  if (!sheet || reducedMotion()) return;

  const zone = sheet.querySelector('.grab');
  const head = sheet.querySelector('.row');
  const targets = [zone, head].filter(Boolean);
  if (!targets.length) return;

  let startY = 0;
  let dy = 0;
  let lastY = 0;
  let lastT = 0;
  let vy = 0;
  let dragging = false;

  const setY = (y) => {
    sheet.style.transform = `translateY(${y}px)`;
    if (backdrop) {
      const h = sheet.offsetHeight || 1;
      backdrop.style.opacity = String(Math.max(0, 1 - y / h));
    }
  };

  const down = (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (ev.target.closest?.('button')) return; // the close button is not a handle
    dragging = true;
    startY = ev.clientY;
    lastY = ev.clientY;
    lastT = performance.now();
    vy = 0;
    dy = 0;
    sheet.style.transition = 'none';
    targets[0].setPointerCapture?.(ev.pointerId);
  };

  const move = (ev) => {
    if (!dragging) return;
    const now = performance.now();
    const step = ev.clientY - lastY;
    if (now > lastT) vy = step / (now - lastT);
    lastY = ev.clientY;
    lastT = now;
    dy = ev.clientY - startY;
    setY(dy < 0 ? dy * 0.28 : dy);
  };

  const up = () => {
    if (!dragging) return;
    dragging = false;
    const height = sheet.offsetHeight || 1;
    const dismiss = dy > height * 0.3 || vy > 0.4;
    sheet.style.transition = '';
    if (dismiss) {
      /* Continue from wherever the finger let go: the sheet finishes the
         journey down instead of snapping back up and then closing. */
      sheet.style.transform = 'translateY(102%)';
      if (backdrop) backdrop.style.opacity = '';
      onDismiss?.();
      return;
    }
    /* Not far enough: let the curve carry it back. */
    sheet.style.transform = '';
    if (backdrop) backdrop.style.opacity = '';
  };

  for (const t of targets) {
    t.addEventListener('pointerdown', down);
    t.addEventListener('pointermove', move);
    t.addEventListener('pointerup', up);
    t.addEventListener('pointercancel', up);
    t.addEventListener('pointerleave', up);
  }
}

/* ---------- stepper hold-to-repeat ---------- */

/**
 * A stepper fires once for a tap and keeps stepping when held: 350ms before
 * the first repeat, then every 90ms, tightening to 45ms after a dozen steps.
 * The click that follows a hold is swallowed, so nothing counts twice.
 */
export function holdRepeat(btn, act) {
  if (!btn || typeof act !== 'function') return;
  let timer = 0;
  let repeats = 0;

  const stop = () => {
    clearTimeout(timer);
    timer = 0;
  };

  const tick = () => {
    act();
    haptic(5);
    repeats += 1;
    timer = setTimeout(tick, repeats > 12 ? 45 : 90);
  };

  btn.addEventListener('click', () => {
    if (repeats > 0) { repeats = 0; return; }
    act();
  });

  btn.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    repeats = 0;
    stop();
    timer = setTimeout(tick, 350);
  });

  for (const end of ['pointerup', 'pointercancel', 'pointerleave']) {
    btn.addEventListener(end, stop);
  }

  /* A long press on a stepper should not offer a context menu. */
  btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
}
