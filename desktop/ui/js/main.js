/* Lockin desktop — the shell. Owns routing, the chrome (titlebar, rail),
   the 250 ms session clock, the 1 s guard sync, reminders and the keyboard. */

import {
  state, subscribe, commit, save, setUi, advanceSession, goalMin, fmtHM,
} from './store.js';
import {
  syncGuard, refreshGuard, forceGuardResync, guardStatus,
} from './guard.js';
import { handleTransition, reconcileStageFullscreen, quickStart } from './session-actions.js';
import { invoke, onNative } from './native.js';
import { toast, flash, chime, tactile, fmtCountdown, esc } from './ui.js';
import { icon, LOGO_MARK } from './icons.js';
import { openPalette, closePalette, paletteOpen } from './palette.js';
import { occurrencesBetween, reminderAt } from './core/schedule.js';
import { maybeOpenWalkthrough } from './walkthrough.js';
import { initSync } from './sync.js';

import * as todayView from './views/today.js';
import * as focusView from './views/focus.js';
import * as planView from './views/plan.js';
import * as blockingView from './views/blocking.js';
import * as progressView from './views/progress.js';
import * as settingsView from './views/settings.js';

const NAV = [
  ['today', 'Today', 'today'],
  ['focus', 'Focus', 'focus'],
  ['plan', 'Plan', 'plan'],
  ['blocking', 'Blocking', 'blocking'],
  ['progress', 'Progress', 'progress'],
  ['settings', 'Settings', 'settings'],
];

const VIEWS = {
  today: todayView,
  focus: focusView,
  plan: planView,
  blocking: blockingView,
  progress: progressView,
  settings: settingsView,
};

const ROUTE_TITLES = {
  today: 'Today', focus: 'Focus', plan: 'Plan', blocking: 'Blocking', progress: 'Progress', settings: 'Settings',
};

let route = 'today';
let lastActive = null;
let lastRender = Date.now();
let lastStageKey = '';
let lastRenderedRoute = null;
let enterTimer = 0;
let booted = false;

const ctx = {
  go: setRoute,
  rerender: () => renderAll(),
  toast,
  flash,
  syncGuard: async () => {
    const st = await syncGuard(Date.now());
    updateChrome(st);
    return st;
  },
  forceGuard: () => {
    forceGuardResync();
  },
  openPalette: () => openPalette(ctx),
};

function root(sel) {
  return document.querySelector(sel);
}

function setRoute(name, { silent = false } = {}) {
  if (!VIEWS[name]) name = 'today';
  const changed = name !== route;
  route = name;
  setUi({ lastRoute: name });
  if (changed && !silent) {
    const main = root('#main');
    if (main) main.scrollTop = 0;
    window.scrollTo?.({ top: 0 });
  }
  renderAll();
}

function injectChrome() {
  const logo = root('#tb-logo');
  if (logo) logo.innerHTML = LOGO_MARK;
  const cmdIco = root('#tb-cmd-ico');
  if (cmdIco) cmdIco.innerHTML = icon('search', 15);
  const min = root('#win-min');
  if (min) min.innerHTML = icon('winMin', 13);
  const max = root('#win-max');
  if (max) max.innerHTML = icon('winMax', 13);
  const close = root('#win-close');
  if (close) close.innerHTML = icon('winClose', 13);
}

/* ---------- rendering ---------- */

function renderChrome() {
  const s = state();
  document.querySelectorAll('#rail-nav [data-route]').forEach((btn) => {
    const on = btn.dataset.route === route;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-current', on ? 'page' : 'false');
  });
  document.querySelectorAll('#rail-nav [data-route]').forEach((btn, i) => {
    const k = btn.querySelector('kbd');
    if (k) k.textContent = String(i + 1);
  });
  const user = root('#rail-user');
  if (user) {
    const name = s.profile.name?.trim() || 'You';
    const initial = name === 'You' ? 'L' : name[0].toUpperCase();
    user.innerHTML = `<span class="avatar">${esc(initial)}</span>
      <span class="ru-copy"><span class="ru-name">${esc(name)}</span><span class="ru-sub">${fmtHM(goalMin())} daily goal</span></span>`;
  }
  document.title = `${ROUTE_TITLES[route] || 'Today'} · Lockin`;
}

