#!/usr/bin/env node
/* Lockin - the Orion catalog update request.

   Orion only refreshes the tag and APK from GitHub. The name, description,
   icon and screenshots live in Orion-Data/apps.json and change through an
   "App Update" issue with a fenced JSON payload. This builds that issue from
   docs/store/orion-entry.json so the payload can never drift from the listing
   source, and fails loudly if the description has the double-escaped newlines
   that made the live catalog print a literal \n.

   Usage: node tools/orion-issue.mjs
   Then:  gh issue create --repo RookieEnough/Orion-Data \
            --title "App Update - Lockin (Android)" \
            --body-file docs/store/orion-issue.md */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const entry = JSON.parse(readFileSync(join(ROOT, 'docs', 'store', 'orion-entry.json'), 'utf8'));

/* Only the fields that changed. Version and the APK stay automatic. */
const payload = {
  id: entry.id,
  name: entry.name,
  description: entry.description,
  icon: entry.icon,
  screenshots: entry.screenshots,
  releaseKeyword: entry.releaseKeyword,
  author: entry.author,
  size: entry.size,
};

if (payload.description.includes('\\n')) {
  throw new Error('description contains a literal backslash-n; it must hold real newlines');
}
if (!payload.description.includes('\n')) {
  throw new Error('description has no line breaks');
}
if (!Array.isArray(payload.screenshots) || payload.screenshots.length < 3) {
  throw new Error('expected at least three screenshots');
}

const fence = '```';
const textBlock = (text) => `${fence}text\n${text}\n${fence}`;

const lines = [
  '### App Update Request',
  '',
  `- App ID: ${entry.id}`,
  '- Platform: **Android**',
  '- Fields: **Name, description, icon, screenshots, release keyword, author, size**',
  '',
  '### Suggested values',
  '',
  '**Name**',
  '',
  textBlock(entry.name),
  '',
  '**Description**',
  '',
  textBlock(entry.description),
  '',
  '**Icon**',
  '',
  textBlock(entry.icon),
  '',
  '**Screenshots** (in order)',
  '',
  textBlock(entry.screenshots.join('\n')),
  '',
  '**Release keyword**',
  '',
  textBlock(entry.releaseKeyword),
  '',
  '**Author**',
  '',
  textBlock(entry.author),
  '',
  '**Size**',
  '',
  textBlock(entry.size),
  '',
  '### Reason',
  '',
  'The listing predates 3.0.0. Its description was stored double-escaped, so readers see a literal backslash-n instead of paragraph breaks; the screenshots and icon are from the old UI; and the release keyword matches any APK, not just the release build. The new description also explains the Play Protect prompt people see when they install outside Play.',
  '',
  '### Automation payload',
  '',
  `${fence}json`,
  JSON.stringify(payload, null, 2),
  fence,
  '',
];

writeFileSync(join(ROOT, 'docs', 'store', 'orion-issue.md'), lines.join('\n'));

/* Prove the payload survives the workflow's extractor: first fenced block that
   parses as JSON must be this one, and its description must hold newlines. */
const blocks = [...lines.join('\n').matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
const chosen = blocks.map((m) => {
  try { return JSON.parse(m[1].trim()); } catch { return null; }
}).find(Boolean);
if (!chosen || chosen.id !== entry.id) throw new Error('the automation payload is not the first valid JSON block');
if (!chosen.description.includes('\n')) throw new Error('payload description lost its newlines');

console.log(`  issue   docs/store/orion-issue.md`);
console.log(`  payload ${chosen.id} - ${chosen.name}`);
console.log(`  lines   ${chosen.description.split('\n').length} description lines`);
