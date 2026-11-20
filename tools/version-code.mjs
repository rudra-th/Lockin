/* Lockin — the Android version code, in one place.
   build.gradle cannot derive it, so the mapping lives here and both the
   bumper (tools/version.mjs) and the checker (tools/check.mjs) import it
   instead of repeating the arithmetic. */

/** major.minor.patch → the integer versionCode in build.gradle.
 *
 *  minor and patch get two digits each. The old one-digit form (maj*100 +
 *  min*10 + pat) collided the moment a patch reached 10: 1.28.10 and 1.29.0
 *  both produced 390, so Play would have refused the second upload as a
 *  downgrade. Overflow throws rather than silently wrapping. */
export function versionCodeOf(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
  if (!m) throw new Error(`not a release version: ${version}`);
  const [maj, min, pat] = m.slice(1).map(Number);
  if (min > 99 || pat > 99) {
    throw new Error(`${version} overflows the versionCode layout (minor and patch must be 0-99)`);
  }
  return maj * 10000 + min * 100 + pat;
}
