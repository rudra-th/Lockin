/* Focus session actions shared by the views, the tray shortcut and the ticker.
   Keeping the side effects (flash, chime, notification, full screen) in one
   place means every entry point behaves identically. */

import {
  state, startSession, endSession, pauseSession, resumeSession, todayMinutes, fmtDuration,
} from './store.js';
import { invoke } from './native.js';
import { toast, flash, chime } from './ui.js';

let stageFullscreen = false;

export function isStageFullscreen() {
  return stageFullscreen;
}

export async function setStageFullscreen(on, { force = false } = {}) {
  if (!force && !state().settings.autoFullscreen) return;
  if (stageFullscreen === on) return;
  stageFullscreen = on;
  await invoke('win_set_fullscreen', { on });
}

function notify(title, body) {
  if (state().settings.notify === false) return;
  invoke('notify', { title, body });
}

export function beginSession(opts = {}) {
  const s = state();
  if (s.session) return s.session;
  const session = startSession(opts);
  if (!session) return null;
  flash('go');
  chime('start');
  setStageFullscreen(true);
  return session;
}

/** Start from anywhere with the last-used setup (tray, shortcut, Today CTA). */
export function quickStart() {
  const s = state();
  const ui = s.ui || {};
  const mode = ui.lastMode || 'timer';
  const min = ui.lastMin || 25;
  const taskIds = s.tasks.filter((t) => !t.done).slice(0, 3).map((t) => t.id);
  return beginSession({
    mode,
    min: mode === 'pomo' ? ui.lastPomoMin || min : min,
    breakMin: ui.lastBreakMin || 5,
    rounds: ui.lastRounds || 4,
    label: '',
    taskIds,
  });
}

export function togglePause() {
  const s = state().session;
  if (!s) return;
  if (s.pausedAt) {
    resumeSession();
    chime('resume');
  } else {
    pauseSession();
    chime('break');
  }
}

export function finishSession({ silent = false } = {}) {
  const s = state();
  if (!s.session) return null;
  const res = endSession();
  setStageFullscreen(false);
  flash('end');
  chime('break');
  if (res?.discarded) {
    toast('Session was under 20 seconds — nothing logged', 'warn', 3200);
  } else if (res?.record) {
    if (!silent) toast(`Logged ${fmtDuration(res.record.sec)} of focus`, 'good');
  }
  return res;
}

/** Called once a second from the main loop when the wall clock crosses a mark. */
export function handleTransition(t) {
  if (!t) return;
  const s = state();
  if (t.type === 'break-start') {
    setStageFullscreen(false);
    chime('break');
    flash('end');
    notify('Focus round done', `Take a ${s.session?.breakMin || 5}-minute break. Blocking is off while you rest.`);
    toast(`Round ${t.round} logged — break time`, 'good', 4200);
  } else if (t.type === 'focus-start') {
    setStageFullscreen(true);
    flash('go');
    chime('start');
    notify('Break over', `Round ${t.round} — back to it.`);
    toast(`Break over — round ${t.round} starts now`, 'info', 3600);
  } else if (t.type === 'ended') {
    setStageFullscreen(false);
    flash('done');
    chime('done');
    notify('Session complete', `${fmtDuration(todayMinutes() * 60)} focused today. Nice work.`);
    toast('Session complete. Ridiculously productive.', 'good', 4600);
  }
}

/** Keep the OS window in step with the session when both auto-fullscreen and
    immersive are on; called after state changes and settings edits. */
export function reconcileStageFullscreen() {
  const s = state();
  const want = Boolean(s.session && s.session.phase === 'focus' && s.settings.immersive && s.settings.autoFullscreen && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (want && !stageFullscreen) setStageFullscreen(true);
  if (!want && stageFullscreen) setStageFullscreen(false);
}
