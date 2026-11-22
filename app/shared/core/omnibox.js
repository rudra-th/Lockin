/* Lockin shared core — the omnibox grammar.
 *
 * One line in the address bar, after the `lock` keyword:
 *
 *   lock yt 25        block youtube.com for 25 minutes
 *   lock off          end the manual block
 *   lock focus 45     start a 45 minute session (25 by default)
 *   lock reddit.com   block a host for the default 25 minutes
 *
 * Parsing is pure so the self-check can cover the awkward inputs — a bare
 * alias, a pasted URL, a zero, a word that is not a site. The worker only
 * carries out the answer. */

import { normalizeHost } from './limits.js';

export const OMNIBOX_DEFAULT_MIN = 25;
export const OMNIBOX_MAX_MIN = 240;

export const OMNIBOX_ALIASES = Object.freeze({
  yt: 'youtube.com',
  youtube: 'youtube.com',
  ig: 'instagram.com',
  insta: 'instagram.com',
  x: 'x.com',
  twitter: 'x.com',
  rd: 'reddit.com',
  reddit: 'reddit.com',
  fb: 'facebook.com',
  tt: 'tiktok.com',
  tiktok: 'tiktok.com',
});

function minutes(raw, fallback) {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(String(raw).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.max(1, Math.min(OMNIBOX_MAX_MIN, Math.round(value)));
}

function cleanHost(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return '';
  const alias = OMNIBOX_ALIASES[value.replace(/^www\./, '')] || '';
  if (alias) return alias;
  const host = normalizeHost(value.replace(/^https?:\/\//, '').split('/')[0]);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return '';
  if (!/\.[a-z]{2,}$/.test(host)) return '';
  return host;
}

/**
 * → `{ kind: 'block', host, min }`
 *  | `{ kind: 'end-block' }`
 *  | `{ kind: 'focus', min }`
 *  | `{ kind: 'hint' }` — empty input
 *  | `{ kind: 'error', message }`
 */
export function parseOmnibox(raw) {
  const words = String(raw || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { kind: 'hint' };

  if (words[0] === 'off' || words[0] === 'stop') return { kind: 'end-block' };

  if (words[0] === 'focus' || words[0] === 'start') {
    const min = minutes(words[1], OMNIBOX_DEFAULT_MIN);
    if (min === null) return { kind: 'error', message: 'Say a number of minutes, like focus 25.' };
    return { kind: 'focus', min };
  }

  const host = cleanHost(words[0]);
  if (!host) return { kind: 'error', message: 'Try a site like youtube.com, or off, or focus 25.' };
  const min = minutes(words[1], OMNIBOX_DEFAULT_MIN);
  if (min === null) return { kind: 'error', message: 'Say a number of minutes, like 25.' };
  return { kind: 'block', host, min };
}

/** The one line Chrome shows under the address bar. */
export function omniboxHint(parsed) {
  switch (parsed?.kind) {
    case 'block':
      return `Block ${parsed.host} for ${parsed.min} minutes`;
    case 'end-block':
      return 'End the manual block';
    case 'focus':
      return `Start a ${parsed.min} minute focus`;
    case 'error':
      return parsed.message;
    default:
      return 'type a site, off, or focus 25';
  }
}
