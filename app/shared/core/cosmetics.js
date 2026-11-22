/* Lockin shared core — the quiet registry.
 *
 * "Remove the feed, keep the tool." Each family lists the pages it touches,
 * the CSS selectors that hide the slot machine, and — in plain words — what
 * it removes and what it leaves alone. The extension compiles one content
 * script per entry and registers only the families the user turned on.
 *
 * Rules for a selector, enforced by the self-check:
 *   - it hides a feed, a shelf, a recommendation rail, or a nav link to one;
 *   - it never hides a page root (`html`, `body`, `#root`, `main`, `*`);
 *   - it never needs page text, page content or a script to work;
 *   - if the site changes its markup, the selector matches nothing and the
 *     page is simply whole again. Fail open, never blank.
 *
 * `reviewedAt` is the day the selectors were last read against the site, not
 * a claim that they cannot go stale. Options shows it next to a report link.
 */

export const COSMETIC_VERSION = 1;

const REVIEWED = '2026-11-22';

export const QUIET_FAMILIES = Object.freeze([
  {
    id: 'youtube',
    name: 'YouTube',
    host: 'youtube.com',
    removes: ['the home feed', 'Shorts shelves', 'end-screen cards', 'the recommendations rail'],
    keeps: ['search', 'subscriptions', 'one video'],
    entries: [
      {
        id: 'youtube-home',
        label: 'Home feed',
        matches: ['https://www.youtube.com/'],
        selectors: ['ytd-browse[page-subtype="home"] ytd-rich-grid-renderer'],
      },
      {
        id: 'youtube-shorts',
        label: 'Shorts shelves',
        matches: ['https://www.youtube.com/*'],
        selectors: ['ytd-reel-shelf-renderer', 'ytd-rich-shelf-renderer[is-shorts]'],
      },
      {
        id: 'youtube-watch',
        label: 'Watch-page rail and end screen',
        matches: ['https://www.youtube.com/watch*'],
        selectors: [
          'ytd-watch-next-secondary-results-renderer',
          '#secondary #related',
          '.ytp-endscreen-content',
          '.ytp-ce-element',
        ],
      },
    ],
  },
  {
    id: 'instagram',
    name: 'Instagram',
    host: 'instagram.com',
    removes: ['the home feed', 'the Reels and Explore links'],
    keeps: ['DMs', 'search', 'profiles'],
    entries: [
      {
        id: 'instagram-home',
        label: 'Home feed',
        matches: ['https://www.instagram.com/'],
        selectors: ['main[role="main"] article'],
      },
      {
        id: 'instagram-nav',
        label: 'Explore and Reels links',
        matches: ['https://www.instagram.com/*'],
        selectors: ['a[href="/explore/"]', 'a[href^="/reels/"]'],
      },
    ],
  },
  {
    id: 'x',
    name: 'X',
    host: 'x.com',
    removes: ['Explore', 'trends', 'who to follow'],
    keeps: ['your timeline', 'search', 'profiles'],
    entries: [
      {
        id: 'x-explore',
        label: 'Explore, trends and suggestions',
        matches: ['https://x.com/*', 'https://twitter.com/*'],
        selectors: [
          'a[href="/explore/"]',
          'a[href="/explore"]',
          '[aria-label="Timeline: Trending now"]',
          'aside[aria-label="Who to follow"]',
        ],
      },
    ],
  },
  {
    id: 'reddit',
    name: 'Reddit',
    host: 'reddit.com',
    removes: ['the home, r/all and r/popular feeds'],
    keeps: ['a specific subreddit', 'search'],
    entries: [
      {
        id: 'reddit-feeds',
        label: 'Aggregate feeds',
        matches: [
          'https://www.reddit.com/',
          'https://www.reddit.com/r/all/*',
          'https://www.reddit.com/r/popular/*',
        ],
        selectors: ['shreddit-feed'],
      },
    ],
  },
  {
    id: 'facebook',
    name: 'Facebook',
    host: 'facebook.com',
    removes: ['the home feed', 'stories', 'the Reels and Watch links'],
    keeps: ['messages', 'groups', 'events'],
    entries: [
      {
        id: 'facebook-home',
        label: 'Home feed and stories',
        matches: ['https://www.facebook.com/'],
        selectors: ['div[role="feed"]', '[aria-label="Stories"]'],
      },
      {
        id: 'facebook-nav',
        label: 'Reels and Watch links',
        matches: ['https://www.facebook.com/*'],
        selectors: ['a[href*="/reel/"]', 'a[href*="/reels/"]', 'a[href*="/watch/"]'],
      },
    ],
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    host: 'tiktok.com',
    removes: ['the For You feed', 'the For You link'],
    keeps: ['search', 'a profile'],
    entries: [
      {
        id: 'tiktok-foryou',
        label: 'For You',
        matches: ['https://www.tiktok.com/', 'https://www.tiktok.com/foryou*'],
        selectors: [
          '[data-e2e="recommend-list-container"]',
          '[data-e2e="recommend-list-item-container"]',
          'a[data-e2e="nav-foryou"]',
        ],
      },
    ],
  },
]);

