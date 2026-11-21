/* Lockin core — release comparison and the update manifest. Pure functions,
   shared by the update check, Settings and the tests. No DOM, no storage.

   The app asks lockin.surge.sh/downloads/site.json what the newest build is.
   That payload is generated at pack time, so it can never disagree with the
   APK next to it. Everything here only *decides*; the caller does the talking. */

const SEMVER = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** "1.22.0" → [1, 22, 0]; null when the string is not a plain release. */
export function parseVersion(value) {
  const match = SEMVER.exec(String(value || '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** -1, 0 or 1 — or null when either side is not a version. */
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

/** True only when `remote` is a strictly newer release than `running`. */
export function isNewer(remote, running) {
  return compareVersions(remote, running) === 1;
}

/**
 * One release note as plain text. The changelog is written in Markdown for
 * GitHub; the sheet should not show asterisks and backticks.
 */
export function plainNote(text) {
  return String(text || '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[*_]{1,2}([^*_]+)[*_]{1,2}/g, '$1')
    .replace(/^[-•]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Clean a list of notes, dropping empties. */
export function normalizeNotes(raw, max = 10) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const line of raw) {
    const note = plainNote(line);
    if (note) out.push(note);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The manifest the UI can trust, or null when the payload is not usable. A
 * response that is missing a version is a failed check, never "up to date".
 */
export function normalizeManifest(raw, { maxNotes = 10 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const version = String(raw.version || '').trim();
  if (!parseVersion(version)) return null;

  return {
    version,
    title: plainNote(raw.title),
    notes: normalizeNotes(raw.notes, maxNotes),
    apk: typeof raw.apk === 'string' ? raw.apk : '',
    zip: typeof raw.zip === 'string' ? raw.zip : '',
    apkBytes: Number(raw.apkBytes) > 0 ? Number(raw.apkBytes) : 0,
    /* Lowercase SHA-256, or empty. The native updater requires it; an older
       manifest without one falls back to the browser download. */
    apkSha256: normalizeSha256(raw.apkSha256),
    builtAt: typeof raw.builtAt === 'string' ? raw.builtAt : '',
  };
}

/** A 64-character hex digest in lowercase, or '' for anything else. */
export function normalizeSha256(value) {
  const hex = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hex) ? hex : '';
}

/** 2643932 → "2.52 MB". */
export function fileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
