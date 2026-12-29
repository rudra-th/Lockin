/* Lockin — Android bridge.
   The web app is the same code inside the Capacitor shell. This module is the
   only place that talks to LockinNative: it seeds exact alarms while Lockin is
   in the background, reads the notification tap route, and exposes the
   permission, blocking, limit, screen-time and strict-mode calls Phone uses.
   Outside the shell every export is inert. */

import { Store } from './store.js';
import { Router } from './router.js';
import { eventsBetween, occurrencesBetween, spanLabel, daysLabel, dateKey, addDays, todayKey, tomorrowUnplanned, nextOccurrence, fmtMin } from './util.js';
import { hint } from './ui.js';
import { normalizeStudy } from '../../shared/core/study.js';

const cap = globalThis.Capacitor;
const plugin = cap?.Plugins?.LockinNative || null;
const appPlugin = cap?.Plugins?.App || null;

export const isNative = Boolean(cap?.isNativePlatform?.() && plugin);

/* The next two weeks are enough to survive a holiday without opening the app;
   every background transition refreshes the window anyway. */
const HORIZON_DAYS = 14;

let listening = false;
let lastSignature = null;

/* ---------- alarms ---------- */

/** Is anything the shell schedules switched on? A paused plan holds nothing. */
function planAlertsOn() {
  const s = Store.state?.settings;
  if (s?.planOn === false) return false;
  return Boolean(s?.scheduleAlarms || s?.planNudge);
}

/**
 * The next two weeks of alerts, as plain rows for the shell. Block events and
 * the bedtime nudge share one queue: the receiver branches on `kind`.
 */
function alarmWindow() {
  const s = Store.state?.settings;
  /* Both switches off: the device holds nothing, so turning alerts off also
     empties the queue. */
  if (!s || !planAlertsOn()) return [];
  const from = new Date();
  const to = new Date(from.getTime() + HORIZON_DAYS * 86400000);
  const skip = Store.skipCheck();
  const schedules = Store.planSchedules();
  const rows = [];

  if (s.scheduleAlarms) {
    for (const ev of eventsBetween(schedules, from, to, skip)) {
      const schedule = ev.occ.schedule;
      const oneOff = schedule.date ? `${daysLabel(schedule.days)} · once` : daysLabel(schedule.days);
      rows.push({
        id: `${schedule.id}|${ev.occ.start.getTime()}|${ev.kind}`,
        at: ev.at.getTime(),
        /* The wall-clock form of the same instant. Android recomputes `at`
           from it after a reboot or a timezone change, so a phone that wakes
           up in another zone still rings at "14:00", not at 13:00. */
        atDay: dateKey(ev.at),
        min: ev.at.getHours() * 60 + ev.at.getMinutes(),
        kind: ev.kind,
        /* Off means notification and sound still arrive; only the lock-screen
           takeover is skipped. */
        full: s.alarmFullScreen !== false,
        title: ev.kind === 'remind' ? `${schedule.name} soon`
          : ev.kind === 'end' ? `${schedule.name} ends now`
            : `${schedule.name} starts now`,
        body: ev.kind === 'end' ? endBody(ev, schedules, skip) : `${spanLabel(schedule)} · ${oneOff}`,
        /* Enough for the notification's Start/Skip actions to act without
           re-deriving the block on the native side. */
        scheduleId: schedule.id,
        day: dateKey(ev.occ.start),
        name: schedule.name,
        start: ev.occ.start.getTime(),
        end: ev.occ.end.getTime(),
      });
    }
  }

  const nudge = nudgeAlarm(from);
  if (nudge) rows.push(nudge);
  return rows;
}

/* "1h 30m · Next: Maths at 14:00", or the last one today. A block tomorrow
   is not "next" on a body that is about today. */
function endBody(ev, schedules, skip) {
  const next = nextOccurrence(schedules, ev.occ.end, skip);
  const span = fmtMin((ev.occ.end - ev.occ.start) / 60000);
  const sameDay = next && dateKey(next.start) === dateKey(ev.occ.end);
  return sameDay
    ? `${span} · Next: ${next.schedule.name} at ${next.schedule.start}`
    : `${span} · Last block today`;
}

/**
 * One silent bedtime nudge, and only when tomorrow is open. It is placed at
 * the chosen time today; a plan made tomorrow morning makes the next sync
 * drop it, and the receiver re-checks nothing because the nudge is harmless.
 */