export function quietDefaults() {
  return Object.fromEntries(QUIET_FAMILIES.map((family) => [family.id, false]));
}

export function normalizeQuiet(raw) {
  const out = quietDefaults();
  if (!raw || typeof raw !== 'object') return out;
  for (const family of QUIET_FAMILIES) out[family.id] = raw[family.id] === true;
  return out;
}

export function quietFamily(id) {
  return QUIET_FAMILIES.find((family) => family.id === String(id || '')) || null;
}

export function quietEntries(familyId) {
  return quietFamily(familyId)?.entries || [];
}

export function quietEnabledFamilies(quiet) {
  const clean = normalizeQuiet(quiet);
  return QUIET_FAMILIES.filter((family) => clean[family.id]);
}

/** The content scripts a worker registers for this quiet state. */
export function quietScripts(quiet) {
  const scripts = [];
  for (const family of quietEnabledFamilies(quiet)) {
    for (const entry of family.entries) {
      scripts.push({
        id: `quiet-${entry.id}`,
        matches: [...entry.matches],
        css: [`cosmetics/${entry.id}.css`],
        runAt: 'document_start',
      });
    }
  }
  return scripts;
}

export function quietReviewedAt() {
  return REVIEWED;
}

/* A selector may hide a shelf; it may not hide the document. */
const FORBIDDEN = new Set([
  '*', 'html', 'body', ':root', '#root', '#app', '#content', '#page', '#main',
  'main', 'ytd-app', 'ytd-page-manager', '#page-manager', 'shreddit-app',
]);

export function safeSelector(selector) {
  const value = String(selector || '').trim();
  if (!value || value.length > 240) return false;
  if (/[{}<>]/.test(value) || value.includes(':contains')) return false;
  if (FORBIDDEN.has(value.toLowerCase())) return false;
  return true;
}

/** One CSS file per entry, generated from the registry, never hand-edited. */
export function quietCss(entry) {
  if (!entry || !Array.isArray(entry.selectors) || !entry.selectors.length) return '';
  const bad = entry.selectors.filter((selector) => !safeSelector(selector));
  if (bad.length) throw new Error(`${entry.id}: unsafe selector ${bad.join(', ')}`);
  const rules = entry.selectors.map((selector) => `${selector} {\n  display: none !important;\n}`).join('\n\n');
  return `/* Lockin quiet — ${entry.label}. Generated by tools/gen-cosmetics.mjs.\n   Reviewed ${REVIEWED}. Fail open: an unmatched selector hides nothing. */\n\n${rules}\n`;
}

/** Every generated file, keyed by its path under extension/. */
export function quietFiles() {
  const files = {};
  for (const family of QUIET_FAMILIES) {
    for (const entry of family.entries) files[`cosmetics/${entry.id}.css`] = quietCss(entry);
  }
  return files;
}
