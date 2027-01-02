/* Lockin — telling you a newer Lockin exists.

   The check is one small JSON read from the download page. It runs on every
   launch (and again when a long-lived app comes back to the foreground), never
   during the opening film or a live session, and it never opens a surface
   unless the remote build is strictly newer than the one running.

   On the phone the primary action hands the APK to the system downloader; the
   installer opens when the file lands. On the web the same button reloads into
   the deployed build. In both cases "Later" snoozes that version for a few
   days rather than nagging on every launch. */

import { Store } from './store.js';
import { el } from './util.js';
import { svg } from './icons.js';
import { openSheet, hint } from './ui.js';
import {
  isNative, fetchText, downloadUpdate, openExternal,
} from './native.js';
import {
  isNewer, normalizeManifest, fileSize,
} from '../../shared/core/update.js';
import { attachFeedCard, openComposerSheet } from './feedback-ui.js';
import { RUNNING } from './build.js';

/* The build this copy of the app is: kept in sync by tools/version.mjs. */
export { RUNNING };

const MANIFEST_URL = 'https://lockin.surge.sh/downloads/site.json';
const PREFS_KEY = 'lockin.updates.v1';
const LAUNCH_GAP = 60 * 1000;             // two launches in a minute check once
const RESUME_EVERY = 30 * 60 * 1000;      // a phone left open still learns
const RETRY_EVERY = 20 * 1000;            // while an update waits for a free screen
const SNOOZE = 3 * 24 * 60 * 60 * 1000;   // "Later" buys three quiet days

let inflight = null;
let lastResult = null;
let lastCheckAt = 0;
let announcedVersion = '';
let retryTimer = null;

function stored() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (_) {
    return {};
  }
}

function remember(patch) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...stored(), ...patch }));
  } catch (_) { /* private mode — the check still works this session */ }
}

