/* Lockin extension — one controller for the panel and its popup fallback.
 *
 * The worker owns every write. A page renders a snapshot, refetches on an
 * interval, and moves only the clock once a second. Focus is captured before
 * a render and restored after it, so a mutation never drops the keyboard.
 *
 * `compact` only changes the bands (no day line, devices or split line); the
 * data path and every action are identical. */

import { renderView, resetView, setAddOpen, sessionLive } from './bands.js';
import { openUnlockSheet } from './ceremony.js';
import { announce, captureFocus, restoreFocus } from './dom.js';

const REFETCH_MS = 15000;

function usageTotal(snapshot) {
  let total = 0;
  for (const bucket of Object.values(snapshot?.usage || {})) {
    for (const seconds of Object.values(bucket || {})) total += Number(seconds) || 0;
  }
  return total;
}

function stampOf(snapshot) {
  return [
    snapshot?.rev,
    snapshot?.session?.updatedAt,
    snapshot?.rules?.at,
    snapshot?.pair?.lastSyncAt,
    usageTotal(snapshot),
  ].join('|');
}

/**
 * `mountPanel({ compact = false })` wires the page to the worker. Returns
 * nothing; the page is a singleton.
 */
export function mountPanel({ compact = false } = {}) {
  const app = document.getElementById('app');
  if (!app) return;

  let state = null;
  let view = null;
  let signature = '';
  let started = false;

  function send(message) {
    return chrome.runtime.sendMessage(message);
  }

  function applyTheme(snapshot) {
    const theme = snapshot?.theme === 'dim' ? 'dim' : 'dark';
    document.documentElement.dataset.theme = theme;
  }

  function adopt(next) {
    if (!next) return;
    state = next;
    applyTheme(next);
  }

  function paint() {
    if (!state) return;
    const focus = captureFocus(app);
    view = renderView(app, state, actions(), { compact });
    restoreFocus(app, focus);
  }

  function act(message, note = '') {
    const focus = captureFocus(app);
    return send(message).then((result) => {
      if (!result?.ok) {
        announce(result?.error || 'That did not work.');
        return false;
      }
      if (result.state) {
        adopt(result.state);
        signature = stampOf(result.state);
      }
      if (note) announce(note);
      paint();
      restoreFocus(app, focus);
      return true;
    }).catch(() => {
      announce('The extension is not responding.');
      return false;
    });
  }

  function actions() {
    return {
      start: () => act({ type: 'session', action: 'start', payload: { min: 25 } }, 'Focus started'),
      resume: () => act({ type: 'session', action: 'resume' }, 'Focus resumed'),
      end: () => act({ type: 'session', action: 'end', payload: { reason: 'aborted' } }, 'Session ended'),
      skipBreak: () => act({ type: 'session', action: 'skipBreak' }, 'Break skipped'),
      toggleSite: (host, on) => act(
        { type: 'action', action: 'toggleSite', payload: { host, on } },
        on ? `${host} blocked` : `${host} allowed`,
      ),
      addSite: (host) => {
        setAddOpen(false);
        return act({ type: 'action', action: 'addSite', payload: { host } }, 'Site added');
      },
      openAdd: () => {
        setAddOpen(true);
        paint();
        app.querySelector('[data-focus="add-input"]')?.focus();
      },
      options: () => {
        if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
        else chrome.tabs.create({ url: chrome.runtime.getURL('options/index.html') });
      },
      release: () => openUnlockSheet({
        ceremony: state?.ceremony,
        strict: Boolean(state?.strict && sessionLive(state.session, Date.now())),
        onRelease: (reason) => act(
          { type: 'action', action: 'endBlock', payload: { reason } },
          'Block released',
        ),
      }),
      expire: () => refresh(),
    };
  }

  function refresh() {
    return send({ type: 'state' }).then((result) => {
      if (!result?.ok || !result.state) return false;
      const next = result.state;
      adopt(next);
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '');
      if (typing) return true;
      const nextStamp = stampOf(next);
      const changed = nextStamp !== signature;
      signature = nextStamp;
      if (changed || !started) {
        started = true;
        paint();
      } else {
        view?.update(Date.now());
      }
      return true;
    }).catch(() => false);
  }

  function boot() {
    send({ type: 'state' }).then((result) => {
      if (!result?.ok || !result.state) {
        app.replaceChildren();
        const line = document.createElement('p');
        line.className = 'boot-error';
        line.textContent = result?.error || 'The worker is still waking up. Reopen the panel.';
        app.append(line);
        return;
      }
      resetView();
      adopt(result.state);
      signature = stampOf(result.state);
      started = true;
      paint();
    }).catch(() => {});
  }

  boot();
  setInterval(() => view?.update(Date.now()), 1000);
  setInterval(refresh, REFETCH_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  window.addEventListener('focus', () => refresh());
}
