#!/usr/bin/env node
/* Lockin — build the native Windows desktop app (eframe/egui over lockin-core).
   Builds the Rust release binary with Cargo and copies the executable to
   `dist/Lockin-Native-<ver>.exe` (dist/ is gitignored build output). */

import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, 'dist');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '4.0.0';

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
  if (res.status !== 0) {
    console.error(`\n[native-build] ${cmd} ${args.join(' ')} failed with code ${res.status}`);
    process.exit(res.status || 1);
  }
}

console.log('[native-build] cargo build --release');
run('cargo', ['build', '--release', '--manifest-path', join('native', 'Cargo.toml'), '-p', 'lockin-desktop']);

const exe = join(ROOT, 'native', 'target', 'release', process.platform === 'win32' ? 'lockin-desktop.exe' : 'lockin-desktop');
const out = join(DIST, `Lockin-Native-${version}${process.platform === 'win32' ? '.exe' : ''}`);
mkdirSync(DIST, { recursive: true });
copyFileSync(exe, out);
const mb = (statSync(out).size / (1024 * 1024)).toFixed(1);
console.log(`[native-build] wrote ${out} (${mb} MB)`);
