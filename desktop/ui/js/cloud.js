/* Lockin desktop — Google account and Firestore transport.
 *
 * Sign-in runs in the system browser (Google refuses embedded webviews) and
 * hands back a Firebase session; this module owns that session on the machine
 * and wraps Firestore's REST API with the same tree layout the phone uses.
 * Every request goes through the Rust side in the installed app, so there is
 * no CORS surface in the webview and only Firestore is reachable. */

import { invokeStrict } from './native.js';

const SESSION_KEY = 'lockin.desktop.auth.v1';
export const PROJECT = 'lockin-29758';
export const API_KEY = 'AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC_ROOT = `projects/${PROJECT}/databases/(default)/documents`;

let session = loadSession();
let pending = false;
let lastError = '';
let refreshing = null;

function loadSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (raw && raw.idToken && raw.user && raw.user.uid) return raw;
  } catch (_) { /* a corrupt session simply signs out */ }
  return null;
}

function saveSession(next) {
  session = next;
  try {
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    else localStorage.removeItem(SESSION_KEY);
  } catch (_) { /* storage full: session lives in memory */ }
  announce();
}

function announce() {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('lockin:desktop-account'));
}

export function currentUser() {
  return session?.user || null;
}

export function accountState() {
  return { signedIn: Boolean(session), user: session?.user || null, pending, error: lastError };
}

export function authErrorMessage(err) {
  const text = String(err?.message || err || '');
  if (/cancelled|canceled|closed/i.test(text)) return 'Sign-in was closed before it finished.';
  if (/network|fetch|timed out|timeout/i.test(text)) return 'Could not reach Google. Check your connection and try again.';
  return text || 'Sign-in could not finish.';
}

/** Open the system browser and wait for the Google sign-in to come back. */
export async function signIn() {
  if (pending) throw new Error('Sign-in is already open in your browser.');
  pending = true;
  lastError = '';
  announce();
  try {
    const res = await invokeStrict('google_sign_in');
    if (!res || res.ok !== true || !res.idToken) throw new Error('Google returned without an account.');
    saveSession({
      idToken: res.idToken,
      refreshToken: res.refreshToken || '',
      expiresAt: Number(res.expiresAt) || Date.now() + 3000 * 1000,
      user: {
        uid: String(res.user?.uid || ''),
        email: String(res.user?.email || ''),
        displayName: String(res.user?.displayName || ''),
        photoURL: String(res.user?.photoURL || ''),
      },
    });
    if (!session.user.uid) {
      saveSession(null);
      throw new Error('Google returned no account id.');
    }
    return session.user;
  } catch (err) {
    lastError = authErrorMessage(err);
    throw new Error(lastError, { cause: err });
  } finally {
    pending = false;
    announce();
  }
}

/** Forget the session on this machine. Local data is never touched. */
export function signOut() {
  lastError = '';
  saveSession(null);
}

export function clearAuthError() {
  lastError = '';
  announce();
}

async function refreshSession() {
  if (!session) throw new Error('Not signed in');
  if (!session.refreshToken) throw new Error('This session cannot be refreshed. Sign in again.');
  const res = await invokeStrict('auth_refresh', { refreshToken: session.refreshToken });
  if (!res || !res.id_token) throw new Error('Could not refresh the session. Sign in again.');
  const expiresAt = Date.now() + (Number(res.expires_in) || 3000) * 1000;
  const next = {
    ...session,
    idToken: res.id_token,
    refreshToken: res.refresh_token || session.refreshToken,
    expiresAt,
  };
  saveSession(next);
  return next.idToken;
}

/** A valid ID token, refreshing quietly when it is close to expiring. */
export async function ensureToken(force = false) {
  if (!session) throw new Error('Not signed in');
  if (!force && session.idToken && Number(session.expiresAt) > Date.now() + 60000) return session.idToken;
  if (!refreshing) {
    refreshing = refreshSession()
      .catch((err) => {
        // A revoked or deleted account cannot be repaired by retrying.
        const msg = String(err?.message || err || '');
        if (/USER_DISABLED|USER_NOT_FOUND|TOKEN_EXPIRED|INVALID_GRANT|revoked|refresh failed \(4/i.test(msg)) {
          signOut();
          throw new Error('Your Google session expired. Sign in again.');
        }
        throw err;
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

/* ---------- Firestore REST codec ---------- */

function encodeValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { nullValue: null };
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  if (typeof value === 'object') return { mapValue: { fields: encodeFields(value) } };
  return { stringValue: String(value) };
}

function decodeValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('timestampValue' in v) return Date.parse(v.timestampValue) || 0;
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue?.fields || {});
  return null;
}

export function encodeFields(obj) {
  const fields = {};
  for (const [key, value] of Object.entries(obj || {})) {
    if (value === undefined) continue;
    fields[key] = encodeValue(value);
  }
  return fields;
}

export function decodeFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields || {})) out[key] = decodeValue(value);
  return out;
}

