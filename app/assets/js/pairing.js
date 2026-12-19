/* Lockin — the two secrets that pair a browser.
 *
 * The pairing code is a bearer token for the read-only summary: anyone who
 * has it can see today's numbers. It must not also be the write key, or a
 * leaked code could change limits. So the extension gets a second secret, the
 * extension key, which never leaves the account's private tree in readable
 * form: only its SHA-256 hash reaches the space, where rules can compare it
 * without any client being able to read it back.
 *
 * `extKey` lives in the `pair` settings slice, which `space.js` deliberately
 * does not copy into the shared document. */

import { Store } from './store.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o/1/l/i

/** A long random secret from the platform's CSPRNG. */
export function makeSecret(bytes = 24) {
  const buf = new Uint8Array(bytes);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(buf);
  else for (let i = 0; i < buf.length; i += 1) buf[i] = Math.floor(Math.random() * 256);
  return [...buf].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

const VALID = /^[a-z0-9]{20,40}$/;

/** The saved extension key, or '' when this account has never made one. */
export function extKey() {
  const key = Store.state?.settings?.extKey;
  return typeof key === 'string' && VALID.test(key) ? key : '';
}

/** The saved key, creating one on first use. */
export function ensureExtKey() {
  const saved = extKey();
  if (saved) return saved;
  const key = makeSecret();
  Store.set((state) => { state.settings.extKey = key; });
  return key;
}

/** Replace the key — every extension pasted with the old one loses write. */
export function rotateExtKey() {
  const key = makeSecret();
  Store.set((state) => { state.settings.extKey = key; });
  document.dispatchEvent(new CustomEvent('lockin:extkey', { detail: { key } }));
  return key;
}

/** Lowercase hex SHA-256, or '' when Web Crypto is unavailable. */
export async function sha256Hex(text) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof TextEncoder === 'undefined') return '';
  try {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (_) {
    return '';
  }
}
