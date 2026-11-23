#!/usr/bin/env node
/* Lockin — extension smoke + layout QA.
 *
 * Loads the packed extension into a real Chromium, then checks the things a
 * static parser cannot: that the worker starts, that every surface renders at
 * panel/popup/options widths, that no text drops under 12 px, no control under
 * 44 px, nothing overflows, and that a compiled DNR rule actually redirects a
 * navigation to the blocked page.
 *
 * Needs a Chromium that still honours `--load-extension`. Branded Chrome 137+
 * ignores it, so the default search is the Playwright browser cache. Point
 * LOCKIN_CHROME at a binary when the cache is somewhere else.
 *
 *   npm run pack:extension
 *   npm run qa:extension
 *
 * Screenshots land in `.qa-ext/` (gitignored) for eyeballing. Exit code 1 on
 * any failed check, so it can gate a release. */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const EXT = resolve(ROOT, 'dist', 'extension');
const OUT = resolve(ROOT, '.qa-ext');
const WIDTHS = { panel: [380, 320, 480], popup: [320, 380, 420], options: [1000, 640, 420, 320] };

if (typeof WebSocket !== 'function') {
  console.error('qa:extension needs Node 22+ (global WebSocket).');
  process.exit(1);
}

/* ---------- find a Chromium that loads unpacked extensions ---------- */

