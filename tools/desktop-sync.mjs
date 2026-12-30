#!/usr/bin/env node
/* Lockin — sync the one shared rule engine into the desktop shell.
   Tauri serves a self-contained folder, so `app/shared/core` is copied into
   `desktop/ui/js/core` before every desktop build. The copy is generated and
   gitignored; the source of truth stays in `app/shared/core`. */

import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FROM = join(ROOT, 'app', 'shared', 'core');
const TO = join(ROOT, 'desktop', 'ui', 'js', 'core');

rmSync(TO, { recursive: true, force: true });
mkdirSync(TO, { recursive: true });
cpSync(FROM, TO, {
  recursive: true,
  filter: (src) => !src.endsWith('.test.mjs') && !src.includes(`${join('core', 'pdf')}`),
});

const count = readdirSync(TO).filter((f) => f.endsWith('.js')).length;
console.log(`desktop core synced: ${count} modules -> desktop/ui/js/core`);