function updateChrome(st) {
  const s = state();
  const now = Date.now();
  const enabled = s.settings.guardOn !== false && st?.enabled !== false;
  const active = enabled && Boolean(st?.active);
  const pill = root('#tb-status');
  const guardCard = root('#rail-guard');
  let pillCls = 'off';
  let pillText = 'Guard off';
  let title = 'Guard off';
  let sub = 'Blocking is paused';
  let gcls = 'off';
  let gico = 'unlock';
  if (enabled && active) {
    const until = st.untilMs > now ? fmtCountdown(st.untilMs - now) : '';
    pillCls = 'live';
    pillText = `Guard up${until ? ` · ${until}` : ''}`;
    title = st.blackout ? 'Blackout on' : 'Guard up';
    sub = until ? `${st.reason || 'Locked'} · ${until}` : (st.reason || 'Locked until you finish');
    gcls = 'live';
    gico = 'lock';
  } else if (enabled) {
    pillCls = 'ready';
    pillText = 'Guard ready';
    title = 'Guard ready';
    const listed = Object.entries(s.sites || {}).filter(([, e]) => e.on !== false).length;
    sub = listed ? `Watching ${listed} site${listed === 1 ? '' : 's'}` : 'Add sites to watch';
    gcls = 'ready';
    gico = 'blocking';
  }
  if (pill) {
    pill.className = `tb-pill ${pillCls}`;
    pill.innerHTML = `<span class="dot-live ${active ? 'on' : ''}"></span><span>${esc(pillText)}</span>`;
  }
  if (guardCard) {
    guardCard.className = `rail-guard rg-${gcls}`;
    guardCard.innerHTML = `<span class="rg-ico">${icon(gico, 16)}</span>
      <span class="rg-copy"><span class="rg-title">${esc(title)}</span><span class="rg-sub">${esc(sub)}</span></span>`;
  }
}

function renderAll() {
  const now = Date.now();
  lastRender = now;
  const view = root('#view');
  const v = VIEWS[route] || todayView;
  if (view) {
    const main = root('#main');
    const scrollTop = main ? main.scrollTop : window.scrollY;
    /* Entrance animations play once per route change, never on the full
       re-render that follows every state update or button press. */
    const entering = route !== lastRenderedRoute;
    lastRenderedRoute = route;
    clearTimeout(enterTimer);
    view.classList.toggle('view-enter', entering);
    if (entering) {
      enterTimer = setTimeout(() => {
        view.classList.remove('view-enter');
        enterTimer = 0;
      }, 1100);
    }
    view.innerHTML = v.render(ctx, now);
    try {
      v.mount(ctx, view);
    } catch (err) {
      console.error('[view mount]', route, err);
    }
    if (main) main.scrollTop = scrollTop;
    else if (window.scrollY !== scrollTop) window.scrollTo?.(0, scrollTop);
  }
  const stageRoot = root('#stage-root');
  const session = state().session;
  if (stageRoot) {
    if (session) {
      const tasks = Array.isArray(session.taskIds) ? session.taskIds : [];
      const taskSig = tasks.map((id) => {
        const t = (state().tasks || []).find((x) => x.id === id);
        return `${id}:${t?.done ? 1 : 0}`;
      }).join(',');
      const stageKey = [session.id, session.phase, session.pausedAt ? 'p' : 'r', session.round, session.rounds, session.label || '', taskSig].join('|');
      if (stageKey !== lastStageKey || !stageRoot.firstElementChild) {
        lastStageKey = stageKey;
        stageRoot.innerHTML = focusView.renderStage(now);
        try {
          focusView.mountStage(ctx, stageRoot);
        } catch (err) {
          console.error('[stage mount]', err);
        }
      } else {
        focusView.tickStage(ctx, now);
      }
      document.body.classList.add('stage-open');
      document.body.dataset.stagePhase = session.phase;
    } else {
      if (lastStageKey) lastStageKey = '';
      stageRoot.innerHTML = '';
      document.body.classList.remove('stage-open');
      delete document.body.dataset.stagePhase;
    }
  }
  renderChrome();
  updateChrome(guardStatus());
}