function docName(path) {
  return `${DOC_ROOT}/${String(path).split('/').filter(Boolean).map(encodeURIComponent).join('/')}`;
}

function docUrl(path) {
  return `${BASE}/${String(path).split('/').filter(Boolean).map(encodeURIComponent).join('/')}?key=${API_KEY}`;
}

async function request(method, url, body) {
  const token = await ensureToken();
  const res = await invokeStrict('cloud_http', {
    method,
    url,
    token,
    body: body === undefined ? null : JSON.stringify(body),
  });
  let parsed;
  try { parsed = res?.body ? JSON.parse(res.body) : null; } catch (_) { parsed = null; }
  return { ok: Boolean(res?.ok), status: Number(res?.status) || 0, data: parsed, raw: res?.body || '' };
}

/** One document, decoded, or null when it does not exist. */
export async function getDoc(path) {
  const res = await request('GET', docUrl(path));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(firestoreError(res, 'read'));
  return decodeFields(res.data?.fields || {});
}

/** Every document in a collection (or subcollection), decoded with its id. */
export async function listDocs(collection) {
  const out = [];
  let pageToken = '';
  for (let page = 0; page < 40; page += 1) {
    const extra = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await request('GET', `${BASE}/${String(collection).split('/').filter(Boolean).map(encodeURIComponent).join('/')}?key=${API_KEY}&pageSize=300${extra}`);
    if (res.status === 404) return out;
    if (!res.ok) throw new Error(firestoreError(res, 'list'));
    for (const doc of res.data?.documents || []) {
      const id = String(doc.name || '').split('/').pop();
      out.push({ id, ...decodeFields(doc.fields || {}) });
    }
    pageToken = res.data?.nextPageToken || '';
    if (!pageToken) break;
  }
  return out;
}

/** Replace one document with a plain object. */
export async function setDoc(path, data) {
  const res = await request('PATCH', docUrl(path), { fields: encodeFields(data) });
  if (!res.ok) throw new Error(firestoreError(res, 'write'));
  return true;
}

/** Delete a document. Missing is fine. */
export async function deleteDoc(path) {
  const res = await request('DELETE', docUrl(path));
  if (!res.ok && res.status !== 404) throw new Error(firestoreError(res, 'delete'));
  return true;
}

/**
 * Apply writes atomically. `updates` is `[{path, data}]`, `deletes` is a list
 * of paths. Empty writes resolve straight away.
 */
export async function commit({ updates = [], deletes = [] } = {}) {
  if (!updates.length && !deletes.length) return true;
  const writes = [];
  for (const item of updates) {
    writes.push({ update: { name: docName(item.path), fields: encodeFields(item.data) } });
  }
  for (const path of deletes) writes.push({ delete: docName(path) });
  // Firestore caps a commit batch at 500 writes; chunk quietly.
  for (let i = 0; i < writes.length; i += 400) {
    const res = await request('POST', `${BASE}:commit?key=${API_KEY}`, { writes: writes.slice(i, i + 400) });
    if (!res.ok) throw new Error(firestoreError(res, 'commit'));
  }
  return true;
}

function firestoreError(res, verb) {
  const msg = res?.data?.error?.message || res?.raw || '';
  const code = Number(res?.status) || 0;
  if (code === 401 || code === 403) return `Permission denied while trying to ${verb}. Sign in again if this keeps happening.${msg ? ` (${msg})` : ''}`;
  if (code === 429) return 'Cloud is busy — Lockin will retry on its own.';
  if (code === 0) return 'Could not reach the cloud. Everything stays safe on this machine.';
  return `Could not ${verb} cloud data (${code})${msg ? `: ${msg}` : ''}`;
}

export function hasSession() {
  return Boolean(session);
}
