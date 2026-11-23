/* Lockin — study-only YouTube (content script).
 *
 * Registered by the worker only while the toggle is on. It reads four things:
 * the path, the href of a channel link, the player's duration number, and
 * YouTube's `meta[itemprop="genre"]` label. It never reads a title,
 * description, comment, search text or input.
 *
 * Everything it cannot read fails open: a page whose channel link is missing
 * and whose category is not ready is left alone, and a duration that is not
 * ready yet allows the video. The gate is our own element; the shelves are
 * hidden by the registered CSS.
 *
 * No imports: a registered content script is a classic script. The channel
 * parser is the one small duplicate of shared/core/study.js and is covered by
 * the same rules (a handle, /channel/UC..., /c/name, /user/name). */

(() => {
  'use strict';

  const KEY = 'lockin.ext.v2';
  const ATTR = 'data-lockin-study';
  const GATE = 'lockin-study-gate';
  const HIDDEN = 'data-lockin-hidden';

  let config = null;
  let observer = null;
  let timer = 0;
  let metaBound = false;

  function channelKey(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    let path = text;
    try {
      if (/^https?:\/\//i.test(text)) path = new URL(text).pathname;
    } catch (_) {
      return '';
    }
    path = path.replace(/[?#].*$/, '');
    const handle = path.match(/(?:^|\/)(@[A-Za-z0-9._-]{1,})/);
    if (handle) return handle[1].toLowerCase();
    const channel = path.match(/(?:^|\/)channel\/(UC[A-Za-z0-9_-]{8,})/i);
    if (channel) return `channel:${channel[1].toLowerCase()}`;
    const named = path.match(/(?:^|\/)(c|user)\/([A-Za-z0-9._-]{1,})/i);
    if (named) return `${named[1].toLowerCase()}:${named[2].toLowerCase()}`;
    return '';
  }

  function allowed(key) {
    return Boolean(key && config && config.channels.includes(key));
  }

  function currentPath() {
    return String(location.pathname || '/');
  }

  function channelHref() {
    const owner = document.querySelector(
      '#owner #channel-name a[href], ytd-video-owner-renderer a[href], #upload-info a[href]',
    );
    if (owner) return owner.getAttribute('href') || '';
    /* A channel page names itself in the canonical link; that is an href, not
       a title. */
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      try {
        const path = new URL(canonical.href).pathname;
        if (/^\/(?:@|channel\/|c\/|user\/)/.test(path)) return canonical.href;
      } catch (_) { /* not a URL */ }
    }
    return '';
  }

  function durationSec() {
    const video = document.querySelector('video');
    const value = Number(video?.duration);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  /* YouTube's own label, set by the creator. It is a meta element, not a
     title or a description, so it is the one category read this script makes.
     Empty means "not read yet", which fails open. */
  function category() {
    const meta = document.querySelector('meta[itemprop="genre"]');
    return String(meta?.content || '').trim();
  }

  function labelledStudy(value) {
    return String(value || '').trim().toLowerCase() === 'education';
  }

  function makeButton(label, primary) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText = [
      'min-height:44px', 'padding:0 18px', 'border-radius:12px',
      'font:600 13px/1 system-ui,-apple-system,Segoe UI,sans-serif',
      'cursor:pointer',
      primary
        ? 'border:1px solid #c6f24e;background:#c6f24e;color:#0b0c0e'
        : 'border:1px solid #33363c;background:transparent;color:#d8d8d2',
    ].join(';');
    return button;
  }

  function gate(reason, key) {
    if (document.getElementById(GATE)) return;
    const box = document.createElement('div');
    box.id = GATE;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Study only');
    box.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:2147483647',
      'display:grid', 'place-items:center', 'padding:24px',
      'background:#07080a', 'color:#f2f2ee',
      'font:400 15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif',
    ].join(';');

    const card = document.createElement('div');
    card.style.cssText = 'width:min(420px,100%);text-align:center;';

    const eyebrow = document.createElement('p');
    eyebrow.textContent = 'Study only';
    eyebrow.style.cssText = 'margin:0 0 10px;font:600 11px/1 ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#8b8f98;';

    const title = document.createElement('h1');
    title.textContent = reason === 'short'
      ? 'Too short to count'
      : reason === 'channel-page'
        ? 'This channel is not on your list'
        : reason === 'category'
          ? 'Not labelled Education'
          : 'Not on your study list';
    title.style.cssText = 'margin:0 0 12px;font:400 30px/1.1 Georgia,serif;letter-spacing:-.02em;';

    const body = document.createElement('p');
    body.textContent = reason === 'short'
      ? `Videos under ${config.floorMin} minutes are gated so a clip cannot become the session.`
      : reason === 'category'
        ? 'YouTube does not label this video Education, and its channel is not on your list.'
        : 'A video is study when its channel is on your list or YouTube labels it Education. Add the channel in Settings → Study only, or go back to search.';
    body.style.cssText = 'margin:0 auto 22px;max-width:34ch;color:#a9adb6;';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap;';

    const back = makeButton('Back to search', false);
    back.addEventListener('click', () => {
      if (history.length > 1) history.back();
      else location.assign('/results?search_query=study');
    });

    const allow = makeButton('Allow this channel', true);
    if (!key) allow.disabled = true;
    allow.addEventListener('click', async () => {
      if (!key) return;
      allow.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({
          type: 'action',
          action: 'studyAllow',
          payload: { channel: key },
        });
        if (!result?.ok) {
          allow.disabled = false;
          body.textContent = result?.error || 'Could not add that channel.';
          return;
        }
        const channels = result.state?.study?.channels;
        if (Array.isArray(channels)) config.channels = channels;
        else if (!config.channels.includes(key)) config.channels.push(key);
        clearGate();
        apply();
      } catch (_) {
        allow.disabled = false;
        body.textContent = 'Could not add that channel.';
      }
    });

    actions.append(allow, back);
    card.append(eyebrow, title, body, actions);
    box.append(card);
    document.body.append(box);
  }

  function clearGate() {
    document.getElementById(GATE)?.remove();
  }

  /* Search and channel pages draw a Shorts shelf as a generic grid of
     `ytd-shorts-lockup-view-model` items. The player redirect catches a tap,
     but a thumbnail that loads is an invitation, so the shelf goes too. Climb
     to the shelf so its header leaves with the items. */
  function hideShortsShelves() {
    const shelves = [
      'YTD-REEL-SHELF-RENDERER', 'YTD-RICH-SHELF-RENDERER',
      'YTD-SHELF-RENDERER', 'GRID-SHELF-VIEW-MODEL',
    ];
    for (const lockup of document.querySelectorAll('ytd-shorts-lockup-view-model')) {
      let node = lockup;
      let target = lockup;
      for (let i = 0; i < 6 && node; i += 1) {
        if (shelves.includes(node.tagName)) { target = node; break; }
        node = node.parentElement;
      }
      if (target.getAttribute(HIDDEN) === '1') continue;
      target.setAttribute(HIDDEN, '1');
      target.style.display = 'none';
    }
  }

  /* Anything that points at a Short is not study: a result row, a filter chip,
     a guide entry. Hide the smallest known holder, never the page. */
  function hideShortsLinks() {
    const holders = [
      'ytd-video-renderer', 'ytd-rich-item-renderer', 'ytd-grid-video-renderer',
      'ytd-compact-video-renderer', 'ytd-chip-cloud-chip-renderer',
      'ytd-guide-entry-renderer', 'ytd-mini-guide-entry-renderer',
      'ytd-shorts-lockup-view-model', 'ytd-reel-item-renderer',
    ].join(',');
    for (const link of document.querySelectorAll('a[href*="/shorts"]')) {
      const holder = link.closest(holders);
      if (!holder || holder.getAttribute(HIDDEN) === '1') continue;
      holder.setAttribute(HIDDEN, '1');
      holder.style.display = 'none';
    }
  }

  function apply() {
    if (!config) return;
    const path = currentPath();
    hideShortsShelves();
    hideShortsLinks();

    if (/^\/shorts(?:\/|$)/.test(path)) {
      location.replace('/');
      return;
    }

    if (/^\/watch(?:\/|$)/.test(path) || /^\/live(?:\/|$)/.test(path)) {
      const key = channelKey(channelHref());
      const cat = category();
      if (!key && !cat) { clearGate(); return; }
      if (durationSec() && durationSec() < config.floorMin * 60) {
        gate('short', key);
        return;
      }
      if (allowed(key) || labelledStudy(cat)) { clearGate(); return; }
      gate(key ? 'channel' : 'category', key);
      return;
    }

    if (/^\/(?:@|channel\/|c\/|user\/)/.test(path)) {
      const key = channelKey(channelHref());
      if (key && !allowed(key)) { gate('channel-page', key); return; }
      clearGate();
      return;
    }

    clearGate();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(apply, 300);
  }

  function bindMeta() {
    if (metaBound) return;
    metaBound = true;
    document.addEventListener('loadedmetadata', schedule, true);
    document.addEventListener('yt-navigate-finish', schedule, true);
  }

  function teardown() {
    document.documentElement.removeAttribute(ATTR);
    clearGate();
    observer?.disconnect();
    observer = null;
    config = null;
  }

  function start(raw) {
    const study = raw?.study;
    if (!study?.youtube) { teardown(); return; }
    config = {
      channels: Array.isArray(study.channels) ? study.channels.slice() : [],
      floorMin: Math.max(1, Number(study.floorMin) || 4),
    };
    document.documentElement.setAttribute(ATTR, 'on');
    bindMeta();
    if (!observer) {
      observer = new MutationObserver(schedule);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    apply();
  }

  chrome.storage.local.get(KEY).then((got) => start(got?.[KEY])).catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[KEY]) return;
    start(changes[KEY].newValue);
  });
})();
