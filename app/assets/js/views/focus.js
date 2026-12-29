/* Lockin — Focus: the session engine.
   The engine is module-level and survives navigation and reloads. A room is a
   per-session choice: the phone holds the line, the clock tells the truth, and
   the long-hold end is always there. */

import { Store, uid } from '../store.js';
import { Router } from '../router.js';
import {
  el, fmtClock, fmtWatch, fmtMin, todayKey, sessionDay, clockLabel, FREE_EXIT_SEC, END_HOLD_MS,
  blockSessionMin, spanMin, occurrenceOn, parseKey, sessionEnd, afterRound, chainMinutes,
  remainingSec, resumeWindow,
} from '../util.js';
import { svg } from '../icons.js';
import { closeSheet, openSheet, hint, goalMeter, updateGoalMeter } from '../ui.js';
import { openShareSheet } from '../share.js';
import {
  isNative, pushBlockingWindows, strictStatus, startStrictMode, stopStrictMode,
  refreshStrict, launchApp, openStudyYouTube,
  syncLiveTimer, stopLiveTimer,
} from '../native.js';
import { holdRepeat, haptic, reducedMotion } from '../motion.js';
import { sessionSound } from '../sound.js';
import { playSoundscape, stopSoundscape } from '../soundscape.js';
import { taskAddForm } from '../tasks.js';
import { recallEligible } from '../../../shared/core/session-notes.js';

let timer = null;
let wakeSentinel = null;
let currentSessId = null;
let lastPhase = null;           // last phase painted, for focus-on-change
let lastWasPainted = false;     // has renderHost drawn at least once?
/* False while this tab mirrors a session another tab owns. A follower never
   writes a record; it promotes only when the owner goes quiet. */
let sessionOwner = true;
/* Written into every snapshot so tabs can tell their own writes from another
   tab's. Last write wins; the loser demotes to follower. */
const tabToken = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/* Strict kiosk: armed per session, released on every way out. The flags are
   module-level so the dock and the visibility guard agree with native. */
let kioskArmed = false;
let kioskArming = false;
let kioskApps = [];
let kioskOwner = false;

const Session = {
  phase: 'idle',                 // idle | armed | running | paused | break | done | aborted
  cfg: null,                     // {min, taskIds, rounds, mode: 'timer'|'stop'}
  groupId: '',                   // one id across every round of one session
  startedAt: 0,
  plannedEnd: 0,
  roundIdx: 1,
  breakKind: null,               // minutes of the current break
  lastDone: null,                // summary for the done screen
  watchStart: 0,                 // stopwatch: wall clock of the very first Start
  savedMs: 0,                    // stopwatch: banked ms across pauses
  pauseCount: 0,
  pausedAt: 0,                   // timed session: the instant the clock stopped
  lastSnapAt: 0,                 // watchdog: written every ~15s so reloads keep the truth
};

/* ---------- persistence (reload-safe) ---------- */

function snapshot() {
  if (!['armed', 'running', 'paused', 'break'].includes(Session.phase)) return;
  Store.set((s) => {
    s.session = {
      id: currentSessId, phase: Session.phase, cfg: Session.cfg, groupId: Session.groupId,
      startedAt: Session.startedAt,
      plannedEnd: Session.plannedEnd, roundIdx: Session.roundIdx, breakKind: Session.breakKind,
      watchStart: Session.watchStart, savedMs: Session.savedMs,
      pauseCount: Session.pauseCount, pausedAt: Session.pausedAt, lastSnapAt: Date.now(),
      writer: tabToken,
    };
  });
  Session.lastSnapAt = Date.now();
  /* A running or paused session is a live blocking window; a break is not. */
  pushBlockingWindows();
  /* Keep the kiosk's fail-open deadline ahead of the live session. */
  refreshKioskDeadline();
}

function clearSnapshot() {
  Store.set((s) => { s.session = null; });
  pushBlockingWindows();
}

/* ---------- the room ----------
   A timed strict session is a room: the phone is pinned to Lockin, there is
   no pause, and the only door is the finish control. Leaving by any other
   path — an early finish, a crash, a reboot — costs the whole session, not
   just the round in progress. A stopwatch is exempt: it has no planned end,
   so it is never a room. */

const isRoom = () => Boolean(
  Session.cfg?.strict && Session.cfg?.mode !== 'stop' && Number(Session.cfg?.min) > 0,
);

/* True once this JS process has looked at what the last one left behind. A
   reload is a new process, so a room never survives one. */
let bootChecked = false;

/** Remove every round of this room and leave one honest `voided` row. */
function voidRoom() {
  const group = Session.groupId;
  const id = currentSessId || uid('ss');
  const start = Number(Session.startedAt) || Number(Session.watchStart) || Date.now();
  Store.set((s) => {
    if (group) s.sessions = s.sessions.filter((row) => row.group !== group);
    s.sessions.push({
      id,
      group,
      day: sessionDay(start),
      taskIds: Session.cfg?.taskIds || [],
      start,
      end: Date.now(),
      secs: 0,
      kind: 'focus',
      completed: false,
      aborted: true,
      voided: true,
    });
  });
}

/**
 * A fresh process that finds a room snapshot did not end it through the
 * finish control. The app cannot prove who ended it, so the session is
 * written as voided instead of resumed or awarded.
 */
function reconcileRoom() {
  const snap = Store.state.session;
  if (!snap || !snap.cfg?.strict || snap.cfg?.mode === 'stop') return false;
  if (!['running', 'paused', 'break'].includes(snap.phase)) return false;

  Session.cfg = snap.cfg;
  Session.groupId = snap.groupId || '';
  Session.startedAt = snap.startedAt;
  Session.watchStart = snap.watchStart || snap.startedAt;
  currentSessId = snap.id || '';
  voidRoom();
  clearSnapshot();
  stopStrictMode('void');
  Session.lastDone = {
    done: false, voided: true, mins: 0, secs: 0,
    today: Store.focusMinutesOn(todayKey()), goal: Store.goalToday(),
  };
  Session.phase = 'aborted';
  return true;
}

export function resumeFromSnapshot() {
  const snap = Store.state.session;
  if (!snap) return;
  if (!['armed', 'running', 'paused', 'break'].includes(snap.phase)) return;
  Session.phase = snap.phase;
  Session.cfg = snap.cfg;
  Session.groupId = snap.groupId || '';
  Session.startedAt = snap.startedAt;
  Session.plannedEnd = snap.plannedEnd;
  Session.roundIdx = snap.roundIdx || 1;
  Session.breakKind = snap.breakKind;
  Session.watchStart = snap.watchStart || snap.startedAt;
  Session.savedMs = snap.savedMs || 0;
  Session.pauseCount = snap.pauseCount || 0;
  Session.pausedAt = snap.pausedAt || 0;
  Session.lastSnapAt = snap.lastSnapAt || Date.now();
  if (snap.phase === 'armed') {
    /* An intention is not a session: a reload or a return to Focus starts
       from setup, and the stale snapshot is cleared so no surface believes
       a session is armed. */
    Session.phase = 'idle';
    clearSnapshot();
  } else {
    /* A restored snapshot may still belong to another open tab. Claim it
       only after a minute of silence (tick promotes), or the moment the user
       touches a control here. */
    sessionOwner = false;
  }
  /* Every live phase keeps a ticker: running and break to advance, paused so
     a follower can notice a vanished owner and take the wheel. */
  if (['running', 'paused', 'break'].includes(Session.phase)) startTick();
  if (['running', 'paused', 'break'].includes(Session.phase) && kioskOn()) armKiosk();
}

/* ---------- kiosk (Android opt-in) ---------- */

/* The session's room choice is the Focus switch; the legacy Phone kiosk switch
   still arms it for people who set it up there. A Phone-locked plan block arms
   it for that one session — the start alert's tap was the consent. */
const kioskOn = () => isNative && (Session.cfg?.lock === 'phone'
  || !!Store.state.settings.strictMode || !!Store.state.settings.kiosk);

/** Keep the fail-open deadline at least two minutes ahead of the clock. */
function kioskUntil() {
  const now = Date.now();
  const planned = Number(Session.plannedEnd);
  const base = Number.isFinite(planned) && planned > now ? planned : now;
  return base + 2 * 60_000;
}

function refreshKioskDeadline() {
  if (!kioskArmed) return;
  refreshStrict(kioskUntil());
}

async function armKiosk() {
  if (!kioskOn() || kioskArming || kioskArmed) return;
  kioskArming = true;
  try {
    const st = await strictStatus();
    const packages = st?.packages || [];
    const res = await startStrictMode({ packages, until: kioskUntil(), room: isRoom() });
    if (!res) return;
    kioskArmed = true;
    kioskOwner = Boolean(res.deviceOwner);
    kioskApps = res.apps?.length
      ? res.apps
      : packages.map((pkg) => ({ package: pkg, label: pkg }));
    if (['running', 'paused', 'break'].includes(Session.phase)) renderHost();
  } finally {
    kioskArming = false;
  }
}

function releaseKiosk(reason = 'finish') {
  const wasArmed = kioskArmed;
  kioskArmed = false;
  kioskApps = [];
  kioskOwner = false;
  if (wasArmed) stopStrictMode(reason);
}

async function openAllowed(app) {
  const ok = await launchApp(app.package);
  if (!ok) hint(`${app.label} could not open.`);
}

/** The allowlist dock inside a live kiosk session. */
function kioskDock() {
  if (!kioskArmed) return null;
  return el('div', { class: 'kiosk-dock' },
    el('div', { class: 'kiosk-dock-head' },
      el('span', {}, 'Kiosk session'),
      el('b', {}, kioskOwner ? 'Kiosk locked' : 'Screen pinned')),
    kioskApps.length
      ? el('div', { class: 'chips' },
        kioskApps.slice(0, 6).map((app) => el('button', {
          class: 'chip',
          onclick: () => openAllowed(app),
        }, svg('play', 11), app.label)))
      : el('p', { class: 'tiny', style: 'margin:0' },
        'Only Lockin is open right now. End the session below to release the phone.'));
}

/* ---------- session timing ---------- */