async function playwrightChromium() {
  const cache = process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ms-playwright')
    : process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
      : join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ms-playwright');
  const candidates = [];
  try {
    const dirs = (await readdir(cache)).filter((name) => name.startsWith('chromium-')).sort().reverse();
    for (const dir of dirs) {
      candidates.push(
        join(cache, dir, 'chrome-win64', 'chrome.exe'),
        join(cache, dir, 'chrome-win', 'chrome.exe'),
        join(cache, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        join(cache, dir, 'chrome-linux', 'chrome'),
      );
    }
  } catch { /* no Playwright cache */ }
  return candidates;
}

async function findChrome() {
  if (process.env.LOCKIN_CHROME) {
    if (!existsSync(process.env.LOCKIN_CHROME)) throw new Error(`LOCKIN_CHROME does not exist: ${process.env.LOCKIN_CHROME}`);
    return process.env.LOCKIN_CHROME;
  }
  const candidates = [
    ...(await playwrightChromium()),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  const found = candidates.find((path) => existsSync(path));
  if (found) return found;
  throw new Error(
    'No Chromium found. Branded Chrome 137+ ignores --load-extension.\n'
    + '  Install the Playwright Chromium:  npx playwright install chromium\n'
    + '  or point LOCKIN_CHROME at a Chromium / Chrome for Testing binary.',
  );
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
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else res(msg.result);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((res, reject) => {
      this.pending.set(id, { resolve: res, reject });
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
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${label}`);
}

/* Runs inside the page: overflow past the viewport, text under 12 px, touch
   targets under 44 px (effective size, so a padded parent counts). */
const AUDIT = String.raw`
window.__extAudit = async function (rootSel) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const root = document.querySelector(rootSel) || document.body;
  const visible = (n) => {
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = n.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const label = (n) => String(n.className || n.tagName).split(/\s+/).slice(0, 2).join('.').slice(0, 30);
  await document.fonts.ready;
  await sleep(150);
  const W = window.innerWidth;
  const overflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - W;
  const tiny = [];
  for (const n of root.querySelectorAll('*')) {
    if (n.children.length) continue;
    if (!n.textContent.trim()) continue;
    if (n.closest('[aria-hidden="true"], svg, .sr-only')) continue;
    if (!visible(n)) continue;
    const fs = parseFloat(getComputedStyle(n).fontSize);
    if (fs < 11.99) tiny.push({ cls: label(n), fs: Math.round(fs * 100) / 100, text: n.textContent.trim().slice(0, 24) });
  }
  const TARGET = 'button, a[href], [role=button], [role=switch], input, select, textarea, label[for]';
  const small = [];
  for (const n of root.querySelectorAll(TARGET)) {
    if (!n.isConnected || !visible(n)) continue;
    n.scrollIntoView({ block: 'center', behavior: 'instant' });
    await sleep(30);
    /* A periodic re-render can detach the node between the two reads. A
       detached node has no box and is not a target the user can miss. */
    if (!n.isConnected || !visible(n)) continue;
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
    const ew = r.width + reach(-1, 0) + reach(1, 0);
    const eh = r.height + reach(0, -1) + reach(0, 1);
    if (ew < 43.5 || eh < 43.5) {
      small.push({
        cls: label(n),
        text: (n.getAttribute('aria-label') || n.textContent || '').trim().slice(0, 20),
        w: Math.round(r.width), h: Math.round(r.height),
        ew: Math.round(ew), eh: Math.round(eh),
      });
    }
  }
  return { overflow: Math.round(overflow), tiny, small };
};
`;

/* ---------- the run ---------- */

let failures = 0;
function fail(message) {
  failures += 1;
  console.log(`  FAIL ${message}`);
}

async function main() {
  if (!existsSync(EXT)) throw new Error('run npm run pack:extension first');
  const chrome = await findChrome();
  console.log(`chromium  ${chrome}`);
  console.log(`extension ${EXT}\n`);

  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  const profile = await mkdtemp(join(tmpdir(), 'lockin-ext-qa-'));
  const browser = spawn(chrome, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--mute-audio',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  let cdp;
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    await waitFor(() => existsSync(portFile), 'browser to start');
    let lines = [];
    await waitFor(async () => {
      try {
        lines = (await readFile(portFile, 'utf8')).trim().split('\n');
        return lines.length >= 2 && lines[0] && lines[1];
      } catch {
        return false;
      }
    }, 'debug port');
    const [debugPort, wsPath] = lines;

    cdp = new CDP(new WebSocket(`ws://127.0.0.1:${debugPort}${wsPath.trim()}`));
    await new Promise((res, reject) => {
      cdp.ws.addEventListener('open', res, { once: true });
      cdp.ws.addEventListener('error', reject, { once: true });
    });

    /* The worker target is the reliable way to learn the id: other built-in
       extensions also run a `background.js`. A freshly packed worker can take
       a moment to register, so keep looking instead of sampling once. */
    let extId = '';
    await waitFor(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      for (const t of targetInfos.filter((x) => /^chrome-extension:\/\/[a-p]{32}\/background\.js$/.test(x.url))) {
        try {
          const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
          const r = await cdp.send('Runtime.evaluate', {
            expression: 'chrome.runtime.getManifest().name',
            returnByValue: true,
          }, sessionId);
          if (String(r.result.value || '').startsWith('Lockin')) {
            extId = new URL(t.url).host;
            return true;
          }
        } catch { /* not ours */ }
      }
      return false;
    }, 'the packed Lockin extension to start (worker target missing)');
    console.log(`extension id ${extId}\n`);

    const open = async (url) => {
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Page.enable', {}, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      }, sessionId);
      await cdp.send('Page.navigate', { url }, sessionId);
      await waitFor(async () => {
        const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId);
        return r.result.value === 'complete';
      }, url);
      return sessionId;
    };

    const evaluate = async (sessionId, expression) => {
      const res = await cdp.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      }, sessionId);
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      return res.result.value;
    };

    const audit = async (sessionId, width, height, name, rootSel) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 2, mobile: false,
      }, sessionId);
      await sleep(400);
      await evaluate(sessionId, `${AUDIT}true`);
      const r = await evaluate(sessionId, `window.__extAudit(${JSON.stringify(rootSel)})`);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId);
      await writeFile(join(OUT, `${name}-${width}.png`), Buffer.from(shot.data, 'base64'));
      console.log(`${name} ${width}px  overflow=${r.overflow}  tiny=${r.tiny.length}  small=${r.small.length}`);
      for (const t of r.tiny) {
        console.log(`  tiny  ${t.cls} ${t.fs}px "${t.text}"`);
        fail(`${name} ${width}px: ${t.fs}px text in .${t.cls}`);
      }
      for (const t of r.small) {
        console.log(`  small ${t.cls} ${t.w}x${t.h} (effective ${t.ew}x${t.eh}) "${t.text}"`);
        fail(`${name} ${width}px: ${t.ew}x${t.eh}px target .${t.cls}`);
      }
      if (r.overflow > 0) fail(`${name} ${width}px: ${r.overflow}px lateral overflow`);
      return r;
    };

    /* Panel, idle. */
    const panel = await open(`chrome-extension://${extId}/sidepanel/index.html`);
    await waitFor(async () => evaluate(panel, 'Boolean(document.querySelector("#app .view"))'), 'panel render');
    for (const w of WIDTHS.panel) await audit(panel, w, 844, 'panel-idle', '#app');

    /* Panel, a real round running with one site armed. */
    const start = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'session', action: 'start', payload: { min: 25 } })`);
    if (!start?.ok) fail(`session start: ${start?.error || 'no answer'}`);
    const armed = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'toggleSite', payload: { host: 'youtube.com', on: true } })`);
    if (!armed?.ok) fail(`arm site: ${armed?.error || 'no answer'}`);
    await evaluate(panel, 'window.dispatchEvent(new Event("focus"))');
    await waitFor(async () => evaluate(panel, 'Boolean(document.querySelector("#app .band-session .ring"))'), 'running band');
    for (const w of [380, 320]) await audit(panel, w, 844, 'panel-running', '#app');

    /* Popup fallback and the options page. */
    const popup = await open(`chrome-extension://${extId}/popup/index.html`);
    await waitFor(async () => evaluate(popup, 'Boolean(document.querySelector("#app .view"))'), 'popup render');
    for (const w of WIDTHS.popup) await audit(popup, w, 640, 'popup', '#app');

    const options = await open(`chrome-extension://${extId}/options/index.html`);
    await waitFor(async () => evaluate(options, 'document.querySelectorAll("#app section").length > 2'), 'options render');
    for (const w of WIDTHS.options) await audit(options, w, 900, 'options', '#app');
    const optionIds = await evaluate(options, '[...document.querySelectorAll("#app section")].map((s) => s.id)');
    for (const id of ['quiet', 'study', 'unlock', 'schedule', 'about']) {
      if (!optionIds.includes(id)) fail(`options is missing the ${id} section`);
    }

    /* The trust page is a list of facts; it has to survive the narrow widths. */
    const trust = await open(`chrome-extension://${extId}/trust/index.html`);
    await waitFor(async () => evaluate(trust, 'Boolean(document.querySelector(".trust h1"))'), 'trust render');
    for (const w of [640, 420, 320]) await audit(trust, w, 900, 'trust', '.trust');
    const trustText = await evaluate(trust, 'document.querySelector(".trust").innerText');
    if (!/never sees/i.test(trustText)) fail('the trust page did not list what it never sees');

    /* A manual block owns a band, and releasing it opens the ceremony sheet. */
    const blocked25 = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'block', payload: { min: 25 } })`);
    if (!blocked25?.ok) fail(`manual block: ${blocked25?.error || 'no answer'}`);
    await evaluate(panel, 'window.dispatchEvent(new Event("focus"))');
    await waitFor(async () => evaluate(panel, 'Boolean(document.querySelector("#app .band-block"))'), 'block band');
    await audit(panel, 380, 844, 'panel-block', '#app');
    await evaluate(panel, 'document.querySelector("#app [data-focus=\\"release\\"]").click()');
    await waitFor(async () => evaluate(panel, 'Boolean(document.querySelector("dialog.sheet"))'), 'ceremony sheet');
    const sheetSteps = await evaluate(panel, 'document.querySelector("dialog.sheet").innerText');
    if (!/hold to release/i.test(sheetSteps)) fail('the ceremony sheet did not ask for a hold');
    await evaluate(panel, 'document.querySelector("dialog.sheet .sheet-close").click()');
    const released = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'endBlock', payload: { reason: 'qa' } })`);
    if (!released?.ok) fail(`release block: ${released?.error || 'no answer'}`);

    /* Quiet: the switch registers CSS-only filters and turning it off removes
       them. The worker owns registration, so ask it through the same message
       the options page sends. */
    const quietOn = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'setQuiet', payload: { family: 'youtube', on: true } })`);
    if (!quietOn?.ok) fail(`quiet on: ${quietOn?.error || 'no answer'}`);
    const registered = await evaluate(panel, 'chrome.scripting.getRegisteredContentScripts()');
    const quiet = (registered || []).filter((script) => String(script.id).startsWith('quiet-'));
    console.log(`\nquiet filters  ${quiet.length} registered`);
    if (quiet.length !== 3) fail(`quiet on registered ${quiet.length} scripts, expected 3`);
    if (!quiet.every((script) => script.css?.length === 1 && !script.js)) {
      fail('a quiet filter registered anything other than one CSS file');
    }
    const css = await evaluate(panel, `fetch(chrome.runtime.getURL('cosmetics/youtube-home.css')).then((r) => r.text())`);
    if (!css.includes('display: none !important;')) fail('the quiet CSS did not hide anything');
    const quietOff = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'setQuiet', payload: { family: 'youtube', on: false } })`);
    if (!quietOff?.ok) fail(`quiet off: ${quietOff?.error || 'no answer'}`);
    const after = (await evaluate(panel, 'chrome.scripting.getRegisteredContentScripts()') || [])
      .filter((script) => String(script.id).startsWith('quiet-'));
    if (after.length) fail(`quiet off left ${after.length} filters registered`);

    /* Study-only registers one JS content script (a channel is not in the URL)
       and removes it when the switch is off. */
    const studyOn = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'setStudy', payload: { on: true } })`);
    if (!studyOn?.ok) fail(`study on: ${studyOn?.error || 'no answer'}`);
    const studyScripts = (await evaluate(panel, 'chrome.scripting.getRegisteredContentScripts()') || [])
      .filter((script) => script.id === 'study-youtube');
    console.log(`\nstudy gate  ${studyScripts.length} registered`);
    if (studyScripts.length !== 1) fail(`study on registered ${studyScripts.length} scripts, expected 1`);
    if (studyScripts[0]?.js?.[0] !== 'study/youtube.js') fail('the study script did not load study/youtube.js');
    if (studyScripts[0]?.css?.[0] !== 'study/youtube.css') fail('the study script did not load study/youtube.css');
    const studyOff = await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'setStudy', payload: { on: false } })`);
    if (!studyOff?.ok) fail(`study off: ${studyOff?.error || 'no answer'}`);
    const studyLeft = (await evaluate(panel, 'chrome.scripting.getRegisteredContentScripts()') || [])
      .filter((script) => script.id === 'study-youtube');
    if (studyLeft.length) fail(`study off left ${studyLeft.length} scripts registered`);

    /* Blocked page, live session and a manual block. */
    for (const [w, reason] of [[420, 'session'], [320, 'manual']]) {
      const blocked = await open(`chrome-extension://${extId}/blocked/index.html?d=youtube.com&why=${reason}`);
      await waitFor(async () => evaluate(blocked, 'Boolean(document.querySelector("#host"))'), 'blocked render');
      await sleep(800);
      await audit(blocked, w, 800, `blocked-${reason}`, '#page');
      const text = await evaluate(blocked, 'document.querySelector("#page").innerText');
      if (!text.includes('BLOCKED')) fail(`blocked page (${reason}) did not show BLOCKED`);
      if (!text.includes('youtube.com')) fail(`blocked page (${reason}) did not show the host`);
    }

    /* A compiled rule must actually intercept a navigation. */
    await evaluate(panel, `chrome.runtime.sendMessage({ type: 'action', action: 'toggleSite', payload: { host: 'example.com', on: true } })`);
    const landing = await open('https://example.com/');
    await sleep(1500);
    const href = await evaluate(landing, 'location.href');
    console.log(`\nrule redirect  ${href}`);
    if (!href.startsWith(`chrome-extension://${extId}/blocked/index.html`)) {
      fail('an armed site navigation was not redirected to the blocked page');
    }
    if (!href.includes('d=example.com')) fail('the blocked page did not receive the host');
  } finally {
    try { await cdp?.send('Browser.close'); } catch { /* closing */ }
    try { browser.kill(); } catch { /* gone */ }
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\n${failures ? `${failures} check${failures === 1 ? '' : 's'} failed` : 'all checks passed'}  ·  screenshots in .qa-ext/`);
  if (failures) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\nQA failed: ${err.message}`);
  process.exitCode = 1;
});
