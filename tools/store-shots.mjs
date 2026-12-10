#!/usr/bin/env node
/* Lockin - the Orion Store gallery.

   Five phone screenshots at exactly 1080x1920, taken from the app itself
   rather than cropped from a desktop browser. A 360x640 viewport at device
   scale 3 is 1080x1920 on the nose, which is the size Orion's gallery wants.

   The screens are seeded from the trial's demo week (blocks, sessions, per-app
   time) into the real store under a plain name, so there is no trial banner
   and no "Test Account" in the shots. Nothing here talks to the network.

   Usage:
     npm run store:shots              five shots into docs/store/shots/
     npm run store:shots -- --draft   every route into docs/store/shots/.draft

   Zero dependencies: Node's built-in http server and WebSocket, same as
   tools/design-check.mjs. */

import { createServer } from 'node:http';
import { readFile, mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, openSync, closeSync, readFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const APP = join(ROOT, 'app');
const OUT = join(ROOT, 'docs', 'store', 'shots');

/* 360x640 at 3x is exactly 1080x1920. Do not "improve" this to a taller
   phone: the gallery is a 9:16 slot and the app has a compact pass that
   keeps everything reachable at this height. */
const VIEW = { width: 360, height: 640, scale: 3 };

/* The gallery, in order. Each entry is the file Orion reads and the route
   that fills it. `control` and `progress` are captured in a draft run too, so
   a future listing can swap them in without touching this tool. */
const SHOTS = [
  { name: '01-today', route: 'home' },
  { name: '02-plan', route: 'schedule' },
  { name: '03-focus', route: 'focus' },
  { name: '04-screen-time', route: 'screen-time' },
  { name: '05-you', route: 'settings' },
];

/* The trial is a demo *account*, and its banner and "Test Account" name have
   no place in a store listing. Seed with the trial's own week, then move it
   into the real store under a plain name and the Study look. Nothing else is
   invented: the blocks, sessions and per-app time all come from trial.js. */
const SEED_FN = `(async () => {
  const { trialSeed } = await import('/assets/js/trial.js');
  const state = trialSeed();
  state.profile = { ...state.profile, name: 'Aarav' };
  state.settings = { ...state.settings, theme: 'dark', look: 'study', accent: 'lime' };
  localStorage.setItem('lockin.store.v1', JSON.stringify(state));
  return 'seeded';
})()`;

const draft = process.argv.includes('--draft');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/* ---------- a very small CDP client ---------- */

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
      }, 30000);
    });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await sleep(80);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/* ---------- serving app/ ---------- */