function sessionElapsedSec() {
  if (Session.cfg?.mode === 'stop') return stopSeconds();
  const banked = Math.max(0, Session.roundIdx - 1) * (Session.cfg?.min || 0) * 60;
  return banked + timedElapsedMs() / 1000;
}

/** Wall clock since the round began, frozen at the pause instant. */
function timedElapsedMs() {
  const at = Session.pausedAt > 0 ? Session.pausedAt : Date.now();
  return Math.max(0, at - Session.startedAt);
}

/* The first seconds are an accident window, not a decision. */
const freeNow = () => sessionElapsedSec() < FREE_EXIT_SEC;

function onVisibility() {
  /* Background tabs get their timers throttled — redraw the truth the
     instant the page is visible again. Leaving is not an event. */
  if (document.visibilityState === 'visible' && ['running', 'paused', 'break'].includes(Session.phase)) {
    drawClock();
    if (Session.cfg?.mode === 'stop') snapshot();
  }
}

document.addEventListener('visibilitychange', onVisibility);

/* A hold is a gesture made while looking at the screen. Losing the window
   mid-hold (a call, a notification shade, another tab) cancels every one of
   them, so a hold can never complete behind the user's back. */
const liveHolds = new Set();

function cancelLiveHolds() {
  for (const fn of [...liveHolds]) {
    try { fn(); } catch (_) { /* one bad cancel must not strand the rest */ }
  }
}

addEventListener('blur', cancelLiveHolds);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelLiveHolds();
});

/* ---------- take-over: wake lock + notifications ----------
   No forced OS fullscreen: the session is already a full-bleed app screen,
   and yanking the browser chrome away is what made the app "disappear".
   The chrome stays put; only the screen is kept awake. */

/** One wake lock, re-acquired whenever Android releases it (a glance at
    another app, a notification, a hidden tab). The system fires `release`
    when it takes the lock back, so the next visible moment can ask again. */
async function holdWake() {
  if (!('wakeLock' in navigator) || !Store.state.settings.wakelock) return;
  if (wakeSentinel && !wakeSentinel.released) return;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    wakeSentinel = sentinel;
    sentinel.addEventListener?.('release', () => {
      if (wakeSentinel === sentinel) wakeSentinel = null;
    });
  } catch (_) { /* the wake lock is a bonus — losing it never interrupts the session */ }
}

async function takeOver() {
  await holdWake();
  if (Store.state.settings.notifs && 'Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission(); } catch (_) { /* the prompt itself is the ask; a failure stays silent */ }
  }
}

async function wakeAlive() {
  if (!['running', 'break'].includes(Session.phase)) return;
  await holdWake();
}

async function releaseAll() {
  const sentinel = wakeSentinel;
  wakeSentinel = null;
  try { if (sentinel) await sentinel.release(); } catch (_) { /* an already-released sentinel is fine */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wakeAlive();
});

/* ---------- session lifecycle ---------- */

function begin() {
  currentSessId = uid('ss');
  Session.groupId = currentSessId;
  sessionOwner = true;
  Session.phase = 'running';
  Session.startedAt = Date.now();
  Session.watchStart = Session.startedAt;
  Session.savedMs = 0;
  Session.pauseCount = 0;
  Session.pausedAt = 0;
  Session.roundIdx = 1;
  if (Session.cfg.mode === 'stop') {
    Session.plannedEnd = Infinity; // the stopwatch has no planned end
  } else {
    Session.plannedEnd = Session.startedAt + Session.cfg.min * 60000;
  }
  sessionSound.start();
  if (Session.cfg?.sound) playSoundscape(Session.cfg.sound);
  snapshot();
  takeOver(); // no-op safety net when armed-hold already latched it
  startTick();
  renderHost();
  armKiosk();
}

/* ---------- stopwatch controls ---------- */

function pauseStop() {
  if (Session.cfg?.mode !== 'stop') return;
  sessionOwner = true;
  Session.savedMs += Date.now() - Session.startedAt;
  Session.pauseCount += 1;
  Session.phase = 'paused';
  releaseAll();
  stopSoundscape();
  snapshot();
  renderHost();
}

function resumeStop() {
  if (Session.cfg?.mode !== 'stop') return;
  sessionOwner = true;
  Session.startedAt = Date.now(); // elapsed continues from the bank
  Session.phase = 'running';
  if (Session.cfg?.sound) playSoundscape(Session.cfg.sound);
  snapshot();
  takeOver();
  startTick();
  renderHost();
  if (!kioskArmed) armKiosk();
}

function stopSeconds() {
  return Math.round(elapsedMs() / 1000);
}

/* ---------- timed pause ----------
   A knock at the door should cost the pause, not the round. The window is
   frozen at the pause instant and shifted forward on resume, so the count,
   the ring and the record all agree afterwards. Strict sessions keep no
   pause: the phone stays blocked until the round ends, and an escape hatch
   would turn the kiosk into a trap. */

function pauseTimer() {
  if (Session.phase !== 'running' || Session.cfg?.mode === 'stop' || Session.cfg?.strict) return;
  sessionOwner = true;
  Session.pausedAt = Date.now();
  Session.pauseCount += 1;
  Session.phase = 'paused';
  clearInterval(timer);
  timer = null;
  releaseAll();
  stopSoundscape();
  snapshot();
  renderHost();
}

function resumeTimer() {
  if (Session.phase !== 'paused' || Session.cfg?.mode === 'stop') return;
  sessionOwner = true;
  const win = resumeWindow({
    startedAt: Session.startedAt,
    plannedEnd: Session.plannedEnd,
    pausedAt: Session.pausedAt,
    now: Date.now(),
  });
  Session.startedAt = win.startedAt;
  Session.plannedEnd = win.plannedEnd;
  Session.pausedAt = 0;
  Session.phase = 'running';
  if (Session.cfg?.sound) playSoundscape(Session.cfg.sound);
  snapshot();
  takeOver();
  startTick();
  renderHost();
  if (!kioskArmed) armKiosk();
}

function startTick() {
  clearInterval(timer);
  timer = setInterval(tick, 500);
}

function tick() {
  if (!sessionOwner) {
    /* The owning tab writes a snapshot every ~15 seconds. A minute of
       silence means it is gone — this tab claims the session (stamping its
       own token) instead of leaving it frozen forever. Reading the store's
       stamp, not this tab's, is what keeps a second follower from claiming
       at the same moment. */
    const stamp = Number(Store.state.session?.lastSnapAt) || 0;
    if (Date.now() - stamp > 60000) {
      sessionOwner = true;
      snapshot();
    } else {
      drawClock();
      return;
    }
  } else {
    /* Another tab claimed the session by writing a newer token. Follow it. */
    const writer = Store.state.session?.writer;
    if (writer && writer !== tabToken) {
      sessionOwner = false;
      if (mirrorSnapshot(Store.state.session)) renderHost();
      return;
    }
  }
  if (Session.phase !== 'running' && Session.phase !== 'break') return;
  /* A live session writes a heartbeat so a second tab can tell the owner is
     alive, and so a reload lands inside the same minute rather than an hour
     ago. Same cadence as the stopwatch. */
  if (Date.now() - Session.lastSnapAt > 15000) snapshot();
  if (Session.cfg?.mode === 'stop') {
    // stopwatch: no scheduled end — the heartbeat above keeps the truth
  } else if (Date.now() >= Session.plannedEnd) {
    if (Session.phase === 'running') completeRound();
    else finishBreak();
  }
  drawClock();
}

function remaining() {
  return remainingSec(Session.plannedEnd, Session.pausedAt);
}

/** stopwatch ms banked right now (pauses excluded) */
function elapsedMs() {
  return Session.savedMs + (Session.phase === 'running' ? Date.now() - Session.startedAt : 0);
}

function completeRound() {
  const id = currentSessId;
  Store.set((s) => s.sessions.push({
    id,
    group: Session.groupId,
    day: sessionDay(Session.startedAt),
    taskIds: Session.cfg.taskIds || [],
    label: Session.cfg.label || '',
    sound: Session.cfg.sound || 'off',
    start: Session.startedAt,
    end: Session.plannedEnd,
    kind: 'focus',
    completed: true,
  }));
  notify(`Round done — ${Session.cfg.min} min banked`);

  /* The chain is decided here, once: focus · break · focus, with no break after
     the last round. Both numbers are frozen into the session when it starts, so
     changing the target mid-session cannot move the finish line. */
  const next = afterRound({
    rounds: Session.cfg.rounds,
    roundIdx: Session.roundIdx,
    /* A session started before 1.28 has no breakMin; it keeps its old shape by
       falling back to the stored break. */
    breakMin: Session.cfg.breakMin ?? Store.state.settings.pomo.break,
  });
  if (next.done) {
    finish(true);
  } else {
    Session.roundIdx = next.round;
    sessionSound.round();
    startBreak(next.breakMin);
  }
}

/* An early end is not a punishment: the minutes before it stay banked. */
function recordEarlyEnd(taskIds, start) {
  const id = currentSessId;
  Store.set((s) => s.sessions.push({
    id,
    group: Session.groupId,
    day: sessionDay(start),
    taskIds: taskIds || [],
    label: Session.cfg?.label || '',
    sound: Session.cfg?.sound || 'off',
    start,
    end: Date.now(),
    kind: 'focus',
    completed: false,
    aborted: true,
  }));
  return id;
}

function startBreak(min) {
  Session.phase = 'break';
  Session.breakKind = min;
  Session.pausedAt = 0;
  Session.startedAt = Date.now();
  Session.plannedEnd = Date.now() + min * 60000;
  snapshot();
  startTick();
  renderHost();
}

function finishBreak() {
  if (Session.roundIdx < Session.cfg.rounds) {
    Session.phase = 'running';
    Session.breakKind = null;
    Session.pausedAt = 0;
    Session.startedAt = Date.now();
    Session.plannedEnd = Session.startedAt + Session.cfg.min * 60000;
    currentSessId = uid('ss');
    sessionSound.resume();
    snapshot();
    startTick();
    renderHost();
  } else {
    finish(true);
  }
}

