/* Tactile layer — a whisper of a click on every control, plus a tiny haptic
   buzz where the device supports it. Kept deliberately quiet: a short pitched
   tick, throttled, and only on real controls. Switch it off in Settings. */

import { Store } from './store.js';
import { audioCtx } from './sound.js';

let started = false;
let last = 0;

const TICKS = {
  tap: { f: 1500, to: 880, gain: 0.028, len: 0.04, type: 'sine' },
  press: { f: 640, to: 420, gain: 0.032, len: 0.055, type: 'triangle' },
  snap: { f: 1900, to: 1250, gain: 0.042, len: 0.05, type: 'sine' },
};

export function tick(kind = 'tap') {
  if (Store.state?.settings?.tactile === false) return;
  const now = performance.now();
  if (kind === 'tap' && now - last < 34) return;
  last = now;
  const ac = audioCtx();
  if (!ac) return;
  const spec = TICKS[kind] || TICKS.tap;
  try {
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

const SELECTOR = 'button, a, summary, [role="button"], [role="tab"], input[type="checkbox"], input[type="radio"], select, .chip, .seg-btn, .day-chip, .tab';

function initTactile() {
  if (started) return;
  started = true;
  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target.closest(SELECTOR) : null;
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    const heavy = target.matches('.seg-btn, button.primary, .btn-primary, [data-act]');
    tick(heavy ? 'press' : 'tap');
    if (Store.state?.settings?.alarmVibrate !== false) {
      try {
        navigator.vibrate?.(3);
      } catch (_) {
        /* no motor, no problem */
      }
    }
  }, { capture: true, passive: true });
}

export { initTactile };
