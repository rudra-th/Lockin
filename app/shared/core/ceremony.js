/* Lockin shared core — the unlock ceremony.
 *
 * Ending a block is the moment a focus tool either works or doesn't. The
 * extension asks for a little friction before it lets go:
 *
 *   - a hold (0, 1.5 or 3 seconds), the same gesture as ending a session;
 *   - an optional one-line reason, kept locally, the last three shown back;
 *   - a cooling-off delay (0 or 10 seconds) with a live countdown.
 *
 * Strict sessions ignore all three: only the phone can end one.
 *
 * Pure: the worker stores the settings, the sheet renders the steps, and the
 * self-check covers the clamps. No chrome, no storage, no network.
 */

export const CEREMONY_DEFAULTS = Object.freeze({
  holdMs: 1500,
  delayMs: 10000,
  reason: false,
});

export const HOLD_STEPS = Object.freeze([0, 1500, 3000]);
export const DELAY_STEPS = Object.freeze([0, 10000]);
export const REASON_MAX = 80;
export const REASON_KEEP = 3;

/** Unknown values fall back to the default rather than to zero. */
export function normalizeCeremony(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const hold = Number(src.holdMs);
  const delay = Number(src.delayMs);
  return {
    holdMs: HOLD_STEPS.includes(hold) ? hold : CEREMONY_DEFAULTS.holdMs,
    delayMs: DELAY_STEPS.includes(delay) ? delay : CEREMONY_DEFAULTS.delayMs,
    reason: src.reason === true,
  };
}

/** One line, no control characters, trimmed to something a person typed. */
export function cleanReason(raw) {
  let out = '';
  for (const ch of String(raw || '')) {
    const code = ch.codePointAt(0);
    out += code < 32 || code === 127 ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
}

/** Newest first, three kept, empty reasons never stored. */
export function addReason(list, raw, at = Date.now()) {
  const text = cleanReason(raw);
  const kept = (Array.isArray(list) ? list : [])
    .filter((entry) => entry && cleanReason(entry.text))
    .slice(0, REASON_KEEP);
  if (!text) return kept;
  return [{ at: Number(at) || Date.now(), text }, ...kept].slice(0, REASON_KEEP);
}

/** The steps the sheet will ask for, in order. */
export function ceremonySteps(ceremony, { strict = false } = {}) {
  if (strict) return ['blocked'];
  const clean = normalizeCeremony(ceremony);
  return [
    clean.reason ? 'reason' : null,
    clean.holdMs > 0 ? 'hold' : null,
    clean.delayMs > 0 ? 'delay' : null,
    'release',
  ].filter(Boolean);
}
