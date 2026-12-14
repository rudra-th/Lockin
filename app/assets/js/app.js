/* Lockin — bootstrap: store, theme, router, tab bar, live-session resume, SW. */

import { Store } from './store.js';
import { Router } from './router.js';
import { el, $$ } from './util.js';
import { hint, openSheet } from './ui.js';
import { isTrial, resetTrial } from './trial.js';
import { initHome } from './views/home.js';
import { initSchedule } from './views/schedule.js';
import { initFocus } from './views/focus.js';
import { initControl } from './views/control.js';
import { initScreenTime } from './views/screen-time.js';
import { initProgress } from './views/progress.js';
import { initSettings } from './views/settings.js';
import { initWalkthrough } from './views/walkthrough.js';
import { startNudge } from './nudge.js';
import { syncAlarmEngine } from './alarm-engine.js';
import { startNative, isNative } from './native.js';
import { startGlance } from './glance.js';
import { startUsageSnapshots } from './usage.js';
import { startUpdateWatch } from './update.js';
import { initAccount } from './account.js';
import { bindBack } from './back.js';
import { prewarmShare } from './share.js';

Store.load();

/* ---------- trial shell ----------
   A slim strip above the app, never inside a view: it survives every route and
   says plainly that this is a demo with its own storage. */

function mountTrialBar() {
  document.body.classList.add('is-trial');
  const bar = el('div', { class: 'trialbar', role: 'region', 'aria-label': 'Trial mode' },
    el('span', { class: 'trial-dot', 'aria-hidden': 'true' }),
    el('b', { class: 'trial-word' }, 'Trial'),
    el('span', { class: 'trial-who' }, 'Test Account'),
    el('span', { class: 'trial-sep', 'aria-hidden': 'true' }, '·'),
    el('span', { class: 'trial-note' }, 'demo data'),
    el('span', { class: 'trial-grow' }),
    el('button', {
      class: 'trial-btn', type: 'button',
      onclick: () => resetTrial(),
      title: 'Restore the seeded demo week',
    }, 'Reset'),
    el('a', { class: 'trial-btn trial-get', href: '/#download' }, 'Get the app'),
  );
  document.body.prepend(bar);
}

if (isTrial) mountTrialBar();

/* ---------- theme ---------- */

const LOOKS = new Set(['study', 'warm', 'nocturne', 'momentum']);
const ACCENTS = new Set(['lime', 'brass', 'violet', 'amber', 'cyan', 'rose']);
const CANVAS = { study: '#08090b', warm: '#121311', nocturne: '#08090b', momentum: '#060907' };

