/* Lockin core — the live feed: questions, polls and notices the owner can
   publish without shipping a build. Pure functions, shared by the runtime
   feed reader, the update sheet and the tests. No DOM, no network, no storage.

   feed.json lives at the repo root and is served from GitHub raw, so editing
   it from a phone is enough. Nothing private ever goes in it: no uids, no
   emails, no per-account state. Items are validated strictly; one malformed
   entry is dropped without taking the rest of the feed down. */

import { parseVersion, compareVersions, plainNote } from './update.js';

export const FEED_VERSION = 1;
export const MAX_FEED_ITEMS = 12;
export const MAX_OPTIONS = 6;
export const MAX_ANSWER = 600;
export const MAX_NAME = 40;

const ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;

/** In-app destinations a notice may send someone to. */
export const FEED_ROUTES = {
  feedback: '/settings?section=feedback',
  settings: '/settings',
  plan: '/schedule',
  progress: '/progress',
  focus: '/focus',
};

const ACTIONS = new Set(Object.keys(FEED_ROUTES).map((route) => `open:${route}`));

function cleanLine(value, max) {
  return plainNote(value).slice(0, max).trim();
}

function cleanBody(value, max = 400) {
  return plainNote(value).slice(0, max).trim();
}

function timestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function versionBound(value) {
  const text = String(value || '').trim();
  return parseVersion(text) ? text : '';
}

/**
 * A CTA action is either `open:<route>` from the whitelist or an https URL.
 * Returns the cleaned action string, or '' when it is not allowed.
 */
export function cleanAction(action) {
  const text = String(action || '').trim();
  if (ACTIONS.has(text)) return text;
  if (!/^https:\/\//i.test(text) || text.length > 300) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'https:' ? text : '';
  } catch (_) {
    return '';
  }
}

/** What a cleaned action points at, or null. */
export function parseAction(action) {
  const clean = cleanAction(action);
  if (!clean) return null;
  if (clean.startsWith('open:')) {
    const route = clean.slice(5);
    const href = FEED_ROUTES[route];
    return href ? { kind: 'route', route, href } : null;
  }
  return { kind: 'url', href: clean };
}

function normalizeCta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const label = cleanLine(raw.label, 24);
  const action = cleanAction(raw.action);
  return label && action ? { label, action } : null;
}

function normalizeOptions(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    const option = cleanLine(entry, 60);
    const key = option.toLowerCase();
    if (!option || seen.has(key)) continue;
    seen.add(key);
    out.push(option);
    if (out.length >= MAX_OPTIONS) break;
  }
  return out;
}

/** One item the UI can trust, or null when it is not usable. */
export function normalizeFeedItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = String(raw.id || '').trim();
  if (!ID.test(id)) return null;
  const type = String(raw.type || '').trim();
  if (type !== 'question' && type !== 'poll' && type !== 'notice') return null;
  const title = cleanLine(raw.title, 80);
  if (!title) return null;

  const options = type === 'poll' ? normalizeOptions(raw.options) : [];
  if (type === 'poll' && options.length < 2) return null;

  return {
    id,
    type,
    title,
    body: cleanBody(raw.body),
    options,
    cta: type === 'notice' ? normalizeCta(raw.cta) : null,
    minVersion: versionBound(raw.minVersion),
    maxVersion: versionBound(raw.maxVersion),
    startsAt: timestamp(raw.startsAt),
    endsAt: timestamp(raw.endsAt),
  };
}

/**
 * The feed the UI can trust, or null when the payload is not a feed at all.
 * Unknown versions still parse: unknown item types are simply skipped, so an
 * older build keeps working against a newer feed.
 */
export function normalizeFeed(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Array.isArray(raw.items)) return null;
  const items = [];
  const seen = new Set();
  for (const entry of raw.items) {
    const item = normalizeFeedItem(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
    if (items.length >= MAX_FEED_ITEMS) break;
  }
  return { version: FEED_VERSION, items };
}

function inVersionRange(item, running) {
  const hasMin = Boolean(item.minVersion);
  const hasMax = Boolean(item.maxVersion);
  if (!hasMin && !hasMax) return true;
  /* A build with no readable version never opts into a bounded item. */
  if (!running || !parseVersion(running)) return false;
  if (hasMin && (compareVersions(running, item.minVersion) ?? -1) < 0) return false;
  if (hasMax && (compareVersions(running, item.maxVersion) ?? 1) > 0) return false;
  return true;
}

/** The items this build should show right now, in feed order. */
export function feedFor(feed, { running = '', now = Date.now() } = {}) {
  if (!feed || !Array.isArray(feed.items)) return [];
  return feed.items.filter((item) => {
    if (!inVersionRange(item, running)) return false;
    if (item.startsAt && now < item.startsAt) return false;
    if (item.endsAt && now >= item.endsAt) return false;
    return true;
  });
}

/** A request body as it will be stored: trimmed, newlines kept, bounded. */
export function cleanAnswer(text, max = MAX_ANSWER) {
  const raw = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]+|[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return raw.slice(0, max).trim();
}

/** The name shown with a request: one line, bounded, '' means anonymous. */
export function cleanName(text, max = MAX_NAME) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** How many votes each option got. Picks outside the map are ignored. */
export function tallyVotes(optionCount, picks) {
  const count = Math.max(0, Math.min(MAX_OPTIONS, Math.trunc(Number(optionCount) || 0)));
  const out = new Array(count).fill(0);
  if (!Array.isArray(picks)) return out;
  for (const pick of picks) {
    if (Number.isInteger(pick) && pick >= 0 && pick < count) out[pick] += 1;
  }
  return out;
}

/** 3 of 8 → 38; no votes → 0. */
export function votePercent(part, total) {
  const n = Number(part) || 0;
  const all = Number(total) || 0;
  return all > 0 ? Math.round((n / all) * 100) : 0;
}
