/* Lockin — the shape of a feedback request, kept free of the browser.

   A request is the user's own words plus who they are. The shared name is
   optional (an empty string means Anonymous); the account stays attached
   either way so a reply can always find its way back. */

import { cleanAnswer, cleanName, MAX_ANSWER, MAX_NAME } from './feed.js';

export const MAX_EMAIL = 120;
export const MAX_VERSION = 20;
export const MAX_PLATFORM = 20;
export const MAX_ITEM_ID = 41;
export const REQUEST_SOURCES = ['app', 'feed'];

/** The document written to requests/{id}, without createdAt. Null if invalid. */
export function buildRequest(input = {}) {
  const uid = String(input.uid || '').trim().slice(0, 128);
  const text = cleanAnswer(input.text, MAX_ANSWER);
  if (!uid || text.length < 2) return null;

  const shared = input.shareName !== false;
  const name = shared ? cleanName(input.name, MAX_NAME) : '';
  const email = String(input.email || '').trim().slice(0, MAX_EMAIL);
  const version = String(input.version || '').trim().slice(0, MAX_VERSION);
  const platform = String(input.platform || '').trim().slice(0, MAX_PLATFORM);
  const source = REQUEST_SOURCES.includes(input.source) ? input.source : 'app';
  const itemId = String(input.itemId || '').trim().slice(0, MAX_ITEM_ID);

  return { uid, name, email, text, version, platform, source, itemId };
}

/** Where the app is running, from what the shell can tell us. */
export function requestPlatform({ native = false, ua = '' } = {}) {
  const agent = String(ua || '');
  if (/LockinDesktop/i.test(agent)) return 'desktop';
  if (native) return 'android';
  if (/Android/i.test(agent)) return 'android';
  return 'web';
}

/** Milliseconds of a request's createdAt, whatever shape it arrived in. */
export function requestTime(request) {
  const at = request?.createdAt;
  if (!at) return 0;
  if (typeof at === 'number') return at;
  if (typeof at.toMillis === 'function') return at.toMillis();
  if (typeof at.seconds === 'number') return at.seconds * 1000;
  return 0;
}

/** Newest first. Does not mutate the input. */
export function sortRequests(list) {
  return [...(Array.isArray(list) ? list : [])]
    .sort((a, b) => requestTime(b) - requestTime(a));
}
