/* Lockin — plan alerts.
   A small foreground engine: every fifteen seconds it asks the pure core
   whether a block reminder, start or end is due, then plays the in-app voice,
   a system notification and a vibration. It also owns the bedtime nudge.

   It is honest about its limits — the web can only ring while a Lockin page is
   alive; the Android shell owns exact alarms when it is closed. That is why
   the ringing card never promises more than it can keep.

   This module is loaded lazily by `alarm-engine.js`, and only while plan
   alerts or the bedtime nudge are on. Nothing else imports it. */

import { Store } from './store.js';
import { Router } from './router.js';
import {
  el, eventsBetween, spanLabel, daysLabel, dateKey, todayKey, addDays, reminderBody,
  pickDueEvents, sameOccurrence, nextOccurrence, tomorrowUnplanned, fmtMin,
} from './util.js';
import { svg } from './icons.js';
import { closeSheet, hint } from './ui.js';
import { isNative } from './native.js';
import { startSessionForBlock, skipBlockOccurrence } from './views/focus.js';
import { chime, endChime, primeAudio } from './sound.js';
import { addBackGuard } from './back.js';

const FIRED_KEY = 'lockin.alarms.fired.v2';
const LOOKBACK_MS = 4 * 60000;
const TICK_MS = 15000;
/* The nudge is a nudge: it keeps a two-hour window, then gives up for the
   night rather than surprising someone at 02:00. */
const NUDGE_WINDOW_MIN = 120;

const fired = new Set();
try {
  const saved = JSON.parse(sessionStorage.getItem(FIRED_KEY) || '[]');
  if (Array.isArray(saved)) saved.forEach((k) => fired.add(k));
} catch (_) { /* private mode */ }

let timer = 0;
let overlay = null;
let lastFocus = null;
let keyHandler = null;
let handle = null;
let removeBackGuard = null;

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/* ---------- sound ---------- */

function buzz(intense = true) {
  if (!Store.state?.settings?.alarmVibrate) return;
  /* Chrome logs a console error for vibrate before the first tap. Wait for
     a real gesture; the overlay and chime still carry the alarm. */
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    if (navigator.vibrate) navigator.vibrate(intense ? [180, 80, 180, 80, 260] : [120]);
  } catch (_) { /* vibration is a bonus, never a failure */ }
}

/* ---------- system notification ---------- */

async function notify(title, body, tag) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const options = {
    body,
    tag,
    icon: 'assets/icons/icon-192.png',
    badge: 'assets/icons/favicon-32.png',
    silent: true, // the page plays its own voice; no double buzz
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.showNotification) await reg.showNotification(title, options);
    else new Notification(title, options);
  } catch (_) { /* notification is a bonus, never a failure */ }
}

/* ---------- toasts ---------- */

/** One quiet line at the top of the screen: end of a block, a reminder, a nudge. */
function planToast({ icon = 'bell', title, body, action = null }) {
  let toast = null;
  const tail = action
    ? el('button', {
      class: 'alarm-toast-act',
      type: 'button',
      onclick: () => { toast?.remove(); action.run(); },
    }, action.label)
    : el('button', {
      class: 'alarm-toast-x',
      'aria-label': 'Dismiss',
      innerHTML: svg('x', 14),
      onclick: () => toast?.remove(),
    });

  toast = el('div', { class: 'alarm-toast', role: 'status' },
    el('span', { class: 'alarm-toast-icon', innerHTML: svg(icon, 16) }),
    el('div', { class: 'alarm-toast-txt' },
      el('b', {}, title),
      el('span', {}, body)),
    tail);

  document.body.append(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 260); }, 9000);
}

/* ---------- in-app start ---------- */

/** Hardware back closes the ringing card before it touches navigation. */
export function dismissAlarm() {
  if (!overlay) return false;
  closeAlarm();
  return true;
}

function closeAlarm() {
  if (keyHandler) { removeEventListener('keydown', keyHandler); keyHandler = null; }
  if (!overlay) return;
  const node = overlay;
  overlay = null;
  node.classList.remove('show');
  setTimeout(() => node.remove(), 240);
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus?.();
  lastFocus = null;
}

