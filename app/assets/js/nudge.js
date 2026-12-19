/* Lockin — the daily target check-in.
   One quiet notification a day, at the hour you chose, and only while a Lockin
   page is alive. It is deliberately separate from the plan-alert engine: this
   one asks whether today still has a focus gap worth closing, and it is always
   on. Plan alerts and the bedtime nudge live in `alarms.js` and can be turned
   off entirely. Sharing a file made "remove alerts" impossible without also
   removing this. */

import { Store } from './store.js';
import { todayKey, nudgeDue, nudgeBody } from './util.js';
import { isNative, requestNotifications } from './native.js';
import { primeAudio } from './sound.js';

const NUDGE_KEY = 'lockin.nudge.v1';
const TICK_MS = 60000;

let timer = 0;

function lastNudgeDay() {
  try { return localStorage.getItem(NUDGE_KEY) || ''; } catch (_) { return ''; }
}

function rememberNudge(day) {
  try { localStorage.setItem(NUDGE_KEY, day); } catch (_) { /* private mode */ }
}

async function notify(title, body, tag) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const options = {
    body,
    tag,
    icon: 'assets/icons/icon-192.png',
    badge: 'assets/icons/favicon-32.png',
    silent: true, // the page is already quiet; no second buzz
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.showNotification) await reg.showNotification(title, options);
    else new Notification(title, options);
    return true;
  } catch (_) {
    return false; // notification is a bonus, never a failure
  }
}

async function check() {
  const s = Store.state?.settings;
  if (!s?.nudge) return;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = todayKey();
  const focusMin = Store.focusMinutesOn(today);
  const goalMin = Store.goalToday();
  if (!nudgeDue({
    nowMin, atMin: s.nudgeAt, focusMin, goalMin, lastNudgedDay: lastNudgeDay(), today,
  })) return;
  const shown = await notify('Daily target', nudgeBody(focusMin, goalMin), `lockin-nudge-${today}`);
  /* Only a shown notification burns the day. Marking it unconditionally meant
     a phone that had not granted permission never saw the nudge at all — and
     never would, even after granting, because the day was already spent. */
  if (shown) rememberNudge(today);
}

/** Ask for notification permission from a real click, never on load. */
export function ensureNotifyPermission() {
  primeAudio();
  if (isNative) {
    requestNotifications();
    return;
  }
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

export function startNudge() {
  if (timer) return;
  primeAudio();
  check();
  timer = setInterval(check, TICK_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
}
