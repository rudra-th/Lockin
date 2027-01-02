/* Lockin service worker — precache the offline shell, runtime-cache the rest.
   Bump VERSION whenever shipped files change; old caches are purged on activate. */

const VERSION = 'lockin.v4.3.0';
const CORE = `${VERSION}-core`;
const RUNTIME = `${VERSION}-runtime`;
const BASE = new URL('./', self.location).pathname;
const INDEX = `${BASE}index.html`;

/* precache:start */
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './assets/css/app.css',
  './assets/css/design.css',
  './assets/css/looks.css',
  './assets/css/premium.css',
  './shared/core/async.js',
  './shared/core/auth-errors.js',
  './shared/core/ceremony.js',
  './shared/core/cosmetics.js',
  './shared/core/day-grid.js',
  './shared/core/day-poster.js',
  './shared/core/day.js',
  './shared/core/enforce.js',
  './shared/core/feed.js',
  './shared/core/glance.js',
  './shared/core/goal.js',
  './shared/core/ics.js',
  './shared/core/insights.js',
  './shared/core/limits.js',
  './shared/core/merge.js',
  './shared/core/notify.js',
  './shared/core/omnibox.js',
  './shared/core/owner.js',
  './shared/core/palette.js',
  './shared/core/plan-ai.js',
  './shared/core/plan-link.js',
  './shared/core/requests.js',
  './shared/core/rules.js',
  './shared/core/schedule.js',
  './shared/core/session-notes.js',
  './shared/core/session.js',
  './shared/core/setup.js',
  './shared/core/shorts.js',
  './shared/core/space-sync.js',
  './shared/core/space.js',
  './shared/core/store-guard.js',
  './shared/core/study.js',
  './shared/core/sync.js',
  './shared/core/time.js',
  './shared/core/update.js',
  './shared/core/week.js',
  './assets/js/account.js',
  './assets/js/ai.js',
  './assets/js/alarm-engine.js',
  './assets/js/alarms.js',
  './assets/js/app-icons.js',
  './assets/js/app.js',
  './assets/js/appearance.js',
  './assets/js/appsearch.js',
  './assets/js/back.js',
  './assets/js/build.js',
  './assets/js/controls.js',
  './assets/js/day-image.js',
  './assets/js/distractions.js',
  './assets/js/exams.js',
  './assets/js/feedback-ui.js',
  './assets/js/feedback.js',
  './assets/js/firebase.js',
  './assets/js/glance.js',
  './assets/js/icons.js',
  './assets/js/install.js',
  './assets/js/motion.js',
  './assets/js/native.js',
  './assets/js/nudge.js',
  './assets/js/pairing.js',
  './assets/js/router.js',
  './assets/js/share.js',
  './assets/js/sound.js',
  './assets/js/soundscape.js',
  './assets/js/space.js',
  './assets/js/store.js',
  './assets/js/summary.js',
  './assets/js/sync.js',
  './assets/js/tactile.js',
  './assets/js/tasks.js',
  './assets/js/trial.js',
  './assets/js/ui.js',
  './assets/js/update.js',
  './assets/js/usage-format.js',
  './assets/js/usage.js',
  './assets/js/util.js',
  './assets/js/views/control.js',
  './assets/js/views/focus.js',
  './assets/js/views/home.js',
  './assets/js/views/plan-pdf.js',
  './assets/js/views/progress.js',
  './assets/js/views/schedule.js',
  './assets/js/views/screen-time.js',
  './assets/js/views/settings.js',
  './assets/js/views/stats.js',
  './assets/js/views/walkthrough.js',
  './assets/fonts/fraunces-italic-latin.woff2',
  './assets/fonts/fraunces-latin.woff2',
  './assets/fonts/geist-mono-latin-ext.woff2',
  './assets/fonts/geist-mono-latin.woff2',
  './assets/fonts/inter-latin-ext.woff2',
  './assets/fonts/inter-latin.woff2',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/favicon-32.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-192.png',
  './assets/icons/icon-maskable-512.png',
];
/* precache:end */

self.addEventListener('install', (event) => {
  /* The new worker waits instead of taking over: the page is mid-session, and
     swapping assets under it is how an app reloads itself without asking.
     app.js offers a Reload hint, and that hint posts SKIP_WAITING. */
  event.waitUntil(
    caches.open(CORE).then((cache) => cache.addAll(PRECACHE))
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Firebase's CDN modules are versioned and immutable: after the first
  // sign-in they are cached for good, so the cloud keeps working offline.
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) => hit || fetch(req).then((res) => {
          const copy = res.clone();
          caches.open(RUNTIME).then((c) => c.put(req, copy));
          return res;
        })
      )
    );
    return;
  }

  if (url.origin !== location.origin) return;

  // Navigations: the hash-routed shell owns '/' and '/index.html' — serve it
  // cached-first, offline included. Aux pages (tests.html, …) go network-first,
  // get remembered in the runtime cache, and fall back to the shell offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      if (url.pathname === BASE || url.pathname === INDEX) {
        return (await caches.match('./index.html')) || fetch(req);
      }
      try {
        const res = await fetch(req);
        await caches.open(RUNTIME).then((c) => c.put(req, res.clone()));
        return res;
      } catch (_) {
        return (await caches.match(req)) || (await caches.match('./index.html'));
      }
    })());
    return;
  }

  // Everything else: cache first, then network (and remember it).
  event.respondWith(
    caches.match(req).then(
      (hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(RUNTIME).then((c) => c.put(req, copy));
        return res;
      })
    )
  );
});

/* Tapping a schedule notification brings the app forward, or opens it at
   the schedule when no Lockin window is alive. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const alive = windows.find((c) => 'focus' in c);
    if (alive) {
      await alive.focus();
      alive.postMessage({ type: 'open-schedule' });
      return;
    }
    await self.clients.openWindow('./index.html#/schedule');
  })());
});
