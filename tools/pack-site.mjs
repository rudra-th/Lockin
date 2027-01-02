#!/usr/bin/env node
/* Stage the public site in dist/site for Surge.

   One origin, two products:
     /        the landing page from site/
     /app/    the real app from app/, so it keeps relative paths and its own
              service-worker scope under /app/
     /downloads/  the APK, extension and Windows desktop builds the landing
                  page links to

   No bundler and no dependencies. The root /sw.js is the retire worker that
   releases visitors still controlled by the 1.11.x root-scope service worker. */

import { rm, mkdir, cp, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePrecache } from './precache.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const APP = path.join(ROOT, 'app');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'site');

const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));

/**
 * The notes the in-app update sheet shows, read straight out of the changelog.
 * Packing the site is the only moment a release is announced, so this is where
 * the announcement gets its words — the APK, the page and the app cannot tell
 * different stories about what changed.
 */
function releaseNotes(markdown, version) {
  const lines = markdown.split(/\r?\n/);
  const heading = new RegExp(`^##\\s+${version.replace(/\./g, '\\.')}\\b`);
  const start = lines.findIndex((line) => heading.test(line.trim()));
  if (start < 0) return { title: '', notes: [] };

  const clean = (text) => text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  let title = '';
  let current = '';
  const notes = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^##\s/.test(line)) break;
    if (/^###\s/.test(line)) {
      /* The sheet's heading is the lead section, not whichever section happens
         to be last: 2.0.0 has five, and "Fixed" is not the name of a release. */
      if (!title) title = clean(line.replace(/^###\s*/, ''));
      continue;
    }
    if (/^-\s+/.test(line)) {
      if (current) notes.push(clean(current));
      current = line.replace(/^-\s+/, '');
      continue;
    }
    if (!line.trim()) {
      if (current) { notes.push(clean(current)); current = ''; }
      continue;
    }
    current += ` ${line.trim()}`;
  }
  if (current) notes.push(clean(current));
  return { title, notes: notes.filter(Boolean).slice(0, 10) };
}

async function dirSize(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? await dirSize(p) : (await stat(p)).size;
  }
  return total;
}

/* A release must ship the version the page claims. Both artifacts are looked
   up by exact version — never "the newest file in dist", which is how a 1.28
   APK once ended up under a 1.32 download button. */
async function releaseApk() {
  const exact = path.join(DIST, `lockin-${pkg.version}-release.apk`);
  if (existsSync(exact)) return exact;

  const gradle = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  const metaPath = path.join(path.dirname(gradle), 'output-metadata.json');
  if (existsSync(gradle) && existsSync(metaPath)) {
    const meta = JSON.parse(await readFile(metaPath, 'utf8'));
    const built = meta.elements?.[0]?.versionName || 'unknown';
    if (built === pkg.version) return gradle;
    console.error(`the Android build is ${built}, package.json is ${pkg.version}`);
    console.error('rebuild it: npm run android:build -- assembleRelease');
    process.exit(1);
  }

  console.error(`missing signed Android release for ${pkg.version}`);
  console.error('build it: npm run android:build -- assembleRelease');
  process.exit(1);
}

function releaseZip() {
  const exact = path.join(DIST, `lockin-extension-v${pkg.version}.zip`);
  if (existsSync(exact)) return exact;
  console.error(`missing dist/${path.basename(exact)} for ${pkg.version}`);
  console.error('build it: npm run pack:extension');
  process.exit(1);
}

function releaseDesktop() {
  const setup = path.join(DIST, `Lockin-Setup-${pkg.version}.exe`);
  const portable = path.join(DIST, `Lockin-Native-${pkg.version}.exe`);
  for (const file of [setup, portable]) {
    if (!existsSync(file)) {
      console.error(`missing dist/${path.basename(file)} for ${pkg.version}`);
      console.error('build it: npm run native:build');
      process.exit(1);
    }
  }
  return { setup, portable };
}

for (const required of [SITE, APP]) {
  if (!existsSync(required)) {
    console.error(`missing ${path.relative(ROOT, required)} — cannot pack the site`);
    process.exit(1);
  }
}

const apk = await releaseApk();
const zip = releaseZip();
const desktop = releaseDesktop();

/* The offline shell ships with the site; never stage it from a stale list. */
writePrecache();

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

await cp(SITE, OUT, { recursive: true });
await cp(APP, path.join(OUT, 'app'), { recursive: true });

await mkdir(path.join(OUT, 'downloads'), { recursive: true });
await cp(apk, path.join(OUT, 'downloads', 'lockin.apk'));
await cp(zip, path.join(OUT, 'downloads', 'lockin-extension.zip'));
await cp(desktop.setup, path.join(OUT, 'downloads', 'Lockin-Setup.exe'));
await cp(desktop.portable, path.join(OUT, 'downloads', 'Lockin-Native.exe'));

const apkBytes = (await stat(apk)).size;
const zipBytes = (await stat(zip)).size;
const desktopBytes = (await stat(desktop.setup)).size;
const desktopPortableBytes = (await stat(desktop.portable)).size;
/* The in-app updater refuses to install anything whose bytes do not match
   this digest, so the manifest and the APK are tied together. */
const apkSha256 = createHash('sha256').update(await readFile(apk)).digest('hex');
const changelog = await readFile(path.join(ROOT, 'CHANGELOG.md'), 'utf8').catch(() => '');
const release = releaseNotes(changelog, pkg.version);
if (!release.notes.length) {
  console.warn(`  note  CHANGELOG.md has no ${pkg.version} section - the update sheet will be short`);
}

await writeFile(
  path.join(OUT, 'downloads', 'site.json'),
  `${JSON.stringify({
    name: 'Lockin',
    version: pkg.version,
    title: release.title,
    notes: release.notes,
    builtAt: new Date().toISOString(),
    apk: '/downloads/lockin.apk',
    zip: '/downloads/lockin-extension.zip',
    desktop: '/downloads/Lockin-Setup.exe',
    desktopPortable: '/downloads/Lockin-Native.exe',
    apkBytes,
    apkSha256,
    zipBytes,
    desktopBytes,
    desktopPortableBytes,
  }, null, 2)}\n`,
);

/* Surge reads CNAME and serves that hostname; keep one copy at the root. */
const cname = path.join(APP, 'CNAME');
if (existsSync(cname)) await cp(cname, path.join(OUT, 'CNAME'));

const mb = (n) => `${(n / (1024 * 1024)).toFixed(2)} MB`;
const kb = ((await dirSize(OUT)) / 1024).toFixed(0);
console.log(`packed  dist/site  ·  ${kb} KB  ·  v${pkg.version}`);
console.log(`  app     ${path.basename(apk)}  ${mb(apkBytes)}`);
console.log(`  ext     ${path.basename(zip)}  ${mb(zipBytes)}`);
console.log(`  desktop ${path.basename(desktop.setup)}  ${mb(desktopBytes)}  + portable ${mb(desktopPortableBytes)}`);
console.log('deploy: npx --yes surge ./dist/site lockin.surge.sh');