function finish(finished, opts = {}) {
  sessionOwner = true;
  /* Claim the session before writing its record, so a tab that was mirroring
     does not look like an impostor mid-finish and the owner steps aside. */
  if (['running', 'paused', 'break'].includes(Session.phase)) snapshot();

  /* A room has one door. Every other way out — an early finish, an ended
     break, a force stop — voids the whole session, not just the round. The
     free accident window is still a discard: nothing is written either way. */
  if (isRoom() && !finished) {
    clearInterval(timer);
    timer = null;
    releaseAll();
    stopSoundscape();
    if (!opts.discard) voidRoom();
    Session.lastDone = {
      done: false,
      voided: !opts.discard,
      discarded: !!opts.discard,
      mins: 0,
      secs: 0,
      today: Store.focusMinutesOn(todayKey()),
      goal: Store.goalToday(),
    };
    Session.phase = 'aborted';
    Session.pausedAt = 0;
    clearSnapshot();
    releaseKiosk('void');
    renderHost();
    return;
  }

  const stopMode = Session.cfg?.mode === 'stop';
  const secs = stopMode ? stopSeconds() : null;
  const outcome = sessionEnd({
    mode: Session.cfg?.mode,
    finished,
    discard: !!opts.discard,
    forfeit: !!opts.forfeit,
    /* A break is not focus. Ending during one must never write the break's
       minutes as a focus record; completed rounds are already banked. */
    breakEnd: !!opts.skipSegment || Session.phase === 'break',
    seconds: secs || 0,
    elapsedMs: Session.startedAt ? timedElapsedMs() : 0,
    minPerRound: Session.cfg?.min,
    roundIdx: Session.roundIdx,
  });
  clearInterval(timer);
  timer = null;
  releaseAll();
  stopSoundscape();
  /* Stopwatch sessions write their record here — the engine never hits
     completeRound for them. An early end keeps every second, a discard does not. */
  if (outcome.writeRecord) {
    Store.set((s) => s.sessions.push({
      id: currentSessId,
      group: Session.groupId,
      day: sessionDay(Session.watchStart),
      taskIds: Session.cfg.taskIds || [],
      label: Session.cfg.label || '',
      sound: Session.cfg.sound || 'off',
      start: Session.watchStart,
      end: Date.now(),
      secs: outcome.secs,
      kind: 'focus',
      completed: !!finished,
      aborted: !finished,
    }));
  }
  Session.lastDone = {
    done: !!finished,
    discarded: outcome.discarded,
    forfeited: outcome.forfeited,
    breakEnd: outcome.breakEnd,
    mins: outcome.minutes,
    secs: outcome.secs,
    today: Store.focusMinutesOn(todayKey()),
    goal: Store.goalToday(),
  };
  Session.phase = finished ? 'done' : 'aborted';
  Session.pausedAt = 0;
  clearSnapshot();
  releaseKiosk(finished ? 'finish' : 'void');
  if (!outcome.discarded) sessionSound.end();
  if (finished) notify('Session done. Minutes banked.');
  renderHost();
}

function abandon() {
  /* The first seconds are an accident window: nothing is written, nothing
     counts. After that, stopping keeps every minute already studied. */
  closeSheet();
  if (freeNow()) {
    finish(false, { discard: true });
    return;
  }
  /* Ending a break is not ending focus; the rounds already banked stay. */
  if (Session.phase === 'break') {
    finish(false, { skipSegment: true });
    return;
  }
  /* Strict mode's cost is the round you leave: completed rounds stay banked,
     the current timed round is forfeited. A stopwatch has no round in progress
     — the run itself is the work — so it keeps every second. */
  if (Session.cfg?.strict && Session.cfg?.mode !== 'stop') {
    finish(false, { forfeit: true });
    return;
  }
  if (Session.cfg?.mode !== 'stop') recordEarlyEnd(Session.cfg.taskIds, Session.startedAt);
  finish(false);
}

function notify(body) {
  if (!body) return;
  if (Store.state.settings.notifs && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification('Lockin', { body }); } catch (_) { /* notifications never break a session */ }
  }
  try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (_) { /* vibration is best-effort */ }
}

/* ---------- registration ---------- */

export function initFocus(Router) {
  Router.register('/focus', { mount, unmount });
}

/**
 * Start a timed session for a schedule block, using the rest of the
 * occurrence. Called by the alarm's Start action, which is already the
 * user's decision, so it goes straight into the room.
 */
export function startSessionForBlock(schedule, day = todayKey()) {
  if (!schedule) return false;
  if (['running', 'paused', 'break'].includes(Session.phase)) {
    Router.go('/focus');
    return true;
  }
  const occ = occurrenceOn(schedule, parseKey(day));
  const min = occ
    ? blockSessionMin(Date.now(), occ.start.getTime(), occ.end.getTime())
    : Math.max(5, Math.min(180, spanMin(schedule) || 25));
  Store.set((s) => { s.settings.lastMode = 'timer'; s.settings.lastMin = min; });
  Session.cfg = {
    min,
    taskIds: [],
    rounds: 1,
    mode: 'timer',
    label: schedule.name,
    scheduleId: schedule.id,
    /* A Phone-locked block asks for the kiosk; every other block never arms
       it. Tapping Start is the consent, so there is no silent pinning. */
    lock: schedule.lock === 'phone' ? 'phone' : null,
  };
  begin();
  Router.go('/focus');
  return true;
}

/** Dismiss one occurrence; the next-block hero and the alarm respect it. */
export function skipBlockOccurrence(schedule, day = todayKey()) {
  if (!schedule?.id) return;
  Store.skipBlock(schedule.id, day);
}

function syncLiveNotification() {
  if (Session.phase === 'running' || Session.phase === 'paused') {
    const stopMode = Session.cfg?.mode === 'stop';
    syncLiveTimer({
      active: true,
      label: Session.cfg?.label || 'Focus session',
      startedAt: Session.watchStart || Session.startedAt || Date.now(),
      endsAt: stopMode ? 0 : (Session.plannedEnd || 0),
      paused: Session.phase === 'paused',
    });
  } else {
    stopLiveTimer();
  }
}

function renderHost() {
  syncLiveNotification();
  const host = document.getElementById('view');
  if (!host || Router.parse().path !== '/focus') return;
  const phaseChanged = Session.phase !== lastPhase;
  lastPhase = Session.phase;
  host.textContent = '';
  document.querySelectorAll('body > .session').forEach((n) => n.remove());
  const live = ['running', 'break', 'paused'].includes(Session.phase);
  document.body.dataset.mode = live ? 'focus' : '';

  let screen;
  if (Session.phase === 'running') screen = runningScreen();
  else if (Session.phase === 'break') screen = breakScreen();
  else if (Session.phase === 'paused') screen = pausedScreen();
  else if (Session.phase === 'armed') screen = armedScreen();
  else if (Session.phase === 'done' || Session.phase === 'aborted') screen = doneScreen();
  else screen = setupScreen();

  /* the live room lives on body: a fixed overlay must never be clipped by
     the scrolling view container, and it stays put while the router clears */
  if (live) document.body.append(screen);
  else host.append(el('div', { class: 'view-anim focus-static' }, screen));

  if (live) drawClock();

  /* Starting, pausing or ending a session replaces the button that had focus.
     Move focus to the new screen's heading so keyboard and screen-reader users
     do not land back on <body>. A resumed live room focuses its heading on
     mount; the plain setup screen leaves focus to the router. */
  if (phaseChanged && (lastWasPainted || live)) {
    const heading = screen.querySelector('h1') || screen.querySelector('h2');
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }
  lastWasPainted = true;
}

/* ---------- setup screen ---------- */

