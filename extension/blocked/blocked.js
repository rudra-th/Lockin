/* Lockin blocked page — recomputes its own reason from the worker.
 *
 * A redirect can outlive the block, so the page never trusts the rule that
 * sent it here: it asks `why` on load and on focus. When the worker says the
 * block is over, the page offers the way back instead of a countdown to
 * something that already ended. */

import { countdown, left, truncateHost } from '../ui/format.js';
import { ring, setRing, ringText } from '../ui/ring.js';
import { h } from '../ui/dom.js';
import { announce } from '../ui/dom.js';
import { openUnlockSheet } from '../ui/ceremony.js';

const params = new URLSearchParams(location.search);
const hintedHost = params.get('d') || '';
const hintedReason = params.get('why') || '';

const page = document.getElementById('page');
const faceHost = document.getElementById('face');
const kicker = document.getElementById('kicker');
const hostEl = document.getElementById('host');
const whyEl = document.getElementById('why');
const actEl = document.getElementById('act');

hostEl.textContent = truncateHost(hintedHost || 'this site', 34);

const face = ring({ size: 220, stroke: 3, progress: 0, tone: 'dim' });
faceHost.append(face);

let info = null;
let passUntil = 0;
let timer = 0;

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function progress() {
  if (!info?.blocked) return 1;
  if (passUntil > Date.now()) {
    const total = 5 * 60000;
    return Math.max(0, Math.min(1, (passUntil - Date.now()) / total));
  }
  if (!info.from || !info.until || info.until <= info.from) return 1;
  const span = info.until - info.from;
  return Math.max(0, Math.min(1, (info.until - Date.now()) / span));
}

function renderFace(now) {
  if (!info?.blocked) {
    setRing(face, 1, 'acc');
    ringText(face, 'through');
    return;
  }
  if (passUntil > now) {
    setRing(face, progress(), 'warn');
    ringText(face, countdown(passUntil - now), 'pass');
    return;
  }
  if (info.until > now) {
    setRing(face, progress(), info.strict ? 'warn' : 'acc');
    ringText(face, countdown(info.until - now), 'left');
    return;
  }
  if (info.until === 0 && info.from === 0) {
    setRing(face, 1, 'acc');
    ringText(face, 'on', 'blocked');
    return;
  }
  setRing(face, 1, 'acc');
  ringText(face, '—', '');
}

function render() {
  const now = Date.now();
  page.classList.toggle('is-through', !info?.blocked || passUntil > now);
  renderFace(now);

  if (!info) {
    kicker.textContent = 'checking';
    whyEl.textContent = 'Reading the rule that sent you here…';
    actEl.replaceChildren();
    return;
  }

  if (!info.blocked) {
    kicker.textContent = 'released';
    whyEl.textContent = 'This block is over. Nothing is holding the page now.';
    actEl.replaceChildren(h('button', {
      class: 'btn btn-primary',
      type: 'button',
      onclick: () => { location.href = `https://${hintedHost}`; },
    }, 'Open the site'));
    return;
  }

  kicker.textContent = info.strict ? 'strict focus' : 'blocked';
  whyEl.textContent = info.label || 'This page is on your block list.';

  if (passUntil > now) {
    actEl.replaceChildren(h('p', { class: 'blocked-pass-note' },
      `you have ${left(passUntil - now)} — the page reopens when you refresh.`));
    return;
  }

  if (info.strict) {
    actEl.replaceChildren(h('p', { class: 'blocked-locked' }, 'only the phone can end this'));
    return;
  }

  actEl.replaceChildren(
    h('button', {
      class: 'btn btn-primary',
      type: 'button',
      'data-focus': 'pass',
      onclick: async () => {
        const result = await send({
          type: 'action',
          action: 'pass',
          payload: { host: hintedHost, min: 5 },
        });
        if (!result?.ok) {
          announce(result?.error || 'That block cannot be passed.');
          return;
        }
        passUntil = Number(result.until) || Date.now() + 5 * 60000;
        announce('Let through for five minutes.');
        render();
        setTimeout(() => { location.href = `https://${hintedHost}`; }, 350);
      },
    }, 'let me through · 5 min'),
    info.reason === 'block'
      ? h('button', {
        class: 'btn btn-quiet',
        type: 'button',
        'data-focus': 'release',
        onclick: () => openUnlockSheet({
          ceremony: info.ceremony,
          onRelease: (reason) => send({
            type: 'action',
            action: 'endBlock',
            payload: { reason },
          }).then((result) => {
            if (!result?.ok) {
              announce(result?.error || 'That block cannot be released.');
              return false;
            }
            announce('Block released.');
            refresh();
            return true;
          }),
        }),
      }, 'end this block')
      : null,
    h('p', { class: 'blocked-pass-note' }, 'this pass is logged in the panel'),
  );
}

async function refresh() {
  try {
    const result = await send({
      type: 'why',
      host: hintedHost,
      reason: hintedReason,
    });
    if (result?.ok) info = result;
  } catch (_) {
    announce('The extension is not responding.');
    return;
  }
  render();
}

function tick() {
  if (!info) return;
  if (info.blocked && info.until > 0 && info.until <= Date.now() && passUntil <= Date.now()) {
    refresh();
    return;
  }
  if (passUntil > 0 && passUntil <= Date.now()) {
    passUntil = 0;
    render();
    return;
  }
  renderFace(Date.now());
}

refresh();
timer = setInterval(tick, 1000);
window.addEventListener('focus', refresh);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh();
});

window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
