#!/usr/bin/env node
/* Lockin - release readiness, before a tag rather than after a failed build.

   A release needs two files that are deliberately not in git: the signing
   keystore and `google-services.json`. When one is missing, the failure shows
   up deep inside Gradle (or worse, as a debug-signed APK with the wrong
   certificate), so this checks both up front and prints the five secrets the
   GitHub release workflow reads.

   Usage: npm run release:doctor */

import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ANDROID = join(ROOT, 'android');
const PROPS = join(ANDROID, 'keystore.properties');
const SERVICES = join(ANDROID, 'app', 'google-services.json');

const problems = [];
const lines = [];

function ok(text) {
  lines.push(`  ok   ${text}`);
}

function bad(text) {
  problems.push(text);
  lines.push(`  FAIL ${text}`);
}

/* ---------- signing ---------- */

const wanted = ['storeFile', 'storePassword', 'keyAlias', 'keyPassword'];
const props = {};

if (!existsSync(PROPS)) {
  bad(`android/keystore.properties is missing - copy android/keystore.properties.example and fill it in`);
} else {
  for (const line of readFileSync(PROPS, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Za-z][\w.]*)\s*=\s*(.*)$/.exec(line);
    if (match) props[match[1]] = match[2].trim();
  }
  for (const key of wanted) {
    if (!props[key]) bad(`android/keystore.properties has no ${key}`);
    else ok(`signing: ${key} is set`);
  }
}

let keystore = null;
if (props.storeFile) {
  keystore = isAbsolute(props.storeFile) ? props.storeFile : join(ANDROID, 'app', props.storeFile);
  if (!existsSync(keystore)) {
    bad(`the keystore does not exist: ${keystore}`);
  } else if (statSync(keystore).size < 1024) {
    bad(`the keystore looks empty: ${keystore}`);
  } else {
    ok(`signing: keystore found (${(statSync(keystore).size / 1024).toFixed(0)} KB)`);
  }
}

/* ---------- google services ---------- */

if (!existsSync(SERVICES)) {
  bad('android/app/google-services.json is missing - Google sign-in is off in the build');
} else if (statSync(SERVICES).size < 100) {
  bad('android/app/google-services.json looks empty');
} else {
  ok('google-services.json is present');
}

/* ---------- report ---------- */

console.log('Lockin release doctor\n');
for (const line of lines) console.log(line);

if (problems.length) {
  console.log(`\n${problems.length} problem(s). Fix them before tagging.`);
  process.exit(1);
}

console.log(`
All local inputs are present. The release workflow also needs five secrets:

  gh secret set ANDROID_KEYSTORE_BASE64   # base64 of ${keystore ? keystore.replace(ROOT + '\\', '') : 'the keystore'}
  gh secret set ANDROID_KEYSTORE_PASSWORD # storePassword from android/keystore.properties
  gh secret set ANDROID_KEY_ALIAS         # keyAlias from android/keystore.properties
  gh secret set ANDROID_KEY_PASSWORD      # keyPassword from android/keystore.properties
  gh secret set GOOGLE_SERVICES_B64       # base64 of android/app/google-services.json

Then: npm run bump -- <version>, npm run check, npm run test, and tag.`);
