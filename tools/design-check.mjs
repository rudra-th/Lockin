#!/usr/bin/env node
/* Lockin - design floor check.
   Guards the rules the 2026-11-07 audit established:
     - no horizontal overflow at 375 or 390
     - no visible text below 12px
     - every control reaches an effective 44px target
   It drives a real headless browser (Chrome, Edge or Chromium) over the
   DevTools protocol, because a CSS scan cannot tell a decorative 22px glyph
   from a control that is hit-expanded to 44px with a pseudo-element.

   Usage:
     npm run design:check
     npm run design:check -- --require-browser   (CI: fail if no browser)

   Zero dependencies: Node's built-in http server and WebSocket. */

import { createServer } from 'node:http';
import { readFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { existsSync, openSync, closeSync, readFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const APP = join(ROOT, 'app');
const WIDTHS = [390, 375, 360, 320];
const ROUTES = ['home', 'plan', 'focus', 'control', 'progress', 'settings', 'screen-time'];
const VIEW_FOR = { plan: 'schedule' };
const requireBrowser = process.argv.includes('--require-browser');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.apk': 'application/vnd.android.package-archive',
};

/* ---------- a tiny static server for app/ and site/ ---------- */

/* `mounts` mirrors the deployed layout: the landing page lives at /, the app
   at /app/. Without the /app/ mount the landing page's fonts (served from
   /app/assets/fonts/) 404 and every measurement is taken on a fallback face. */
function serve(root = APP, mounts = {}) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let path = decodeURIComponent(url.pathname);
    if (path.endsWith('/')) path += 'index.html';
    let base = root;
    for (const [prefix, dir] of Object.entries(mounts)) {
      if (path.startsWith(prefix)) {
        base = dir;
        path = path.slice(prefix.length - 1);
        break;
      }
    }
    const file = join(base, path);
    if (!file.startsWith(base)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('not a file');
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

/* ---------- browser discovery ---------- */

/* Every plausible browser, in the order we would rather use them. Returning
   the whole list lets the launcher fall back when the first one exists but
   refuses to start (a snap stub shadowing Chrome, for instance). */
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
  /* CI images usually put the browser on PATH but not where we guessed. */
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

/* ---------- the audit itself, run inside the page ---------- */

const AUDIT_FN = String.raw`
window.__lockinAudit = async function (opts = {}) {
  const html = document.documentElement;
  const before = html.style.fontSize;
  if (opts.rootPx) {
    html.style.fontSize = opts.rootPx + 'px';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  try {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const TARGET = '#view button, #view a[href], #view [role=button], #view [role=switch], #view input[type=checkbox], .tabbar button';
  const visible = (n) => {
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = n.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const label = (n) => String(n.className || n.tagName).split(/\s+/).slice(0, 2).join('.').slice(0, 30);

  await document.fonts.ready;
  await sleep(120);

  const W = window.innerWidth;
  /* #view is a scroll container, so content that overflows it sideways never
     reaches documentElement.scrollWidth. Ask the container too, or a screen
     that scrolls sideways reports zero. */
  const scroller = document.getElementById('view');
  const overflow = Math.max(
    document.documentElement.scrollWidth, document.body.scrollWidth,
    scroller ? scroller.scrollWidth : 0,
  ) - W;

  /* When a screen does overflow, name the elements that stick out; a bare
     pixel count sends the next reader hunting. */
  const wide = [];
  if (overflow > 0) {
    for (const n of document.querySelectorAll('#view *')) {
      const r = n.getBoundingClientRect();
      if (r.width > 0 && (r.right > W + 0.5 || r.left < -0.5)) {
        wide.push({ cls: label(n), left: Math.round(r.left), right: Math.round(r.right) });
      }
    }
  }

  const tiny = [];
  for (const n of document.querySelectorAll('#view *')) {
    if (n.children.length) continue;
    if (!n.textContent.trim()) continue;
    if (n.closest('[aria-hidden="true"], svg')) continue;
    if (!visible(n)) continue;
    const fs = parseFloat(getComputedStyle(n).fontSize);
    if (fs < 11.99) tiny.push({ cls: label(n), fs: Math.round(fs * 100) / 100, text: n.textContent.trim().slice(0, 24) });
  }

  const bring = async (n) => {
    n.scrollIntoView({ block: 'center', behavior: 'instant' });
    await sleep(50);
    const r = n.getBoundingClientRect();
    const view = document.getElementById('view');
    if (view && (r.top < 70 || r.bottom > window.innerHeight - 120)) {
      const delta = r.top < 70 ? r.top - 90 : r.bottom - (window.innerHeight - 140);
      view.scrollTo({ top: view.scrollTop + delta, behavior: 'instant' });
      await sleep(50);
    }
  };

  const small = [];
  for (const n of document.querySelectorAll(TARGET)) {
    if (!visible(n)) continue;
    await bring(n);
    const r = n.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const reach = (dx, dy) => {
      let d = 0;
      for (let k = 2; k <= 24; k += 2) {
        const px = cx + dx * k;
        const py = cy + dy * k;
        if (px < 1 || py < 1 || px > window.innerWidth - 1 || py > window.innerHeight - 1) break;
        const hit = document.elementFromPoint(px, py);
        if (hit && (hit === n || n.contains(hit))) d = k;
        else break;
      }
      return d;
    };
    const left = reach(-1, 0);
    const right = reach(1, 0);
    const up = reach(0, -1);
    const down = reach(0, 1);
    const ew = r.width + left + right;
    const eh = r.height + up + down;
    if (ew < 43.5 || eh < 43.5) {
      small.push({
        cls: label(n),
        text: (n.getAttribute('aria-label') || n.textContent || '').trim().slice(0, 20),
        w: Math.round(r.width), h: Math.round(r.height),
        ew: Math.round(ew), eh: Math.round(eh),
      });
    }
  }

  return { overflow: Math.round(overflow), tiny, small, wide: wide.slice(0, 5) };
  } finally { html.style.fontSize = before; }
};

window.__lockinFilm = async function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const scenes = [];
  const collect = async (name) => {
    const a = await window.__lockinAudit();
    const step = document.querySelector('.film-step');
    scenes.push({
      scene: step ? step.textContent.trim() : name,
      title: (document.querySelector('.film-title') || {}).textContent || '',
      ...a,
    });
  };
  await sleep(300);
  await collect('01');
  for (let i = 0; i < 10; i++) {
    if (document.body.dataset.view !== 'start') break;
    let primary = [...document.querySelectorAll('#view .btn-primary')]
      .filter((n) => n.offsetParent !== null && !n.disabled);
    if (!primary.length) {
      const card = document.querySelector('#view .exam-card');
      if (card) { card.click(); await sleep(250); }
      primary = [...document.querySelectorAll('#view .btn-primary')]
        .filter((n) => n.offsetParent !== null && !n.disabled);
    }
    if (!primary.length) break;
    primary[primary.length - 1].click();
    await sleep(650);
    /* The last scene opens the plan, so the film is over when the Plan page
       takes the screen; do not record it as a sixth film scene. */
    if (document.body.dataset.view === 'start') await collect(String(i + 2).padStart(2, '0'));
  }
  return scenes;
};
`;

/* ---------- main ---------- */

const results = [];
let failed = 0;
const pass = (m) => results.push(`  ok   ${m}`);
const fail = (m) => { failed += 1; results.push(`  FAIL ${m}`); };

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
    // Hosted runners restrict unprivileged user namespaces; the test browser
    // has no profile worth protecting.
    ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    'about:blank',
  ];
}

