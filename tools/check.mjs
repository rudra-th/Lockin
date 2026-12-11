#!/usr/bin/env node
/* Lockin — repository check.
   Fast, dependency-free sanity checks that run locally and in GitHub Actions.
   It does not replace tests.html; it catches the boring breakages first. */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { versionCodeOf } from './version-code.mjs';
import { releaseSection } from './release-notes.mjs';
import { TOKENS, block, tokensCss } from './tokens.mjs';
import { cosmeticFiles, studyFiles } from './cosmetics.mjs';
import { buildBlock, START as PRECACHE_START, END as PRECACHE_END } from './precache.mjs';
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', '.gradle', 'assets/public']);

/* Git checks text out with the platform's line ending (core.autocrlf), while
   the generators always write LF. Compare content, not the checkout's choice. */
const asText = (text) => text.replace(/\r\n/g, '\n');

const results = [];
let failed = 0;

function pass(message) {
  results.push(`  ok   ${message}`);
}

function fail(message) {
  failed += 1;
  results.push(`  FAIL ${message}`);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (name === 'build' || name === 'node_modules') continue;
      walk(path, out);
    } else {
      out.push(path);
    }
  }
  return out;
}

function rel(path) {
  return relative(ROOT, path).replaceAll('\\', '/');
}

/* ---------- JavaScript parses as an ES module ---------- */

const jsFiles = [
  ...walk(join(ROOT, 'app')),
  ...walk(join(ROOT, 'extension')),
  ...walk(join(ROOT, 'site')),
  ...walk(join(ROOT, 'tools')),
].filter((path) => ['.js', '.mjs'].includes(extname(path)));

let jsBad = 0;
for (const path of jsFiles) {
  try {
    execFileSync(process.execPath, ['--input-type=module', '--check'], {
      input: readFileSync(path, 'utf8'),
      stdio: ['pipe', 'ignore', 'pipe'],
    });
  } catch (err) {
    jsBad += 1;
    fail(`${rel(path)} does not parse\n${String(err.stderr || err.message).trim()}`);
  }
}
if (!jsBad) pass(`${jsFiles.length} JavaScript modules parse`);

/* ---------- relative imports resolve to real files ---------- */

const importSpec = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
let importsChecked = 0;
let importsBad = 0;
for (const path of jsFiles) {
  const source = readFileSync(path, 'utf8');
  for (const match of source.matchAll(importSpec)) {
    importsChecked += 1;
    const spec = match[1].split('?')[0];
    /* The extension is staged with app/shared/core copied in at pack time.
       Pages import `./core/x` or `../core/x`; both become `core/x` in dist. */
    const coreSpec = rel(path).startsWith('extension/') && /(?:^|\/)core\/(.+)$/.exec(spec);
    const target = coreSpec
      ? join(ROOT, 'app', 'shared', 'core', coreSpec[1])
      : join(dirname(path), spec);
    if (!existsSync(target)) {
      importsBad += 1;
      fail(`${rel(path)} imports ${spec} — no such file`);
    }
  }
}
if (!importsBad) pass(`${importsChecked} relative imports resolve`);

/* ---------- named imports are actually exported ----------
   A file can exist and still not export the name an import asks for; that
   fails only when the module is first evaluated (the extension worker, for
   one, would silently stay dead). Parse the export statements and compare. */