function nudgeAlarm(from) {
  const s = Store.state?.settings;
  if (!s?.planNudge) return null;
  const at = Number(s.planNudgeAt);
  if (!Number.isFinite(at)) return null;

  const day = new Date(from.getFullYear(), from.getMonth(), from.getDate(),
    Math.floor(at / 60), at % 60, 0, 0);
  if (day <= from) return null;
  if (!tomorrowUnplanned(Store.planSchedules(), from, Store.skipCheck())) return null;

  const tomorrow = addDays(todayKey(), 1);
  return {
    id: `nudge|${tomorrow}`,
    at: day.getTime(),
    atDay: dateKey(day),
    min: at,
    kind: 'nudge',
    title: 'Tomorrow is open',
    body: 'Give it a shape before bed.',
    day: tomorrow,
  };
}

let alarmsCleared = false;
let pushTimer = null;

/** One push per burst of edits: painting the grid writes a block per slot. */
function queueAlarmPush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushAlarms(true); }, 800);
}

async function pushAlarms(force = false) {
  if (!isNative) return null;
  /* Everything off: clear anything the shell still holds, once. */
  if (!planAlertsOn()) {
    if (!alarmsCleared) {
      alarmsCleared = true;
      lastSignature = null;
      try { await plugin.cancelAllAlarms(); } catch (_) { /* nothing to cancel */ }
    }
    return null;
  }
  alarmsCleared = false;
  const alarms = alarmWindow();
  const signature = JSON.stringify(alarms);
  if (!force && signature === lastSignature) return null;
  lastSignature = signature;
  try {
    return await plugin.syncAlarms({ alarms });
  } catch (_) {
    return null; // the foreground engine still rings; never break boot
  }
}

/** Drop every native alarm. Only the alerts-off path calls this. */
export async function cancelNativeAlarms() {
  if (!isNative) return;
  lastSignature = null;
  try {
    await plugin.cancelAllAlarms();
  } catch (_) { /* nothing to cancel */ }
}

/**
 * The alarms the shell actually holds, with the exactness each was set with.
 * You shows this per block, because a grant made after an alarm was
 * queued does not retroactively make that one exact until it is rescheduled.
 */
export async function scheduledAlarms() {
  if (!isNative) return [];
  try {
    const res = await plugin.scheduledAlarms();
    return Array.isArray(res?.alarms)
      ? res.alarms.map((a) => ({
        id: String(a?.id || ''),
        at: Number(a?.at) || 0,
        title: String(a?.title || 'Lockin'),
        exact: Boolean(a?.exact),
      }))
      : [];
  } catch (_) {
    return [];
  }
}

/**
 * Fire one real alert about fifteen seconds out, outside the plan window. The
 * shell schedules it through the same receiver a block start uses, so the
 * answer is the truth about the whole path, not about a test page.
 */
export async function testAlarm() {
  if (!isNative) return false;
  try {
    const res = await plugin.testAlarm();
    return Boolean(res?.scheduled);
  } catch (_) {
    return false;
  }
}

/* ---------- boot ---------- */

async function consumeRoute() {
  try {
    const { route } = (await plugin.consumeRoute()) || {};
    if (route) Router.go(route);
  } catch (_) { /* a stale intent is not fatal */ }
}

/**
 * Alarms that fired while notifications were off. Android could not show them
 * and a background receiver cannot open the app, so the shell records each one
 * and Lockin says so here — with the permission screen one tap away.
 */
async function consumeAlarmAlerts() {
  if (!isNative) return;
  let alerts;
  try {
    const res = await plugin.consumeAlarmAlerts();
    alerts = Array.isArray(res?.alerts) ? res.alerts : [];
  } catch (_) {
    return;
  }
  if (!alerts.length) return;
  /* Alerts off: drain the queue so a stale alert cannot reappear later. */
  if (!Store.state?.settings?.scheduleAlarms) return;
  const first = alerts[alerts.length - 1];
  const what = alerts.length === 1
    ? `"${String(first?.title || 'An alarm')}"`
    : `${alerts.length} alarms`;
  hint(`${what} could not show a notification. Allow notifications so the next one is visible.`, {
    duration: 9000,
    action: { label: 'Allow', run: () => openNotificationSettings() },
  });
}

/**
 * Actions taken from an alarm notification or the full-screen alarm. They are
 * queued natively, so a skip tapped while the app was closed still applies
 * once the app next wakes.
 */
