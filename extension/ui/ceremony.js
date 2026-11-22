/* Lockin extension — the unlock sheet.
 *
 * The same ceremony the blocked page and the panel share: an optional reason,
 * a hold, a cooling-off countdown, then the release. Strict sessions skip all
 * of it and point at the phone.
 *
 * The sheet never writes. `onRelease(reason)` returns a promise; `false` keeps
 * the sheet open so the person can try again. */

import { ceremonySteps, cleanReason, normalizeCeremony } from '../core/ceremony.js';
import { button, h } from './dom.js';
import { countdown } from './format.js';
import { holdButton } from './hold.js';
import { openSheet } from './sheet.js';

export function openUnlockSheet({ ceremony, strict = false, onRelease, onClose = () => {} } = {}) {
  const clean = normalizeCeremony(ceremony);
  let reason = '';
  let timer = 0;

  const body = h('div', { class: 'ceremony' });
  const sheet = openSheet({
    title: strict ? 'The room is locked' : 'Let yourself back in?',
    lede: strict ? 'Only the phone can end a strict session.' : '',
    body,
    onClose: () => {
      stop();
      onClose();
    },
  });

  function stop() {
    if (timer) clearInterval(timer);
    timer = 0;
  }

  function finish() {
    stop();
    Promise.resolve(onRelease(reason))
      .then((ok) => {
        if (ok === false) {
          body.append(h('p', { class: 'error-line' }, 'Could not release. Try again.'));
          return;
        }
        sheet.close();
      })
      .catch(() => {
        body.append(h('p', { class: 'error-line' }, 'Could not release. Try again.'));
      });
  }

  function next() {
    if (clean.delayMs > 0) return 'delay';
    return 'release';
  }

  function step(name) {
    stop();
    if (name === 'blocked') {
      body.replaceChildren(
        h('p', { class: 'sheet-lede' }, 'This browser cannot release a strict session. End it on the phone.'),
        h('div', { class: 'sheet-actions' },
          button('Close', { cls: 'btn btn-quiet', focus: 'sheet-done', onclick: sheet.close })),
      );
      return;
    }

    if (name === 'reason') {
      const input = h('input', {
        type: 'text',
        maxlength: 80,
        placeholder: 'one line, optional',
        'aria-label': 'Why are you releasing this block?',
        'data-focus': 'reason-input',
      });
      input.addEventListener('input', () => { reason = cleanReason(input.value); });
      body.replaceChildren(
        h('label', {}, 'Why', input),
        h('div', { class: 'sheet-actions' },
          button('Continue', {
            cls: 'btn btn-primary',
            focus: 'reason-next',
            onclick: () => step(clean.holdMs > 0 ? 'hold' : next()),
          }),
          button('Cancel', { cls: 'btn btn-quiet', focus: 'sheet-cancel', onclick: sheet.close })),
      );
      requestAnimationFrame(() => input.focus({ preventScroll: true }));
      return;
    }

    if (name === 'hold') {
      body.replaceChildren(
        h('p', { class: 'sheet-lede' }, 'Hold to release. This ends the manual block on every listed site.'),
        h('div', { class: 'sheet-actions' },
          holdButton({
            label: 'Hold to release',
            holdMs: clean.holdMs,
            focus: 'release-hold',
            onConfirm: () => step(next()),
          }),
          button('Cancel', { cls: 'btn btn-quiet', focus: 'sheet-cancel', onclick: sheet.close })),
      );
      return;
    }

    if (name === 'delay') {
      let remain = clean.delayMs;
      const left = h('p', { class: 'sheet-count' }, countdown(remain));
      body.replaceChildren(
        h('p', { class: 'sheet-lede' }, 'A moment to change your mind.'),
        left,
        h('div', { class: 'sheet-actions' },
          button('Cancel', { cls: 'btn btn-quiet', focus: 'sheet-cancel', onclick: sheet.close })),
      );
      timer = setInterval(() => {
        remain -= 1000;
        left.textContent = countdown(Math.max(0, remain));
        if (remain <= 0) finish();
      }, 1000);
      return;
    }

    finish();
  }

  step(ceremonySteps(clean, { strict })[0]);
  return sheet;
}
