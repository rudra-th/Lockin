/* Lockin — telling you a newer Lockin exists.

   The check is one small JSON read from the download page. It runs quietly in
   the background (at most every six hours), never during the opening film or a
   live session, and it never opens a surface unless the remote build is
   strictly newer than the one running.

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
} from '../../core/update.js';

/** The build this copy of the app is: kept in sync by tools/version.mjs. */
export const RUNNING = (
  document.querySelector('meta[name="app-version"]')?.content || ''
).trim();

const MANIFEST_URL = 'https://lockin.surge.sh/downloads/site.json';
const PREFS_KEY = 'lockin.updates.v1';
const AUTO_EVERY = 6 * 60 * 60 * 1000;   // check at most four times a day
const SNOOZE = 3 * 24 * 60 * 60 * 1000;  // "Later" buys three quiet days

let inflight = null;
let lastResult = null;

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
 */
export async function checkForUpdate({ manual = false } = {}) {
  if (!manual) {
    const { checkedAt } = stored();
    if (checkedAt && Date.now() - checkedAt < AUTO_EVERY) {
      return lastResult || { status: 'idle', running: RUNNING };
    }
  }
  if (inflight) return inflight;

  inflight = (async () => {
    const manifest = parse(await manifestText());
    remember({ checkedAt: Date.now() });
    if (!manifest) {
      lastResult = { status: 'offline', running: RUNNING };
      return lastResult;
    }
    const available = Boolean(RUNNING) && isNewer(manifest.version, RUNNING);
    lastResult = {
      status: available ? 'available' : 'latest',
      running: RUNNING,
      manifest,
    };
    return lastResult;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

function absolute(path) {
  try {
    return new URL(path, MANIFEST_URL).href;
  } catch (_) {
    return path;
  }
}

/* ---------- the sheet ---------- */

function notesList(manifest) {
  if (!manifest.notes.length) {
    return el('p', { class: 'muted' }, 'A newer build is on the download page.');
  }
  return el('ul', { class: 'upd-notes' },
    manifest.notes.map((note) => el('li', {}, note)));
}

/** Open the release sheet for a successful check that found something newer. */
export function showUpdateSheet(result) {
  const manifest = result?.manifest;
  if (!manifest) return;

  const apkUrl = manifest.apk ? absolute(manifest.apk) : absolute('/downloads/lockin.apk');
  const size = fileSize(manifest.apkBytes);

  openSheet(`Lockin ${manifest.version}`, (close) => {
    const primary = el('button', {
      class: 'btn btn-primary btn-block', type: 'button',
      onclick: async () => {
        if (!isNative) {
          close();
          location.reload();
          return;
        }
        primary.disabled = true;
        primary.classList.add('is-busy');
        const started = await downloadUpdate(apkUrl, manifest.version);
        primary.disabled = false;
        primary.classList.remove('is-busy');
        if (started) {
          close();
          hint('Downloading — the installer opens when it finishes');
        } else {
          openExternal(apkUrl);
          close();
          hint('Opening the download in your browser');
        }
      },
    }, svg(isNative ? 'download' : 'refresh', 17),
    isNative ? 'Download the update' : 'Reload to update');

    return [
      el('p', { class: 'upd-lead' },
        result.running
          ? `You're on ${result.running}. This one is ready.`
          : 'A newer Lockin is ready.'),
      manifest.title ? el('h4', { class: 'upd-title' }, manifest.title) : null,
      notesList(manifest),
      el('p', { class: 'upd-meta' },
        (isNative && size ? `APK ${size} · ` : '') + 'Installs over this build — nothing is lost.'),
      el('div', { class: 'btn-stack', style: 'margin-top:14px' },
        primary,
        el('button', {
          class: 'btn btn-subtle btn-block', type: 'button',
          onclick: () => {
            remember({ laterAt: Date.now(), laterVersion: manifest.version });
            close();
          },
        }, 'Later'),
      ),
    ];
  });
}

/* ---------- the quiet background check ---------- */

function busy() {
  const phase = Store.state?.session?.phase;
  if (['running', 'break', 'paused'].includes(phase)) return true;
  /* Never stack a release sheet on top of whatever the user already opened. */
  return Boolean(document.querySelector('.sheet'));
}

/**
 * Run at boot: one throttled check, and one sheet only if it is both newer and
 * not recently snoozed. Returns the check result so Settings can reuse it.
 */
export async function startUpdateWatch() {
  if (!RUNNING) return null;                    // a build with no version never nags
  await new Promise((resolve) => { setTimeout(resolve, 2200); });
  if (location.hash.startsWith('#/start')) return null;  // the film has the stage

  const result = await checkForUpdate();
  if (result.status !== 'available') return result;

  const { laterAt = 0, laterVersion = '' } = stored();
  const snoozed = laterVersion === result.manifest.version
    && Date.now() - laterAt < SNOOZE;
  if (snoozed) return result;

  if (busy()) {
    /* Try once more after the room empties, then leave it to Settings. */
    setTimeout(() => { if (!busy()) showUpdateSheet(result); }, 90000);
    return result;
  }
  showUpdateSheet(result);
  return result;
}
