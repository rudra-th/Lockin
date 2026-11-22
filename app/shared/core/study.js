/* Lockin shared core — study-only YouTube.
 *
 * The rule is a list, not a classifier. A watch page is study when its channel
 * is on the list, the URL is a watch page, and the video is at least the floor
 * long. A Short is never study, even from a channel on the list.
 *
 * The content script reads exactly three things: the path, the href of a
 * channel link, and the player's duration number. It never reads a title, a
 * description, a comment, search text or an input. Every unknown fails open:
 * a page whose channel cannot be read is left alone rather than blanked.
 *
 * Pure: no chrome, no DOM. The worker owns the list; the script owns the DOM.
 */

export const STUDY_REVIEWED_AT = '2026-11-22';
export const STUDY_CHANNEL_LIMIT = 200;
export const STUDY_FLOOR_MIN = 4;
export const STUDY_FLOOR_MAX = 30;

/* Handles are the stable, human-readable form YouTube puts in a channel link.
   The list is shipped in the package on purpose: a downloaded list is remote
   code by another name. */
export const STUDY_CHANNELS = Object.freeze([
  '@khanacademy',
  '@mitocw',
  '@crashcourse',
  '@3blue1brown',
  '@teded',
  '@ted',
  '@freecodecamp',
  '@cs50',
  '@veritasium',
  '@kurzgesagt',
  '@professorleonard',
  '@theorganicchemistrytutor',
  '@organicchemistrytutor',
  '@patrickjmt',
  '@numberphile',
  '@computerphile',
  '@statquest',
  '@thecodingtrain',
  '@fireship',
  '@networkchuck',
  '@joshstarmer',
  '@mathologer',
  '@welchlabs',
  '@smartereveryday',
  '@minutephysics',
  '@pbsinfiniteseries',
  '@openstax',
]);

export const STUDY_DEFAULTS = Object.freeze({
  youtube: false,
  floorMin: STUDY_FLOOR_MIN,
  channels: STUDY_CHANNELS,
});

/** A channel link or a typed handle → one stable key, or '' when it is not a
 *  channel at all. `/watch`, `/shorts`, `/results` and friends return ''. */
export function channelKey(raw) {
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

/** Dedupe, normalise, cap. A bad entry is dropped, not thrown. */
export function normalizeChannels(raw, limit = STUDY_CHANNEL_LIMIT) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const key = channelKey(entry);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= limit) break;
  }
  return out;
}

/** The state shape the worker stores and the script reads. */
export function normalizeStudy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const floor = Number(src.floorMin);
  const channels = normalizeChannels(
    Array.isArray(src.channels) && src.channels.length ? src.channels : STUDY_CHANNELS,
  );
  return {
    youtube: src.youtube === true,
    floorMin: Number.isFinite(floor)
      ? Math.max(STUDY_FLOOR_MIN, Math.min(STUDY_FLOOR_MAX, Math.round(floor)))
      : STUDY_FLOOR_MIN,
    channels,
  };
}

export function isStudyChannel(key, channels) {
  if (!key) return false;
  return (Array.isArray(channels) ? channels : []).includes(String(key).toLowerCase());
}

/** Add one channel, newest last, never past the cap. */
export function addStudyChannel(channels, raw) {
  const key = channelKey(raw);
  const list = normalizeChannels(channels);
  if (!key || list.includes(key)) return list;
  return [...list, key].slice(-STUDY_CHANNEL_LIMIT);
}

export function removeStudyChannel(channels, raw) {
  const key = channelKey(raw);
  return normalizeChannels(channels).filter((entry) => entry !== key);
}

/**
 * What to do with a YouTube page.
 *
 *   block  → leave now (a Short)
 *   gate   → cover the player; the channel is not study
 *   filter → keep the page, hide rows that are not study
 *   browse → a feed or channel page; hide the shelves
 *   allow  → leave the page alone
 *
 * `durationSec` is 0 when unknown, and unknown always allows.
 */
export function studyVerdict({ pathname = '/', channel = '', channels = [], durationSec = 0, floorMin = STUDY_FLOOR_MIN } = {}) {
  const path = String(pathname || '/');
  if (/^\/shorts(?:\/|$)/.test(path) || /^\/clip(?:\/|$)/.test(path)) {
    return { action: 'block', reason: 'shorts' };
  }
  const floor = Math.max(STUDY_FLOOR_MIN, Math.min(STUDY_FLOOR_MAX, Number(floorMin) || STUDY_FLOOR_MIN)) * 60;
  const allowed = isStudyChannel(channel, channels);

  if (/^\/watch(?:\/|$)/.test(path) || /^\/live(?:\/|$)/.test(path)) {
    if (!channel) return { action: 'allow', reason: 'unknown-channel' };
    if (!allowed) return { action: 'gate', reason: 'channel' };
    if (Number(durationSec) > 0 && Number(durationSec) < floor) {
      return { action: 'gate', reason: 'short' };
    }
    return { action: 'allow', reason: 'study' };
  }

  if (/^\/results(?:\/|$)/.test(path)) return { action: 'filter', reason: 'search' };
  if (path === '/' || /^\/feed(?:\/|$)/.test(path)) return { action: 'browse', reason: 'home' };
  if (/^\/(?:@|channel\/|c\/|user\/)/.test(path)) {
    return channel && !allowed
      ? { action: 'gate', reason: 'channel-page' }
      : { action: 'browse', reason: 'channel' };
  }
  return { action: 'allow', reason: 'other' };
}

/* The CSS the content script turns on with one attribute. Every rule hides a
   named shelf, never `html`, `body` or the player root. */
export const STUDY_SELECTORS = Object.freeze([
  'ytd-reel-shelf-renderer',
  'ytd-rich-shelf-renderer[is-shorts]',
  'ytd-reel-item-renderer',
  'ytm-reel-shelf-renderer',
  'ytd-guide-entry-renderer a[title="Shorts"]',
  'ytd-mini-guide-entry-renderer a[title="Shorts"]',
  'ytd-browse[page-subtype="home"] #contents',
  'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer',
  '#secondary #related',
  'ytd-watch-next-secondary-results-renderer',
  '#comments',
  'ytd-comments',
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"]',
  'ytd-endscreen-element-renderer',
  '.ytp-endscreen-content',
  '.ytp-ce-element',
  'ytd-search ytd-reel-shelf-renderer',
]);

export function studyCss(selectors = STUDY_SELECTORS) {
  return `${(Array.isArray(selectors) ? selectors : [])
    .map((selector) => `html[data-lockin-study="on"] ${selector}`)
    .join(',\n')} {\n  display: none !important;\n}\n`;
}

/** A human line for the panel and options. */
export function studySummary(study) {
  const clean = normalizeStudy(study);
  if (!clean.youtube) return 'off';
  return `${clean.channels.length} channel${clean.channels.length === 1 ? '' : 's'} · ${clean.floorMin} min floor`;
}
