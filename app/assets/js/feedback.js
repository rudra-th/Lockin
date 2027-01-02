/* Lockin — the live feed and the request inbox, data side.

   Two small pieces of cloud live here, both behind the account the device is
   already signed in to:

   - feed.json: a public file the owner edits on GitHub. Nothing private in it:
     questions, polls and notices with an optional shelf life.
   - requests / votes: Firestore documents tied to the signed-in uid. The rules
     let an account write only its own rows; the owner (config/owner) reads the
     room.

   Nothing here throws at the caller for a network hiccup: the feed returns
   null and the caller simply shows nothing. Only sending a request is allowed
   to surface an error, because the person is waiting on an answer. */

import { loadFirebase } from './firebase.js';
import { accountState } from './account.js';
import { isNative, fetchText } from './native.js';
import { Store } from './store.js';
import { RUNNING } from './build.js';
import {
  normalizeFeed, feedFor, cleanName, MAX_ANSWER,
} from '../../shared/core/feed.js';
import {
  buildRequest, requestPlatform, requestTime, sortRequests,
} from '../../shared/core/requests.js';

/** Edit this file on GitHub; the app reads it straight from main. */
export const FEED_URL = 'https://raw.githubusercontent.com/rudra-th/Lockin/main/feed.json';

/** The Cloudflare Worker that pings Telegram. Empty = Telegram off. */
export const NOTIFY_URL = 'https://lockin-bridge.studyworkworld7.workers.dev';

const FEED_CACHE_KEY = 'lockin.feed.cache.v1';
const LOCAL_KEY = 'lockin.feed.v1';

let memoryFeed = null;
const ownerCache = new Map();

/* ---------- tiny local store ---------- */

function localAll() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (_) {
    return {};
  }
}

function localSave(all) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(all)); } catch (_) { /* private mode */ }
}

function identity() {
  const uid = accountState()?.user?.uid || Store.state?.settings?.ownerUid || '';
  return uid || 'guest';
}

function myState() {
  const all = localAll();
  const key = identity();
  const cur = all[key];
  const state = cur && typeof cur === 'object' ? cur : {};
  state.seen = state.seen && typeof state.seen === 'object' ? state.seen : {};
  state.answers = state.answers && typeof state.answers === 'object' ? state.answers : {};
  state.votes = state.votes && typeof state.votes === 'object' ? state.votes : {};
  all[key] = state;
  return { all, state };
}

/** Has this account already been shown the item? */
export function isSeen(itemId) {
  return Boolean(myState().state.seen[itemId]);
}

/** Remember that the item was put on screen, so it does not ask twice. */
export function markSeen(itemId) {
  if (!itemId) return;
  const { all, state } = myState();
  if (state.seen[itemId]) return;
  state.seen[itemId] = Date.now();
  localSave(all);
}

/** The request a feed question became, so we can point back at it. */
export function answerOf(itemId) {
  return String(myState().state.answers[itemId] || '');
}

export function markAnswered(itemId, requestId) {
  if (!itemId || !requestId) return;
  const { all, state } = myState();
  state.answers[itemId] = requestId;
  state.seen[itemId] = state.seen[itemId] || Date.now();
  localSave(all);
}

/** Last vote this device knows about for a poll (index, or null). */
export function localVote(pollId) {
  const v = myState().state.votes[pollId];
  return Number.isInteger(v) ? v : null;
}

export function rememberVote(pollId, option) {
  const { all, state } = myState();
  state.votes[pollId] = option;
  localSave(all);
}

/* ---------- the feed file ---------- */

function readCachedFeed() {
  try {
    const raw = JSON.parse(localStorage.getItem(FEED_CACHE_KEY) || 'null');
    const feed = normalizeFeed(raw?.feed);
    return feed && raw?.at ? { feed, at: raw.at } : null;
  } catch (_) {
    return null;
  }
}

