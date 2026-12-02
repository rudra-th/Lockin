#!/usr/bin/env node
/* Lockin — cross-platform Android build.
   `npm run android:build` syncs the web app, then calls the Gradle wrapper for
   the current OS. Every extra argument is forwarded, in the order given, so
   `npm run android:build -- assembleRelease --stacktrace -Pfoo=bar` behaves
   exactly like Gradle does.

   Gradle takes tasks and flags in any order; anything that starts with `-` is
   a flag, everything else is a task. With no task at all the default is
   assembleDebug. */

import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const android = join(ROOT, 'android');
const wrapper = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';

/** Split argv into tasks and flags, keeping each side in order. */
export function parseGradleArgs(argv) {
  const args = (Array.isArray(argv) ? argv : []).map(String);
  const tasks = args.filter((arg) => arg && !arg.startsWith('-'));
  const flags = args.filter((arg) => arg.startsWith('-'));
  if (!tasks.length) tasks.push('assembleDebug');
  return { tasks, flags };
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error) {
    console.error(`Could not run ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const { tasks, flags } = parseGradleArgs(process.argv.slice(2));
const task = tasks[0];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('Lockin → syncing app/ into the Capacitor shell');
  run('npx', ['cap', 'sync', 'android'], ROOT);

  console.log(`Lockin → gradlew ${[...tasks, ...flags].join(' ')}`);
  run(wrapper, [...tasks, ...flags], android);

  /* Report the artifact the task actually produces — assembleRelease →
     apk/release, bundleRelease → bundle/release, anything else → debug. */
  const artifact = task.startsWith('bundleRelease')
    ? join(android, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab')
    : task.startsWith('assembleRelease')
      ? join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
      : join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (!existsSync(artifact)) {
    console.error(`\nExpected artifact is missing: ${artifact}`);
    process.exit(1);
  }
  console.log(`\nAPK: ${artifact}`);
}
