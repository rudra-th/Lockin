#!/usr/bin/env node
/* Lockin — build the Windows desktop app.
   Syncs the shared core into `desktop/ui/js/core`, builds the Rust release
   binary with Cargo, copies the executable to `dist/Lockin-Desktop-<ver>.exe`,
   then runs the Tauri CLI's NSIS bundler and copies the setup to
   `dist/Lockin-Setup-<ver>.exe` (dist/ is gitignored build output). */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'desktop', 'src-tauri');
const DESKTOP = join(ROOT, 'desktop');
const DIST = join(ROOT, 'dist');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '4.0.0';
const TAURI_CLI = '@tauri-apps/cli@2.13.1';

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

if (process.platform === 'win32') {
  console.log('[desktop-build] tauri bundle (nsis installer)');
  run('npx', ['--yes', TAURI_CLI, 'bundle', '--bundles', 'nsis'], {
    cwd: DESKTOP,
    shell: process.platform === 'win32',
  });
  const nsisDir = join(SRC, 'target', 'release', 'bundle', 'nsis');
  const setup = existsSync(nsisDir)
    ? readdirSync(nsisDir).find((name) => /-setup\.exe$/i.test(name))
    : null;
  if (!setup) {
    console.error(`\n[desktop-build] NSIS installer missing under ${nsisDir}`);
    process.exit(1);
  }
  const installerOut = join(DIST, `Lockin-Setup-${version}.exe`);
  copyFileSync(join(nsisDir, setup), installerOut);
  const imb = (statSync(installerOut).size / (1024 * 1024)).toFixed(1);
  console.log(`[desktop-build] wrote ${installerOut} (${imb} MB)`);
}
