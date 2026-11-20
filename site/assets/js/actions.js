/* Lockin — action pages.
   The page a tag opens. It reads like a page without this file: the buttons are
   real links, already on screen. With it, the primary button follows the chosen
   length and the page makes one attempt to hand off to the app on load.

   The tag holds https, so a phone without Lockin still gets this page and a way
   to install. lockin:// is only ever the hand-off, never the tag itself. */

const body = document.body;
const action = body.dataset.action || '';

/* ---------- length (focus only) ---------- */

const MIN_LO = 1;
const MIN_HI = 180;
const MIN_STEP = 5;

const numNode = document.querySelector('.length-num b');
const steps = [...document.querySelectorAll('[data-step]')];
const chips = [...document.querySelectorAll('[data-length]')];
const status = document.querySelector('[data-status]');

function clamp(n) {
  if (!Number.isFinite(n)) return 25;
  return Math.max(MIN_LO, Math.min(MIN_HI, Math.round(n)));
}

function shownMin() {
  return numNode ? clamp(Number(numNode.textContent)) : 0;
}

/* The page URL may carry ?min=; the tag itself stays a bare /actions/focus so a
   tag never has to be rewritten when the length changes. */
const pageMin = clamp(Number(new URLSearchParams(location.search).get('min')) || 25);

/* ---------- the link the buttons point at ---------- */

const SCREENS = {
  home: 'Home',
  focus: 'Focus',
  schedule: 'Schedule',
  control: 'Control',
  progress: 'Progress',
  settings: 'Settings',
};

/* /actions/open?to=schedule is a tag aimed at one screen; without it the page
   offers the whole list and the primary opens Home. */
const openTo = (() => {
  const asked = new URLSearchParams(location.search).get('to');
  return Object.hasOwn(SCREENS, asked || '') ? asked : 'home';
})();

function appLink() {
  if (action === 'focus') return `lockin://focus?min=${shownMin()}`;
  if (action === 'open') return `lockin://open?to=${openTo}`;
  return `lockin://${action}`;
}

function paint() {
  const href = appLink();
  for (const a of document.querySelectorAll('[data-handoff]')) a.href = href;

  const label = document.querySelector('[data-start-label]');
  if (label && action === 'focus') label.textContent = `Start ${shownMin()} minutes`;
  if (label && action === 'open') label.textContent = `Open ${SCREENS[openTo]}`;

  /* The row for the screen this page is aimed at reads as the current one. */
  for (const a of document.querySelectorAll('[data-to]')) {
    if (a.dataset.to === openTo) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }

  for (const b of steps) {
    b.disabled = b.dataset.step === '-' ? shownMin() <= MIN_LO : shownMin() >= MIN_HI;
  }
  for (const c of chips) {
    c.setAttribute('aria-pressed', String(Number(c.dataset.length) === shownMin()));
  }
}

function setMin(next) {
  if (!numNode) return;
  const value = clamp(next);
  if (value === shownMin()) return;
  numNode.textContent = String(value);
  paint();
}

for (const b of steps) {
  b.addEventListener('click', () => setMin(shownMin() + Number(b.dataset.step) * MIN_STEP));
}

for (const c of chips) {
  c.addEventListener('click', () => setMin(Number(c.dataset.length)));
}

if (numNode) numNode.textContent = String(pageMin);
paint();

/* ---------- the one hand-off ---------- */

const auto = new URLSearchParams(location.search).get('noauto') !== '1';
const FLAG = `lockin:auto:${action}`;
const setStatus = (text) => { if (status) status.textContent = text; };

let spent = false;
try { spent = sessionStorage.getItem(FLAG) === '1'; } catch (_) { /* private mode */ }

/* No API reports "the app opened". The only honest signal is that this document
   stopped being visible. So: flag the attempt, navigate, and clear the flag only
   if the page is still visible a moment later. A back-return lands on a flagged
   page and does not relaunch the app in a loop; a blocked hand-off leaves the
   buttons waiting and a reload still tries again. */
function handOff() {
  const url = appLink();
  try { sessionStorage.setItem(FLAG, '1'); } catch (_) { /* private mode */ }

  const settle = setTimeout(() => {
    if (document.visibilityState === 'visible') {
      try { sessionStorage.removeItem(FLAG); } catch (_) { /* private mode */ }
      setStatus('Tap a button if nothing happened.');
    }
  }, 1600);

  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') clearTimeout(settle);
  }, { once: true });

  try { location.href = url; } catch (_) { /* a blocked scheme is not fatal */ }
}

if (action && auto && !spent) {
  /* One frame of the real page first: the hand-off should never land the user on
     a blank screen if the app is not installed. */
  setStatus('Opening Lockin…');
  setTimeout(handOff, 340);
}