/** "Every week on Thu" vs "Thu, once" — the card should not lie about a day block. */
function appliesLabel(schedule) {
  return schedule.date ? `${daysLabel(schedule.days)} · once` : daysLabel(schedule.days);
}

function ringStart(ev) {
  const { schedule, start } = ev.occ;
  const live = ['running', 'break', 'paused'].includes(Store.state.session?.phase);
  const day = dateKey(start);

  chime(true);
  buzz(true);
  notify(`${schedule.name} starts now`, spanLabel(schedule), `lockin-start-${start.getTime()}`);

  closeAlarm();
  lastFocus = document.activeElement;

  const primary = el('button', {
    class: 'btn btn-primary',
    onclick: () => {
      closeAlarm();
      closeSheet(true); // never leave an editor sheet over the session screen
      if (live) Router.go('/focus');
      else startSessionForBlock(schedule, day);
    },
  }, svg('play', 17), live ? 'Back to session' : 'Start session');

  const skip = el('button', {
    class: 'btn btn-subtle',
    onclick: () => {
      closeAlarm();
      skipBlockOccurrence(schedule, day);
      hint(`Skipped ${schedule.name} for today`);
    },
  }, 'Skip today');

  const card = el('div', {
    class: 'alarm', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'alarm-title',
  },
    el('div', { class: 'alarm-glyph', 'aria-hidden': 'true' },
      svg('bell', 30),
      el('i', { class: 'alarm-wave w1' }),
      el('i', { class: 'alarm-wave w2' })),
    el('p', { class: 'alarm-kicker' }, 'Plan · now'),
    el('h2', { id: 'alarm-title' }, schedule.name),
    el('p', { class: 'alarm-time' }, spanLabel(schedule)),
    el('p', { class: 'alarm-days' }, appliesLabel(schedule)),
    el('div', { class: 'alarm-actions' }, primary, skip,
      el('button', { class: 'btn btn-ghost', onclick: closeAlarm }, 'Dismiss')),
    el('p', { class: 'alarm-foot' }, isNative
      ? 'Rings even when Lockin is closed.'
      : 'Rings while Lockin is open.'),
  );

  overlay = el('div', {
    class: 'alarm-scrim',
    onclick: (e) => { if (e.target === overlay) closeAlarm(); },
  }, card);
  document.body.append(overlay);
  /* The ringing card is modal: Escape dismisses it and Tab cycles inside it,
     so focus cannot wander onto the app underneath while an alarm is up. */
  keyHandler = (e) => {
    if (e.key === 'Escape') { closeAlarm(); return; }
    if (e.key !== 'Tab' || !overlay) return;
    const items = [...overlay.querySelectorAll(FOCUSABLE)]
      .filter((n) => !n.disabled && n.getClientRects().length > 0);
    if (!items.length) return;
    const firstItem = items[0];
    const lastItem = items[items.length - 1];
    if (!overlay.contains(document.activeElement) || document.activeElement === overlay) {
      e.preventDefault();
      (e.shiftKey ? lastItem : firstItem).focus();
    } else if (e.shiftKey && document.activeElement === firstItem) {
      e.preventDefault();
      lastItem.focus();
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault();
      firstItem.focus();
    }
  };
  addEventListener('keydown', keyHandler);
  requestAnimationFrame(() => {
    if (!overlay) return;
    overlay.classList.add('show');
    primary.focus();
  });
}

/* ---------- the quiet voices ---------- */

/** A block ended: information, so a toast and a soft fall — never a modal. */
function endToast(ev) {
  const { schedule, end } = ev.occ;
  const schedules = Store.planSchedules();
  const next = nextOccurrence(schedules, end, Store.skipCheck());
  const span = fmtMin(spanMinOf(ev));
  const sameDay = next && dateKey(next.start) === dateKey(end);
  const body = sameDay
    ? `${span} · Next: ${next.schedule.name} at ${next.schedule.start}`
    : `${span} · Last block today`;

  /* The session's own finish is the moment; two chimes would be noise. */
  const session = Store.state.session;
  const sameBlock = session?.cfg?.scheduleId === schedule.id
    && ['running', 'break', 'paused'].includes(session.phase);
  const nearOwnEnd = sameBlock
    && Math.abs(Number(session.plannedEnd || 0) - end.getTime()) < 90000;

  if (!nearOwnEnd) { endChime(); buzz(false); }
  notify(`${schedule.name} ends now`, body, `lockin-end-${end.getTime()}`);
  planToast({ icon: 'clock', title: `${schedule.name} ends now`, body });
}

