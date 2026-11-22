/* Lockin extension — the hold.
 *
 * Ending a session is a 1.4s hold, byte-identical to the app. The arc is the
 * affordance: it fills while the pointer is down and snaps back on release.
 * A keyboard or screen-reader user gets a double-Enter confirmation instead,
 * so nobody is trapped inside a session by a gesture they cannot perform. */

import { END_HOLD_MS } from '../core/session.js';
import { h, icon } from './dom.js';
import { ring, setRing } from './ring.js';

/**
 * `holdButton({ label, onConfirm, holdMs, cls, focus, disabled, note })`.
 * `disabled` keeps the control in the layout (strict mode) and explains why.
 */
export function holdButton({
  label = 'End session',
  onConfirm = () => {},
  holdMs = END_HOLD_MS,
  cls = 'btn btn-quiet hold',
  focus = 'end',
  disabled = false,
  note = '',
  iconName = '',
} = {}) {
  const arc = ring({ size: 22, stroke: 1.8, progress: 0, tone: 'dim' });
  const text = h('span', { class: 'hold-label' }, label);
  const node = h('button', {
    class: `${cls}${disabled ? ' is-disabled' : ''}`,
    type: 'button',
    'data-focus': focus,
    disabled,
    'aria-describedby': note ? `${focus}-note` : undefined,
    title: disabled ? note : '',
  }, iconName ? icon(iconName, 14) : null, arc, text);

  if (note) node.append(h('span', { class: 'hold-note', id: `${focus}-note` }, note));

  let frame = 0;
  let started = 0;
  let armed = false;
  let armTimer = 0;
  let done = false;

  const duration = Math.max(200, Number(holdMs) || END_HOLD_MS);

  function paint(progress) {
    setRing(arc, progress, progress > 0 ? 'acc' : 'dim');
  }

  function stop() {
    if (frame) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      else clearTimeout(frame);
      frame = 0;
    }
    started = 0;
  }

  function reset() {
    stop();
    done = false;
    paint(0);
    text.textContent = label;
  }

  function confirm() {
    if (done) return;
    done = true;
    stop();
    paint(1);
    text.textContent = 'Let go';
    onConfirm();
    setTimeout(reset, 600);
  }

  function step(now) {
    if (!started) return;
    const progress = Math.min(1, (now - started) / duration);
    paint(progress);
    if (progress >= 1) {
      confirm();
      return;
    }
    frame = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(step)
      : setTimeout(() => step(performance.now()), 40);
  }

  node.addEventListener('pointerdown', (event) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    started = performance.now();
    armed = false;
    text.textContent = 'Keep holding';
    try { node.setPointerCapture(event.pointerId); } catch (_) { /* older Chrome */ }
    step(started);
  });

  const release = () => {
    if (!started || done) return;
    stop();
    paint(0);
    text.textContent = label;
  };
  node.addEventListener('pointerup', release);
  node.addEventListener('pointercancel', release);
  node.addEventListener('lostpointercapture', release);

  /* A pointer click lands here after a completed hold; ignore it. Keyboard
     activation (`detail === 0`) is the accessible path: press twice. */
  node.addEventListener('click', (event) => {
    if (disabled) return;
    if (event.detail !== 0) return;
    if (armed) {
      armed = false;
      clearTimeout(armTimer);
      confirm();
      return;
    }
    armed = true;
    text.textContent = 'Press Enter again';
    armTimer = setTimeout(() => {
      armed = false;
      text.textContent = label;
    }, 3000);
  });

  node.addEventListener('blur', () => {
    armed = false;
    clearTimeout(armTimer);
    release();
  });

  return node;
}
