/* Lockin — one matcher for every app picker.
 *
 * A label is not the only name an app has. The Google dialer is "Phone" on one
 * phone and "Google Phone" on another; the package is `com.google.android.dialer`
 * and the thing a person types is "phone", "dialer" or "call". This module
 * normalises the query (case, accents, punctuation), expands a small set of
 * everyday synonyms, matches every token against the label and the package, and
 * ranks exact and prefix hits above a match buried in the package name.
 *
 * Pure functions: the browser test page and the Node runner both use it. */

/* Everyday names, not a taxonomy. Each key lists the words a person may type
   for it; the common pairs are written both ways so either word finds the
   other. A hit through a synonym still has to match every query word. */
const ALIASES = Object.freeze({
  phone: ['dialer', 'call', 'telecom'],
  dialer: ['phone', 'call'],
  call: ['phone', 'dialer'],
  calls: ['phone', 'dialer'],
  sms: ['messages', 'messaging', 'text'],
  text: ['messages', 'sms'],
  messages: ['sms', 'messaging'],
  mail: ['gmail', 'email', 'inbox'],
  email: ['gmail', 'mail'],
  browser: ['chrome', 'firefox', 'edge', 'opera', 'brave', 'safari'],
  camera: ['photos', 'gallery'],
  gallery: ['photos', 'camera'],
  photos: ['gallery', 'camera'],
  music: ['spotify', 'ytmusic', 'audio', 'podcast'],
  video: ['youtube', 'netflix', 'prime', 'hotstar', 'player'],
  pay: ['payments', 'wallet', 'gpay', 'upi'],
  payments: ['pay', 'wallet', 'gpay', 'upi'],
  wallet: ['pay', 'payments'],
  bank: ['banking'],
  files: ['file', 'manager', 'storage'],
  clock: ['alarm', 'timer'],
  alarm: ['clock', 'timer'],
  notes: ['keep', 'notepad'],
  calendar: ['agenda', 'events'],
  launcher: ['home'],
  settings: ['preferences'],
  store: ['play', 'market'],
});

/** Lowercase, strip accents, turn punctuation into spaces. */
export function normalizeAppText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function words(text) {
  return normalizeAppText(text).split(' ').filter(Boolean);
}

function appHaystack(app) {
  return `${normalizeAppText(app.label)} ${normalizeAppText(app.package)}`;
}

function rank(app, query) {
  const label = normalizeAppText(app.label);
  const pkg = normalizeAppText(app.package);
  if (label === query) return 100;
  if (label.startsWith(query)) return 88;
  if (label.split(' ').some((word) => word.startsWith(query))) return 76;
  if (label.includes(query)) return 62;
  if (pkg.includes(query)) return 44;
  /* A hit through a synonym is real but should sit below a direct one. */
  return 24;
}

/**
 * Every query word must match the label or the package, directly or through a
 * synonym. Results are ranked, then alphabetical, and capped.
 */
export function searchApps(apps, query, limit = 60) {
  const list = Array.isArray(apps) ? apps : [];
  const q = normalizeAppText(query);
  if (!q) return list.slice(0, limit);

  const groups = words(q).map((word) => [word, ...(ALIASES[word] || [])]);
  const hits = [];
  for (const app of list) {
    const hay = appHaystack(app);
    if (!groups.every((group) => group.some((word) => hay.includes(word)))) continue;
    hits.push({ app, score: rank(app, q) });
  }
  hits.sort((a, b) => b.score - a.score
    || String(a.app.label || '').localeCompare(String(b.app.label || '')));
  return hits.slice(0, limit).map((hit) => hit.app);
}