function setupScreen() {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const pomoSettings = Store.state.settings.pomo || { focus: 25, break: 5, cycles: 3 };
  let mode = q.get('mode') === 'stop' || q.get('mode') === 'timer'
    ? q.get('mode')
    : (Store.state.settings.lastMode === 'stop' ? 'stop' : 'timer');
  let pomo = q.get('mode') === 'pomo';
  if (pomo) mode = 'timer'; // a Pomodoro is timed; the mode segment shows it as its own choice
  let strictOn = Boolean(Store.state.settings.strictMode);
  let label = String(q.get('label') || '').trim().slice(0, 40);
  const savedSound = Store.state.settings.soundscape;
  let sound = savedSound === 'brown' || savedSound === 'rain' ? savedSound : 'off';

  /* A Pomodoro keeps its own focus length: lastMin belongs to the plain timer. */
  const askedMin = Number(q.get('min'));
  const clampMin = (v) => Math.max(1, Math.min(180, Math.round(Number(v)) || 25));
  let timerMin = clampMin(Store.state.settings.lastMin);
  let pomoMin = clampMin(pomoSettings.focus);
  let min = askedMin ? Math.max(1, Math.min(180, Math.round(askedMin))) : (pomo ? pomoMin : timerMin);
  if (pomo) pomoMin = min; else timerMin = min;
  let breakMin = Math.max(1, Math.min(60, pomoSettings.break || 5));
  let cycles = Math.max(1, Math.min(9, pomoSettings.cycles || 3));
  const pickedTasks = new Set();
  let tasksToday = Store.openTasks(todayKey());

  /* ---------- header ---------- */

  const head = el('div', { class: 'app-head study-head' },
    el('div', { class: 'grow' },
      el('h1', {}, 'Focus'),
    ),
  );

  /* The button label is part of the same decision as the number, so it is
     declared before the controls that change it. */
  const startLabel = el('span', {}, startText());
  const startBtn = el('button', {
    class: 'btn btn-primary btn-block study-start', type: 'button',
    onclick: () => arm(),
  }, svg('lock', 18), startLabel);

  /* ---------- length hero ---------- */

  const heroNum = el('b', { class: 'focus-hero-num' }, String(min));
  const heroUnit = el('span', { class: 'focus-hero-unit' }, min === 1 ? 'minute' : 'minutes');
  const projChain = el('span', { class: 'focus-hero-chain' });
  const projEnd = el('span', { class: 'focus-hero-end' });
  const projection = el('span', { class: 'focus-hero-proj' }, projChain, projEnd);
  const stepBtn = (d, label) => {
    const b = el('button', {
      class: 'focus-step', type: 'button', 'aria-label': label,
    }, svg(d > 0 ? 'plus' : 'minus', 18));
    holdRepeat(b, () => selectMin(Math.max(1, Math.min(180, min + d * 5))));
    return b;
  };
  const hero = el('div', { class: 'focus-hero' },
    stepBtn(-1, 'Five minutes less'),
    el('div', { class: 'focus-hero-mid' }, heroNum, heroUnit, projection),
    stepBtn(+1, 'Five minutes more'),
  );

  function paintProjection() {
    const total = chainMinutes({ min, breakMin, rounds: pomo ? cycles : 1 });
    const end = new Date(Date.now() + total * 60000);
    const sameDay = end.toDateString() === new Date().toDateString();
    const clock = clockLabel(end);
    projChain.textContent = pomo ? `${cycles} × ${min}m · ${breakMin}m break` : '';
    projChain.hidden = !pomo;
    projEnd.textContent = `ends ≈ ${clock}${sameDay ? '' : ' tomorrow'}`;
  }

  /* Break and rounds are part of the same decision, so they live in the same
     card as the focus length. A Pomodoro is three numbers, not five. */
  function pomoRow(label, getVal, setVal, { lo, hi, step, fmt, less, more }) {
    const val = el('span', { class: 'pomo-val' }, fmt(getVal()));
    const dec = el('button', {
      class: 'focus-step pomo-step', type: 'button', 'aria-label': less,
    }, svg('minus', 16));
    const inc = el('button', {
      class: 'focus-step pomo-step', type: 'button', 'aria-label': more,
    }, svg('plus', 16));
    const refresh = () => {
      val.textContent = fmt(getVal());
      dec.disabled = getVal() <= lo;
      inc.disabled = getVal() >= hi;
    };
    holdRepeat(dec, () => setVal(Math.max(lo, getVal() - step)));
    holdRepeat(inc, () => setVal(Math.min(hi, getVal() + step)));
    const row = el('div', { class: 'pomo-row' },
      el('span', { class: 'pomo-label' }, label),
      el('div', { class: 'pomo-ctl' }, dec, val, inc),
    );
    refresh();
    return { row, refresh };
  }

  let pomoSaveT = 0;
  let pomoDirty = {};
  /* Hold-to-repeat fires every few milliseconds, so the write is coalesced and
     carries only the field that changed: a pending save can never overwrite a
     number edited somewhere else in the meantime. */
  function savePomo(patch) {
    Object.assign(pomoDirty, patch);
    clearTimeout(pomoSaveT);
    pomoSaveT = setTimeout(() => {
      const next = pomoDirty;
      pomoDirty = {};
      Store.set((s) => { Object.assign(s.settings.pomo, next); });
    }, 400);
  }

  function setBreak(v) {
    breakMin = Math.max(1, Math.min(60, v));
    breakStepper.refresh();
    paintPresets();
    paintProjection();
    startLabel.textContent = startText();
    savePomo({ break: breakMin });
  }

  function setCycles(v) {
    cycles = Math.max(1, Math.min(9, v));
    cyclesStepper.refresh();
    paintPresets();
    paintProjection();
    startLabel.textContent = startText();
    savePomo({ cycles });
  }

  const breakStepper = pomoRow('Break', () => breakMin, setBreak, {
    lo: 1, hi: 60, step: 1, fmt: (v) => `${v}m`,
    less: 'One minute less break', more: 'One minute more break',
  });
  const cyclesStepper = pomoRow('Rounds', () => cycles, setCycles, {
    lo: 1, hi: 9, step: 1, fmt: (v) => String(v),
    less: 'One round fewer', more: 'One round more',
  });

  const pomoRows = el('div', { class: 'pomo-rows' }, breakStepper.row, cyclesStepper.row);

  /* Five lengths, one visible choice. The step buttons reach anything else;
     the one primary action is below. */
  const presets = [10, 25, 45, 60, 90];
  const lenBtns = [];
  const lenRow = el('div', { class: 'len-row' }, presets.map((m) => {
    const b = el('button', {
      class: 'len', type: 'button', dataset: { min: String(m) },
      'aria-pressed': 'false', 'aria-label': `${m} minute${m === 1 ? '' : 's'}`,
      onclick: () => { selectMin(m); },
    }, String(m));
    lenBtns.push(b);
    return b;
  }));

  /* A Pomodoro preset is a pair: the focus length and the break after it. */
  const pomoPresets = [[25, 5], [50, 10]];
  const pomoLenBtns = [];
  const pomoLenRow = el('div', { class: 'len-row is-pomo' }, pomoPresets.map(([f, b]) => {
    const btn = el('button', {
      class: 'len', type: 'button',
      dataset: { min: String(f), break: String(b) },
      'aria-pressed': 'false',
      'aria-label': `${f} minute focus with a ${b} minute break`,
      onclick: () => { selectMin(f); setBreak(b); },
    }, `${f}m · ${b}m`);
    pomoLenBtns.push(btn);
    return btn;
  }));

  function paintPresets() {
    lenBtns.forEach((b) => {
      const on = Number(b.dataset.min) === min;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    pomoLenBtns.forEach((b) => {
      const on = Number(b.dataset.min) === min && Number(b.dataset.break) === breakMin;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function selectMin(m) {
    min = Math.max(1, Math.min(180, m));
    if (pomo) pomoMin = min; else timerMin = min;
    heroNum.textContent = String(min);
    heroUnit.textContent = min === 1 ? 'minute' : 'minutes';
    paintPresets();
    paintProjection();
    startLabel.textContent = startText();
    if (pomo) savePomo({ focus: min });
  }

  /* ---------- hold: the room ---------- */

  /* Rooms are a per-session choice, so they live in the session sheet with the
     mode and the tasks instead of a second switch on the screen. */
  let roomIsHard = null; // null until the phone answers; false means pinning only
  const holdNote = el('p', { class: 'sheet-note' }, isNative
    ? 'A room has no pause; leaving early counts 0.'
    : 'Rooms run in the Android app.');

  if (isNative) {
    /* The note states the truth about this phone: a hard lock needs device owner. */
    strictStatus().then((st) => {
      if (!st) return;
      roomIsHard = Boolean(st.deviceOwner);
      holdNote.textContent = roomIsHard
        ? 'Hard room: no leaving, no uninstalling.'
        : 'Limited room: pinning, not a lock.';
      if (strictOn && !roomIsHard) holdNote.classList.add('is-warn');
    }).catch(() => {});
  }

  /* Study-only YouTube is one tap from the session that uses it: the phone's
     own gated YouTube, not the YouTube app the app cannot inspect. */
  const studyRow = isNative && Store.state.settings.study?.youtube === true
    ? el('button', {
      class: 'study-link', type: 'button',
      onclick: () => { openStudyYouTube(); },
    },
    el('span', { class: 'study-link-icon', innerHTML: svg('book', 17) }),
    el('span', { class: 'study-link-txt' },
      el('b', {}, 'Study YouTube'),
      el('span', {}, 'Allowlisted channels, no Shorts'),
    ),
    svg('chevR', 16))
    : null;

  /* ---------- the session row ---------- */

  /* Everything that is not the length is one row: what kind of session, whether
     it is a room, and which tasks it is for. The row states the current answer
     so the sheet never has to be opened to check it. */
  const sessionSub = el('span', { class: 'session-sub' });
  const sessionRow = el('button', {
    class: 'session-row', type: 'button',
    onclick: () => openSession(),
    'aria-haspopup': 'dialog',
  },
    el('span', { class: 'session-icon', innerHTML: svg('clock', 18) }),
    el('span', { class: 'session-txt' },
      el('b', {}, 'Session'),
      sessionSub),
    el('span', { class: 'session-go', innerHTML: svg('chevR', 16) }),
  );

  function sessionSummary() {
    const what = mode === 'stop' ? 'Stopwatch' : pomo ? 'Pomodoro' : 'Timer';
    const hold = strictOn ? 'Room' : 'Gentle';
    const n = pickedTasks.size;
    return `${what} · ${hold}${label ? ` · ${label}` : ''}${n ? ` · ${n} task${n === 1 ? '' : 's'}` : ''}`;
  }

  function paintSession() { sessionSub.textContent = sessionSummary(); }

  function openSession() {
    const seg = (items, get, set, label) => {
      const btns = items.map(([id, text]) => el('button', {
        class: 'seg-btn', type: 'button', 'aria-pressed': String(get() === id),
        onclick: () => { set(id); sync(); },
      }, text));
      const wrap = el('div', { class: 'segmented', role: 'group', 'aria-label': label }, btns);
      function sync() {
        btns.forEach((b, i) => b.setAttribute('aria-pressed', String(get() === items[i][0])));
      }
      return wrap;
    };

    /* Mode lives on the Focus screen itself now (Timer · Stopwatch, with
       Pomodoro inside Timer); the sheet keeps hold, label and tasks. */
    const labelInput = el('input', {
      class: 'input session-label', type: 'text', maxlength: '40',
      placeholder: q.get('label') ? '' : 'e.g. Physics — chapter 4',
      'aria-label': 'Session label', value: label,
    });
    labelInput.addEventListener('input', () => {
      label = labelInput.value.trim().slice(0, 40);
      paintSession();
    });

    const holdSeg = seg([['gentle', 'Gentle'], ['room', 'Room']],
      () => (strictOn ? 'room' : 'gentle'),
      (v) => {
        if (v === 'room' && !isNative) { hint('Rooms run in the Android app.'); return; }
        strictOn = v === 'room';
        Store.set((s) => { s.settings.strictMode = strictOn; });
        if (strictOn && roomIsHard === false) hint('Limited room: the phone pins, it cannot lock.');
        holdNote.classList.toggle('is-warn', strictOn && roomIsHard === false);
        paintMode();
      }, 'Hold');

    /* Tasks are chosen here, beside the session that will use them. A new task
       lands in this list immediately, so it can be picked in the same breath. */
    const chipWrap = el('div', { class: 'chips task-pick' });
    function paintChips() {
      tasksToday = Store.openTasks(todayKey());
      chipWrap.replaceChildren(...(tasksToday.length
        ? tasksToday.map((t) => {
          const chip = el('button', {
            class: 'chip', type: 'button',
            'aria-pressed': String(pickedTasks.has(t.id)),
            onclick: () => {
              if (pickedTasks.has(t.id)) pickedTasks.delete(t.id);
              else pickedTasks.add(t.id);
              chip.setAttribute('aria-pressed', String(pickedTasks.has(t.id)));
              paintSession();
            },
          }, t.title.length > 30 ? `${t.title.slice(0, 28)}…` : t.title);
          return chip;
        })
        : [el('p', { class: 'sheet-note' }, 'No tasks today — add one below.')]));
    }
    paintChips();

    openSheet('Session', (close) => [
      el('div', { class: 'fields session-sheet' },
        el('div', { class: 'field' }, el('span', {}, 'What is this session for?'), labelInput),
        el('div', { class: 'field' }, el('span', {}, 'Hold'), holdSeg, holdNote),
      ),
      el('div', { class: 'field session-sheet' },
        el('span', {}, 'Tasks'),
        chipWrap,
        taskAddForm(todayKey(), {
          placeholder: 'Add a task for today…',
          onChange: paintChips,
        })),
      el('button', {
        class: 'btn btn-primary btn-block', type: 'button',
        style: 'margin-top:16px', onclick: () => close(),
      }, 'Done'),
    ]);
  }

  function startText() {
    if (mode === 'stop') return 'Start stopwatch';
    if (strictOn) return pomo ? `Enter room · ${cycles} × ${min} min` : `Enter room · ${min} min`;
    if (pomo) return `Start ${cycles} × ${min} min`;
    return `Start ${min} minute${min === 1 ? '' : 's'}`;
  }

  function paintMode() {
    /* A stopwatch has no length to choose; hide the whole control instead of
       leaving an empty dial. Pomodoro is a switch inside Timer. */
    const isPomo = pomo && mode !== 'stop';
    lengthCard.hidden = mode === 'stop';
    pomoToggle.hidden = mode === 'stop';
    pomoRows.hidden = !isPomo;
    lenRow.hidden = isPomo;
    pomoLenRow.hidden = !isPomo;
    modeBtns.timer.setAttribute('aria-pressed', String(mode === 'timer'));
    modeBtns.stop.setAttribute('aria-pressed', String(mode === 'stop'));
    modeBtns.timer.classList.toggle('is-on', mode === 'timer');
    modeBtns.stop.classList.toggle('is-on', mode === 'stop');
    pomoSwitch.setAttribute('aria-checked', String(pomo));
    pomoSwitch.classList.toggle('is-on', pomo);
    section.classList.toggle('is-stop', mode === 'stop');
    startLabel.textContent = startText();
    paintSession();
  }

  function rememberLast() {
    clearTimeout(pomoSaveT);
    pomoDirty = {};
    Store.set((s) => {
      s.settings.lastMode = mode;
      s.settings.soundscape = sound;
      /* A Pomodoro's focus length is not the plain timer's last length. */
      if (mode === 'timer' && !pomo) s.settings.lastMin = min;
      if (pomo) s.settings.pomo = { focus: min, break: breakMin, cycles };
    });
  }

  function cfgFor() {
    const meta = { label, sound };
    return mode === 'stop'
      ? { min: 0, taskIds: [...pickedTasks], rounds: 1, breakMin: 0, mode: 'stop', strict: strictOn, ...meta }
      : {
        min,
        taskIds: [...pickedTasks],
        rounds: pomo ? cycles : 1,
        breakMin: pomo ? breakMin : 0,
        mode: 'timer',
        strict: strictOn,
        ...meta,
      };
  }

  function arm() {
    rememberLast();
    Session.cfg = cfgFor();
    Session.phase = 'armed';
    renderHost();
  }

  /* A tag or an outside link can ask for the session to begin without the
     intention ring: the scan is the decision. A room still arms the ring, and
     a live session is never replaced. */
  function startFromLink() {
    if (['running', 'break', 'paused', 'armed'].includes(Session.phase)) return;
    rememberLast();
    Session.cfg = cfgFor();
    if (strictOn) { Session.phase = 'armed'; renderHost(); return; }
    begin();
  }

  /* Two choices on the surface: Timer and Stopwatch. Pomodoro is a switch
     inside Timer, so the screen stays a single decision. */
  const modeBtns = {};
  const modeSw = el('div', { class: 'segmented focus-modes', role: 'group', 'aria-label': 'Focus mode' },
    [['timer', 'Timer'], ['stop', 'Stopwatch']].map(([id, text]) => {
      const b = el('button', {
        class: 'seg-btn', type: 'button', 'aria-pressed': 'false',
        onclick: () => {
          if (id === mode) return;
          mode = id;
          if (id === 'timer') selectMin(pomo ? pomoMin : timerMin);
          paintMode();
        },
      }, text);
      modeBtns[id] = b;
      return b;
    }));

  const pomoSwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': 'false',
    'aria-label': 'Pomodoro rounds',
    onclick: () => {
      pomo = !pomo;
      mode = 'timer';
      selectMin(pomo ? pomoMin : timerMin);
      paintMode();
    },
  });
  const pomoToggle = el('div', { class: 'pomo-toggle' },
    el('div', { class: 'pomo-toggle-txt' },
      el('b', {}, 'Pomodoro'),
      el('span', {}, 'Focused rounds with short breaks')),
    pomoSwitch);

  /* One control, one surface: the number, its ±, the Pomodoro pair and the five
     presets are the same decision, so they live in the same card. */
  const lengthCard = el('div', { class: 'focus-length' }, hero, pomoToggle, pomoRows, lenRow, pomoLenRow);

  /* Soundscape — generated offline with Web Audio, saved across sessions. */
  const soundBtns = {};
  const soundRow = el('div', { class: 'sound-row' },
    el('span', { class: 'sound-label' }, 'Sound'),
    el('div', { class: 'segmented sound-seg', role: 'group', 'aria-label': 'Soundscape' },
      [['off', 'Off'], ['brown', 'Brown noise'], ['rain', 'Rain']].map(([id, text]) => {
        const b = el('button', {
          class: 'seg-btn', type: 'button', 'aria-pressed': String(sound === id),
          onclick: () => {
            sound = id;
            Object.entries(soundBtns).forEach(([k, node]) => {
              node.setAttribute('aria-pressed', String(k === sound));
            });
            Store.set((s) => { s.settings.soundscape = sound; });
            if (sound === 'off') stopSoundscape();
            else playSoundscape(sound);
          },
        }, text);
        soundBtns[id] = b;
        return b;
      })));

  const section = el('section', { class: 'study' },
    head,
    /* The card, the Session row and the optional Study YouTube row are one
       group: they float together between the header and the thumb-reach
       footer instead of leaving a dead band under the row. */
    el('div', { class: 'focus-main' },
      modeSw,
      lengthCard,
      sessionRow,
      soundRow,
      ...(studyRow ? [studyRow] : [])),
    el('div', { class: 'study-foot' }, startBtn),
  );

  selectMin(min);
  paintMode();
  paintProjection();

  /* Consume the one-shot flag without a navigation, so a repaint can never
     start a second session and the back gesture never lands on a link that
     starts again. Then begin once this screen is actually mounted. */
  if (q.get('auto') === '1') {
    history.replaceState(null, '', `#/focus?mode=${mode === 'stop' ? 'stop' : (pomo ? 'pomo' : 'timer')}`);
    setTimeout(startFromLink, 0);
  }

  return section;
}

/* ---------- armed (intention) screen ---------- */

function armedScreen() {
  /* The ring is drawn, not masked: a real circle has a real start point and a
     round cap, so the last few degrees read as a finish instead of a cut. */
  const NS = 'http://www.w3.org/2000/svg';
  const R = 45.5;
  const CIRC = 2 * Math.PI * R;
  const node = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const ring = node('svg', {
    class: 'holdring', viewBox: '0 0 100 100', 'aria-hidden': 'true', focusable: 'false',
  });
  ring.append(
    node('circle', { class: 'holdring-track', cx: '50', cy: '50', r: String(R) }),
    node('circle', {
      class: 'holdring-bar', cx: '50', cy: '50', r: String(R),
      style: `stroke-dasharray:${CIRC};stroke-dashoffset:${CIRC}`,
    }),
  );
  const bar = ring.querySelector('.holdring-bar');
  const lock = el('span', { class: 'holdface', innerHTML: svg('lock', 30) });

  const btn = el('button', {
    class: 'holdbtn primary',
    'aria-label': 'Hold to start the session',
    onpointerdown: holdStart,
    onkeydown: (ev) => {
      if (ev.key !== ' ' && ev.key !== 'Enter') return;
      if (ev.repeat) return;
      ev.preventDefault();
      holdStart(ev);
    },
    /* A screen reader activates with a click, not a held pointer. Holding
       would be impossible there, so assistive activation gets one clear
       confirmation instead of a gesture it cannot perform. */
    onclick: (ev) => {
      if (ev.detail === 0) startConfirm();
    },
  }, ring, lock);

  const note = el('div', { class: 'muted' }, 'Hold until the ring closes');

  let raf = 0;
  let t0 = 0;
  const HOLD_MS = 900;
  const calm = reducedMotion();

  function progress(p) {
    const t = Math.max(0, Math.min(1, p));
    bar.style.strokeDashoffset = String(CIRC * (1 - t));
    btn.classList.toggle('holding', t > 0.015);
    /* The lock lets go as the ring meets: motion is the point, so a reduced
       motion preference keeps the ring and drops the fade. */
    if (!calm) {
      const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
      lock.style.opacity = String(0.15 + 0.85 * fade);
      lock.style.transform = `scale(${1 - 0.06 * t})`;
    }
  }

  function holdStart(ev) {
    ev.preventDefault();
    takeOver(); // latch wake lock + notification permission while the gesture is live
    cancelLiveHolds(); // a second finger or a stray key must not stack holds
    haptic(8);
    t0 = performance.now();
    liveHolds.add(holdCancel);
    const step = (now) => {
      const p = (now - t0) / HOLD_MS;
      progress(p);
      if (p >= 1) {
        haptic(18);
        begin();
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);

    if (ev.pointerId != null) {
      try { btn.setPointerCapture(ev.pointerId); } catch (_) { /* the pointer may already be gone */ }
      btn.addEventListener('pointerup', holdCancel);
      btn.addEventListener('pointercancel', holdCancel);
    } else {
      /* Keyboard: the same hold, on Space or Enter. */
      btn.addEventListener('keyup', holdCancel, { once: true });
      btn.addEventListener('blur', holdCancel, { once: true });
    }
  }

  function holdCancel() {
    liveHolds.delete(holdCancel);
    cancelAnimationFrame(raf);
    progress(0);
    btn.removeEventListener('pointerup', holdCancel);
    btn.removeEventListener('pointercancel', holdCancel);
    btn.removeEventListener('keyup', holdCancel);
    btn.removeEventListener('blur', holdCancel);
  }

  function startConfirm() {
    progress(0);
    openSheet('Start the session?', (close) => [
      el('p', { class: 'muted', style: 'margin:0 4px 14px' },
        `${Session.cfg.mode === 'stop' ? 'The stopwatch begins' : `${Session.cfg.min} minutes begin`} when you tap Start.`),
      el('button', {
        class: 'btn btn-primary btn-block', type: 'button',
        onclick: () => { close(); begin(); },
      }, svg('play', 17), 'Start session'),
    ]);
  }

  const strictRules = Session.cfg.strict
    ? el('div', { class: 'strict-rules' },
        el('b', {}, 'Room rules'),
        el('ul', {},
          el('li', {}, 'Other apps stay blocked until the session ends.'),
          Session.cfg.mode === 'stop'
            ? el('li', {}, 'The end hold is longer. Every second you ran is still banked.')
            : el('li', {}, 'The end hold is longer, and ending forfeits the round in progress.'),
          el('li', {}, 'The first twenty seconds are an accident window. After that, leaving is a decision.'),
        ),
      )
    : null;

  /* A chain reads as its shape before it starts: 3 × 25 min, not just 25. */
  const rounds = Session.cfg.rounds || 1;
  const isChain = Session.cfg.mode !== 'stop' && rounds > 1;

  return el('div', { class: 'card armed-card' },
    el('h1', { class: 'armed-title' }, 'One breath before you go in'),
    el('div', { class: 'armed-what' },
      Session.cfg.mode === 'stop' ? 'Stopwatch'
        : isChain ? `${rounds} × ${Session.cfg.min} min`
          : `${Session.cfg.min} min`),
    isChain
      ? el('div', { class: 'muted', style: 'margin-top:4px' },
          `${Session.cfg.breakMin} min break between rounds`)
      : null,
    Session.cfg.label
      ? el('div', { class: 'armed-label' }, Session.cfg.label)
      : null,
    Session.cfg.taskIds.length
      ? el('div', { class: 'muted', style: 'margin-top:6px' },
          `${Session.cfg.taskIds.length} task${Session.cfg.taskIds.length === 1 ? '' : 's'} attached`)
      : null,
    strictRules,
    el('p', { class: 'tiny armed-copy' },
      'As you hold, Lockin wakes the screen and opens the room. When the ring closes, you are in.'),
    el('div', { class: 'holdwrap armed-hold' }, btn, note),
    el('button', {
      class: 'btn btn-subtle btn-sm', style: 'margin-top:12px',
      onclick: () => { Session.phase = 'idle'; clearSnapshot(); renderHost(); },
    }, 'Not yet'),
  );
}

/* ---------- running screen ---------- */

/* focused minutes today, including the live session — the honest denominator */
function dailyTarget() {
  const banked = Store.focusMinutesOn(todayKey());
  let live = 0;
  if (Session.phase === 'running') {
    live = Session.cfg?.mode === 'stop'
      ? elapsedMs() / 60000
      : timedElapsedMs() / 60000;
  } else if (Session.phase === 'paused') {
    /* A paused timed round keeps what it already did; a paused stopwatch
       keeps every second up to the pause. */
    live = Session.cfg?.mode === 'stop'
      ? elapsedMs() / 60000
      : timedElapsedMs() / 60000;
  }
  live = Math.max(0, live);
  return { banked, live, total: banked + live, goal: Store.goalToday() };
}

/* the session keeps the app's identity and today's target on screen */
function sessionChrome(kind, tone = '') {
  return el('header', { class: 'sess-chrome' },
    el('div', { class: 'sess-bar' },
      el('div', { class: 'sess-brand' }, el('i', { class: 'brand-dot' }), 'Lockin'),
      el('span', { class: `sess-kind${tone ? ` ${tone}` : ''}` }, kind)
    ),
    goalMeter({ label: 'Daily target' })
  );
}

function pipsRow() {
  const rounds = Session.cfg?.rounds || 1;
  if (rounds < 2 || Session.cfg?.mode === 'stop') return null;
  const pips = el('div', { class: 'pips' });
  for (let i = 1; i <= rounds; i += 1) {
    pips.append(el('i', { class: `pip ${i < Session.roundIdx ? 'done' : i === Session.roundIdx ? 'cur' : ''}` }));
  }
  return pips;
}

function taskChips() {
  return (Session.cfg?.taskIds || [])
    .map((id) => Store.state.tasks.find((t) => t.id === id))
    .filter(Boolean)
    .map((t) => el('button', {
      class: `sess-task${t.doneAt ? ' is-done' : ''}`,
      'aria-pressed': String(!!t.doneAt),
      onclick: () => {
        Store.set((s) => { const x = s.tasks.find((y) => y.id === t.id); x.doneAt = x.doneAt ? null : Date.now(); });
        rerenderRunningChips();
      },
    },
      el('i', { class: 'sess-task-check', 'aria-hidden': 'true', innerHTML: t.doneAt ? svg('check', 11) : '' }),
      el('span', { class: 'sess-task-title' },
        t.title.length > 26 ? `${t.title.slice(0, 24)}…` : t.title)));
}

function sessionCore({ label, note, clockClass = '', breathe = false, tasks = true, pips = true }) {
  const chips = tasks ? taskChips() : [];
  return el('main', { class: 'sess-core' },
    /* The phase label is the screen's heading: renderHost moves focus here on
       a phase change, so a screen reader hears the new state once. The clock
       is role=timer so assistive tech decides when to read it instead of
       narrating every second. */
    el('h1', { class: 'sess-phase', tabindex: '-1' }, label),
    el('div', { class: `clock-wrap${breathe ? ' is-breathe' : ''}` },
      breathe ? null : el('svg', { class: 'clock-ring', viewBox: '0 0 240 240', 'aria-hidden': 'true' },
        el('circle', { class: 'ring-track', cx: 120, cy: 120, r: 108 }),
        el('circle', { class: 'ring-fill', cx: 120, cy: 120, r: 108 }),
      ),
      el('div', { class: `clock${clockClass ? ` ${clockClass}` : ''}`, role: 'timer' }, '—'),
    ),
    pips ? pipsRow() : null,
    note ? el('p', { class: 'sess-note' }, note) : null,
    chips.length ? el('div', { class: 'chips sess-tasks' }, chips) : null
  );
}

function quitButton() {
  const strict = Boolean(Session.cfg?.strict);
  const room = isRoom();
  const forfeits = strict && Session.cfg?.mode !== 'stop';
  const b = el('button', {
    class: 'btn btn-subtle btn-block btn-quit',
    'aria-label': room
      ? 'End session — hold to confirm; this voids the whole session'
      : forfeits
        ? 'End session — hold longer to confirm; the round in progress is forfeited'
        : 'End session — hold to confirm',
    onpointerdown: startQuitHold,
    onkeydown: (ev) => {
      if (ev.key !== ' ' && ev.key !== 'Enter') return;
      if (ev.repeat) return;
      ev.preventDefault();
      startQuitHold(ev);
    },
    /* Assistive activation cannot hold: offer the same decision as one
       confirmation, with the cost spelled out before it is taken. */
    onclick: (ev) => {
      if (ev.detail === 0) endConfirm(forfeits);
    },
  }, svg('check', 15), el('span', {}, room
    ? 'End — voids session'
    : forfeits ? 'End — hold longer' : 'End — hold'));
  return b;
}

function endConfirm(forfeits) {
  const room = isRoom();
  const breakNow = Session.phase === 'break';
  const free = freeNow();
  const line = free
    ? 'Nothing has been banked yet — ending now writes nothing.'
    : room
      ? 'End now and this session counts 0. Every round already finished is voided too.'
      : breakNow
        ? 'This ends the session. Rounds already finished stay banked.'
        : forfeits
          ? 'This forfeits the round in progress. Rounds already finished stay banked.'
          : 'This ends the session. The minutes you already studied stay yours.';
  openSheet(room ? 'End the room?' : 'End the session?', (close) => [
    el('p', { class: 'muted', style: 'margin:0 4px 14px' }, line),
    el('button', {
      class: 'btn btn-primary btn-block', type: 'button',
      onclick: () => { close(); abandon(); },
    }, svg('check', 17), room ? 'End and void' : 'End session'),
  ]);
}

/* The first seconds of a chip-start are the accident window made visible:
   an Undo pill that discards the session cleanly — the same free stop the
   quit button offers, one tap closer to the mis-tap. */
function armUndoPill() {
  if (document.querySelector('.undo-toast')) return;
  const pill = el('div', { class: 'alarm-toast undo-toast', role: 'status' },
    el('div', { class: 'alarm-toast-txt' },
      el('b', {}, 'Started by accident?'),
      el('span', {}, 'Undo leaves nothing — no minutes, no session.')),
    el('button', {
      class: 'btn btn-subtle btn-sm',
      onclick: () => { pill.remove(); abandon(); },
    }, 'Undo'),
  );
  document.body.append(pill);
  requestAnimationFrame(() => pill.classList.add('show'));
  setTimeout(() => {
    if (!document.contains(pill)) return;
    pill.classList.remove('show');
    setTimeout(() => pill.remove(), 240);
  }, 8000);
}

function runningScreen() {
  if (Session.cfg.mode === 'stop') return stopRunningScreen();
  const rounds = Session.cfg.rounds || 1;
  const label = rounds > 1 ? `Focus · round ${Session.roundIdx} of ${rounds}` : 'Focus';
  const endsAt = clockLabel(Session.plannedEnd);
  if (Date.now() - Session.startedAt < 8000) armUndoPill();
  const room = isRoom();
  const note = Session.cfg.label
    ? `${Session.cfg.label} · ends at ${endsAt}`
    : `Ends at ${endsAt} · the minutes stay yours whenever you stop`;
  return el('div', { class: 'session' },
    sessionChrome(Session.cfg.label ? 'Block' : 'Focus'),
    sessionCore({
      label: room ? `${label} · room` : label,
      note: room
        ? `${note} · room: ending early counts 0`
        : Session.cfg.strict ? `${note} · room: ending forfeits this round` : note,
    }),
    kioskDock(),
    el('footer', { class: 'sess-foot' },
      Session.cfg.strict
        ? quitButton()
        : el('div', { class: 'sess-foot-split' },
            el('button', { class: 'btn btn-primary', onclick: pauseTimer }, svg('pause', 15), 'Pause'),
            quitButton()
          )
    )
  );
}

/* ---------- stopwatch screens ---------- */

function stopRunningScreen() {
  const strict = Boolean(Session.cfg?.strict);
  return el('div', { class: 'session' },
    sessionChrome('Focus', 'live'),
    sessionCore({
      label: 'Stopwatch',
      note: strict
        ? 'Room: apps stay blocked until you end it, and there is no pause. Every second still counts.'
        : 'Every second in here is banked. Pause is honest rest — it stops the count.',
      clockClass: 'stopwatch',
      breathe: true,
    }),
    kioskDock(),
    el('footer', { class: 'sess-foot' },
      strict
        ? el('div', { class: 'sess-foot-split' }, quitButton())
        : el('div', { class: 'sess-foot-split' },
            el('button', { class: 'btn btn-primary', onclick: pauseStop }, svg('pause', 15), 'Pause'),
            quitButton()
          )
    )
  );
}

function pausedScreen() {
  const stop = Session.cfg?.mode === 'stop';
  return el('div', { class: 'session is-paused' },
    sessionChrome('Paused'),
    sessionCore({
      label: 'Paused',
      note: `Paused on the second. ${Session.pauseCount} pause${Session.pauseCount === 1 ? '' : 's'} so far.`,
      clockClass: stop ? 'stopwatch is-muted' : 'is-muted',
      breathe: true,
    }),
    kioskDock(),
    el('footer', { class: 'sess-foot sess-foot-split' },
      el('button', { class: 'btn btn-primary', onclick: stop ? resumeStop : resumeTimer },
        svg('play', 15), 'Resume'),
      stop
        ? el('button', { class: 'btn btn-subtle', onclick: () => finish(true) }, svg('check', 15), 'Finish')
        : quitButton()
    )
  );
}

function rerenderRunningChips() {
  if (Session.phase === 'running') renderHost();
}

function startQuitHold(ev) {
  ev.preventDefault();
  const btn = ev.currentTarget;
  if (btn.dataset.holding === '1') return;
  btn.dataset.holding = '1';
  const t0 = performance.now();
  const HOLD_MS = Session.cfg?.strict ? END_HOLD_MS * 2 : END_HOLD_MS;
  let raf = 0;

  /* One listener set per hold. A previous incomplete hold would otherwise
     leave its keyup/blur handlers latched onto the same button forever. */
  if (btn._cancelHold) btn._cancelHold();

  const cancel = () => {
    liveHolds.delete(cancel);
    cancelAnimationFrame(raf);
    btn.style.filter = '';
    delete btn.dataset.holding;
    btn.removeEventListener('pointerup', cancel);
    btn.removeEventListener('pointercancel', cancel);
    btn.removeEventListener('keyup', cancel);
    btn.removeEventListener('blur', cancel);
    if (btn._cancelHold === cancel) btn._cancelHold = null;
  };
  btn._cancelHold = cancel;
  liveHolds.add(cancel);

  const step = (now) => {
    if (!document.contains(btn)) { cancel(); return; }
    const p = (now - t0) / HOLD_MS;
    btn.style.filter = `brightness(${1 + p * 0.35}) saturate(${1 + p * 0.8})`;
    if (p >= 1) { cancel(); abandon(); return; }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);

  /* Pointer, keyboard and focus loss all cancel the same hold. */
  btn.addEventListener('pointerup', cancel);
  btn.addEventListener('pointercancel', cancel);
  btn.addEventListener('keyup', cancel);
  btn.addEventListener('blur', cancel);
}

/* ---------- break screen ---------- */

function breakScreen() {
  return el('div', { class: 'session is-break' },
    sessionChrome('Break', 'good'),
    sessionCore({
      label: Session.breakKind >= 10 ? 'Long break' : 'Short break',
      note: 'Water, stretch, window. Then back to focus. 🌿',
      clockClass: 'is-good',
      breathe: true,
      tasks: false,
      pips: false,
    }),
    kioskDock(),
    el('footer', { class: 'sess-foot sess-foot-split' },
      el('button', { class: 'btn btn-primary', onclick: () => { Session.plannedEnd = Date.now(); finishBreak(); } }, 'Back to focus'),
      el('button', { class: 'btn btn-ghost', onclick: () => finish(true) }, 'End here')
    )
  );
}

/* ---------- done screen ---------- */

/* A clean finish earns a little paper. Twenty-eight pieces, gone in under a
   second — the global reduced-motion rule turns it into nothing. */
function confettiBurst() {
  const colors = ['var(--acc)', 'var(--good)', 'var(--tx-2)'];
  const pieces = [];
  for (let i = 0; i < 28; i += 1) {
    const angle = (Math.PI * 2 * i) / 28 + Math.random() * 0.18;
    const dist = 55 + Math.random() * 100;
    pieces.push(el('i', {
      class: 'confetti',
      style: `--dx:${(Math.cos(angle) * dist).toFixed(1)}px;`
        + `--dy:${(Math.sin(angle) * dist).toFixed(1)}px;`
        + `--rot:${Math.round(Math.random() * 480 - 240)}deg;`
        + `--delay:${Math.round(Math.random() * 140)}ms;`
        + `--c:${colors[i % colors.length]}`,
    }));
  }
  return el('div', { class: 'confetti-field', 'aria-hidden': 'true' }, pieces);
}

/* The most recent banked focus record, which the post-session note attaches to. */
function lastFocusRecord() {
  const list = Store.state.sessions || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const s = list[i];
    if (s.kind === 'focus' && !s.voided && Store.sessionMins(s) >= 1) return s;
  }
  return null;
}

function saveRecordField(id, patch) {
  Store.set((s) => {
    const row = s.sessions.find((r) => r.id === id);
    if (row) Object.assign(row, patch);
  });
}

/* Post-session check-in: was it productive, what did you study, do you
   remember it. Over 15 minutes it also offers a light 1-minute recall. */
function checkinPanel() {
  const rec = lastFocusRecord();
  if (!rec) return null;
  const mins = Store.sessionMins(rec);
  const existing = rec.checkin || {};
  let productive = existing.productive || '';
  let remember = existing.remember || '';
  let note = existing.note || '';
  let recall = rec.recall || '';
  let saved = Boolean(rec.checkin);

  const save = () => {
    saveRecordField(rec.id, {
      checkin: { productive, note: note.trim(), remember, at: Date.now() },
    });
    saved = true;
    hint('Note saved to your progress');
  };

  const chipRow = (items, get, set) => {
    const wrap = el('div', { class: 'checkin-chips' });
    items.forEach(([id, text]) => {
      wrap.append(el('button', {
        class: 'chip', type: 'button', 'aria-pressed': String(get() === id),
        onclick: () => {
          set(get() === id ? '' : id);
          wrap.querySelectorAll('.chip').forEach((c, i) => {
            c.setAttribute('aria-pressed', String(get() === items[i][0]));
          });
          saved = false;
        },
      }, text));
    });
    return wrap;
  };
  const prodRow = chipRow([['yes', 'Yes'], ['okay', 'Okay'], ['no', 'No']], () => productive, (v) => { productive = v; });
  const remRow = chipRow([['yes', 'Yes'], ['partly', 'Partly'], ['no', 'No']], () => remember, (v) => { remember = v; });
  const noteInput = el('textarea', {
    class: 'input checkin-note', rows: '2', maxlength: '240',
    placeholder: 'e.g. Thermodynamics — first and second law, 5 practice sums',
    'aria-label': 'What did you study?',
  });
  noteInput.value = note;
  noteInput.addEventListener('input', () => { note = noteInput.value; saved = false; });

  const saveBtn = el('button', {
    class: 'btn btn-primary btn-block checkin-save', type: 'button',
    onclick: () => { save(); saveBtn.textContent = 'Saved'; },
  }, 'Save note');
  noteInput.addEventListener('input', () => { saveBtn.textContent = 'Save note'; });
  prodRow.addEventListener('click', () => { saveBtn.textContent = 'Save note'; });
  remRow.addEventListener('click', () => { saveBtn.textContent = 'Save note'; });

  const recallWrap = el('div', { class: 'recall-wrap' });
  if (recallEligible(mins)) {
    const recallInput = el('textarea', {
      class: 'input checkin-note', rows: '2', maxlength: '300',
      placeholder: 'Everything you remember, in your own words…',
      'aria-label': 'Recall notes',
    });
    recallInput.value = recall;
    const recallSave = el('button', {
      class: 'btn btn-subtle btn-block', type: 'button',
      onclick: () => {
        recall = recallInput.value.trim();
        saveRecordField(rec.id, { recall });
        hint('Recall saved');
        recallSave.textContent = 'Recall saved';
      },
    }, 'Save recall');
    const startRecall = el('button', {
      class: 'btn btn-subtle btn-block', type: 'button',
      onclick: () => {
        let left = 60;
        recallBox.hidden = false;
        recallInput.hidden = true;
        recallSave.hidden = true;
        startRecall.disabled = true;
        recallTime.textContent = '1:00';
        recallPrompt.textContent = 'Look away. Say out loud everything you learned.';
        const t = setInterval(() => {
          left -= 1;
          recallTime.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
          if (left <= 0) {
            clearInterval(t);
            recallTime.textContent = 'Time';
            recallPrompt.textContent = 'Now write down everything you remember.';
            recallInput.hidden = false;
            recallSave.hidden = false;
            startRecall.disabled = false;
            recallInput.focus();
          }
        }, 1000);
      },
    }, 'Start 1-min recall');
    const recallTime = el('div', { class: 'recall-time' }, '1:00');
    const recallPrompt = el('p', { class: 'recall-prompt' }, 'Look away and say everything you learned in this session.');
    const recallBox = el('div', { class: 'recall-box' }, recallTime, recallPrompt);
    recallWrap.append(
      el('div', { class: 'checkin-sep' }),
      el('div', { class: 'checkin-q' }, '1-minute recall'),
      el('p', { class: 'checkin-hint' }, 'Over 15 minutes studied — say it back before you move on.'),
      startRecall, recallBox, recallInput, recallSave,
    );
  }

  const row = el('div', { class: 'checkin' },
    el('div', { class: 'checkin-head' },
      el('b', {}, 'Close the loop'),
      saved ? el('span', { class: 'checkin-saved' }, 'Saved') : null),
    el('div', { class: 'checkin-q' }, 'Was it productive?'),
    prodRow,
    el('div', { class: 'checkin-q' }, 'What did you study?'),
    noteInput,
    el('div', { class: 'checkin-q' }, 'Do you remember it?'),
    remRow,
    saveBtn,
    recallWrap,
  );
  return row;
}

function doneScreen() {
  const d = Session.lastDone || { done: false, mins: 0 };
  const bankedText = d.secs != null ? fmtWatch(d.secs) : fmtMin(d.mins);
  const meter = goalMeter({ label: 'Daily target' });
  updateGoalMeter(meter, dailyTarget());
  const good = !!d.done;
  const today = d.today ?? Store.focusMinutesOn(todayKey());
  const goal = d.goal ?? Store.goalToday();
  const canShare = goal > 0 && today >= goal;
  let line;
  if (d.voided) line = 'Left before the finish. The room takes the whole session — 0 minutes.';
  else if (d.breakEnd) line = 'Break ended. Every round you finished stays banked.';
  else if (d.forfeited) line = 'Current segment forfeited. Rounds you finished stay banked.';
  else if (d.discarded) line = 'Nothing banked. The clock reset clean.';
  else if (good) line = 'Minutes banked. The day got what you gave it.';
  else line = 'Stopped early — the minutes stay yours.';
  const heading = d.voided
    ? 'Session voided'
    : d.breakEnd
      ? 'Break ended'
      : good
        ? 'Session banked'
        : d.discarded
          ? 'Session discarded'
          : 'Session ended';
  return el('div', { class: 'done-wrap' },
    el('div', { class: 'done-card view-anim' },
      good ? confettiBurst() : null,
      el('h1', { class: `done-kicker ${good ? 'is-good' : 'is-warn'}`, tabindex: '-1' },
        heading,
        good ? ' 🎉' : ''),
      el('div', { class: `done-amount${good ? '' : ' is-warn'}` },
        d.voided ? '0' : d.discarded ? '—' : `+${bankedText}`),
      el('div', { class: 'done-today' }, `${fmtMin(today)} focused today`),
      el('p', { class: 'done-line' }, line),
      meter,
      d.voided || d.discarded ? null : checkinPanel(),
      el('div', { class: 'done-actions' },
        el('button', {
          class: 'btn btn-primary',
          onclick: () => { Session.phase = 'idle'; renderHost(); },
        }, 'Again'),
        el('button', { class: 'btn btn-subtle', onclick: () => { Session.phase = 'idle'; Router.go('/home'); } }, 'Home')
      ),
      canShare ? el('button', {
        class: 'btn btn-subtle btn-block', style: 'margin-top:10px',
        onclick: () => openShareSheet({ mins: today, goal }),
      }, svg('share', 15), 'Share today') : null,
      el('button', {
        class: 'done-more',
        onclick: () => { Session.phase = 'idle'; Router.go('/progress'); },
      }, 'See the week', svg('chevR', 14)),
    )
  );
}

/* ---------- clock ---------- */

const RING_CIRC = 2 * Math.PI * 108; // r=108 in the 240×240 viewBox

function drawClock() {
  const wrap = document.querySelector('.session .clock-wrap');
  const node = wrap?.querySelector('.clock') || document.querySelector('.session .clock');
  if (node) {
    if (Session.cfg?.mode === 'stop') {
      node.textContent = fmtWatch(stopSeconds());
    } else {
      node.textContent = fmtClock(remaining());
      if (Session.phase === 'running') node.classList.toggle('tensec', remaining() < 10);
    }
  }
  const fill = wrap?.querySelector('.ring-fill');
  if (fill && Session.cfg?.mode !== 'stop' && Session.phase === 'running') {
    /* Wall-clock truth: a reload mid-session draws the ring where it belongs. */
    const total = Math.max(1, (Session.cfg?.min || 0) * 60000);
    const elapsed = Math.max(0, Math.min(total, timedElapsedMs()));
    fill.style.strokeDashoffset = String(RING_CIRC * (elapsed / total));
    wrap.classList.toggle('is-tense', remaining() < 60);
  }
  const meter = document.querySelector('.session .goal-meter');
  if (meter) updateGoalMeter(meter, dailyTarget());
}

/* ---------- mounting ---------- */

/**
 * Copy a stored live session into this module's engine. Every field the
 * timing depends on travels, including `pausedAt`, so a mirror shows the
 * same frozen second the owner does.
 */
function applySnapshot(snap) {
  Session.phase = snap.phase;
  Session.cfg = snap.cfg;
  Session.startedAt = snap.startedAt;
  Session.plannedEnd = snap.plannedEnd;
  Session.roundIdx = snap.roundIdx || 1;
  Session.breakKind = snap.breakKind;
  Session.watchStart = snap.watchStart || snap.startedAt;
  Session.savedMs = snap.savedMs || 0;
  Session.pauseCount = snap.pauseCount || 0;
  Session.pausedAt = snap.pausedAt || 0;
  Session.lastSnapAt = snap.lastSnapAt || Date.now();
}

/**
 * A second tab may own a live newer session (store.js adopts its writes).
 * This tab only adopts the engine when IT isn't the driver — one engine per
 * store, the fresher module view wins the screen. Returns true when an
 * adoption happened, so the caller can repaint.
 */
function adoptForeignSession() {
  if (['armed', 'running', 'break', 'paused'].includes(Session.phase)) return false; // driver already
  const snap = Store.state.session;
  if (!snap || !['running', 'break', 'paused'].includes(snap.phase)) return false;
  applySnapshot(snap);
  sessionOwner = false;
  /* The ticker also runs while paused: it is how a follower notices that
     the owner has gone away and promotes itself. */
  startTick();
  if (kioskOn() && Session.phase !== 'break') armKiosk();
  return true;
}

/** True when the store snapshot changes what this follower should show. */
function mirrorSnapshot(snap) {
  const changed = snap.phase !== Session.phase
    || snap.phase === 'paused' && (snap.pausedAt || 0) !== Session.pausedAt;
  applySnapshot(snap);
  if (!timer) startTick();
  if (changed && kioskOn() && snap.phase !== 'break') armKiosk();
  return changed;
}

/**
 * Stop this tab's engine without writing a record: the session belongs to
 * another tab, or that tab ended it. Leaving nothing behind keeps one
 * session from becoming two records.
 */
function releaseEngine() {
  clearInterval(timer);
  timer = null;
  releaseKiosk();
  releaseAll();
  stopSoundscape();
  Session.phase = 'idle';
  Session.lastDone = null;
  Session.pausedAt = 0;
  renderHost();
}

function onForeignChange() {
  if (Router.parse().path !== '/focus') return;
  const snap = Store.state.session;

  if (sessionOwner) {
    const live = ['running', 'break', 'paused'].includes(Session.phase);
    /* Another tab ended this session, or claimed it with a newer token.
       Yield without touching the store — the other tab is the truth. */
    if (live && !snap) {
      releaseEngine();
      return;
    }
    if (live && snap.writer && snap.writer !== tabToken) {
      sessionOwner = false;
      if (mirrorSnapshot(snap)) renderHost();
      return;
    }
    /* An idle tab may pick up a session that started elsewhere. */
    if (adoptForeignSession()) renderHost();
    return;
  }

  if (!snap || !['running', 'break', 'paused'].includes(snap.phase)) {
    releaseEngine();
    return;
  }
  if (mirrorSnapshot(snap)) renderHost();
}

function mount() {
  /* A result screen belongs to the visit that produced it. Coming back to
     Focus starts clean instead of replaying an old outcome. */
  if (['done', 'aborted'].includes(Session.phase)) {
    Session.phase = 'idle';
    Session.lastDone = null;
  }
  /* The first mount after a process start reconciles a room the last process
     left behind. A room never resumes; it is voided with its cost shown. */
  if (!bootChecked) {
    bootChecked = true;
    if (reconcileRoom()) {
      renderHost();
      return;
    }
  }
  resumeFromSnapshot();
  adoptForeignSession();
  document.addEventListener('lockin:changed', onForeignChange);

  /* Quick Settings tile and notification actions drive the session through
     one-shot flags in the hash: /focus?pause=1 or /focus?stop=1. */
  const intent = new URLSearchParams(location.hash.split('?')[1] || '');
  if (intent.get('stop') === '1' || intent.get('pause') === '1') {
    history.replaceState(null, '', '#/focus');
    if (intent.get('stop') === '1') {
      if (['running', 'paused', 'break'].includes(Session.phase)) {
        finish(false, { skipSegment: Session.phase === 'break' });
      }
    } else if (Session.phase === 'running') {
      if (Session.cfg?.mode === 'stop') pauseStop();
      else pauseTimer();
    } else if (Session.phase === 'paused') {
      if (Session.cfg?.mode === 'stop') resumeStop();
      else resumeTimer();
    }
  }

  renderHost();
}

function unmount() {
  if (!['running', 'break', 'paused'].includes(Session.phase)) stopSoundscape();
  document.removeEventListener('lockin:changed', onForeignChange);
  document.body.dataset.mode = '';
  document.querySelectorAll('body > .session').forEach((n) => n.remove());
  /* The undo pill is part of the session surface; carrying it onto Phone or
     You covers the page it no longer belongs to. */
  document.querySelectorAll('body > .undo-toast').forEach((n) => n.remove());
  document.getElementById('leftveil')?.remove();
}