function applyTheme() {
  const s = Store.state.settings;
  const pref = s.theme || 'dark';
  const dim = pref === 'dim'
    || (pref === 'system' && !matchMedia('(prefers-color-scheme: dark)').matches);
  const look = LOOKS.has(s.look) ? s.look : 'study';
  const accent = ACCENTS.has(s.accent) ? s.accent : 'lime';
  const root = document.documentElement;
  root.dataset.theme = dim ? 'dim' : 'dark';
  root.dataset.look = look;
  root.dataset.accent = accent;
  root.style.colorScheme = 'dark';
  const color = dim ? '#121311' : CANVAS[look] || CANVAS.study;
  root.style.background = color;
  $$('meta[name="theme-color"]').forEach((m) => { m.content = color; });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
document.addEventListener('lockin:changed', applyTheme); // Theme switches apply live

/* Storage quota blew up: the app still works from memory, but nothing is
   being saved. A hint disappears before the user can act on it, so this is a
   banner that stays until a write actually succeeds. */
let storageBanner = null;

function hideStorageBanner() {
  if (storageBanner) storageBanner.remove();
  storageBanner = null;
}

function showStorageBanner() {
  if (storageBanner) return;
  storageBanner = el('div', { class: 'storage-banner', role: 'alert' },
    el('span', {}, 'Storage is full — changes are not being saved.'),
    el('button', {
      type: 'button',
      onclick: () => Router.go('/settings'),
    }, 'Back up'),
  );
  document.body.append(storageBanner);
}

document.addEventListener('lockin:storage-full', showStorageBanner);
document.addEventListener('lockin:storage-ok', hideStorageBanner);

/* ---------- routes ---------- */

initHome(Router);
initSchedule(Router);
initFocus(Router);
initControl(Router);
initScreenTime(Router);
initProgress(Router);
initSettings(Router);
initWalkthrough(Router);

/* a live session always owns the screen; otherwise new users start with the film.
   Both are redirects, not pushes: a cold start has no history to go back to. */
if (Store.state.session && ['running', 'break', 'paused'].includes(Store.state.session.phase)) {
  Router.replace('/focus');
} else if (!Store.state.flags.onboarded) {
  Router.replace('/start');
}

Router.start();

/* ---------- unreadable or newer store ----------
   load() set the bytes aside before booting; this is the one place the user
   can still take them. Nothing here deletes the quarantined copy. */
function showRecovery() {
  const { reason, raw } = Store.recovery;
  const newer = reason === 'newer';
  openSheet(newer ? 'This data is from a newer Lockin' : 'Your saved data could not be opened', (close) => [
    el('p', { class: 'muted' }, newer
      ? 'A newer build wrote the copy on this device. Opening it here could lose parts this build does not know about, so Lockin started empty instead.'
      : 'The copy on this device is damaged, so Lockin started empty instead of guessing at it.'),
    el('p', { class: 'muted' }, 'The original is still on this device. Download it before choosing, or start fresh and leave it behind.'),
    el('div', { class: 'actions' },
      el('button', {
        class: 'btn btn-subtle',
        onclick: () => {
          const blob = new Blob([raw], { type: 'application/json' });
          const a = el('a', {
            href: URL.createObjectURL(blob),
            download: `lockin-recovery-${new Date().toISOString().slice(0, 10)}.json`,
          });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        },
      }, 'Download the file'),
      el('button', {
        class: 'btn btn-primary',
        onclick: () => {
          close();
          if (isTrial) { resetTrial(); return; }
          /* The fresh store is missing everything the cloud mirror holds. Without
             this, the next push would tombstone every row the empty store does
             not have — turning "start fresh here" into "delete my account". */
          Store.reset();
          document.dispatchEvent(new CustomEvent('lockin:restored'));
          Router.go('/start');
        },
      }, 'Start fresh'),
    ),
  ]);
}
if (Store.recovery) {
  /* The sync cursor and shadow describe a store that no longer exists. The
     shadow would mark every cloud row as locally deleted, so a sign-in before
     the sheet is answered could wipe the account's clean mirror. Forget both
     now: the next sync pulls the account's copy into the fresh store. */
  document.dispatchEvent(new CustomEvent('lockin:restored'));
  showRecovery();
}
bindBack(); // Android's back gesture belongs to the app, not the launcher
applyTheme();
startNudge(); // the daily target check-in, always on
syncAlarmEngine().catch(() => { /* plan alerts are a bonus, never a blocker */ });
/* The switches live in Settings; the engine follows them live. */
document.addEventListener('lockin:changed', () => {
  syncAlarmEngine().catch(() => { /* plan alerts are a bonus, never a blocker */ });
});
startNative();
startGlance(); // Android only; mirrors today to the widget and tile
startUsageSnapshots(); // Android only; folds usage into the synced store
startUpdateWatch(); // one throttled check; speaks only when a newer build exists
initAccount(); // only touches the network when the user asked for the cloud
prewarmShare(); // fonts + logo + today's card, so Share opens with an image

/* ---------- tab bar ---------- */

function markTabs() {
  const { path } = Router.parse();
  $$('.tabbar button').forEach((b) => {
    if (b.dataset.nav === `#${path}`) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

/* the shell's buttons only carry data-nav — routing lives here */
$$('.tabbar button').forEach((b) => {
  b.addEventListener('click', () => {
    if (b.dataset.nav) Router.go(b.dataset.nav);
  });
});
addEventListener('hashchange', markTabs);
markTabs();

/* re-mark after Router render settles (router renders on the same event) */
setTimeout(markTabs, 0);

/* ---------- service worker (offline shell) ----------
   The Capacitor shell already ships the files locally; a worker there would
   only add a stale-cache layer between the app and its own assets. */

if ('serviceWorker' in navigator && !isNative) {
  /* A first install has no controller; it should take over silently. Only a
     real update (a worker replacing an existing one) may offer a reload. */
  const hadController = Boolean(navigator.serviceWorker.controller);
  addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      /* The new worker waits until the user says so: a reload mid-session
         would drop a live clock, so the hint is the only way in. */
      const offer = (worker) => {
        if (!worker) return;
        let offered = false;
        const ready = () => {
          /* A worker that finished installing while the page was closed is
             already 'installed' and will never change state again, so test
             now as well as on every state change. */
          if (offered || worker.state !== 'installed' || !navigator.serviceWorker.controller) return;
          offered = true;
          hint('Update ready', {
            action: {
              label: 'Reload',
              run: () => worker.postMessage({ type: 'SKIP_WAITING' }),
            },
            duration: 12000,
          });
        };
        ready();
        worker.addEventListener('statechange', ready);
      };
      offer(reg.installing || reg.waiting);
      reg.addEventListener('updatefound', () => offer(reg.installing));
    }).catch(() => { /* offline shell is a bonus */ });
  });
  /* The new worker is active: swap the page once, and only for a real update. */
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.addEventListener('message', (ev) => {
    if (ev.data?.type === 'open-schedule') Router.go('/schedule');
  });
}
