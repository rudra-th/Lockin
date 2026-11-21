/* Lockin — deciding whether the bytes on this device are safe to use.

   A store that cannot be parsed, or that was written by a newer build than
   this one, must be set aside rather than guessed at: the old code booted
   blank and the next save erased it. `storeProblem` states the verdict and
   `quarantineKey` names the copy, so both are testable without storage. */

/** Why `raw` cannot be used, or '' when it is this version's store. */
export function storeProblem(raw, version) {
  if (raw == null) return ''; // first run: nothing to protect
  let data;
  try {
    data = JSON.parse(raw);
  } catch (_) {
    return 'unreadable';
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'unreadable';
  if (data.v === version) return '';
  return Number(data.v) > Number(version) ? 'newer' : 'unreadable';
}

/** The key a quarantined copy of `key` is kept under. */
export function quarantineKey(key, at) {
  return `${key}.broken.${at}`;
}