/* ---------- live text + ticks ---------- */

function updateLive(now) {
  document.querySelectorAll('[data-until]').forEach((node) => {
    const until = Number(node.dataset.until);
    if (!Number.isFinite(until)) return;
    const ms = until - now;
    const next = node.dataset.fmt === 'until' ? (ms <= 0 ? 'now' : `${Math.ceil(ms / 60000)}m`) : fmtCountdown(Math.max(0, ms));
    if (node.textContent !== next) node.textContent = next;
  });
}

function fastTick() {
  const now = Date.now();
  const t = advanceSession(now);
  if (t) handleTransition(t);
  updateLive(now);
  if (state().session) focusView.tickStage(ctx, now);
}

function pruneFired(fired, now) {
  const keys = Object.keys(fired);
  if (keys.length <= 80) return fired;
  const cutoff = now - 3 * 86400000;
  for (const k of keys) {
    const ts = Number(String(k).split('|')[1]);
    if (Number.isFinite(ts) && ts < cutoff) delete fired[k];
  }
  return fired;
}

function scheduleTick(now) {
  const s = state();
  const schedules = (s.schedules || []).filter((b) => b && b.enabled !== false);
  if (!schedules.length) return;
  const from = new Date(now - 3000);
  const to = new Date(now + 20 * 60000);
  let occs;
  try {
    occs = occurrencesBetween(schedules, from, to);
  } catch (_) {
    return;
  }
  const fired = s.fired || {};
  let changed = false;
  for (const occ of occs) {
    const sch = occ.schedule;
    const startMs = occ.start.getTime();
    const base = `${sch.id}|${startMs}`;
    // starts now
    if (sch.alarm !== false && now >= startMs && now - startMs < 2600 && !fired[`${base}|a`]) {
      fired[`${base}|a`] = now;
      changed = true;
      chime('start');
      toast(`“${sch.name}” starts now`, 'info', 3600);
      if (state().settings.notify !== false) invoke('notify', { title: sch.name, body: 'Your plan block starts now — listed sites are closed.' });
    }
    // heads-up before
    const mins = Number(sch.remind) || 0;
    if (mins > 0) {
      const remindAt = reminderAt(occ, mins);
      if (remindAt && now >= remindAt && now - remindAt < 2600 && !fired[`${base}|r`]) {
        fired[`${base}|r`] = now;
        changed = true;
        chime('tick');
        toast(`“${sch.name}” starts in ${mins} minutes`, 'info', 3600);
        if (state().settings.notify !== false) invoke('notify', { title: `${sch.name} in ${mins} min`, body: 'Wrap up what you are doing and get to the starting line.' });
      }
    }
  }
  if (changed) {
    commit((st) => { st.fired = pruneFired(fired, now); }, { render: false });
    save();
  }
}

async function guardTick() {
  try {
    const now = Date.now();
    const st = await syncGuard(now);
    updateChrome(st);
    const active = Boolean(st?.active);
    const activeKey = `${active}|${st?.blackout}|${st?.reason}|${Math.round((st?.untilMs || 0) / 1000)}`;
    if (lastActive !== null && lastActive !== activeKey) {
      // blocking state changed under the UI (session start, schedule boundary,
      // limit reached): redraw the current view if the user is not mid-input
      const typing = document.activeElement?.matches?.('input, textarea, select');
      const holding = document.querySelector('.holding');
      if (!typing && !holding && !paletteOpen() && !document.body.classList.contains('modal-open') && !document.body.classList.contains('walkthrough-open')) {
        renderAll();
      }
    }
    lastActive = activeKey;
    scheduleTick(now);
    // keep long-lived views fresh (now-line, relative counts) while idle
    const idle = !document.activeElement?.matches?.('input, textarea, select')
      && !paletteOpen() && !document.body.classList.contains('modal-open')
      && !document.body.classList.contains('walkthrough-open')
      && !document.querySelector('.holding');
    if (idle && now - lastRender > 45000) {
      if (route === 'plan' || route === 'today' || route === 'blocking') renderAll();
      else lastRender = now;
    }
  } catch (err) {
    console.warn('[guard tick]', err);
  }
}

