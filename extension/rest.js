/* Lockin extension — Firestore over REST.
 *
 * MV3 forbids remote code, so the Firebase SDK cannot be loaded. The REST API
 * is a plain HTTPS endpoint and needs no script: reads are public (the space
 * id is reachable only through the paired summary), and one write goes to
 * `inbox/{spaceId}/tokens/{sha256(extKey)}`, which the rules pin to the
 * owner's published hash.
 *
 * No auth header, no remote document, no eval. */

export const PROJECT = 'lockin-29758';
export const API_KEY = 'AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY';

const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/`;

function encodeSegment(segment) {
  return encodeURIComponent(String(segment));
}

function urlFor(segments, extra = '') {
  return `${BASE}${segments.map(encodeSegment).join('/')}?key=${API_KEY}${extra}`;
}

/* ---------- typed values ---------- */

export function fromValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('stringValue' in value) return String(value.stringValue);
  if ('timestampValue' in value) {
    const ms = Date.parse(String(value.timestampValue));
    return Number.isFinite(ms) ? ms : 0;
  }
  if ('mapValue' in value) return fromFields(value.mapValue?.fields);
  if ('arrayValue' in value) return (value.arrayValue?.values || []).map(fromValue);
  return null;
}

export function fromFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) out[key] = fromValue(value);
  return out;
}

export function toValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { nullValue: null };
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toValue) } };
  if (typeof value === 'object') return { mapValue: { fields: toFields(value) } };
  return { stringValue: String(value) };
}

export function toFields(data) {
  const fields = {};
  for (const [key, value] of Object.entries(data || {})) {
    if (value === undefined) continue;
    fields[key] = toValue(value);
  }
  return fields;
}

/* ---------- requests ---------- */

async function request(url, options = {}) {
  const res = await fetch(url, { cache: 'no-store', ...options });
  if (res.status === 404) return null;
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch (_) { /* no body */ }
    const err = new Error(`Firestore ${res.status}${detail ? `: ${detail}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** One document, decoded; `null` when it does not exist. */
export async function readDocument(segments) {
  const doc = await request(urlFor(segments));
  if (!doc) return null;
  return { id: segments[segments.length - 1], data: fromFields(doc.fields), updateTime: doc.updateTime || '' };
}

/** A collection, decoded. Firestore pages at 300; callers ask for one page. */
export async function listCollection(segments, { pageSize = 120 } = {}) {
  const doc = await request(urlFor(segments, `&pageSize=${Math.max(1, Math.min(300, pageSize))}`));
  if (!doc) return [];
  return (doc.documents || []).map((entry) => ({
    id: String(entry.name || '').split('/').pop(),
    data: fromFields(entry.fields),
  }));
}

/** Create or replace one document. The inbox document is fully owned by us. */
export async function writeDocument(segments, data) {
  const doc = await request(urlFor(segments), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFields(data) }),
  });
  return doc ? { id: segments[segments.length - 1], data: fromFields(doc.fields) } : null;
}

/** Lowercase hex SHA-256, the inbox document id. */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
