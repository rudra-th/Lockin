/* Lockin — small settings controls shared by You and Plan.
   One place for the row, toggle and stepper so both screens stay identical. */

import { el } from './util.js';
import { svg } from './icons.js';
import { holdRepeat } from './motion.js';

let rowSeq = 0;

/* A control inside a setrow is almost always icon-only or a bare switch. Give
   it the row's title as its accessible name, so a screen reader hears
   "Daily target, stepper, 2 hours" instead of "button, stepper, 2 hours". */
function nameControl(control, id, title) {
  if (!control || control.nodeType !== 1) return;

  const labelled = control.hasAttribute('aria-label') || control.hasAttribute('aria-labelledby');

  if (control.classList.contains('stepper') || control.classList.contains('segmented')) {
    control.setAttribute('role', 'group');
    control.setAttribute('aria-labelledby', id);
    const value = control.querySelector('.stepper-val');
    if (value) {
      value.setAttribute('aria-live', 'polite');
      value.setAttribute('aria-atomic', 'true');
    }
    control.querySelectorAll('button').forEach((b) => {
      const dir = b.dataset.step === '1' ? 'Increase' : b.dataset.step === '-1' ? 'Decrease' : '';
      b.setAttribute('aria-label', dir ? `${dir} ${title}` : `${title}: ${b.textContent.trim()}`);
    });
    return;
  }

  if (control.tagName === 'BUTTON') {
    if (!labelled) control.setAttribute('aria-labelledby', id);
    return;
  }

  /* A wrapper of one or more buttons (permission rows, segmented groups). */
  const buttons = [...(control.querySelectorAll?.('button') || [])];
  if (!buttons.length) return;
  if (!labelled) {
    control.setAttribute('role', 'group');
    control.setAttribute('aria-labelledby', id);
  }
  buttons.forEach((b) => {
    if (!b.hasAttribute('aria-label') && !b.hasAttribute('aria-labelledby')) {
      b.setAttribute('aria-label', `${title}: ${b.textContent.trim()}`);
    }
  });
}

export function setrow(title, desc, control) {
  const id = `setrow-${++rowSeq}`;
  const row = el('div', { class: 'setrow' },
    el('div', { class: 'txt' }, el('b', { id }, title), desc ? el('span', {}, desc) : null),
    control
  );
  nameControl(control, id, title);
  return row;
}

export function toggle(get, setfn, label) {
  const b = el('button', {
    class: 'switch', role: 'switch', 'aria-checked': String(get()),
    ...(label ? { 'aria-label': label } : {}),
    onclick: () => {
      setfn();
      b.setAttribute('aria-checked', String(get()));
    },
  });
  return b;
}

/* "9:30" reads fine to a person; the store wants "09:30". A bare hour is
   completed too, so typing "7" and leaving the field gives "07:00" rather
   than an unusable "07". */
export const padHour = (value) => {
  const v = String(value || '').trim();
  if (/^\d$/.test(v)) return `0${v}:00`;
  if (/^\d{2}$/.test(v)) return `${v}:00`;
  if (/^\d:\d$/.test(v)) return `0${v[0]}:0${v[2]}`;
  if (/^\d:\d{2}$/.test(v)) return `0${v}`;
  if (/^\d{2}:\d$/.test(v)) return `${v}0`;
  return v;
};

/* A masked 24-hour field: type the digits, the colon writes itself. Native
   time inputs follow the phone's locale and show AM/PM on an en-US device
   while every label in the app reads 24-hour. */
export function timeField(label, value) {
  const inp = el('input', {
    class: 'inp', type: 'text', inputmode: 'numeric',
    value, placeholder: '09:00', autocomplete: 'off', spellcheck: 'false',
    'aria-label': `${label}, 24-hour time`,
  });
  inp.addEventListener('input', () => {
    const typed = inp.value.slice(0, inp.selectionStart).replace(/\D/g, '').length;
    const digits = inp.value.replace(/\D/g, '').slice(0, 4);
    let text = digits;
    if (digits.length === 3) {
      text = Number(digits.slice(0, 2)) <= 23
        ? `${digits.slice(0, 2)}:${digits.slice(2)}`
        : `${digits[0]}:${digits.slice(1)}`;
    } else if (digits.length === 4) {
      text = `${digits.slice(0, 2)}:${digits.slice(2)}`;
    }
    inp.value = text;
    let pos = 0;
    let seen = 0;
    while (pos < text.length && seen < typed) {
      if (/\d/.test(text[pos])) seen += 1;
      pos += 1;
    }
    inp.setSelectionRange(pos, pos);
  });
  inp.addEventListener('blur', () => {
    const padded = padHour(inp.value.trim());
    if (padded === inp.value) return;
    inp.value = padded;
    inp.dispatchEvent(new Event('input'));
  });
  return inp;
}

export function stepper(get, setfn, opts) {
  const { lo, hi, step = 1, suffix = '', fmt = null } = opts;
  const show = (v) => (fmt ? fmt(v) : `${v}${suffix}`);
  const wrap = el('div', { class: 'stepper' });
  const val = el('span', { class: 'stepper-val' }, show(get()));
  const redraw = () => { val.textContent = show(get()); };
  const mk = (d, label) => {
    const btn = el('button', {
      class: 'iconbtn stepper-btn', 'data-step': String(d), 'aria-label': label,
      innerHTML: svg(d > 0 ? 'plus' : 'minus', 15),
    });
    holdRepeat(btn, () => {
      setfn(Math.max(lo, Math.min(hi, get() + d * step)));
      redraw();
    });
    return btn;
  };
  wrap.append(mk(-1, 'Decrease'), val, mk(+1, 'Increase'));
  return wrap;
}
