#!/usr/bin/env node
/* Lockin — single-source version bump.
   `npm run bump -- 1.5.0` updates every place a version lives in one step:

     - package.json and package-lock.json
     - app/sw.js (the service-worker cache name `lockin.vX.Y.Z`)
     - app/index.html (`<meta name="app-version">`, what the app compares)
     - android/app/build.gradle (versionName, and versionCode from
       tools/version-code.mjs)
     - extension/manifest.json

   tools/check.mjs then verifies all of them agree, so a missed spot fails CI
   instead of shipping a stale cache, a mislabeled APK, or an app that thinks it
   is a different build than it is. */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionCodeOf } from './version-code.mjs';
import { writePrecache } from './precache.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const [input] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(input || '')) {
  console.error('Usage: npm run bump -- <major.minor.patch>   e.g. npm run bump -- 1.5.0');
  process.exit(1);
}

let code;
try {
  code = versionCodeOf(input);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

/* Read and validate every file before writing any of them. A failed bump must
   leave the tree exactly as it found it — never package.json at the new
   version with sw.js still on the old cache name. */
const paths = {
  pkg: join(ROOT, 'package.json'),
  lock: join(ROOT, 'package-lock.json'),
  sw: join(ROOT, 'app/sw.js'),
  app: join(ROOT, 'app/index.html'),
  gradle: join(ROOT, 'android/app/build.gradle'),
  ext: join(ROOT, 'extension/manifest.json'),
};
const raw = Object.fromEntries(
  Object.entries(paths).map(([key, file]) => [key, readFileSync(file, 'utf8')]),
);

if (!/const VERSION = 'lockin\.v/.test(raw.sw)) {
  console.error('app/sw.js has no `const VERSION = \'lockin.v…\'` const');
  process.exit(1);
}
if (!/<meta name="app-version" content="[^"]*">/.test(raw.app)) {
  console.error('app/index.html has no `<meta name="app-version">` tag');
  process.exit(1);
}
if (!/versionCode \d+/.test(raw.gradle) || !/versionName "/.test(raw.gradle)) {
  console.error('android/app/build.gradle is missing versionCode/versionName');
  process.exit(1);
}

const pkg = JSON.parse(raw.pkg);
pkg.version = input;

const lock = JSON.parse(raw.lock);
lock.version = input;
if (lock.packages && lock.packages['']) lock.packages[''].version = input;

const ext = JSON.parse(raw.ext);
ext.version = input;

writeFileSync(paths.pkg, `${JSON.stringify(pkg, null, 2)}\n`);
writeFileSync(paths.lock, `${JSON.stringify(lock, null, 2)}\n`);
writeFileSync(paths.sw,
  raw.sw.replace(/const VERSION = 'lockin\.v[^']+';/, `const VERSION = 'lockin.v${input}';`));
writeFileSync(paths.app, raw.app.replace(
  /<meta name="app-version" content="[^"]*">/,
  `<meta name="app-version" content="${input}">`,
));
writeFileSync(paths.gradle, raw.gradle
  .replace(/versionCode \d+/, `versionCode ${code}`)
  .replace(/versionName "[^"]+"/, `versionName "${input}"`));
writeFileSync(paths.ext, `${JSON.stringify(ext, null, 2)}\n`);

/* A release is the last moment the offline shell may be out of step. */
const precacheCount = writePrecache();

console.log(`Lockin version → ${input}`);
console.log('  package.json + package-lock.json');
console.log(`  app/sw.js → lockin.v${input}`);
console.log(`  app/index.html → app-version ${input}`);
console.log(`  android/app/build.gradle → versionCode ${code}, versionName ${input}`);
console.log(`  extension/manifest.json → ${input}`);
console.log(`  app/sw.js precache → ${precacheCount} files`);