async function feedText() {
  if (isNative) return fetchText(FEED_URL);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${FEED_URL}?t=${Date.now()}`, {
      cache: 'no-store', credentials: 'omit', signal: controller.signal,
    });
    return res.ok ? await res.text() : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The feed as the app can use it right now, or null. A good read is kept in
 * localStorage so a plane ride still shows the last question instead of an
 * empty card. `force` skips the in-memory copy (used when the Updates card is
 * tapped).
 */
export async function loadFeed({ force = false } = {}) {
  if (memoryFeed && !force) return memoryFeed;
  try {
    const text = await feedText();
    if (text) {
      const feed = normalizeFeed(JSON.parse(text));
      if (feed) {
        memoryFeed = feed;
        try {
          localStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ at: Date.now(), feed }));
        } catch (_) { /* quota or private mode */ }
        return feed;
      }
    }
  } catch (_) { /* offline or bad JSON — fall through */ }
  const cached = readCachedFeed();
  if (cached) {
    memoryFeed = cached.feed;
    return memoryFeed;
  }
  return null;
}

/** Items that apply to this build and this moment. */
export function currentItems(feed) {
  return feedFor(feed, { running: RUNNING, now: Date.now() });
}

/** The first current item this account has not met yet. */
export async function nextUnseenItem() {
  const feed = await loadFeed();
  if (!feed) return null;
  return currentItems(feed).find((item) => !isSeen(item.id)) || null;
}

/** A current item for the Updates card, seen or not, newest first. */
export async function currentItem() {
  const feed = await loadFeed();
  if (!feed) return null;
  const items = currentItems(feed);
  if (!items.length) return null;
  return items.find((item) => !isSeen(item.id)) || items[0];
}

/* ---------- who is looking ---------- */

/** True when the signed-in account is the one named in config/owner. */
export async function isOwner() {
  const uid = accountState()?.user?.uid || '';
  if (!uid) return false;
  if (ownerCache.has(uid)) return ownerCache.get(uid);
  let owner;
  try {
    const { db, F } = await loadFirebase();
    const snap = await F.getDoc(F.doc(db, 'config', 'owner'));
    owner = Boolean(snap.exists() && snap.data()?.uid === uid);
  } catch (_) {
    owner = false; // permission-denied simply means "not the owner"
  }
  ownerCache.set(uid, owner);
  return owner;
}

/* ---------- requests ---------- */

/**
 * Send a request for the signed-in account. Throws an Error with a message
 * that can be shown as-is; resolves `{ id }` once Firestore has the row.
 * The Telegram ping is fired after the save and never blocks or fails it.
 */
export async function submitRequest({
  text = '', shareName = true, name = '', source = 'app', itemId = '',
} = {}) {
  const st = accountState();
  const user = st?.user;
  if (!user?.uid) {
    const err = new Error('Sign in with Google so we can reply to your request.');
    err.code = 'signed-out';
    throw err;
  }
  const clean = cleanName(name);
  const built = buildRequest({
    uid: user.uid,
    shareName: Boolean(shareName),
    name: shareName ? (clean || user.name || '') : '',
    email: user.email || Store.state?.profile?.email || '',
    text: String(text || '').slice(0, MAX_ANSWER),
    version: RUNNING,
    platform: requestPlatform({ native: isNative, ua: typeof navigator !== 'undefined' ? navigator.userAgent : '' }),
    source,
    itemId,
  });
  if (!built) {
    const err = new Error('Write a little more — at least a couple of words.');
    err.code = 'invalid';
    throw err;
  }
  const { db, F } = await loadFirebase();
  const ref = await F.addDoc(F.collection(db, 'requests'), {
    ...built,
    createdAt: F.serverTimestamp(),
  });
  notifyTelegram(ref.id);
  return { id: ref.id, request: built };
}

/** Ping the Cloudflare bridge so the owner hears about it on Telegram. Best effort. */
export async function notifyTelegram(requestId) {
  if (!NOTIFY_URL || !requestId) return false;
  try {
    const { auth } = await loadFirebase();
    const current = auth.currentUser;
    if (!current) return false;
    const token = await current.getIdToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${NOTIFY_URL.replace(/\/$/, '')}/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requestId }),
        signal: controller.signal,
      });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (_) {
    return false;
  }
}

function requestDoc(d) {
  const data = d.data() || {};
  return { id: d.id, ...data, createdAt: requestTime(data) };
}

/**
 * This account's own requests, newest first, live. Returns the unsubscribe.
 * No orderBy on purpose: the security rule already narrows the query to the
 * account, so it needs no composite index.
 */
export async function watchMyRequests(uid, onChange, onError) {
  if (!uid) return () => {};
  try {
    const { db, F } = await loadFirebase();
    const q = F.query(F.collection(db, 'requests'), F.where('uid', '==', uid));
    return F.onSnapshot(q, (snap) => {
      onChange(sortRequests(snap.docs.map(requestDoc)));
    }, (err) => { if (onError) onError(err); });
  } catch (err) {
    if (onError) onError(err);
    return () => {};
  }
}

/** Every request in the room. Only the owner's rules let this through. */
export async function fetchAllRequests() {
  const { db, F } = await loadFirebase();
  const snap = await F.getDocs(F.collection(db, 'requests'));
  return sortRequests(snap.docs.map(requestDoc));
}

/* ---------- polls ---------- */

/** One vote per account, changeable. The doc id is the uid. */
export async function castVote(pollId, uid, option) {
  if (!pollId || !uid || !Number.isInteger(option)) return;
  const { db, F } = await loadFirebase();
  await F.setDoc(F.doc(db, 'polls', pollId, 'votes', uid), {
    option,
    at: F.serverTimestamp(),
  });
  rememberVote(pollId, option);
}

/** This account's saved vote for a poll, or null. */
export async function fetchMyVote(pollId, uid) {
  if (!pollId || !uid) return null;
  try {
    const { db, F } = await loadFirebase();
    const snap = await F.getDoc(F.doc(db, 'polls', pollId, 'votes', uid));
    const v = snap.exists() ? snap.data()?.option : null;
    return Number.isInteger(v) ? v : null;
  } catch (_) {
    const local = localVote(pollId);
    return local;
  }
}

/** Vote counts for a poll: `{ counts: number[], total: number }`. */
export async function fetchPollResults(pollId, optionCount) {
  const count = Math.max(0, Math.min(6, Math.trunc(Number(optionCount) || 0)));
  const empty = { counts: new Array(count).fill(0), total: 0 };
  if (!pollId || !count) return empty;
  try {
    const { db, F } = await loadFirebase();
    const snap = await F.getDocs(F.collection(db, 'polls', pollId, 'votes'));
    const counts = new Array(count).fill(0);
    let total = 0;
    snap.forEach((d) => {
      const pick = d.data()?.option;
      if (Number.isInteger(pick) && pick >= 0 && pick < count) {
        counts[pick] += 1;
        total += 1;
      }
    });
    return { counts, total };
  } catch (_) {
    return empty;
  }
}