const exportCache = new Map();
function exportsOf(file) {
  if (exportCache.has(file)) return exportCache.get(file);
  const source = readFileSync(file, 'utf8');
  const names = new Set();
  let star = false;
  for (const match of source.matchAll(/\bexport\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s+class\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  if (/\bexport\s*\*\s*from\b/.test(source) || /\bexport\s+default\b/.test(source)) star = true;
  const result = { names, star };
  exportCache.set(file, result);
  return result;
}

const namedImport = /\bimport\s*\{([^}]*)\}\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g;
let namesChecked = 0;
let namesBad = 0;
for (const path of jsFiles) {
  const source = readFileSync(path, 'utf8');
  for (const match of source.matchAll(namedImport)) {
    const spec = match[2].split('?')[0];
    const coreSpec = rel(path).startsWith('extension/') && /(?:^|\/)core\/(.+)$/.exec(spec);
    const target = coreSpec
      ? join(ROOT, 'app', 'shared', 'core', coreSpec[1])
      : join(dirname(path), spec);
    if (!existsSync(target)) continue; // reported above
    const { names, star } = exportsOf(target);
    if (star) continue;
    for (const part of match[1].split(',')) {
      const raw = part.trim();
      if (!raw || raw.startsWith('type ')) continue;
      const name = raw.split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      namesChecked += 1;
      if (!names.has(name)) {
        namesBad += 1;
        fail(`${rel(path)} imports { ${name} } from ${spec} — not exported`);
      }
    }
  }
}
if (!namesBad) pass(`${namesChecked} named imports match an export`);


/* ---------- JSON files parse ---------- */

const jsonFiles = [
  join(ROOT, 'package.json'),
  join(ROOT, 'capacitor.config.json'),
  join(ROOT, 'app/manifest.webmanifest'),
  join(ROOT, 'extension/manifest.json'),
];

let jsonBad = 0;
for (const path of jsonFiles) {
  if (!existsSync(path)) continue;
  try {
    JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    jsonBad += 1;
    fail(`${rel(path)} is not valid JSON: ${err.message}`);
  }
}
if (!jsonBad) pass(`${jsonFiles.filter(existsSync).length} JSON files parse`);

/* ---------- CSS braces balance ---------- */

const cssFiles = walk(join(ROOT, 'app/assets/css'))
  .concat(walk(join(ROOT, 'site/assets/css')))
  .concat(walk(join(ROOT, 'extension')))
  .filter((path) => extname(path) === '.css');
let cssBad = 0;
for (const path of cssFiles) {
  const css = readFileSync(path, 'utf8');
  const open = (css.match(/\{/g) || []).length;
  const close = (css.match(/\}/g) || []).length;
  if (open !== close) {
    cssBad += 1;
    fail(`${rel(path)} has ${open} open and ${close} close braces`);
  }
}
if (!cssBad) pass(`${cssFiles.length} CSS files have balanced braces`);

/* ---------- extension tokens match the app ---------- */

try {
  const want = tokensCss();
  const got = existsSync(TOKENS) ? readFileSync(TOKENS, 'utf8') : '';
  if (asText(got) !== asText(want)) fail('extension/ui/tokens.css is stale - run npm run tokens');
  else pass('extension tokens match design.css');
} catch (err) {
  fail(`could not compare extension tokens: ${err.message}`);
}

/* ---------- quiet filters match the registry ---------- */

try {
  const files = cosmeticFiles();
  let stale = 0;
  for (const [path, want] of Object.entries(files)) {
    const file = join(ROOT, 'extension', path);
    const got = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (asText(got) === asText(want)) continue;
    stale += 1;
    fail(`extension/${path} is stale - run npm run cosmetics`);
  }
  const known = new Set(Object.keys(files).map((path) => path.split('/').pop()));
  const dir = join(ROOT, 'extension', 'cosmetics');
  if (existsSync(dir)) {
    const extra = readdirSync(dir).filter((name) => name.endsWith('.css') && !known.has(name));
    if (extra.length) fail(`extension/cosmetics has unused files: ${extra.join(', ')}`);
    if (!extra.length) pass(`${Object.keys(files).length} quiet filters match the registry`);
  }
  if (stale) fail(`${stale} quiet filters stale`);

  const study = studyFiles();
  for (const [path, want] of Object.entries(study)) {
    const file = join(ROOT, 'extension', path);
    const got = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (asText(got) === asText(want)) pass(`${path} matches the study registry`);
    else fail(`extension/${path} is stale - run npm run cosmetics`);
  }
} catch (err) {
  fail(`could not compare quiet filters: ${err.message}`);
}

/* ---------- service worker precache points at real files ---------- */

try {
  const sw = readFileSync(join(ROOT, 'app/sw.js'), 'utf8');
  const block = /const PRECACHE = \[([\s\S]*?)\];/.exec(sw)?.[1] || '';
  const entries = [...block.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  const missing = entries.filter((entry) => !existsSync(join(ROOT, 'app', entry)));
  if (missing.length) fail(`service worker precache misses: ${missing.join(', ')}`);
  else pass(`service worker precache lists ${entries.length} real files`);

  /* The list is generated from the tree. If a module is added or moved and the
     list is not regenerated, the first offline visit cannot open it. */
  const start = sw.indexOf(PRECACHE_START);
  const end = sw.indexOf(PRECACHE_END);
  const actual = start >= 0 && end > start
    ? asText(sw.slice(start, end + PRECACHE_END.length))
    : '';
  if (actual !== asText(buildBlock())) fail('service worker precache is stale - run npm run precache');
  else pass('service worker precache matches the shipped tree');

  /* The worker must never take over on install: a live session would be
     reloaded out from under the user. Only an explicit message may skip. */
  const installBlock = /addEventListener\('install'[\s\S]*?\n\}\);/.exec(sw)?.[0] || '';
  if (/skipWaiting/.test(installBlock)) fail('service worker skips waiting on install');
  else if (!/SKIP_WAITING/.test(sw)) fail('service worker has no SKIP_WAITING message');
  else pass('service worker waits for an explicit update');
} catch (err) {
  fail(`could not read app/sw.js: ${err.message}`);
}

/* ---------- landing page references real assets ---------- */

try {
  const landing = readFileSync(join(ROOT, 'site/index.html'), 'utf8');
  const refs = [...landing.matchAll(/(?:src|href)="\/([^"#?]+)"/g)].map((m) => m[1]);
  /* /downloads/ is produced by tools/pack-site.mjs, so it is not in the tree. */
  const local = [...new Set(refs)].filter((ref) => !ref.startsWith('downloads/'));
  const missing = local.filter((ref) => {
    if (ref.startsWith('screenshots/')) return !existsSync(join(ROOT, 'docs', ref));
    if (ref.startsWith('app/')) return !existsSync(join(ROOT, ref));
    if (ref.startsWith('assets/')) return !existsSync(join(ROOT, 'site', ref));
    return false;
  });
  if (missing.length) fail(`landing page references missing files: ${missing.join(', ')}`);
  else pass(`landing page references ${local.length} real files`);
} catch (err) {
  fail(`could not read site/index.html: ${err.message}`);
}

/* ---------- the root kill switch exists ---------- */

if (!existsSync(join(ROOT, 'site/sw.js'))) {
  fail('site/sw.js is missing — the 1.11.x root worker would keep serving the old app');
} else {
  pass('root service-worker kill switch is present');
}

/* ---------- versions agree ---------- */

try {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));
  const sw = readFileSync(join(ROOT, 'app/sw.js'), 'utf8');
  const index = readFileSync(join(ROOT, 'app/index.html'), 'utf8');
  const gradle = readFileSync(join(ROOT, 'android/app/build.gradle'), 'utf8');
  const ext = JSON.parse(readFileSync(join(ROOT, 'extension/manifest.json'), 'utf8'));
  const expectedCode = versionCodeOf(pkg.version);
  const swVersion = /const VERSION = 'lockin\.v([^']+)'/.exec(sw)?.[1];
  const metaVersion = /<meta name="app-version" content="([^"]+)">/.exec(index)?.[1];
  const gradleName = /versionName "([^"]+)"/.exec(gradle)?.[1];
  const gradleCode = Number(/versionCode (\d+)/.exec(gradle)?.[1]);

  const problems = [];
  if (!swVersion) problems.push('app/sw.js has no lockin.vX.Y.Z VERSION');
  else if (swVersion !== pkg.version) problems.push(`service worker ${swVersion} != package.json ${pkg.version}`);
  if (!metaVersion) problems.push('app/index.html has no app-version meta tag');
  else if (metaVersion !== pkg.version) problems.push(`app-version meta ${metaVersion} != package.json ${pkg.version}`);
  if (lock.version !== pkg.version) problems.push(`package-lock.json ${lock.version} != package.json ${pkg.version}`);
  if (lock.packages?.['']?.version !== pkg.version) problems.push('package-lock.json root package version differs');
  if (!gradleName) problems.push('android/app/build.gradle has no versionName');
  else if (gradleName !== pkg.version) problems.push(`android versionName ${gradleName} != package.json ${pkg.version}`);
  if (!gradleCode) problems.push('android/app/build.gradle has no versionCode');
  else if (gradleCode !== expectedCode) problems.push(`android versionCode ${gradleCode} != expected ${expectedCode} for ${pkg.version}`);
  if (ext.version !== pkg.version) problems.push(`extension manifest ${ext.version} != package.json ${pkg.version}`);

  if (problems.length) fail(problems.join('; '));
  else pass(`version ${pkg.version} agrees across package.json, lock, sw.js, index.html, build.gradle and extension manifest (versionCode ${gradleCode})`);
} catch (err) {
  fail(`version check failed: ${err.message}`);
}