function serve() {
  const server = createServer(async (req, res) => {
    let path = decodeURIComponent((req.url || '/').split('?')[0]);
    if (path.endsWith('/')) path += 'index.html';
    const file = join(APP, path);
    if (!file.startsWith(APP)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store, no-cache, must-revalidate',
        'service-worker-allowed': '/',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/* ---------- browser discovery and launch ---------- */

function findBrowsers() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.filter((p) => existsSync(p));
  for (const name of ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'msedge']) {
    try {
      const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], {
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString().trim().split(/\r?\n/)[0];
      if (out && existsSync(out) && !found.includes(out)) found.push(out);
    } catch { /* not on PATH */ }
  }
  return found;
}

function browserArgs(profile) {
  return [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--disable-extensions',
    '--mute-audio',
    ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    'about:blank',
  ];
}

async function startBrowser(exe, profile) {
  const portFile = join(profile, 'DevToolsActivePort');
  const logFile = join(profile, `browser-${Date.now()}.log`);
  await rm(portFile, { force: true }).catch(() => {});
  const log = openSync(logFile, 'a');
  const browser = spawn(exe, browserArgs(profile), { stdio: ['ignore', log, log], windowsHide: true });
  let exited = null;
  browser.on('exit', (code, signal) => { exited = signal || `code ${code}`; });

  try {
    await waitFor(() => existsSync(portFile) || exited !== null, 'browser to start', 30000).catch(() => {});
    if (!existsSync(portFile)) {
      const said = readFileSync(logFile, 'utf8').trim().split(/\r?\n/).slice(-3).join(' | ');
      try { closeSync(log); } catch { /* already closed */ }
      try { browser.kill(); } catch { /* already gone */ }
      return { error: `${exe} did not open a debugging port${exited ? ` (exited ${exited})` : ''}${said ? `: ${said.slice(0, 300)}` : ''}` };
    }
    const [debugPort, wsPath] = (await readFile(portFile, 'utf8')).trim().split('\n');
    const cdp = new CDP(new WebSocket(`ws://127.0.0.1:${debugPort}${wsPath.trim()}`));
    await new Promise((resolve, reject) => {
      cdp.ws.addEventListener('open', resolve, { once: true });
      cdp.ws.addEventListener('error', reject, { once: true });
    });
    try { closeSync(log); } catch { /* already closed */ }
    return { browser, cdp };
  } catch (error) {
    try { closeSync(log); } catch { /* already closed */ }
    try { browser.kill(); } catch { /* already gone */ }
    return { error: `${exe}: ${error.message}` };
  }
}

/* ---------- main ---------- */

async function main() {
  const exes = findBrowsers();
  if (!exes.length) {
    console.error('no Chrome, Edge or Chromium found - set CHROME_PATH');
    process.exitCode = 1;
    return;
  }

  const { server, port } = await serve();
  let browser = null;
  let cdp = null;
  const problems = [];

  for (const exe of exes) {
    const dir = await mkdtemp(join(tmpdir(), 'lockin-shots-'));
    const started = await startBrowser(exe, dir);
    if (started.browser) {
      browser = started.browser;
      cdp = started.cdp;
      break;
    }
    problems.push(started.error);
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  if (!browser) {
    console.error(`no browser would start - ${problems.join('; ')}`);
    await new Promise((resolve) => server.close(resolve));
    process.exitCode = 1;
    return;
  }

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  }, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: VIEW.width,
    height: VIEW.height,
    deviceScaleFactor: VIEW.scale,
    mobile: true,
  }, sessionId);

  const evaluate = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'page exception');
    return res.result.value;
  };

  const dir = draft ? join(OUT, '.draft') : OUT;
  await mkdir(dir, { recursive: true });

  const origin = `http://127.0.0.1:${port}`;
  const shots = draft
    ? ['home', 'schedule', 'focus', 'screen-time', 'control', 'progress', 'settings']
      .map((route) => ({ name: route, route }))
    : SHOTS;

  const written = [];
  try {
    /* 1. let the app boot once (registers its service worker and fonts), then
       move the trial week into the real store under a neutral name. */
    await cdp.send('Page.navigate', { url: `${origin}/?trial=1#/home` }, sessionId);
    await waitFor(async () => evaluate('document.readyState === "complete"'), 'load');
    await waitFor(async () => evaluate('document.body.dataset.view === "home"'), 'trial home');
    await sleep(400);
    const seeded = await evaluate(SEED_FN);
    if (seeded !== 'seeded') throw new Error(`could not seed the store: ${seeded}`);

    /* 2. the real app, no trial banner, from here on. */
    await cdp.send('Page.navigate', { url: `${origin}/#/${shots[0].route}` }, sessionId);
    await waitFor(async () => evaluate('document.readyState === "complete"'), 'load');
    await waitFor(
      async () => evaluate(`document.body.dataset.view === ${JSON.stringify(shots[0].route)}`),
      `route ${shots[0].route}`,
    );
    await evaluate('document.fonts.ready.then(() => true)');

    for (const [index, shot] of shots.entries()) {
      if (index > 0) {
        await evaluate(`location.hash = '#/${shot.route}'`);
        await waitFor(
          async () => evaluate(`document.body.dataset.view === ${JSON.stringify(shot.route)}`),
          `route ${shot.route}`,
        );
      }
      /* Fonts first, then the opening transitions, then a scroll to the top
         so a remembered position from the previous route cannot leak in. */
      await sleep(700);
      await evaluate(`
        (() => {
          const view = document.getElementById('view');
          if (view) view.scrollTop = 0;
          window.scrollTo(0, 0);
          return true;
        })()
      `);
      await sleep(250);

      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
      }, sessionId);
      const file = join(dir, `${shot.name}.png`);
      await writeFile(file, Buffer.from(data, 'base64'));
      written.push(file);
      console.log(`  shot  ${shot.name.padEnd(14)} ${shot.route}`);
    }
  } finally {
    try { browser.kill(); } catch { /* already gone */ }
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\n${written.length} shots in ${dir}`);
  const missing = SHOTS.filter((s) => !written.some((f) => f.endsWith(`${s.name}.png`)));
  if (!draft && missing.length) {
    console.error(`missing: ${missing.map((s) => s.name).join(', ')}`);
    process.exitCode = 1;
  }
}

await main();