function spanMinOf(ev) {
  return (ev.occ.end - ev.occ.start) / 60000;
}

function reminderToast(ev) {
  const { schedule, start } = ev.occ;
  const mins = Math.max(1, Math.ceil((start - Date.now()) / 60000));
  const body = reminderBody({
    focusMin: Store.focusMinutesOn(todayKey()),
    goalMin: Store.goalToday(),
    mins,
  });

  chime(false);
  buzz(false);
  notify(`${schedule.name} in ${mins} min`, body, `lockin-remind-${start.getTime()}`);

  planToast({
    title: schedule.name,
    body: `in ${mins} min · ${schedule.start}`,
  });
}

/* ---------- the bedtime nudge ---------- */

/**
 * One nudge a night, and only when tomorrow has no shape. Silent: it is a
 * question about tomorrow, not an alarm about now.
 */
function checkNudge(now) {
  /* The tour is already asking for a plan; a bedtime question on top of it
     is one voice too many. */
  if (document.body.dataset.mode === 'onboard') return;
  const s = Store.state?.settings;
  if (!s?.planNudge) return;
  const at = Number(s.planNudgeAt);
  if (!Number.isFinite(at)) return;

  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins < at || mins > at + NUDGE_WINDOW_MIN) return;

  const tomorrow = addDays(todayKey(), 1);
  if (!tomorrowUnplanned(Store.planSchedules(), now, Store.skipCheck())) return;

  const key = `nudge|${tomorrow}`;
  if (fired.has(key)) return;
  remember(key);

  notify('Tomorrow is open', 'Give it a shape before bed.', 'lockin-nudge');
  planToast({
    icon: 'moon',
    title: 'Tomorrow is open',
    body: 'Give it a shape before bed.',
    action: { label: 'Plan it', run: () => Router.go(`/schedule?day=${tomorrow}`) },
  });
}

/* ---------- the loop ---------- */

function eventKey(ev) {
  return `${ev.occ.schedule.id}|${ev.occ.start.getTime()}|${ev.kind}`;
}

function remember(key) {
  fired.add(key);
  try {
    sessionStorage.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-80)));
  } catch (_) { /* private mode */ }
}

function check() {
  const s = Store.state?.settings;
  if (!s) return;
  const now = new Date();
  const from = new Date(now.getTime() - LOOKBACK_MS);
  const to = new Date(now.getTime() + 1000);

  if (s.scheduleAlarms) {
    /* Skipped and disabled blocks are dropped in the core, so a dismissed
       occurrence cannot ring, start a session, or write a blocking window. */
    const events = eventsBetween(Store.planSchedules(), from, to, Store.skipCheck());
    const { start, end, remind } = pickDueEvents(events, (ev) => fired.has(eventKey(ev)));

    if (start) {
      /* The start owns its reminder but never its own end. */
      for (const ev of sameOccurrence(events, start)) remember(eventKey(ev));
      ringStart(start);
      return;
    }
    if (end) {
      remember(eventKey(end));
      endToast(end);
    }
    if (remind) {
      remember(eventKey(remind));
      reminderToast(remind);
    }
  }

  checkNudge(now);
}

export function startAlarms() {
  if (handle) return handle;
  primeAudio();
  check();
  timer = setInterval(check, TICK_MS);
  const onVisible = () => { if (!document.hidden) check(); };
  document.addEventListener('visibilitychange', onVisible);
  removeBackGuard = addBackGuard(() => {
    if (!overlay) return false;
    closeAlarm();
    return 'alarm';
  });

  handle = {
    stop() {
      if (timer) { clearInterval(timer); timer = 0; }
      document.removeEventListener('visibilitychange', onVisible);
      if (removeBackGuard) { removeBackGuard(); removeBackGuard = null; }
      closeAlarm();
      handle = null;
    },
  };
  return handle;
}