async function consumeAlarmActions() {
  if (!isNative) return;
  let actions;
  try {
    const res = await plugin.consumeAlarmActions();
    actions = Array.isArray(res?.actions) ? res.actions : [];
  } catch (_) {
    return;
  }
  if (!actions.length) return;
  /* Alerts off: drain the queue so a stale Start/Skip cannot act later. */
  if (!Store.state?.settings?.scheduleAlarms) return;
  /* Loaded lazily: focus.js already imports this bridge, so a static import
     would close the cycle. */
  const { startSessionForBlock, skipBlockOccurrence } = await import('./views/focus.js');
  for (const action of actions) {
    const schedule = Store.schedule(action.scheduleId);
    if (!schedule) continue;
    if (action.action === 'start') startSessionForBlock(schedule, action.day);
    else if (action.action === 'skip') skipBlockOccurrence(schedule, action.day);
  }
}

function bindAppState() {
  /* The device must hold the next window whether or not this page is alive.
     Pausing is only one of the moments that matters: an activity stop, a
     process kill or a force-stop never delivers an event at all. So the app
     arms on boot, after every change, on a timer, and on the edges below. */
  document.addEventListener('lockin:changed', queueAlarmPush);

  document.addEventListener('visibilitychange', () => {
    pushAlarms(true);
    if (document.hidden) {
      pushBlockingWindows(true);
    } else {
      consumeAlarmActions();
      consumeAlarmAlerts();
    }
  });

  if (appPlugin?.addListener) {
    appPlugin.addListener('appStateChange', ({ isActive }) => {
      pushAlarms(true);
      if (isActive) {
        consumeAlarmActions();
        consumeAlarmAlerts();
      } else {
        pushBlockingWindows(true);
      }
    });
  }

  addEventListener('pagehide', () => {
    pushAlarms(true);
    pushBlockingWindows(true);
  });

  /* A route event can arrive before the page finishes booting. */
  addEventListener('lockin:native-route', (ev) => {
    if (ev.detail) Router.go(ev.detail);
  });

  /* A warm alarm action arrives straight from MainActivity; the queue holds
     the details, so the event is only a nudge to drain it. */
  addEventListener('lockin:alarm-action', () => {
    consumeAlarmActions();
  });
}

/**
 * Start the native bridge. Safe to call on the web: it returns false and does
 * nothing. Inside the shell it clears stale alarms (the app is open now) and
 * re-seeds them every time the app leaves the foreground.
 */
export async function startNative() {
  if (!isNative || listening) return false;
  listening = true;

  await consumeRoute();
  bindAppState();
  consumeAlarmActions();
  consumeAlarmAlerts();

  /* Arm the queue now, before any transition. Editing the plan and killing the
     app used to leave the device holding nothing; this is the fix. */
  await pushAlarms(true);
  /* Re-arm while the page lives, so a long session cannot outrun the window. */
  setInterval(() => { pushAlarms(true); }, 10 * 60 * 1000);
  await pushBlockingWindows(true);
  await syncStudy();
  await clearStaleStrict();
  return true;
}

/** A killed app can leave strict armed with no session behind it. Fail open. */
async function clearStaleStrict() {
  const st = await strictStatus();
  if (!st?.armed) return;
  const phase = Store.state?.session?.phase;
  const live = ['running', 'break', 'paused'].includes(phase);
  if (!live || !Store.state?.settings?.kiosk) {
    try { await plugin.stopStrictMode(); } catch (_) { /* fail open silently */ }
  }
}

/* ---------- permissions ---------- */

export async function nativeStatus() {
  if (!isNative) return null;
  try {
    const [exact, notifications, usage, fullScreen, blocking] = await Promise.all([
      plugin.canScheduleExactAlarms(),
      plugin.notificationPermission(),
      plugin.hasUsageAccess(),
      plugin.fullScreenIntentAllowed(),
      plugin.blockingStatus(),
    ]);
    return {
      exact: Boolean(exact?.exact),
      notifications: Boolean(notifications?.granted),
      usage: Boolean(usage?.granted),
      fullScreen: Boolean(fullScreen?.allowed),
      accessibility: Boolean(blocking?.service),
      deviceOwner: Boolean(blocking?.deviceOwner),
    };
  } catch (_) {
    return {
      exact: false, notifications: false, usage: false, fullScreen: false,
      accessibility: false, deviceOwner: false,
    };
  }
}

export async function requestNotifications() {
  if (!isNative) return false;
  try {
    await plugin.requestNotificationPermission();
  } catch (_) { /* denied is a valid answer */ }
  return (await nativeStatus())?.notifications || false;
}

export function openNotificationSettings() {
  return plugin?.openNotificationSettings?.().catch(() => {});
}

export function openExactAlarmSettings() {
  return plugin?.openExactAlarmSettings?.().catch(() => {});
}

export function openFullScreenIntentSettings() {
  return plugin?.openFullScreenIntentSettings?.().catch(() => {});
}