/** The manifest as text, or null. Native goes through the bridge: no CORS. */
async function manifestText() {
  if (isNative) return fetchText(MANIFEST_URL);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    return res.ok ? await res.text() : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parse(text) {
  if (!text) return null;
  try {
    return normalizeManifest(JSON.parse(text));
  } catch (_) {
    return null;
  }
}

/**
 * Ask the download page what the newest build is.
 * Returns `{ status, running, manifest? }` where status is
 * `available` | `latest` | `offline`. `offline` means the check itself failed
 * (no network, blocked, or an unreadable payload) — never "you are current".
 *
 * A manual tap always checks. Automatic callers pass their own `minGap`: a
 * launch checks once, a phone coming back to the foreground checks again.
 */
export async function checkForUpdate({ manual = false, minGap = LAUNCH_GAP } = {}) {
  if (!manual && lastCheckAt && Date.now() - lastCheckAt < minGap) {
    return lastResult || { status: 'idle', running: RUNNING };
  }
  if (inflight) return inflight;

  inflight = (async () => {
    const manifest = parse(await manifestText());
    lastCheckAt = Date.now();
    if (!manifest) {
      lastResult = { status: 'offline', running: RUNNING };
    } else {
      const available = Boolean(RUNNING) && isNewer(manifest.version, RUNNING);
      lastResult = {
        status: available ? 'available' : 'latest',
        running: RUNNING,
        manifest,
      };
    }
    /* The updates row repaints if it is open while this lands. */
    document.dispatchEvent(new CustomEvent('lockin:update', { detail: lastResult }));
    return lastResult;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/** The last answer this session got, so You can show it without asking. */
export function lastCheck() {
  return lastResult;
}

function absolute(path) {
  try {
    return new URL(path, MANIFEST_URL).href;
  } catch (_) {
    return path;
  }
}

/* ---------- the sheet ---------- */

function noteList(notes) {
  return el('ul', { class: 'upd-list' }, notes.map((note) => el('li', {},
    el('span', { class: 'upd-tick', innerHTML: svg('check', 13) }),
    el('span', { class: 'upd-notetext' }, note))));
}

/** Release notes as one tidy card: three at a glance, the rest a tap away. */
function notesBlock(manifest) {
  const notes = manifest.notes;
  if (!notes.length) {
    return el('p', { class: 'upd-empty muted' }, 'A newer build is on the download page.');
  }
  const first = notes.slice(0, 3);
  const rest = notes.slice(3);
  const card = el('div', { class: 'upd-card' }, noteList(first));
  if (!rest.length) return card;

  let open = false;
  const extra = noteList(rest);
  extra.hidden = true;
  const moreLabel = el('span', {}, `Show all ${notes.length} changes`);
  const more = el('button', {
    class: 'upd-more', type: 'button', 'aria-expanded': 'false',
    onclick: () => {
      open = !open;
      extra.hidden = !open;
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      more.classList.toggle('is-open', open);
      moreLabel.textContent = open ? 'Show fewer' : `Show all ${notes.length} changes`;
    },
  }, moreLabel, el('span', { class: 'upd-more-ico', innerHTML: svg('caret', 15) }));
  card.append(extra, more);
  return card;
}

/** Open the release sheet for a successful check that found something newer. */
export function showUpdateSheet(result) {
  const manifest = result?.manifest;
  if (!manifest) return;

  const apkUrl = manifest.apk ? absolute(manifest.apk) : absolute('/downloads/lockin.apk');
  const size = fileSize(manifest.apkBytes);
  const feedSlot = el('div', { class: 'fb-slot' });

  openSheet('What’s new', (close) => {
    /* The browser's downloader is the path that actually reaches the
       installer: it keeps the file in Downloads and Android opens it from the
       notification. The in-app manager is offered second for people who have
       allowed Lockin to install apps. */
    const fromBrowser = el('button', {
      class: 'btn btn-primary btn-block upd-primary', type: 'button',
      onclick: () => {
        if (!isNative) {
          close();
          location.reload();
          return;
        }
        close();
        openExternal(apkUrl);
        hint('Opening the download in your browser');
      },
    }, svg(isNative ? 'download' : 'refresh', 17),
    isNative ? 'Install update' : 'Reload to update');

    const here = el('button', {
      class: 'btn btn-subtle btn-block', type: 'button',
      onclick: async () => {
        here.disabled = true;
        here.classList.add('is-busy');
        const started = await downloadUpdate(apkUrl, manifest.version, manifest.apkSha256);
        here.disabled = false;
        here.classList.remove('is-busy');
        close();
        if (started) hint('Downloading — the installer opens when it finishes');
        else { openExternal(apkUrl); hint('Opening the download in your browser'); }
      },
    }, svg('download', 17), 'Install inside Lockin');

    const later = el('button', {
      class: 'upd-quiet', type: 'button',
      onclick: () => {
        remember({ laterAt: Date.now(), laterVersion: manifest.version });
        close();
      },
    }, 'Later');

    const idea = el('button', {
      class: 'upd-quiet', type: 'button',
      onclick: () => openComposerSheet({ source: 'app' }),
    }, el('span', { class: 'upd-quiet-ico', innerHTML: svg('message', 15) }), 'Have an idea? Tell us');

    return [
      el('div', { class: 'upd-hero' },
        el('div', { class: 'upd-eyebrow-row' },
          el('span', { class: 'upd-eyebrow' },
            el('span', { class: 'upd-live-dot' }), 'New version'),
          result.running ? el('span', { class: 'upd-was' }, `You’re on ${result.running}`) : null,
        ),
        el('div', { class: 'upd-ver' }, manifest.version),
        manifest.title ? el('p', { class: 'upd-release' }, manifest.title) : null,
      ),
      notesBlock(manifest),
      el('div', { class: 'upd-actions' }, fromBrowser, isNative ? here : null),
      el('div', { class: 'upd-quiet-row' }, later, idea),
      el('p', { class: 'upd-meta' },
        isNative
          ? (size ? `APK ${size} · ` : '') + 'Installs over this build — nothing is lost.'
          : 'Reloads into the new build — nothing is lost.'),
      isNative
        ? el('details', { class: 'upd-help' },
          el('summary', {}, 'Install help'),
          el('p', {},
            'Android may warn that Lockin can take sensitive data. That is because it installs outside Play, not because of what it reads: tap More details, then Install anyway. If that button is missing, turn off Scan apps with Play Protect for this install, then turn it back on.'))
        : null,
      feedSlot,
    ];
  });

  attachFeedCard(feedSlot).catch(() => {});
}

/* ---------- the quiet background check ---------- */

function busy() {
  const phase = Store.state?.session?.phase;
  if (['running', 'break', 'paused'].includes(phase)) return true;
  if (location.hash.startsWith('#/start')) return true;   // the film has the stage
  /* Never stack a release sheet on top of whatever the user already opened. */
  return Boolean(document.querySelector('.sheet'));
}

/** "Later" already covered this exact build. */
function snoozed(version) {
  const { laterAt = 0, laterVersion = '' } = stored();
  return laterVersion === version && Date.now() - laterAt < SNOOZE;
}

/**
 * Tell the user, once per version, on the first screen that is free. A running
 * session or an open sheet defers it instead of dropping it; the timer keeps
 * asking until the room empties.
 */
function announce(result) {
  if (result?.status !== 'available') return false;
  const { version } = result.manifest;
  if (announcedVersion === version || snoozed(version)) return false;
  if (retryTimer) return true;                    // already waiting for a free screen

  if (busy()) {
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (lastResult?.status === 'available') announce(lastResult);
    }, RETRY_EVERY);
    return false;
  }

  announcedVersion = version;
  showUpdateSheet(result);
  return true;
}

/**
 * Run at boot: check every launch, speak only when a newer build is waiting.
 * Also looks again when a phone left open comes back to the foreground.
 */
export async function startUpdateWatch() {
  if (!RUNNING) return null;                    // a build with no version never nags

  /* Let the first screen paint before the network read and any sheet. */
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  const result = await checkForUpdate();
  announce(result);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    checkForUpdate({ minGap: RESUME_EVERY })
      .then((fresh) => announce(fresh))
      .catch(() => {});
  });

  return result;
}
