#!/usr/bin/env node
/* Generate the service worker's PRECACHE list from what actually ships in app/.

   The list used to be maintained by hand, and it drifted: fourteen modules —
   including the whole Phone tab (`views/control.js`) — were only ever reached
   through the runtime cache, so a first offline visit could not open them.
   Deriving the list from the tree makes that class of bug impossible. */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'app');
const SW = path.join(APP, 'sw.js');

export const START = '/* precache:start */';
export const END = '/* precache:end */';

function names(dir, test) {
  return readdirSync(path.join(APP, dir), { withFileTypes: true })
    .filter((entry) => entry.isFile() && test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function jsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(path.join(APP, dir), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...jsFiles(rel));
    else if (entry.name.endsWith('.js')) out.push(`./${rel}`);
  }
  return out;
}

/** Every file the offline shell needs, in a stable order. */
export function buildList() {
  return [
    './',
    './index.html',
    './manifest.webmanifest',
    './favicon.svg',
    ...names('assets/css', (n) => n.endsWith('.css')).map((n) => `./assets/css/${n}`),
    ...names('shared/core', (n) => n.endsWith('.js')).map((n) => `./shared/core/${n}`),
    ...jsFiles('assets/js'),
    ...names('assets/fonts', (n) => n.endsWith('.woff2')).map((n) => `./assets/fonts/${n}`),
    ...names('assets/icons', (n) => /\.(png|svg)$/.test(n)).map((n) => `./assets/icons/${n}`),
  ];
}

/** The PRECACHE block, markers included, exactly as it belongs in sw.js. */
export function buildBlock() {
  const rows = buildList().map((entry) => `  '${entry}',`).join('\n');
  return `${START}\nconst PRECACHE = [\n${rows}\n];\n${END}`;
}

/** Replace the marked block in app/sw.js. Returns the file count. */
export function writePrecache() {
  const sw = readFileSync(SW, 'utf8');
  const pattern = new RegExp(`${escapeRe(START)}[\\s\\S]*?${escapeRe(END)}`);
  if (!pattern.test(sw)) {
    throw new Error('app/sw.js is missing the precache markers');
  }
  const next = sw.replace(pattern, buildBlock());
  if (next !== sw) writeFileSync(SW, next, 'utf8');
  return buildList().length;
}

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const invoked = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const count = writePrecache();
  console.log(`precache  app/sw.js  ·  ${count} files`);
}