export function openUsageAccessSettings() {
  return plugin?.openUsageAccessSettings?.().catch(() => {});
}

/* ---------- app blocking ---------- */

let lastBlockSignature = null;

/**
 * The live session, if one is running. A stopwatch has no planned end, so it
 * covers four hours from now, rounded up to a quarter hour to keep the pushed
 * window stable between background transitions.
 */
function liveSessionWindow() {
  const snap = Store.state?.session;
  if (!snap || !['running', 'paused'].includes(snap.phase)) return null;

  const now = Date.now();
  const start = Math.min(Number(snap.startedAt) || now, now);
  const planned = Number(snap.plannedEnd);

  if (Number.isFinite(planned) && planned > now) {
    return { start, end: planned, label: 'Focus' };
  }
  if (snap.cfg?.mode === 'stop') {
    const end = Math.ceil((now + 4 * 3600000) / (15 * 60000)) * 15 * 60000;
    return { start, end, label: 'Focus' };
  }
  return null;
}

/** Schedule occurrences overlapping the next two weeks, plus the live session. */
function blockingWindows() {
  const from = new Date();
  const to = new Date(from.getTime() + HORIZON_DAYS * 86400000);
  /* A block blocks when it asked to: `off` never, `apps`/`phone` yes, and a
     block that predates per-block locks (`null`) keeps the old global
     behaviour. Paused plan and skipped occurrences block nothing. */
  const skip = Store.skipCheck();
  const windows = occurrencesBetween(Store.planSchedules(), from, to)
    .filter((occ) => !skip(occ))
    .filter((occ) => occ.schedule.lock !== 'off')
    .map((occ) => ({
      start: occ.start.getTime(),
      end: occ.end.getTime(),
      label: occ.schedule.name,
    }));

  const live = liveSessionWindow();
  if (live) windows.push(live);
  return windows.sort((a, b) => a.start - b.start);
}

/** Seed the native service with the current windows. Cheap when unchanged. */
export async function pushBlockingWindows(force = false) {
  if (!isNative) return null;
  const windows = blockingWindows();
  const signature = JSON.stringify(windows);
  if (!force && signature === lastBlockSignature) return null;
  lastBlockSignature = signature;
  try {
    return await plugin.syncBlockingWindows({ windows });
  } catch (_) {
    return null; // blocking must never break boot
  }
}

function windowOf(raw) {
  if (!raw) return null;
  return {
    label: String(raw.label || 'Focus'),
    start: Number(raw.start) || 0,
    end: Number(raw.end) || 0,
  };
}

function numberMap(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const n = Number(value);
    if (key && Number.isFinite(n) && n > 0) out[key] = n;
  }
  return out;
}

/** What the native service actually holds: switch, packages, windows, limits. */
export async function blockingStatus() {
  if (!isNative) return null;
  try {
    const st = await plugin.blockingStatus();
    return {
      service: Boolean(st?.service),
      enabled: Boolean(st?.enabled),
      always: Boolean(st?.always),
      packages: Array.isArray(st?.packages) ? st.packages.map(String) : [],
      windowCount: Number(st?.windowCount) || 0,
      active: windowOf(st?.active),
      next: windowOf(st?.next),
      /* package -> daily minutes, and package -> ms used today */
      limits: numberMap(st?.limits),
      usage: numberMap(st?.usage),
      strictActive: Boolean(st?.strictActive),
      strictArmed: Boolean(st?.strictArmed),
      strictUntil: Number(st?.strictUntil) || 0,
      strictPackages: Array.isArray(st?.strictPackages) ? st.strictPackages.map(String) : [],
      deviceOwner: Boolean(st?.deviceOwner),
      lockTask: String(st?.lockTask || 'none'),
    };
  } catch (_) {
    return null;
  }
}

/**
 * Apps with a launcher icon, own package excluded, sorted by label.
 * `includeProtected` adds the dialer, launcher and Settings, each flagged, so a
 * blocking picker can show them disabled instead of hiding them.
 */
export async function listLaunchableApps({ includeProtected = false } = {}) {
  if (!isNative) return [];
  try {
    const result = await plugin.listLaunchableApps({ includeProtected: Boolean(includeProtected) });
    const rows = Array.isArray(result?.apps) ? result.apps : [];
    return rows
      .map((row) => ({
        package: String(row.package || ''),
        label: String(row.label || row.package || ''),
        protected: row.protected === true,
      }))
      .filter((row) => row.package);
  } catch (_) {
    return [];
  }
}

