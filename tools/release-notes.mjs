#!/usr/bin/env node
/* Lockin - the text of a GitHub release, taken from the changelog.

   GitHub's "generate release notes" builds the body out of commit subjects,
   which means a Dependabot bump becomes the first thing a reader sees in the
   app's update panel. The changelog is the curated version of the same story,
   so the release body is sliced straight out of CHANGELOG.md instead.

   Writes, for `package.json`'s version:
     dist/release-notes.md   the `## <version>` section, heading removed
     dist/release-name.txt   "Lockin <version> - <first section heading>"

   Both are consumed by .github/workflows/release.yml. Import `releaseSection`
   from a check without writing anything: main() only runs on direct use. */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The changelog section for `version`, without its own `##` heading, or ''. */
export function releaseSection(version, changelog) {
  const text = String(changelog).replace(/\r\n/g, '\n');
  const heading = new RegExp(`^##\\s+${escapeRe(version)}(?:\\s|$)[^\\n]*$`, 'm');
  const match = heading.exec(text);
  if (!match) return '';
  const rest = text.slice(match.index + match[0].length);
  const next = rest.search(/^##\s+/m);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

/** "Lockin <version> - <first section heading>", matching the v2.3.0 style. */
export function releaseName(version, body) {
  const first = /^###\s+(.+)$/m.exec(body);
  const heading = first ? first[1].trim().replace(/[.:]$/, '') : '';
  const tagline = heading ? heading[0].toLowerCase() + heading.slice(1) : '';
  return tagline ? `Lockin ${version} - ${tagline}` : `Lockin ${version}`;
}

function main() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
  const body = releaseSection(pkg.version, changelog);

  if (!body) {
    console.error(`CHANGELOG.md has no ## ${pkg.version} section`);
    process.exitCode = 1;
    return;
  }

  const name = releaseName(pkg.version, body);
  const dist = join(ROOT, 'dist');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, 'release-notes.md'), `${body}\n`);
  writeFileSync(join(dist, 'release-name.txt'), `${name}\n`);
  console.log(`  notes  dist/release-notes.md (${body.split('\n').length} lines)`);
  console.log(`  name   ${name}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