/* ---------- boot ---------- */

function buildRail() {
  const nav = root('#rail-nav');
  if (!nav) return;
  nav.innerHTML = NAV.map(([id, label, ico]) => `<button class="rail-link" data-route="${id}" title="${label}">
      <span class="rl-ico">${icon(ico, 19)}</span><span class="rl-label">${label}</span><kbd>${NAV.findIndex((n) => n[0] === id) + 1}</kbd>
    </button>`).join('');
  nav.querySelectorAll('[data-route]').forEach((btn) => btn.addEventListener('click', () => {
    setRoute(btn.dataset.route);
  }));
}

function bindChrome() {
  root('#win-min')?.addEventListener('click', () => invoke('win_minimize'));
  root('#win-max')?.addEventListener('click', () => invoke('win_toggle_maximize'));
  root('#win-close')?.addEventListener('click', () => invoke('win_close'));
  root('.tb-drag')?.addEventListener('dblclick', () => invoke('win_toggle_maximize'));
  root('#tb-status')?.addEventListener('click', () => setRoute('blocking'));
  root('#tb-cmd')?.addEventListener('click', () => openPalette(ctx));
  root('#rail-guard')?.addEventListener('click', () => setRoute('blocking'));
}

function bindTactile() {
  const selector = 'button, a, summary, [role="button"], [role="tab"], .chip, .switch, .check-row, .pick, .day-chip, .kind-opt, .ev, .plan-col, input[type="checkbox"], input[type="radio"], select, .range';
  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    const heavy = target.matches('.hold-ring, .hold-end, .ev, .plan-col, .btn.primary, .rail-link');
    tactile(heavy ? 'press' : 'tap');
  }, { capture: true, passive: true });
}

function bindKeys() {
  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && key === 'k') {
      event.preventDefault();
      if (paletteOpen()) closePalette();
      else openPalette(ctx);
      return;
    }
    if (paletteOpen() || document.body.classList.contains('modal-open') || document.body.classList.contains('walkthrough-open')) return;
    const target = event.target;
    if (target && (target.matches?.('input, textarea, select') || target.isContentEditable)) return;
    if (mod || event.altKey) return;
    if (key >= '1' && key <= '6') {
      event.preventDefault();
      setRoute(NAV[Number(key) - 1][0]);
    }
  });
}

function bindNative() {
  onNative('shortcut', (payload) => {
    if (payload === 'focus') {
      if (!state().session) {
        quickStart();
      }
    }
  });
  onNative('tray', (payload) => {
    if (payload === 'focus' && !state().session) quickStart();
  });
}

function welcomeIfFresh() {
  const s = state();
  if (s.profile.name || s.sessions.length || s.schedules.length || Object.keys(s.sites).length) return;
  if (typeof location !== 'undefined' && /[?&]demo=1/.test(location.search)) return;
  toast('Press and hold the ring in Focus to begin. Ctrl + K opens everything else.', 'info', 5200);
}

async function boot() {
  if (booted) return;
  booted = true;
  injectChrome();
  await settingsView.preload();
  buildRail();
  bindChrome();
  bindTactile();
  bindKeys();
  bindNative();
  subscribe(() => {
    if (!booted) return;
    renderAll();
  });
  const savedRoute = state().ui?.lastRoute;
  route = VIEWS[savedRoute] ? savedRoute : 'today';
  renderAll();
  try {
    const st = await syncGuard(Date.now());
    lastActive = `${Boolean(st?.active)}|${st?.blackout}|${st?.reason}|${Math.round((st?.untilMs || 0) / 1000)}`;
    updateChrome(st);
  } catch (err) {
    console.warn('[guard boot]', err);
  }
  setInterval(fastTick, 250);
  setInterval(() => { guardTick(); }, 1000);
  initSync();
  maybeOpenWalkthrough();
  welcomeIfFresh();
  reconcileStageFullscreen();
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      refreshGuard().then((st) => updateChrome(st));
      renderAll();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', () => { updateLive(Date.now()); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