/* ---------- the changelog has a section for this version ---------- */

try {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
  if (releaseSection(pkg.version, changelog)) {
    pass(`CHANGELOG.md has a ${pkg.version} section for the release`);
  } else {
    fail(`CHANGELOG.md has no ## ${pkg.version} section`);
  }
} catch (err) {
  fail(`changelog check failed: ${err.message}`);
}

/* ---------- no stale Plan view references ---------- */

const textFiles = [
  ...walk(join(ROOT, 'app')),
  ...walk(join(ROOT, 'extension')),
  ...walk(join(ROOT, 'docs')),
  join(ROOT, 'README.md'),
]
  /* Release notes may quote the old `#/plan` redirect they introduced. */
  .filter((path) => !rel(path).startsWith('docs/releases/'))
  .filter((path) => ['.js', '.html', '.md', '.json', '.webmanifest'].includes(extname(path)));

const stale = textFiles.filter((path) => /views\/plan\.js|#\/plan\b/.test(readFileSync(path, 'utf8')));
if (stale.length) fail(`stale Plan references in: ${stale.map(rel).join(', ')}`);
else pass('no stale Plan view or #/plan links');

/* ---------- no stale honesty-log product terms in code or UI ---------- */

const productFiles = [
  ...walk(join(ROOT, 'app')),
  ...walk(join(ROOT, 'extension')),
  ...walk(join(ROOT, 'site')),
].filter((path) => ['.js', '.html', '.css', '.json', '.webmanifest'].includes(extname(path)));

/* The migration still deletes `slips`, so bare "slip" is allowed there. These
   are the product words that must never come back into the UI or logic. */
const banned = /Honesty Log|clean[- ]day|earned exit|rescue|\bStrict Mode\b|minClean|exitGraceMin|dayClean|streakUpTo|settings\.strict\b/;
const migration = /^\s*delete\s+raw\.(slips|settings\.(strict|minClean|exitGraceMin));/;
function hasStaleTerm(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .some((line) => banned.test(line) && !migration.test(line));
}
const staleTerms = productFiles.filter(hasStaleTerm);
if (staleTerms.length) fail(`stale honesty-log terms in: ${staleTerms.map(rel).join(', ')}`);
else pass('no stale honesty-log terms in app, extension or site');

/* ---------- extension manifest ---------- */

try {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'extension/manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3) fail('extension manifest is not MV3');
  else pass('extension manifest is MV3');
  const worker = manifest.background?.service_worker;
  if (!worker || !existsSync(join(ROOT, 'extension', worker))) {
    fail(`extension service worker missing: ${worker || '(none)'}`);
  } else {
    pass(`extension service worker ${worker} exists`);
  }
  const required = [
    'storage', 'alarms', 'tabs', 'idle', 'contextMenus', 'sidePanel',
    'declarativeNetRequest',
  ];
  const missing = required.filter((p) => !(manifest.permissions || []).includes(p));
  if (missing.length) fail(`extension permissions missing: ${missing.join(', ')}`);
  else pass('extension permissions include storage, alarms, tabs, idle, menus, side panel and DNR');

  const entries = [
    manifest.action?.default_popup,
    manifest.side_panel?.default_path,
    manifest.options_ui?.page,
    'trust/index.html',
    ...(manifest.web_accessible_resources || []).flatMap((r) => r.resources || []),
  ].filter((entry) => entry && !entry.includes('*'));
  for (const entry of entries) {
    if (!existsSync(join(ROOT, 'extension', entry))) fail(`extension entry point missing: ${entry}`);
  }
  if (entries.length && entries.every((entry) => existsSync(join(ROOT, 'extension', entry)))) {
    pass(`extension entry points exist (${entries.length})`);
  }
  if (manifest.side_panel && !(manifest.permissions || []).includes('sidePanel')) {
    fail('side_panel is declared without the sidePanel permission');
  }
} catch (err) {
  fail(`extension manifest check failed: ${err.message}`);
}

/* ---------- type scale ---------- */

try {
  const design = readFileSync(join(ROOT, 'app/assets/css/design.css'), 'utf8');
  const want = {
    meta: 0.75, small: 0.8125, control: 0.875, body: 1,
    lead: 1.25, title: 1.75, display: 2.125, hero: 3.625,
  };
  const got = (name) => {
    const raw = new RegExp(`--fs-${name}:\\s*([0-9.]+)rem`).exec(design)?.[1];
    return raw === undefined ? null : Number(raw);
  };
  const missing = Object.entries(want).filter(([name, value]) => got(name) !== value);

  const mustUse = [
    ['h1 {', 'title'], ['.app-head h1 {', 'title'], ['.app-head .sub {', 'small'],
    ['.eyebrow {', 'meta'], ['.hero-label {', 'meta'], ['.muted {', 'small'], ['.tiny {', 'meta'],
    ['.tabbar button {', 'meta'], ['.card > h2,', 'meta'], ['.btn {', 'control'],
    ['.hero-num b {', 'hero'], ['.hero-num span {', 'control'],
  ];
  const notUsing = mustUse.filter(([selector, token]) =>
    !block(design, selector).includes(`var(--fs-${token})`));

  if (missing.length) {
    fail(`type scale: missing or wrong --fs-* token(s): ${missing.map(([n]) => n).join(', ')}`);
  } else if (notUsing.length) {
    fail(`type scale: ${notUsing.map(([s]) => s.replace(/\s*\{$/, '')).join(', ')} still set type in px`);
  } else {
    pass('type scale: eight tokens, shared classes on the scale');
  }

  const literal = (design.match(/font(?:-size)?:[^;{}]*?[0-9.]+px/g) || []).length;
  results.push(`  note design.css still sets ${literal} type declarations in px (target 0 at 2.3.0)`);

  /* Keyboard focus must be visible on every control, and the tab bar's edge
     would clip an outward ring. The global ring predates this check; it lives
     in app.css beside the `[tabindex='-1']` opt-out. */
  const app = readFileSync(join(ROOT, 'app/assets/css/app.css'), 'utf8');
  const ring = /:focus-visible[^{]*\{[^}]*outline:\s*2px solid var\(--acc\)/.test(app + design);
  const tabRing = /\.tabbar button:focus-visible\s*\{[^}]*outline-offset:\s*-3px/.test(design);
  if (!ring || !tabRing) fail('focus ring: global :focus-visible rule or tab-bar offset missing');
  else pass('focus ring: global rule present, tab bar inset');
} catch (err) {
  fail(`type-scale check failed: ${err.message}`);
}

/* ---------- report ---------- */

console.log('Lockin check');
console.log(results.join('\n'));
if (failed) {
  console.error(`\n${failed} check${failed === 1 ? '' : 's'} failed.`);
  process.exit(1);
}
console.log('\nAll checks passed.');
