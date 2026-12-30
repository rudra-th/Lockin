#!/usr/bin/env node
/* Lockin — build the Windows desktop app.
   Syncs the shared core into `desktop/ui/js/core`, builds the Rust release
   binary with Cargo, then copies the executable to `dist/Lockin-Desktop-<ver>.exe`
   (dist/ is gitignored build output). */

import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'desktop', 'src-tauri');
const DIST = join(ROOT, 'dist');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '4.0.0';

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
  if (res.status !== 0) {
    console.error(`\n[desktop-build] ${cmd} ${args.join(' ')} failed with code ${res.status}`);
    process.exit(res.status || 1);
  }
}

console.log('[desktop-build] syncing shared core');
run(process.execPath, ['tools/desktop-sync.mjs'], { shell: false });

console.log('[desktop-build] cargo build --release');
run('cargo', ['build', '--release', '--manifest-path', join('desktop', 'src-tauri', 'Cargo.toml')]);

const exe = join(SRC, 'target', 'release', process.platform === 'win32' ? 'lockin-desktop.exe' : 'lockin-desktop');
const out = join(DIST, `Lockin-Desktop-${version}${process.platform === 'win32' ? '.exe' : ''}`);
mkdirSync(DIST, { recursive: true });
copyFileSync(exe, out);
const mb = (statSync(out).size / (1024 * 1024)).toFixed(1);
console.log(`[desktop-build] wrote ${out} (${mb} MB)`);
