#!/usr/bin/env node
/* Stage the GitHub Pages copy of the site in dist/pages from dist/site.

   The same build is served at the root on Surge and under /Lockin/ on
   GitHub Pages (gh-pages branch, built from this folder). Only the host and
   root-absolute links differ: canonical/share URLs, asset and download
   links, the app's install links and the site manifest path. Run
   `npm run pack:site` first, then this, then publish dist/pages on the
   gh-pages branch. */

import { rm, mkdir, cp, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const SRC = path.join(DIST, 'site');
const OUT = path.join(DIST, 'pages');
const LIVE = 'https://lockin.surge.sh';
const PAGES = 'https://rudra-th.github.io/Lockin';
const TEXT = new Set(['.html', '.css', '.js', '.json', '.txt', '.xml', '.webmanifest']);

const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function dirSize(dir) {
  let total = 0;
  for (const file of await walk(dir)) total += (await stat(file)).size;
  return total;
}

if (!existsSync(SRC)) {
  console.error('missing dist/site - run npm run pack:site first');
  process.exit(1);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await cp(SRC, OUT, { recursive: true });

/* Surge uses CNAME; GitHub Pages serves under the repository path. */
for (const drop of ['CNAME', path.join('app', 'CNAME')]) {
  await rm(path.join(OUT, drop), { force: true });
}
await writeFile(path.join(OUT, '.nojekyll'), '');

let changed = 0;
for (const file of await walk(OUT)) {
  if (!TEXT.has(path.extname(file))) continue;
  const rel = path.relative(OUT, file).split(path.sep).join('/');
  const before = await readFile(file, 'utf8');
  let text = before;

  /* Canonicals, og:url/og:image, share text, update manifest and the
     settings link all name the live origin. */
  text = text.split(LIVE).join(PAGES);

  if (rel.endsWith('.html')) {
    /* href="/app/", src="/assets/...", href="/", action="/actions/..." */
    text = text.replace(/(\b(?:href|src|action|poster)=")\/(?!\/|Lockin\/)/g, '$1/Lockin/');
  } else if (rel.endsWith('.css')) {
    text = text.replace(/(url\(\s*['"]?)\/(?!\/|Lockin\/)/g, '$1/Lockin/');
  } else if (rel.endsWith('.js')) {
    /* Links the app builds as strings rather than markup. Space paths
       (`'/' + path`) and external-path rules must stay untouched. */
    text = text.replace(/(['"])(\/downloads\/)/g, '$1/Lockin$2');
    text = text.replace(/(['"])(\/#)/g, '$1/Lockin$2');
    if (rel === 'assets/js/landing.js') {
      text = text.replace(/location\.pathname === '\/'/, "location.pathname === '/Lockin/'");
      text = text.replace(/location\.replace\('\/app\/'\)/, "location.replace('/Lockin/app/')");
    }
  } else if (rel === 'downloads/site.json') {
    const data = JSON.parse(text);
    for (const key of ['apk', 'zip', 'desktop', 'desktopPortable']) {
      const value = String(data[key] || '');
      if (value.startsWith('/') && !value.startsWith('/Lockin/')) data[key] = `/Lockin${value}`;
    }
    text = `${JSON.stringify(data, null, 2)}\n`;
  }

  if (text !== before) {
    await writeFile(file, text);
    changed += 1;
  }
}

const kb = ((await dirSize(OUT)) / 1024).toFixed(0);
console.log(`packed  dist/pages  ·  ${kb} KB  ·  v${pkg.version}  ·  ${changed} files rewritten`);
console.log('publish dist/pages on the gh-pages branch');
