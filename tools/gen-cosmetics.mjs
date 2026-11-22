#!/usr/bin/env node
/* Lockin — generate extension/cosmetics/*.css from the quiet registry.
 *
 * The registry in app/shared/core/cosmetics.js is the only source of truth:
 * the worker registers these files, options describes them, and the
 * self-check fails when a file drifts. Run after editing a selector.
 *
 *   npm run cosmetics
 */

import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cosmeticFiles, studyFiles } from './cosmetics.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'extension', 'cosmetics');
const files = cosmeticFiles();

await mkdir(DIR, { recursive: true });
for (const [path, css] of Object.entries(files)) {
  const name = path.split('/').pop();
  await writeFile(join(DIR, name), css);
}

/* Study-only is a generated file too: the selectors are a list, not a secret,
   and the check fails if the file drifts from the registry. */
for (const [path, css] of Object.entries(studyFiles())) {
  const file = join(ROOT, 'extension', path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, css);
}

/* A selector that was renamed or dropped must not leave its old file behind:
   a stale file is a rule the worker no longer registers and a reviewer can no
   longer trust. */
const keep = new Set(Object.keys(files).map((path) => path.split('/').pop()));
for (const name of await readdir(DIR)) {
  if (!name.endsWith('.css') || keep.has(name)) continue;
  await rm(join(DIR, name), { force: true });
}

console.log(`cosmetics  ${keep.size} files  ·  registered only when a family is on`);