/* Launch one browser and wait for its DevTools port. Returns the browser and
   a connected client, or the reason it did not come up — including the last
   lines it printed, which is the only way to know why a hosted runner's
   browser refuses to start. */
async function startBrowser(exe, profile) {
  const portFile = join(profile, 'DevToolsActivePort');
  const logFile = join(profile, `browser-${Date.now()}.log`);
  await rm(portFile, { force: true }).catch(() => {});
  const log = openSync(logFile, 'a');
  let logClosed = false;
  const shut = () => {
    if (logClosed) return;
    logClosed = true;
    try { closeSync(log); } catch { /* already closed */ }
  };
  const browser = spawn(exe, browserArgs(profile), {
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  let exited = null;
  browser.on('exit', (code, signal) => { exited = signal || `code ${code}`; });

  try {
    /* A cold runner can take a while to unpack and start Chrome; 30s is
       generous enough that a slow start is not reported as a broken setup. */
    await waitFor(() => existsSync(portFile) || exited !== null, 'browser to start', 30000).catch(() => {});
    if (!existsSync(portFile)) {
      const said = readFileSync(logFile, 'utf8').trim().split(/\r?\n/).slice(-3).join(' | ');
      shut();
      try { browser.kill(); } catch { /* already gone */ }
      return { error: `${exe} did not open a debugging port${exited ? ` (exited ${exited})` : ''}${said ? `: ${said.slice(0, 300)}` : ''}` };
    }
    const [debugPort, wsPath] = (await readFile(portFile, 'utf8')).trim().split('\n');
    const cdp = new CDP(new WebSocket(`ws://127.0.0.1:${debugPort}${wsPath.trim()}`));
    await new Promise((resolve, reject) => {
      cdp.ws.addEventListener('open', resolve, { once: true });
      cdp.ws.addEventListener('error', reject, { once: true });
    });
    shut();
    return { browser, cdp };
  } catch (error) {
    shut();
    try { browser.kill(); } catch { /* already gone */ }
    return { error: `${exe}: ${error.message}` };
  }
}

async function main() {
  const exes = findBrowsers();
  if (!exes.length) {
    const message = 'design check skipped - no Chrome, Edge or Chromium found (set CHROME_PATH)';
    if (requireBrowser) {
      fail(message);
      return;
    }
    console.log(message);
    return;
  }

  const { server, port } = await serve();

  let cdp;
  let browser;
  let profile = null;
  let siteServer = null;
  const launchProblems = [];
  /* A fresh profile per attempt: a browser that died on startup can leave a
     SingletonLock behind, and the next one would refuse to use the directory. */
  for (const exe of exes) {
    const dir = await mkdtemp(join(tmpdir(), 'lockin-design-'));
    const started = await startBrowser(exe, dir);
    if (started.browser) { browser = started.browser; cdp = started.cdp; profile = dir; break; }
    launchProblems.push(started.error);
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  if (!browser) {
    fail(`no browser would start - ${launchProblems.join('; ')}`);
    await new Promise((resolve) => server.close(resolve));
    return;
  }

  try {
    const open = async (contextId, reduce = true) => {
      const params = { url: 'about:blank' };
      if (contextId) params.browserContextId = contextId;
      const { targetId } = await cdp.send('Target.createTarget', params);
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      if (reduce) {
        await cdp.send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        }, sessionId);
      }
      /* DESIGN_CPU_THROTTLE=6 reproduces a slow CI runner locally, so a
         timing assumption that only holds on a fast laptop shows up here. */
      const throttle = Number(process.env.DESIGN_CPU_THROTTLE || 0);
      if (throttle > 1) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle }, sessionId);
      }
      return { targetId, sessionId };
    };

    const evaluate = async (sessionId, expression) => {
      const res = await cdp.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      }, sessionId);
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'page exception');
      return res.result.value;
    };

    const metrics = (sessionId, width) => cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height: 844, deviceScaleFactor: 2, mobile: true,
    }, sessionId);

    const goto = async (sessionId, url, route) => {
      await cdp.send('Page.navigate', { url }, sessionId);
      await waitFor(async () => evaluate(sessionId, 'document.readyState === "complete"'), 'load');
      if (route) {
        await waitFor(
          async () => evaluate(sessionId, `document.body.dataset.view === ${JSON.stringify(VIEW_FOR[route] || route)}`),
          `route ${route}`,
        );
      }
      await evaluate(sessionId, AUDIT_FN + 'true');
      await sleep(450);
    };

    /* 1. the opening film, in a clean storage context at 390 */
    const { browserContextId } = await cdp.send('Target.createBrowserContext');
    const film = await open(browserContextId);
    await metrics(film.sessionId, 390);
    const base = `http://127.0.0.1:${port}/`;
    await goto(film.sessionId, `${base}#/start`);
    const scenes = await evaluate(film.sessionId, 'window.__lockinFilm()');
    const finish = await evaluate(film.sessionId, 'document.body.dataset.view');
    if (finish !== 'schedule') fail(`film did not finish on Plan (ended on ${finish})`);
    for (const s of scenes) {
      const name = `film ${s.scene}${s.title ? ` "${s.title.slice(0, 28)}"` : ''}`;
      if (s.overflow > 0) fail(`${name}: ${s.overflow}px horizontal overflow`);
      if (s.tiny.length) fail(`${name}: ${s.tiny.length} text node(s) < 12px - ${s.tiny.map((t) => `${t.cls} ${t.fs}px "${t.text}"`).join(', ').slice(0, 200)}`);
      if (s.small.length) fail(`${name}: ${s.small.length} control(s) < 44px - ${s.small.map((t) => `${t.cls} ${t.w}x${t.h} (effective ${t.ew}x${t.eh})`).join(', ').slice(0, 200)}`);
      if (!s.overflow && !s.tiny.length && !s.small.length) pass(`${name}: floors held`);
    }
    await cdp.send('Target.disposeBrowserContext', { browserContextId });

    /* 2. the seven routes, trial data, at each width */
    const main = await open();
    await goto(main.sessionId, `${base}?trial=1#/home`, 'home');

    /* The scale must survive the `font:` shorthand it rides in: a rejected
       var() there would silently fall back to 16px. Measure at a phone width,
       because the hero takes a wider-screen override above 700px. */
    await metrics(main.sessionId, 390);
    await sleep(150);
    const type = await evaluate(main.sessionId, `(() => {
      const probe = { label: '.hero-label', tab: '.tabbar button', hero: '.hero-num b', title: '#view h1' };
      const out = { width: window.innerWidth };
      for (const [name, selector] of Object.entries(probe)) {
        const node = document.querySelector(selector);
        out[name] = node ? Math.round(parseFloat(getComputedStyle(node).fontSize) * 100) / 100 : null;
      }
      return out;
    })()`);
    if (type.width !== 390) fail(`type probe: viewport is ${type.width}px, expected 390px`);
    /* The 3.0 study look: 12px eyebrows, a 50px Fraunces figure and a 30px
       greeting. Exact values, because these four are where a missing token
       silently falls back to 16px. */
    const wantType = { label: 12, tab: 12, hero: 50, title: 30 };
    for (const [name, size] of Object.entries(wantType)) {
      if (type[name] !== size) fail(`type probe: ${name} computes ${type[name]}px, expected ${size}px`);
      else pass(`type probe: ${name} ${size}px`);
    }

    /* A focus ring is only real if the browser paints it. Force the pseudo
       state on a tab and the primary action and read the computed outline. */
    await cdp.send('DOM.enable', {}, main.sessionId);
    await cdp.send('CSS.enable', {}, main.sessionId);
    const { root: doc } = await cdp.send('DOM.getDocument', { depth: -1 }, main.sessionId);
    const ringOf = async (selector) => {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.nodeId, selector }, main.sessionId);
      if (!nodeId) return null;
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus-visible'] }, main.sessionId);
      const style = await evaluate(main.sessionId, `(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        const cs = getComputedStyle(node);
        return {
          width: parseFloat(cs.outlineWidth),
          color: cs.outlineColor,
          offset: parseFloat(cs.outlineOffset),
        };
      })()`);
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }, main.sessionId);
      return style;
    };
    /* The dock insets its ring so the floating pill's edge cannot clip it;
       everything else keeps the global 2px offset. The accent is the 3.0
       factory lime. */
    const wantRing = { '.tabbar button': -4, '#view .btn-primary': 2 };
    const wantRingColor = 'rgb(200, 247, 90)';
    for (const [selector, offset] of Object.entries(wantRing)) {
      const style = await ringOf(selector);
      if (!style || style.width < 2 || style.color !== wantRingColor || style.offset !== offset) {
        fail(`focus ring: ${selector} has ${style ? `${style.width}px ${style.color} at ${style.offset}px` : 'no node'}, expected 2px lime at ${offset}px`);
      } else {
        pass(`focus ring: ${selector} 2px lime at ${offset}px`);
      }
    }

    for (const width of WIDTHS) {
      await metrics(main.sessionId, width);
      for (const route of ROUTES) {
        await evaluate(main.sessionId, `location.hash = '#/${route}'`);
        await waitFor(
          async () => evaluate(main.sessionId, `document.body.dataset.view === ${JSON.stringify(VIEW_FOR[route] || route)}`),
          `${route} at ${width}`,
        );
        await sleep(420);
        const r = await evaluate(main.sessionId, 'window.__lockinAudit()');
        const name = `${width}px ${route}`;
        if (r.overflow > 0) fail(`${name}: ${r.overflow}px horizontal overflow`);
        if (r.tiny.length) fail(`${name}: ${r.tiny.length} text node(s) < 12px - ${r.tiny.map((t) => `${t.cls} ${t.fs}px "${t.text}"`).join(', ').slice(0, 200)}`);
        if (r.small.length) fail(`${name}: ${r.small.length} control(s) < 44px - ${r.small.map((t) => `${t.cls} ${t.w}x${t.h} (effective ${t.ew}x${t.eh})`).join(', ').slice(0, 200)}`);
        if (!r.overflow && !r.tiny.length && !r.small.length) pass(`${name}: floors held`);
      }
    }

    /* 2b. The Beta features section — the newest surface, and the only one
       whose rows appear with a switch. Guard it at both extremes, and guard
       that the page does not say "Beta features" twice (page title + card). */
    for (const width of [390, 320]) {
      await metrics(main.sessionId, width);
      await evaluate(main.sessionId, `location.hash = '#/settings?section=beta'`);
      await waitFor(
        async () => evaluate(main.sessionId, 'document.querySelector(".app-head h1")?.textContent === "Beta features"'),
        `settings beta at ${width}`,
      );
      await sleep(420);
      const r = await evaluate(main.sessionId, 'window.__lockinAudit()');
      const name = `${width}px settings beta`;
      const heads = await evaluate(
        main.sessionId,
        '[...document.querySelectorAll("h1, h2")].filter((h) => h.textContent.trim() === "Beta features").length',
      );
      if (r.overflow > 0) fail(`${name}: ${r.overflow}px horizontal overflow`);
      if (r.tiny.length) fail(`${name}: ${r.tiny.length} text node(s) < 12px - ${r.tiny.map((t) => `${t.cls} ${t.fs}px "${t.text}"`).join(', ').slice(0, 200)}`);
      if (r.small.length) fail(`${name}: ${r.small.length} control(s) < 44px - ${r.small.map((t) => `${t.cls} ${t.w}x${t.h} (effective ${t.ew}x${t.eh})`).join(', ').slice(0, 200)}`);
      if (heads !== 1) fail(`${name}: ${heads} "Beta features" headings`);
      if (!r.overflow && !r.tiny.length && !r.small.length && heads === 1) pass(`${name}: floors held`);
    }

    /* 3. Home at 200% text, in dark and dim, then with a 40-character name. */
    await metrics(main.sessionId, 390);
    await evaluate(main.sessionId, `location.hash = '#/home'`);
    await waitFor(async () => evaluate(main.sessionId, 'document.body.dataset.view === "home"'), 'home at 200%');
    await sleep(400);

    for (const theme of ['dark', 'dim']) {
      await evaluate(main.sessionId, `document.documentElement.dataset.theme = ${JSON.stringify(theme === 'dim' ? 'dim' : '')}`);
      const big = await evaluate(main.sessionId, 'window.__lockinAudit({ rootPx: 32 })');
      if (big.overflow > 0) fail(`390px home ${theme} at 200%: ${big.overflow}px horizontal overflow`);
      else pass(`390px home ${theme} at 200%: floors held`);
    }
    await evaluate(main.sessionId, `document.documentElement.dataset.theme = ''`);

    await evaluate(main.sessionId, `(() => {
      const title = document.querySelector('#view h1');
      if (title) title.textContent = 'Hey, ' + 'W'.repeat(40);
      const exam = document.querySelector('.home-exam-line .exam-name, .home-exam-line span');
      if (exam) exam.textContent = 'X'.repeat(40);
    })()`);
    for (const width of [390, 320]) {
      await metrics(main.sessionId, width);
      await sleep(150);
      const worst = await evaluate(main.sessionId, 'window.__lockinAudit()');
      if (worst.overflow > 0) {
        const culprits = worst.wide.map((w) => `${w.cls} ${w.left}→${w.right}`).join(', ');
        fail(`${width}px home, 40-char name: ${worst.overflow}px horizontal overflow${culprits ? ` (${culprits})` : ''}`);
      } else {
        pass(`${width}px home, 40-char name: floors held`);
      }
    }
    await cdp.send('Page.reload', {}, main.sessionId);
    await sleep(300);
    await waitFor(async () => evaluate(main.sessionId, 'document.readyState === "complete"'), 'reload');

    /* 4. The landing page: real app screenshots, a headline that paints on
       frame one, widgets you can switch, a menu that opens, and links that
       go where they say. Run without reduced motion. */
    const site = await serve(join(ROOT, 'site'), { '/app/': APP });
    siteServer = site.server;
    const landing = await open(null, false);
    await metrics(landing.sessionId, 390);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${site.port}/` }, landing.sessionId);
    await waitFor(async () => evaluate(landing.sessionId, 'document.readyState === "complete"'), 'landing load');
    await sleep(300);

    const landingAudit = await evaluate(landing.sessionId, `(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = {
        headline: null, actions: null, badLinks: [], source: null, shots: [],
        overflow: 0, tiny: [], widget: null, menu: null, downloads: null,
        story: null, parallax: null, twists: null, handoff: null, mobileNav: null,
      };

      /* The display headline must paint on frame one, not fade in late. */
      const h1 = document.querySelector('.hero h1');
      out.headline = h1 ? getComputedStyle(h1).animationName : 'missing';

      /* The action row may rise, but it has to be readable inside 400ms. */
      const num = (v) => Math.max(...String(v).split(',').map((x) => {
        const n = parseFloat(x) || 0;
        return /ms\\s*$/.test(x.trim()) ? n : n * 1000;
      }));
      const acts = document.querySelector('.hero-actions');
      if (acts) {
        const cs = getComputedStyle(acts);
        const total = num(cs.animationDuration) + num(cs.animationDelay);
        let shown = Number(cs.opacity);
        for (let i = 0; i < 60 && shown < 0.99; i++) { await sleep(50); shown = Number(getComputedStyle(acts).opacity); }
        out.actions = { ms: Math.round(total), opacity: shown };
      }

      for (const a of document.querySelectorAll('a[href^="#"]')) {
        const href = a.getAttribute('href');
        if (!href || href === '#') continue;
        if (!document.getElementById(href.slice(1))) out.badLinks.push(href);
      }

      const src = [...document.querySelectorAll('footer a')]
        .find((a) => /^https:\\/\\/github\\.com\\/rudra-th\\/Lockin\\/?$/.test(a.href));
      out.source = src ? { href: src.href, rel: src.rel } : null;

      /* Every screenshot on the page is the real 540x960 store capture. Some sit
         below the fold or in a display:none frame at this viewport, so pull them
         eager and wait for each file. */
      const shots = [...document.querySelectorAll('.phone img')];
      await Promise.all(shots.map((img) => new Promise((resolve) => {
        if (img.complete && img.naturalWidth) return resolve();
        img.loading = 'eager';
        const done = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(done, 5000);
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      })));
      out.shots = shots.map((img) => ({
        src: img.getAttribute('src') || '',
        w: img.naturalWidth, h: img.naturalHeight,
      }));

      out.overflow = Math.round(
        Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
      );

      for (const n of document.querySelectorAll('main *, footer *, header *')) {
        if (n.children.length) continue;
        if (n.closest('[aria-hidden="true"], svg, .skip, [hidden], noscript')) continue;
        if (!n.textContent.trim()) continue;
        const fs = parseFloat(getComputedStyle(n).fontSize);
        if (fs < 11.99) out.tiny.push({ cls: String(n.className || n.tagName).slice(0, 30), fs: Math.round(fs * 100) / 100, text: n.textContent.trim().slice(0, 24) });
      }

      /* The widget preview really switches look, accent, canvas and style. */
      const preview = document.getElementById('widget-preview');
      const warm = document.querySelector('.ws-btn[data-wg-look="warm"]');
      const study = document.querySelector('.ws-btn[data-wg-look="study"]');
      const brass = document.querySelector('.ws-btn[data-wg-accent="brass"]');
      const lime = document.querySelector('.ws-btn[data-wg-accent="lime"]');
      const dim = document.querySelector('.ws-btn[data-wg-canvas="dim"]');
      const dark = document.querySelector('.ws-btn[data-wg-canvas="dark"]');
      const focus = document.querySelector('.ws-btn[data-wg-style="focus"]');
      const timeline = document.querySelector('.ws-btn[data-wg-style="timeline"]');
      if (preview && warm && study && brass && lime && dim && dark && focus && timeline) {
        warm.click();
        brass.click();
        dim.click();
        focus.click();
        out.widget = {
          look: preview.dataset.look,
          accent: preview.dataset.accent,
          canvas: preview.dataset.canvas,
          style: preview.dataset.style,
          warm: warm.getAttribute('aria-pressed'),
          study: study.getAttribute('aria-pressed'),
          brass: brass.getAttribute('aria-pressed'),
          lime: lime.getAttribute('aria-pressed'),
          dim: dim.getAttribute('aria-pressed'),
          dark: dark.getAttribute('aria-pressed'),
          focus: focus.getAttribute('aria-pressed'),
          timeline: timeline.getAttribute('aria-pressed'),
          accentColor: getComputedStyle(preview).getPropertyValue('--wg-accent').trim(),
          bgColor: getComputedStyle(preview).getPropertyValue('--wg-bg').trim(),
          rowsHidden: getComputedStyle(preview.querySelector('.wg-rows')).display === 'none',
        };
        study.click();
        lime.click();
        dark.click();
        timeline.click();
        out.widget.resetLook = preview.dataset.look;
        out.widget.resetAccent = preview.dataset.accent;
        out.widget.resetCanvas = preview.dataset.canvas;
        out.widget.resetStyle = preview.dataset.style;
      }

      /* At 390 the burger replaces the link row and opens the menu. */
      const burger = document.getElementById('nav-burger');
      const menu = document.getElementById('mobile-menu');
      if (burger && menu) {
        const before = menu.hidden;
        burger.click();
        const opened = !menu.hidden && burger.getAttribute('aria-expanded') === 'true';
        burger.click();
        const closed = menu.hidden && burger.getAttribute('aria-expanded') === 'false';
        out.menu = { display: getComputedStyle(burger).display, before, opened, closed };
      }

      const apkLinks = [...document.querySelectorAll('a[href="/downloads/lockin.apk"]')];
      const zip = document.querySelector('a[href="/downloads/lockin-extension.zip"]');
      const versions = [...document.querySelectorAll('[data-dl-version]')].map((n) => n.textContent.trim());
      const orion = document.querySelector('.dl-android .dl-actions .dl-orion img');
      const apkBtn = apkLinks[0]?.closest('.dl-actions')?.querySelector('.btn');
      out.downloads = {
        apkCount: apkLinks.length,
        apkInCard: !!(apkLinks[0] && apkLinks[0].closest('.dl-android .dl-actions')),
        zip: !!zip,
        versions,
        orionH: orion ? Math.round(orion.getBoundingClientRect().height) : 0,
        apkBtnH: apkBtn ? Math.round(apkBtn.getBoundingClientRect().height) : 0,
      };

      /* Scroll-driven parallax is declared on the feature phones. */
      const drifted = document.querySelector('.feature-visual .phone-stage');
      out.parallax = drifted ? getComputedStyle(drifted).animationTimeline : 'missing';

      /* Twists are driven by scroll timelines (hero/plan/hold/widget/trial)
         and the hero's --ry must actually advance as the page scrolls. */
      const timelineOf = (sel) => {
        const n = document.querySelector(sel);
        return n ? getComputedStyle(n).animationTimeline : 'missing';
      };
      const heroMain = document.querySelector('.hero-visual .phone-main');
      const heroRy = () => (heroMain
        ? parseFloat(getComputedStyle(heroMain).getPropertyValue('--ry')) || 0
        : null);
      scrollTo({ top: 0, behavior: 'instant' });
      await sleep(90);
      const ry0 = heroRy();
      scrollTo({ top: 680, behavior: 'instant' });
      await sleep(160);
      const ry1 = heroRy();
      scrollTo({ top: 0, behavior: 'instant' });
      await sleep(80);
      out.twists = {
        hero: timelineOf('.hero-visual .phone-main'),
        heroBack: timelineOf('.hero-visual .phone-back'),
        plan: timelineOf('.feature-visual .phone-stage'),
        focus: timelineOf('.focus-visual .phone-dark'),
        ring: timelineOf('.focus-visual .ring-art'),
        widget: timelineOf('.widget-stage'),
        trial: timelineOf('.trial .demo-card'),
        heroRy: [ry0, ry1],
      };

      /* Scrollytelling: scrolling to each step brings its shot to the pinned phone. */
      const story = document.querySelector('.story');
      const storyStage = story?.querySelector('.story-stage');
      const storyWrap = story?.querySelector('.story-phone-wrap');
      if (story && storyStage && storyWrap) {
        const steps = [...story.querySelectorAll('.story-step')];
        const seen = [];
        for (const step of steps) {
          const r = step.getBoundingClientRect();
          const line = innerHeight * (matchMedia('(max-width: 960px)').matches ? 0.72 : 0.5);
          scrollTo({ top: scrollY + r.top + r.height / 2 - line, behavior: 'instant' });
          await sleep(160);
          seen.push({
            step: step.dataset.step,
            active: story.dataset.active,
            on: story.querySelector('.story-phone.is-on')?.dataset.shot,
            current: story.querySelector('.story-step.is-current')?.dataset.step,
            p: Number(story.style.getPropertyValue('--story-p') || 0),
            twist: getComputedStyle(storyWrap).transform,
          });
        }
        out.story = { sticky: getComputedStyle(storyStage).position, seen };
        scrollTo({ top: 0, behavior: 'instant' });
        await sleep(90);
      }

      /* One phone travels hero → story → Plan → Focus on every viewport.
         At rest the hero owns the phone; inside the journey the traveler
         takes over and the native slots step aside. */
      const traveler = document.querySelector('.hero-traveler');
      const rig = traveler?.querySelector('.hero-traveler-rig');
      const snapHandoff = () => ({
        active: document.documentElement.classList.contains('handoff'),
        traveler: getComputedStyle(traveler).visibility,
        rig: rig ? rig.style.transform.slice(0, 40) : '',
        hero: getComputedStyle(document.querySelector('.hero-visual .phone-main')).opacity,
        story: getComputedStyle(storyWrap.querySelector('.story-phone')).opacity,
      });
      if (traveler) {
        scrollTo({ top: 0, behavior: 'instant' });
        await sleep(620);
      }
      out.handoff = traveler ? { top: snapHandoff(), mid: null } : null;
      if (traveler && story) {
        const step = story.querySelectorAll('.story-step')[1] || story.querySelector('.story-step');
        if (step) {
          const r = step.getBoundingClientRect();
          const line = innerHeight * (matchMedia('(max-width: 960px)').matches ? 0.72 : 0.5);
          scrollTo({ top: scrollY + r.top + r.height / 2 - line, behavior: 'instant' });
          await sleep(620);
          out.handoff.mid = snapHandoff();
          scrollTo({ top: 0, behavior: 'instant' });
          await sleep(620);
        }
      }

      /* On phones the header tucks away as you read down and returns on the
         way back up, at the top, and whenever the menu is open. */
      const nav = document.querySelector('.nav');
      if (nav) {
        const navState = () => ({ hidden: nav.classList.contains('is-hidden'), tf: getComputedStyle(nav).transform });
        scrollTo({ top: 700, behavior: 'instant' });
        await sleep(450);
        const down = navState();
        scrollTo({ top: 580, behavior: 'instant' });
        await sleep(450);
        const up = navState();
        scrollTo({ top: 0, behavior: 'instant' });
        await sleep(450);
        out.mobileNav = { down, up, top: navState() };
      }
      return out;
    })()`);

    if (landingAudit.headline !== 'none') fail(`landing hero: headline still animates (${landingAudit.headline})`);
    else pass('landing hero: headline paints on frame one');

    const acts = landingAudit.actions;
    if (!acts || acts.ms > 400 || acts.opacity < 0.99) {
      fail(`landing hero: actions ${acts ? `take ${acts.ms}ms and settle at opacity ${acts.opacity}` : 'are missing'}`);
    } else {
      pass(`landing hero: actions arrive in ${acts.ms}ms`);
    }

    const badShots = landingAudit.shots.filter((s) => s.w !== 540 || s.h !== 960);
    if (landingAudit.shots.length < 4 || badShots.length) {
      fail(`landing screenshots: expected 4 real 540x960 captures, got ${landingAudit.shots.map((s) => `${s.src} ${s.w}x${s.h}`).join(', ') || 'none'}`);
    } else {
      pass(`landing screenshots: ${landingAudit.shots.length} real 540x960 captures loaded`);
    }

    if (landingAudit.overflow > 0) fail(`landing 390px: ${landingAudit.overflow}px horizontal overflow`);
    else pass('landing 390px: no horizontal overflow');

    if (landingAudit.tiny.length) fail(`landing text below 12px: ${landingAudit.tiny.map((t) => `${t.cls} ${t.fs}px "${t.text}"`).join(', ').slice(0, 240)}`);
    else pass('landing text: nothing visible below 12px');

    const widget = landingAudit.widget;
    if (!widget || widget.look !== 'warm' || widget.accent !== 'brass' || widget.canvas !== 'dim' || widget.style !== 'focus'
      || widget.warm !== 'true' || widget.study !== 'false' || widget.brass !== 'true' || widget.lime !== 'false'
      || widget.dim !== 'true' || widget.dark !== 'false' || widget.focus !== 'true' || widget.timeline !== 'false'
      || widget.accentColor !== '#d5a44e' || widget.bgColor !== '#1a1b17' || !widget.rowsHidden
      || widget.resetLook !== 'study' || widget.resetAccent !== 'lime' || widget.resetCanvas !== 'dark' || widget.resetStyle !== 'timeline') {
      fail(`landing widget switcher: ${JSON.stringify(widget)}`);
    } else {
      pass('landing widget: look, accent, canvas and style switches apply');
    }

    const menu = landingAudit.menu;
    if (!menu || menu.display === 'none' || menu.before !== true || !menu.opened || !menu.closed) {
      fail(`landing mobile menu: ${JSON.stringify(menu)}`);
    } else {
      pass('landing mobile menu: burger opens and closes it');
    }

    if (landingAudit.badLinks.length) fail(`landing links: no target for ${landingAudit.badLinks.join(', ')}`);
    else pass('landing links: every in-page anchor resolves');

    const source = landingAudit.source;
    if (!source || !/github\.com\/rudra-th\/Lockin/.test(source.href) || !/noopener/.test(source.rel)) {
      fail(`landing footer: source link is ${source ? `${source.href} rel="${source.rel}"` : 'missing'}`);
    } else {
      pass('landing footer: source link is the repo with noopener');
    }

    const story = landingAudit.story;
    const seen = story?.seen || [];
    if (!story || story.sticky !== 'sticky' || seen.length !== 3
      || !seen.every((s) => s.active === s.step && s.on === s.step && s.current === s.step)
      || !(seen[2].p > seen[0].p)) {
      fail(`landing scroll story: ${JSON.stringify(story)}`);
    } else {
      pass(`landing scroll story: pinned phone follows ${seen.map((s) => s.on).join(' → ')}`);
    }

    if (!/view\(\)/.test(String(landingAudit.parallax || ''))) {
      fail(`landing parallax: feature phone timeline is ${landingAudit.parallax || 'missing'}`);
    } else {
      pass('landing parallax: feature phone drift is scroll-driven');
    }

    const twists = landingAudit.twists || {};
    if (!/scroll/.test(String(twists.hero || '')) || !/scroll/.test(String(twists.heroBack || ''))
      || !['plan', 'focus', 'ring', 'widget', 'trial'].every((k) => /view\(\)/.test(String(twists[k] || '')))
      || !Array.isArray(twists.heroRy) || twists.heroRy.length !== 2
      || !(Math.abs(twists.heroRy[1] - twists.heroRy[0]) > 5)) {
      fail(`landing scroll twists: ${JSON.stringify(twists)}`);
    } else {
      pass(`landing scroll motion: hero --ry ${twists.heroRy[0]}°→${twists.heroRy[1]}°, plan/hold/widget/demo cards twist on scroll`);
    }

    if (!(/^matrix3d\(/.test(String(seen[0]?.twist || ''))
      && /^matrix3d\(/.test(String(seen[2]?.twist || ''))
      && seen[0].twist !== seen[2].twist)) {
      fail(`landing scroll story: pinned phone does not twist between steps (${String(seen[0]?.twist || '').slice(0, 40)} → ${String(seen[2]?.twist || '').slice(0, 40)})`);
    } else {
      pass('landing scroll story: pinned phone twists in 3D from step 1 to step 3');
    }

    const handoff = landingAudit.handoff;
    const handoffTop = handoff?.top;
    const handoffMid = handoff?.mid;
    if (!handoffTop || handoffTop.active || handoffTop.traveler !== 'hidden'
      || handoffTop.hero !== '1' || handoffTop.story !== '1'
      || !handoffMid || !handoffMid.active || handoffMid.traveler !== 'visible'
      || handoffMid.hero !== '0' || handoffMid.story !== '0' || !/^translate3d|^matrix/.test(handoffMid.rig)) {
      fail(`landing 390px handoff: ${JSON.stringify(handoff)}`);
    } else {
      pass('landing 390px: phone handoff travels the story, Plan and Focus');
    }

    const mobileNav = landingAudit.mobileNav;
    if (!mobileNav || !mobileNav.down.hidden || mobileNav.down.tf === 'none'
      || mobileNav.up.hidden || mobileNav.up.tf !== 'none'
      || mobileNav.top.hidden) {
      fail(`landing 390px header: ${JSON.stringify(mobileNav)}`);
    } else {
      pass('landing 390px: header tucks away on scroll down and returns on scroll up');
    }

    const dl = landingAudit.downloads;
    if (!dl || dl.apkCount !== 1 || !dl.apkInCard || !dl.zip || dl.versions.length < 2
      || !dl.versions.every((v) => /^v\d+\.\d+\.\d+$/.test(v))
      || !(dl.orionH > 0 && dl.orionH < dl.apkBtnH)) {
      fail(`landing downloads: ${JSON.stringify(dl)}`);
    } else {
      pass(`landing downloads: one APK button, ${dl.orionH}px Orion badge beside it, versions ${dl.versions[0]}`);
    }
  } finally {
    try { await cdp?.send('Browser.close'); } catch { /* already closing */ }
    try { browser.kill(); } catch { /* gone */ }
    await new Promise((resolve) => server.close(resolve));
    if (siteServer) await new Promise((resolve) => siteServer.close(resolve));
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main()
  .catch((error) => fail(error.message))
  .finally(() => {
    console.log('design floors');
    for (const line of results) console.log(line);
    if (failed) {
      console.log(`\n${failed} design floor failure(s)`);
      process.exit(1);
    }
    const checked = results.filter((l) => l.includes('floors held')).length;
    console.log(`\n${checked} viewport checks passed`);
  });
