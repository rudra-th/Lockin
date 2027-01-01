#!/usr/bin/env node
/* Lockin - build the native Windows desktop app (eframe/egui over lockin-core).
   Builds the Rust release binary with Cargo, copies the portable executable to
   `dist/Lockin-Native-<ver>.exe` and, on Windows, compiles the per-user NSIS
   installer to `dist/Lockin-Setup-<ver>.exe` (dist/ is gitignored output). */

import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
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

function findMakensis() {
  const candidates = [];
  if (process.env.MAKENSIS) candidates.push(process.env.MAKENSIS);
  if (process.env.LOCALAPPDATA) {
    candidates.push(join(process.env.LOCALAPPDATA, 'tauri', 'NSIS', 'makensis.exe'));
  }
  candidates.push(
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  );
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  const where = spawnSync('where', ['makensis'], { encoding: 'utf8' });
  if (where.status === 0) {
    const found = where.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (found) return found;
  }
  return null;
}

function fourPartVersion(v) {
  const parts = v.split('.').map((part) => parseInt(part, 10) || 0);
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join('.');
}

function reportSize(label, file) {
  const mb = (statSync(file).size / (1024 * 1024)).toFixed(1);
  console.log(`[native-build] wrote ${label} (${mb} MB)`);
}

console.log('[native-build] cargo build --release');
run('cargo', ['build', '--release', '--manifest-path', join('native', 'Cargo.toml'), '-p', 'lockin-desktop']);

const exe = join(ROOT, 'native', 'target', 'release', process.platform === 'win32' ? 'lockin-desktop.exe' : 'lockin-desktop');
const out = join(DIST, `Lockin-Native-${version}${process.platform === 'win32' ? '.exe' : ''}`);
mkdirSync(DIST, { recursive: true });
copyFileSync(exe, out);
reportSize(out, out);

if (process.platform === 'win32') {
  const makensis = findMakensis();
  if (!makensis) {
    console.error(
      '\n[native-build] NSIS makensis.exe not found. Install NSIS or set MAKENSIS to its path.',
    );
    process.exit(1);
  }
  const installer = join(DIST, `Lockin-Setup-${version}.exe`);
  const icon = join(ROOT, 'desktop', 'src-tauri', 'icons', 'icon.ico');
  const estimatedSize = Math.max(1, Math.round(statSync(out).size / 1024));
  console.log(`[native-build] makensis (${makensis})`);
  run(makensis, [
    `/DVERSION=${version}`,
    `/DFILEVERSION=${fourPartVersion(version)}`,
    `/DEXE=${out}`,
    `/DOUTFILE=${installer}`,
    `/DICON=${icon}`,
    `/DESTIMATEDSIZE=${estimatedSize}`,
    join(ROOT, 'native', 'installer.nsi'),
  ]);
  reportSize(installer, installer);
}
