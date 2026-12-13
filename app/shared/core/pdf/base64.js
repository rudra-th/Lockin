/* Base64, by hand, over bytes. No btoa, no Buffer: the same code runs in the
   browser, in Node tests and inside the PDF writer. */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function utf8Bytes(text) {
  return new TextEncoder().encode(String(text));
}

export function utf8Text(bytes) {
  return new TextDecoder().decode(bytes);
}

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += ALPHABET[(n >> 18) & 63];
    out += ALPHABET[(n >> 12) & 63];
    out += b == null ? '=' : ALPHABET[(n >> 6) & 63];
    out += c == null ? '=' : ALPHABET[n & 63];
  }
  return out;
}

const LOOKUP = (() => {
  const map = new Map();
  for (let i = 0; i < ALPHABET.length; i += 1) map.set(ALPHABET[i], i);
  return map;
})();

export function base64ToBytes(text) {
  const clean = String(text || '').replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let at = 0;
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const value = LOOKUP.get(ch);
    if (value == null) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at] = (buffer >> bits) & 255;
      at += 1;
    }
  }
  return out.slice(0, at);
}