/** Save the switch and the chosen apps, then refresh the window list. */
export async function saveBlocking({ enabled, packages, always = false }) {
  if (!isNative) return null;
  try {
    await plugin.setBlockingApps({
      enabled: Boolean(enabled),
      always: Boolean(always),
      packages: [...packages],
    });
    lastBlockSignature = null;
    await pushBlockingWindows(true);
    return await blockingStatus();
  } catch (_) {
    return null;
  }
}

export function openAccessibilitySettings() {
  return plugin?.openAccessibilitySettings?.().catch(() => {});
}

/* ---------- per-app limits ---------- */

/** Replace the allowance map (package -> daily minutes; 0/absent = no limit). */
export async function saveAppLimits(limits) {
  if (!isNative) return null;
  try {
    await plugin.setAppLimits({ limits: { ...limits } });
    return await blockingStatus();
  } catch (_) {
    return null;
  }
}

/* ---------- the room ---------- */

function strictOf(st) {
  return {
    deviceOwner: Boolean(st?.deviceOwner),
    active: Boolean(st?.active),
    armed: Boolean(st?.armed),
    until: Number(st?.until) || 0,
    lockTask: String(st?.lockTask || 'none'),
    keepInstalled: Boolean(st?.keepInstalled),
    refused: Boolean(st?.refused),
    room: roomOf(st?.room),
    packages: Array.isArray(st?.packages) ? st.packages.map(String) : [],
    apps: Array.isArray(st?.apps)
      ? st.apps.map((row) => ({
        package: String(row.package || ''),
        label: String(row.label || row.package || ''),
      })).filter((row) => row.package)
      : [],
  };
}

function roomOf(room) {
  return {
    active: Boolean(room?.active),
    startedAt: Number(room?.startedAt) || 0,
    deadline: Number(room?.deadline) || 0,
    deviceOwner: Boolean(room?.deviceOwner),
    reason: String(room?.reason || ''),
    releasedAt: Number(room?.releasedAt) || 0,
  };
}

export async function strictStatus() {
  if (!isNative) return null;
  try {
    return strictOf(await plugin.strictStatus());
  } catch (_) {
    return null;
  }
}

/** Change the kiosk allowlist without arming or disarming it. */
export async function saveStrictPackages(packages) {
  if (!isNative) return null;
  try {
    return strictOf(await plugin.setStrictPackages({ packages: [...packages] }));
  } catch (_) {
    return null;
  }
}

/**
 * Arm the kiosk for a live session. `until` is the fail-open deadline:
 * if the web app dies, the device releases itself when it passes.
 * `room: true` writes the device-local evidence a crash cannot erase.
 */
export async function startStrictMode({ packages = [], until = 0, room = false } = {}) {
  if (!isNative) return null;
  try {
    return strictOf(await plugin.startStrictMode({
      packages: [...packages],
      until: Number(until) || 0,
      room: Boolean(room),
    }));
  } catch (_) {
    return null;
  }
}

export async function stopStrictMode(reason = 'finish') {
  if (!isNative) return null;
  try {
    return strictOf(await plugin.stopStrictMode({ reason: String(reason || 'finish') }));
  } catch (_) {
    return null;
  }
}

/** The device-local room marker, even when no session is live. */
export async function roomStatus() {
  if (!isNative) return null;
  try {
    return roomOf(await plugin.roomStatus());
  } catch (_) {
    return null;
  }
}

/** The optional device-owner uninstall block. Refused without owner. */
export async function setKeepInstalled(on) {
  if (!isNative) return null;
  try {
    return strictOf(await plugin.setKeepInstalled({ on: Boolean(on) }));
  } catch (_) {
    return null;
  }
}

/** Push the deadline forward while the session is still running. */
export async function refreshStrict(until) {
  if (!isNative) return null;
  try {
    return strictOf(await plugin.refreshStrictMode({ until: Number(until) || 0 }));
  } catch (_) {
    return null;
  }
}

