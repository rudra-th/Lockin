/* Lockin — Study YouTube inside the app's own WebView.
 *
 * This is the phone's copy of the browser gate. It reads the same four things
 * and nothing else: the path, the href of a channel link, the player's
 * duration number, and YouTube's `meta[itemprop="genre"]` label. It never
 * reads a title, description, comment, search text or input. An unreadable
 * channel, category or duration fails open.
 *
 * The activity replaces __LOCKIN_CHANNELS__ and __LOCKIN_FLOOR__ before
 * evaluating this file. It is a classic script: no imports.
 */
(() => {
  'use strict';

  const CHANNELS = __LOCKIN_CHANNELS__;
  const FLOOR_MIN = __LOCKIN_FLOOR__;
  const ATTR = 'data-lockin-study';
  const GATE = 'lockin-study-gate';
  const STYLE = 'lockin-study-css';
  const HIDDEN = 'data-lockin-hidden';
  const HINT = 'lockin-study-hint';

  if (window.__lockinStudy) {
    window.__lockinStudy.update(CHANNELS, FLOOR_MIN);
    return;
  }

  let channels = CHANNELS;
  let floorMin = FLOOR_MIN;
  let timer = 0;
  let observer = null;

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
    return Boolean(key && channels.includes(key));
  }

  function currentPath() {
    return String(location.pathname || '/');
  }

  function ownerHref() {
    const link = document.querySelector([
      '#owner a[href^="/@"]',
      '#owner a[href^="/channel/"]',
      'ytm-slim-video-metadata-section-renderer a[href^="/@"]',
      'ytm-slim-video-metadata-section-renderer a[href^="/channel/"]',
      'ytm-video-owner-renderer a[href^="/@"]',
      'ytm-video-owner-renderer a[href^="/channel/"]',
      'a.yt-simple-endpoint[href^="/@"]',
    ].join(','));
    if (link) return link.getAttribute('href') || '';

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

  /* YouTube's own label, set by the creator. A meta element, never a title or
     a description. Empty means "not read yet", which fails open. */
  function category() {
    const meta = document.querySelector('meta[itemprop="genre"]');
    return String(meta?.content || '').trim();
  }

  function labelledStudy(value) {
    return String(value || '').trim().toLowerCase() === 'education';
  }

  function ensureStyle() {
    if (document.getElementById(STYLE)) return;
    const style = document.createElement('style');
    style.id = STYLE;
    style.textContent = [
      'html[data-lockin-study="on"] ytm-reel-shelf-renderer,',
      'html[data-lockin-study="on"] ytm-reel-item-renderer,',
      'html[data-lockin-study="on"] ytm-shorts-lockup-view-model,',
      'html[data-lockin-study="on"] ytm-shorts-shelf-renderer,',
      'html[data-lockin-study="on"] ytm-comments-entry-point-header-renderer,',
      'html[data-lockin-study="on"] ytm-comment-section-renderer,',
      'html[data-lockin-study="on"] ytm-watch-next-secondary-results-renderer,',
      'html[data-lockin-study="on"] ytm-engagement-panel-section-list-renderer,',
      'html[data-lockin-study="on"] ytm-rich-section-renderer,',
      'html[data-lockin-study="on"] ytm-rich-grid-renderer,',
      'html[data-lockin-study="on"] ytm-shelf-renderer,',
      'html[data-lockin-study="on"] ytm-channel-featured-content-renderer,',
      'html[data-lockin-study="on"] ytm-background-promo-renderer {',
      '  display: none !important;',
      '}',
    ].join('\n');
    (document.head || document.documentElement).append(style);
  }

  function button(label, primary, run) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.style.cssText = [
      'min-height:44px', 'padding:0 18px', 'border-radius:12px',
      'font:600 13px/1 system-ui,-apple-system,Segoe UI,sans-serif',
      'cursor:pointer',
      primary
        ? 'border:1px solid #c6f24e;background:#c6f24e;color:#0b0c0e'
        : 'border:1px solid #33363c;background:transparent;color:#d8d8d2',
    ].join(';');
    el.addEventListener('click', run);
    return el;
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
      ? `Videos under ${floorMin} minutes are gated so a clip cannot become the session.`
      : reason === 'category'
        ? 'YouTube does not label this video Education, and its channel is not on your list.'
        : 'A video is study when its channel is on your list or YouTube labels it Education. Add the channel in Settings → Study only, or go back to search.';
    body.style.cssText = 'margin:0 auto 22px;max-width:34ch;color:#a9adb6;';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap;';

    const back = button('Back', false, () => {
      if (history.length > 1) history.back();
      else location.assign('/results?search_query=study');
    });
    const close = button('Close study YouTube', true, () => {
      if (window.LockinStudy?.close) window.LockinStudy.close();
      else history.back();
    });

    actions.append(close, back);
    card.append(eyebrow, title, body, actions);
    box.append(card);
    document.body.append(box);
  }

  function clearGate() {
    document.getElementById(GATE)?.remove();
  }

  /* Search and channel pages draw a Shorts shelf as a generic grid of
     `ytm-shorts-lockup-view-model` items. The player redirect catches a tap,
     but a thumbnail that loads is an invitation, so the shelf goes too. Climb
     to the shelf so the header and the empty row leave together; fall back to
     the lockup if YouTube changes the wrapper. */
  function hideShortsShelves() {
    const shelves = [
      'GRID-SHELF-VIEW-MODEL', 'YTM-SHELF-RENDERER',
      'YTM-REEL-SHELF-RENDERER', 'YTM-SHORTS-SHELF-RENDERER',
    ];
    for (const lockup of document.querySelectorAll('ytm-shorts-lockup-view-model')) {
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
     a channel tab. Hide the smallest known holder, never the page. */
  function hideShortsLinks() {
    const holders = [
      'ytm-chip-cloud-chip-renderer', 'ytm-pivot-bar-item-renderer',
      'ytm-shorts-lockup-view-model', 'ytm-video-with-context-renderer',
      'ytm-compact-video-renderer', 'ytm-rich-item-renderer',
    ].join(',');
    for (const link of document.querySelectorAll('a[href*="/shorts"]')) {
      const holder = link.closest(holders);
      if (!holder || holder.getAttribute(HIDDEN) === '1') continue;
      holder.setAttribute(HIDDEN, '1');
      holder.style.display = 'none';
    }
  }

  /* Mobile YouTube keeps a Shorts tab in the bottom bar even while every
     Shorts shelf is hidden. Leaving it there invites a tap that can only be
     refused, so the entry goes too. */
  function hideShortsEntry() {
    for (const item of document.querySelectorAll('ytm-pivot-bar-item-renderer')) {
      /* Two layouts ship: an anchor to /shorts, and a tab div with a class.
         Hide the whole bar item either way so the two remaining tabs fill it. */
      if (!item.querySelector('a[href^="/shorts"], .pivot-shorts')) continue;
      item.style.display = 'none';
      item.setAttribute(HIDDEN, '1');
    }
  }

  /* The feed is hidden on purpose; an empty page would read as broken. One
     line says what the surface is for. Search stays one tap away. */
  function clearHint() {
    document.getElementById(HINT)?.remove();
  }

  function showHint() {
    if (document.getElementById(HINT) || !document.body) return;
    const box = document.createElement('div');
    box.id = HINT;
    box.style.cssText = [
      'position:fixed', 'left:0', 'right:0', 'top:72px',
      'padding:28px 24px', 'text-align:center', 'pointer-events:none',
      'color:#f2f2ee',
      'font:400 15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif',
    ].join(';');
    const eyebrow = document.createElement('p');
    eyebrow.textContent = 'The feed is off';
    eyebrow.style.cssText = 'margin:0 0 6px;font:600 11px/1 ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#8b8f98;';
    const line = document.createElement('p');
    line.textContent = 'Search a lecture, or open a channel from your list.';
    line.style.cssText = 'margin:0 auto;max-width:30ch;color:#a9adb6;';
    box.append(eyebrow, line);
    document.body.append(box);
  }

  function apply() {
    ensureStyle();
    document.documentElement.setAttribute(ATTR, 'on');
    hideShortsEntry();
    hideShortsShelves();
    hideShortsLinks();
    const path = currentPath();
    if (path === '/' || path === '') showHint();
    else clearHint();

    if (/^\/shorts(?:\/|$)/.test(path)) {
      location.replace('/');
      return;
    }

    if (/^\/watch(?:\/|$)/.test(path) || /^\/live(?:\/|$)/.test(path)) {
      const key = channelKey(ownerHref());
      const cat = category();
      if (!key && !cat) { clearGate(); return; }
      if (durationSec() && durationSec() < floorMin * 60) {
        gate('short', key);
        return;
      }
      if (allowed(key) || labelledStudy(cat)) { clearGate(); return; }
      gate(key ? 'channel' : 'category', key);
      return;
    }

    if (/^\/(?:@|channel\/|c\/|user\/)/.test(path)) {
      const key = channelKey(ownerHref()) || channelKey(path);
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

  function update(next, floor) {
    channels = Array.isArray(next) ? next.slice() : [];
    floorMin = Math.max(1, Number(floor) || 4);
    schedule();
  }

  window.__lockinStudy = { update, apply };

  document.addEventListener('yt-navigate-finish', schedule, true);
  document.addEventListener('loadedmetadata', schedule, true);
  document.addEventListener('popstate', schedule, true);
  observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  apply();
})();
