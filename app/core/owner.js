/* Lockin — whose data is on this device?

   Signing into a second Google account must never upload the first account's
   store into it. The stored `settings.ownerUid` says who the local data
   belongs to; this decides what can happen without asking. */

/**
 * What to do when `nextUid` signs in:
 *   claim — no owner yet, so this account adopts the device's data;
 *   match — the device already belongs to this account;
 *   ask   — someone else's data is here; never upload it silently;
 *   signed-out — no account, no question.
 */
export function ownership(ownerUid, nextUid) {
  if (!nextUid) return 'signed-out';
  if (!ownerUid) return 'claim';
  return ownerUid === nextUid ? 'match' : 'ask';
}