/** Open an allowlisted app from the session room. */
export async function launchApp(pkg) {
  if (!isNative) return false;
  try {
    await plugin.launchApp({ package: String(pkg || '') });
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Keep the phone's copy of Study only. The accessibility service reads it to
 * open the gated YouTube the moment the YouTube app comes forward, so the list
 * has to be on the device even if Settings is never opened. Inert on the web.
 */
export async function syncStudy() {
  if (!isNative) return false;
  const study = normalizeStudy(Store.state?.settings?.study);
  try {
    await plugin.setStudy({
      on: study.youtube === true,
      channels: Array.isArray(study.channels) ? [...study.channels] : [],
      floorMin: Number(study.floorMin) || 4,
    });
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Open the app's own Study YouTube surface. Android cannot inspect inside the
 * YouTube app, so this WebView is the only YouTube the app can honestly gate.
 */
export async function openStudyYouTube() {
  if (!isNative) return false;
  /* Normalised: a store restored from an older cloud copy may not carry the
     key, and an empty list would fail closed on every channel. */
  const study = normalizeStudy(Store.state.settings.study);
  try {
    await plugin.openStudyYouTube({
      channels: Array.isArray(study.channels) ? [...study.channels] : [],
      floorMin: Number(study.floorMin) || 4,
    });
    return true;
  } catch (_) {
    return false;
  }
}

/* ---------- updates ---------- */

/**
 * Read a small text document through the native layer. The WebView fetching
 * lockin.surge.sh directly would be a cross-origin request the static host
 * cannot answer; the bridge has no such limit.
 */
export async function fetchText(url) {
  if (!isNative) return null;
  try {
    const res = await plugin.fetchText({ url: String(url || '') });
    return res?.ok ? String(res.body || '') : null;
  } catch (_) {
    return null;
  }
}

/**
 * Hand the APK to Android's download manager. The file is only installed when
 * its SHA-256 and signing certificate match, and the installer opens from a
 * notification. False means the caller should fall back to the browser — for
 * example an older manifest with no checksum.
 */
export async function downloadUpdate(url, version = '', sha256 = '') {
  if (!isNative) return false;
  try {
    await plugin.downloadUpdate({
      url: String(url || ''),
      version: String(version || ''),
      sha256: String(sha256 || ''),
    });
    return true;
  } catch (_) {
    return false;
  }
}

/** Open an https link outside the app (the system browser handles it). */
export async function openExternal(url) {
  if (!isNative) {
    try { window.open(String(url || ''), '_blank', 'noopener'); } catch (_) { /* blocked */ }
    return;
  }
  try {
    await plugin.openExternal({ url: String(url || '') });
  } catch (_) { /* no browser */ }
}

/** Leave the app the way every other Android app does (back at Home). */
export function exitApp() {
  if (!isNative) return;
  try { plugin.exitApp?.(); } catch (_) { /* already gone */ }
}

/* ---------- sharing ---------- */

/**
 * Hand a canvas PNG to the system share sheet. The WebView cannot pass a File
 * to navigator.share, so the base64 image goes through the bridge instead.
 * Returns false on the web (the caller falls back to the Web Share API).
 */
export async function shareImage({ dataURL, name = 'lockin.png', text = '' } = {}) {
  if (!isNative) return false;
  const raw = String(dataURL || '');
  const comma = raw.indexOf(',');
  const data = comma >= 0 ? raw.slice(comma + 1) : raw;
  if (!data) return false;
  try {
    await plugin.shareImage({ data, name, text });
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Hand a generated file to the system share sheet — the plan PDF. The WebView
 * cannot pass a File to navigator.share, so the bytes go through the bridge.
 * Returns false on the web (the caller downloads instead).
 */
export async function shareFile({ name = '', mime = 'application/pdf', base64 = '' } = {}) {
  if (!isNative || !name || !base64) return false;
  try {
    await plugin.shareFile({ name, mime, base64 });
    return true;
  } catch (_) {
    return false;
  }
}

/* ---------- home screen ---------- */

/** Mirror today's numbers to the widget and the Quick Settings tile. */
export async function pushWidget(snapshot) {
  if (!isNative) return false;
  try {
    await plugin.syncWidget({ snapshot: { ...snapshot } });
    return true;
  } catch (_) {
    return false;
  }
}

/** Ask the launcher to place the widget. Not every launcher allows pinning. */
export async function requestWidgetPin(kind = 'today') {
  if (!isNative) return { supported: false, requested: false };
  try {
    const res = await plugin.requestWidgetPin({ kind });
    return {
      supported: Boolean(res?.supported),
      requested: Boolean(res?.requested),
    };
  } catch (_) {
    return { supported: false, requested: false };
  }
}

/** Mirror the app's Appearance to every home-screen widget and tile. */
export async function setWidgetAppearance(appearance) {
  if (!isNative || !appearance) return null;
  try {
    const { look, accent, dim } = appearance;
    const res = await plugin.setWidgetAppearance({ look, accent, dim: Boolean(dim) });
    return res && typeof res === 'object'
      ? { look: res.look, accent: res.accent, dim: Boolean(res.dim) }
      : null;
  } catch (_) {
    return null;
  }
}

/**
 * The screen-time widgets on this home screen. Every placed widget follows the
 * app's Appearance, so each row is only position and size:
 * { id, index, minHeight, minWidth }.
 */
export async function screenWidgets() {
  if (!isNative) return [];
  try {
    const res = await plugin.screenWidgets();
    const rows = Array.isArray(res?.widgets) ? res.widgets : [];
    return rows
      .map((row) => ({
        id: Number(row.id),
        index: Number(row.index) || 0,
        minHeight: Number(row.minHeight) || 0,
        minWidth: Number(row.minWidth) || 0,
      }))
      .filter((row) => Number.isFinite(row.id) && row.id >= 0);
  } catch (_) {
    return [];
  }
}

/* ---------- screen time ---------- */

/* Launcher marks cost a package-manager lookup and a PNG encode each. The
   screen-time screen asks for the same handful every paint, so the bridge is
   called once per package per session. */
const iconCache = new Map();

/** Real launcher icons for these packages: { [package]: dataUrl }. */
export async function appIcons(packages) {
  if (!isNative) return {};
  const wanted = [...new Set((Array.isArray(packages) ? packages : [])
    .map((pkg) => String(pkg || '').trim())
    .filter((pkg) => pkg && !iconCache.has(pkg)))]
    .slice(0, 60);
  if (!wanted.length) {
    return Object.fromEntries([...iconCache].filter(([, url]) => url));
  }
  try {
    const res = await plugin.appIcons({ packages: wanted });
    const icons = res?.icons && typeof res.icons === 'object' ? res.icons : {};
    for (const pkg of wanted) {
      iconCache.set(pkg, typeof icons[pkg] === 'string' ? icons[pkg] : '');
    }
  } catch (_) {
    for (const pkg of wanted) iconCache.set(pkg, '');
  }
  return Object.fromEntries([...iconCache].filter(([, url]) => url));
}

function usageList(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      package: String(row.package || ''),
      label: String(row.label || row.package || ''),
      ms: Number(row.ms) || 0,
    }))
    .filter((row) => row.ms > 0)
    .sort((a, b) => b.ms - a.ms);
}

function usageRows(result) {
  return usageList(result?.usage);
}

/** Per-app foreground time for the last `days`, largest first. */
export async function queryUsage(days = 7) {
  if (!isNative) return [];
  try {
    return usageRows(await plugin.queryUsage({ days }));
  } catch (_) {
    return [];
  }
}

/** Per-app foreground time since local midnight, largest first. */
export async function queryUsageToday() {
  if (!isNative) return [];
  try {
    return usageRows(await plugin.queryUsageToday());
  } catch (_) {
    return [];
  }
}

/** Daily totals + each day's top apps, oldest first: [{ day, ms, apps }]. */
export async function queryUsageDaily(days = 7) {
  if (!isNative) return [];
  try {
    const result = await plugin.queryUsageDaily({ days });
    const rows = Array.isArray(result?.days) ? result.days : [];
    return rows
      .map((row) => ({
        day: String(row.day || ''),
        ms: Number(row.ms) || 0,
        apps: usageList(row.apps),
      }))
      .filter((row) => row.day);
  } catch (_) {
    return [];
  }
}

/**
 * Apps the student asked screen time to ignore. The phone applies the list to
 * every usage query, so the day total and the per-app rows stay in agreement;
 * the synced copy in settings only mirrors it for other devices.
 */
export async function saveScreenExclusions(packages) {
  if (!isNative) return null;
  try {
    const res = await plugin.setScreenExclusions({ packages: [...packages] });
    return Array.isArray(res?.packages) ? res.packages.map(String) : [];
  } catch (_) {
    return null;
  }
}

export async function readScreenExclusions() {
  if (!isNative) return [];
  try {
    const res = await plugin.screenExclusions();
    return Array.isArray(res?.packages) ? res.packages.map(String) : [];
  } catch (_) {
    return [];
  }
}

/* ---------- Plan with AI ---------- */

/**
 * POST JSON through the native layer. The WebView's fetch is subject to CORS,
 * which many AI providers refuse; the bridge is not. Returns { ok, status, body }.
 */
export async function aiPost({ url, headers, body } = {}) {
  if (!isNative) return null;
  try {
    const res = await plugin.aiPost({
      url: String(url || ''),
      headers: headers && typeof headers === 'object' ? headers : {},
      body: String(body || ''),
    });
    return {
      ok: Boolean(res?.ok),
      status: Number(res?.status) || 0,
      body: String(res?.body || ''),
    };
  } catch (err) {
    return { ok: false, status: 0, body: String(err?.message || err || '') };
  }
}

/** GET JSON through the native layer (model lists). Returns { ok, status, body }. */
export async function aiGet({ url, headers } = {}) {
  if (!isNative) return null;
  try {
    const res = await plugin.aiGet({
      url: String(url || ''),
      headers: headers && typeof headers === 'object' ? headers : {},
    });
    return {
      ok: Boolean(res?.ok),
      status: Number(res?.status) || 0,
      body: String(res?.body || ''),
    };
  } catch (err) {
    return { ok: false, status: 0, body: String(err?.message || err || '') };
  }
}

/**
 * Android speech recognition (the system sheet, no microphone permission).
 * Returns { text } or { error }; null outside the Android shell.
 */
export async function recognizeSpeech({ prompt = '' } = {}) {
  if (!isNative || typeof plugin.recognizeSpeech !== 'function') return null;
  let timer;
  try {
    const res = await Promise.race([
      plugin.recognizeSpeech({ prompt: String(prompt || '') }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Voice input timed out. Tap Speak to try again.')), 60000);
      }),
    ]);
    const text = String(res?.text || '').trim();
    /* Empty text means the user backed out: not an error. */
    return { text };
  } catch (err) {
    return { error: String(err?.message || err || 'Voice input is not available on this device.') };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Listen to in-app speech events (ready, speech, level, partial, end, result,
 * error) from the native SpeechRecognizer. Resolves to an unsubscribe function.
 * Inert on the web.
 */
export async function onSpeech(fn) {
  if (!isNative || typeof plugin.addListener !== 'function') return () => {};
  let handle = null;
  try {
    handle = await plugin.addListener('speech', (data) => {
      try { fn(data || {}); } catch (_) { /* a UI listener must not break native */ }
    });
  } catch (_) {
    return () => {};
  }
  return () => {
    try { handle?.remove?.(); } catch (_) { /* already gone */ }
  };
}

/** Start native speech capture. Resolves { ok } or { error }. */
export async function speechStart({ lang = '' } = {}) {
  if (!isNative || typeof plugin.startSpeech !== 'function') {
    return { ok: false, error: 'Voice input is only available in the Android app.' };
  }
  try {
    await plugin.startSpeech({ lang: String(lang || '') });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || 'Voice input is not available on this device.') };
  }
}

/** Ask the recognizer to finish and return its best result. */
export async function speechStop() {
  if (!isNative || typeof plugin.stopSpeech !== 'function') return;
  try { await plugin.stopSpeech(); } catch (_) { /* the sheet will show the error */ }
}

/** Abandon capture and release the microphone. */
export async function speechCancel() {
  if (!isNative || typeof plugin.cancelSpeech !== 'function') return;
  try { await plugin.cancelSpeech(); } catch (_) { /* nothing left to release */ }
}

/* ---------- NFC tag ---------- */

/**
 * Whether this phone can write NFC tags right now: { available, enabled }.
 * Both are false on the web and on phones without NFC.
 */
export async function nfcSupport() {
  if (!isNative || typeof plugin.nfcSupport !== 'function') {
    return { available: false, enabled: false };
  }
  try {
    const res = await plugin.nfcSupport();
    return { available: Boolean(res?.available), enabled: Boolean(res?.enabled) };
  } catch (_) {
    return { available: false, enabled: false };
  }
}

/**
 * Write `text` as an NDEF text record to the next tag the user taps. Never
 * throws: resolves { ok: true } or { ok: false, error }.
 */
export async function writeNfcTag(text) {
  if (!isNative || typeof plugin.writeNfcTag !== 'function') {
    return { ok: false, error: 'NFC writing is available in the Lockin Android app.' };
  }
  try {
    const res = await plugin.writeNfcTag({ text: String(text ?? '') });
    if (res?.ok) return { ok: true };
    return { ok: false, error: String(res?.error || 'Could not write to the tag.') };
  } catch (err) {
    const message = String(err?.message || err || '').trim();
    return { ok: false, error: message || 'Could not write to the tag.' };
  }
}

/* ---------- live timer notification ---------- */

/**
 * Mirror the running session into an ongoing chronometer notification on the
 * lock screen. Inert on the web, and silent when the shell refuses a start.
 */
export function syncLiveTimer(opts = {}) {
  if (!isNative || typeof plugin.syncLiveTimer !== 'function') return;
  try {
    return plugin.syncLiveTimer({
      active: Boolean(opts.active),
      label: String(opts.label || 'Focus session'),
      startedAt: Number(opts.startedAt) || Date.now(),
      endsAt: Number(opts.endsAt) || 0,
      paused: Boolean(opts.paused),
    })?.catch(() => {});
  } catch (_) {
    return undefined;
  }
}

/** Remove the lock-screen timer notification. */
export function stopLiveTimer() {
  return syncLiveTimer({ active: false });
}
