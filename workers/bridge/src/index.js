/* Lockin bridge — one small Cloudflare Worker with one job.

   When the app saves a feedback request to Firestore it pings POST /notify
   with the signed-in account's Firebase ID token and the new request's id.
   The Worker never trusts the body for content: it checks the token with
   Identity Toolkit, then reads the request document from Firestore using
   that same token. Firestore's own rules decide whether this account may
   read that document. Only after that does it send a plain-text Telegram
   message to the owner's chat.

   Secrets (Cloudflare dashboard or `wrangler secret put`):
     TELEGRAM_BOT_TOKEN — the bot's token from BotFather
     TELEGRAM_CHAT_ID   — the owner's Telegram chat id

   The Firebase web API key and project id are public by design: the app
   ships with them, and Firestore rules are the lock. */

const FIREBASE_API_KEY = 'AIzaSyCpgy7nEoqaHNgQeDsJXggzNeMDuMP91pY';
const FIREBASE_PROJECT = 'lockin-29758';
const LOOKUP_URL = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_API_KEY}`;
const DOCS_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents`;

/* Only a request that just landed deserves a ping. Someone replaying an old
   request id cannot make the phone buzz again hours later. */
const FRESH_MS = 15 * 60 * 1000;
const FUTURE_SLACK_MS = 60 * 1000;
const TELEGRAM_MAX = 3900;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });
}

function bearerOf(request) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

function requestIdOf(payload) {
  const id = String(payload?.requestId || '').trim();
  return /^[A-Za-z0-9_-]{6,64}$/.test(id) ? id : '';
}

/** Checks a Firebase ID token; returns `{ uid, email }` or null. */
async function verifyToken(idToken) {
  try {
    const res = await fetch(LOOKUP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const user = data?.users?.[0];
    if (!user?.localId) return null;
    return { uid: String(user.localId), email: String(user.email || '') };
  } catch (_) {
    return null;
  }
}

/** Reads the request document *as the user*, so Firestore rules apply. */
async function readRequest(requestId, idToken) {
  try {
    const res = await fetch(`${DOCS_URL}/requests/${encodeURIComponent(requestId)}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const doc = await res.json().catch(() => null);
    return doc?.fields ? doc : null;
  } catch (_) {
    return null;
  }
}

function field(fields, name) {
  const value = fields?.[name];
  if (!value || typeof value !== 'object') return '';
  if ('stringValue' in value) return String(value.stringValue);
  if ('integerValue' in value) return String(value.integerValue);
  if ('timestampValue' in value) return String(value.timestampValue);
  return '';
}

function isFresh(doc, now = Date.now()) {
  const when = Date.parse(field(doc.fields, 'createdAt'));
  if (!Number.isFinite(when)) return false;
  return when <= now + FUTURE_SLACK_MS && now - when <= FRESH_MS;
}

function formatMessage(doc, fallbackEmail = '') {
  const f = doc.fields;
  const name = field(f, 'name').trim() || 'Anonymous';
  const email = field(f, 'email').trim() || fallbackEmail || 'unknown email';
  const version = field(f, 'version').trim();
  const platform = field(f, 'platform').trim();
  const source = field(f, 'source').trim();
  const itemId = field(f, 'itemId').trim();
  const text = field(f, 'text').trim();

  const app = [version ? `v${version}` : '', platform].filter(Boolean).join(' · ');
  const lines = ['New Lockin request', `From: ${name}`, `Email: ${email}`];
  if (app) lines.push(`App: ${app}`);
  if (source === 'feed' && itemId) lines.push(`Answer to: ${itemId}`);
  lines.push('', text);
  return lines.join('\n').slice(0, TELEGRAM_MAX);
}

async function sendTelegram(env, text) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, service: 'lockin-bridge' });
    }
    if (url.pathname !== '/notify' || request.method !== 'POST') {
      return json({ ok: false, error: 'not-found' }, 404);
    }

    const idToken = bearerOf(request);
    if (!idToken) return json({ ok: false, error: 'missing-token' }, 401);

    const payload = await request.json().catch(() => null);
    const requestId = requestIdOf(payload);
    if (!requestId) return json({ ok: false, error: 'bad-request' }, 400);

    const user = await verifyToken(idToken);
    if (!user) return json({ ok: false, error: 'bad-token' }, 401);

    const doc = await readRequest(requestId, idToken);
    if (!doc) return json({ ok: false, error: 'not-found' }, 404);
    if (field(doc.fields, 'uid') !== user.uid) return json({ ok: false, error: 'forbidden' }, 403);
    if (!isFresh(doc)) return json({ ok: false, error: 'stale' }, 409);

    const sent = await sendTelegram(env, formatMessage(doc, user.email));
    if (!sent) return json({ ok: false, error: 'telegram-failed' }, 502);
    return json({ ok: true });
  },
};
