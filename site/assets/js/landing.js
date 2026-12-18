/* Lockin — landing page behaviour.
   Everything here is an enhancement: the page reads and every link works
   without it. No dependencies. */

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- retire the old root service worker ---------- */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations?.()
    .then((regs) => {
      for (const reg of regs) {
        try {
          if (new URL(reg.scope).pathname === '/') reg.unregister();
        } catch (_) { /* an opaque scope is not ours */ }
      }
    })
    .catch(() => { /* service workers are a bonus */ });
}

/* An installed copy of the old root app keeps opening the product. */
if (matchMedia('(display-mode: standalone)').matches && location.pathname === '/') {
  location.replace('/app/');
}

/* ---------- the year ---------- */

const year = String(new Date().getFullYear());
for (const id of ['year', 'footer-year']) {
  const node = document.getElementById(id);
  if (node) node.textContent = year;
}

/* ---------- mobile menu ---------- */

const burger = document.getElementById('nav-burger');
const menu = document.getElementById('mobile-menu');

if (burger && menu) {
  const setMenu = (open) => {
    menu.hidden = !open;
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };

  burger.addEventListener('click', () => {
    setMenu(menu.hidden);
  });

  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenu(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      setMenu(false);
      burger.focus();
    }
  });

  matchMedia('(min-width: 1021px)').addEventListener?.('change', (event) => {
    if (event.matches) setMenu(false);
  });
}

/* ---------- sticky nav + current section ---------- */

const nav = document.querySelector('.nav');
const navLinks = [...document.querySelectorAll('.nav-links a')];
const sections = navLinks
  .map((link) => {
    const href = link.getAttribute('href') || '';
    return href.startsWith('#') && href.length > 1 ? document.getElementById(href.slice(1)) : null;
  });

let navAt = -2;
let navTicking = false;

function paintNav() {
  navTicking = false;
  if (nav) nav.classList.toggle('is-stuck', (scrollY || 0) > 12);

  if (!navLinks.length) return;
  const line = innerHeight * 0.36;
  let here = -1;
  sections.forEach((section, i) => {
    if (section && section.getBoundingClientRect().top <= line) here = i;
  });
  /* The last section stays highlighted until the page really ends. */
  if (here >= 0) {
    const last = sections[here];
    if (last && last.getBoundingClientRect().bottom < line) here = -1;
  }
  if (here === navAt) return;
  navAt = here;
  navLinks.forEach((link, i) => link.classList.toggle('is-here', i === here));
}

function onNavScroll() {
  if (navTicking) return;
  navTicking = true;
  requestAnimationFrame(paintNav);
}

addEventListener('scroll', onNavScroll, { passive: true });
addEventListener('resize', onNavScroll, { passive: true });
paintNav();

/* ---------- the widget preview ---------- */

const widget = document.getElementById('widget-preview');
const widgetButtons = [...document.querySelectorAll('.ws-btn')];

for (const button of widgetButtons) {
  button.addEventListener('click', () => {
    const group = button.closest('.ws-seg');
    if (group) {
      for (const other of group.querySelectorAll('.ws-btn')) {
        const on = other === button;
        other.classList.toggle('is-on', on);
        other.setAttribute('aria-pressed', String(on));
      }
    }
    if (!widget) return;
    if (button.dataset.wgTheme) widget.dataset.theme = button.dataset.wgTheme;
    if (button.dataset.wgStyle) widget.dataset.style = button.dataset.wgStyle;
  });
}

/* ---------- the scroll story: pinned phone follows the steps ---------- */

const story = document.querySelector('.story');

if (story) {
  const steps = [...story.querySelectorAll('.story-step')];
  const shots = [...story.querySelectorAll('.story-phone')];
  const railFill = story.querySelector('.story-rail-track i');
  const small = matchMedia('(max-width: 960px)');

  const setActive = (key) => {
    if (!key || story.dataset.active === key) return;
    story.dataset.active = key;
    for (const shot of shots) shot.classList.toggle('is-on', shot.dataset.shot === key);
    for (const step of steps) step.classList.toggle('is-current', step.dataset.step === key);
  };

  let storyTicking = false;

  function paintStory() {
    storyTicking = false;
    /* The read line sits at mid-screen on desktop. On narrow screens the
       sticky stage occupies the top, so the line moves below it. */
    const line = innerHeight * (small.matches ? 0.72 : 0.5);
    let active = null;
    let closest = Infinity;
    for (const step of steps) {
      const r = step.getBoundingClientRect();
      const d = Math.abs(r.top + r.height / 2 - line);
      if (r.bottom > 0 && r.top < innerHeight && d < closest) {
        closest = d;
        active = step;
      }
    }
    setActive((active || steps[0])?.dataset.step);

    if (railFill && steps.length) {
      const first = steps[0].getBoundingClientRect();
      const last = steps[steps.length - 1].getBoundingClientRect();
      const from = first.top + first.height / 2;
      const span = last.top + last.height / 2 - from;
      const p = span > 0 ? (line - from) / span : 0;
      story.style.setProperty('--story-p', Math.min(1, Math.max(0, p)).toFixed(4));
    }
  }

  function onStoryScroll() {
    if (storyTicking) return;
    storyTicking = true;
    requestAnimationFrame(paintStory);
  }

  addEventListener('scroll', onStoryScroll, { passive: true });
  addEventListener('resize', onStoryScroll, { passive: true });
  paintStory();
}

/* ---------- reveal sections as they enter ---------- */

const revealSelectors = [
  '.sec-head',
  '.story-head',
  '.feature-copy',
  '.feature-visual',
  '.extras li',
  '.rule',
  '.rules-close',
  '.trial-copy',
  '.demo-card',
  '.dl-card',
  '.dl-below',
  '.faq-head',
  '.qa',
  '.footer-top',
];

if (!reduceMotion && 'IntersectionObserver' in window) {
  const targets = [...new Set(revealSelectors.flatMap((sel) => [...document.querySelectorAll(sel)]))];
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-in');
      io.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });

  for (const node of targets) {
    node.classList.add('reveal');
    io.observe(node);
  }
}

/* ---------- OS-aware hint on the download cards ---------- */

const ua = navigator.userAgent || '';
const touchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
const os = /Android/i.test(ua) ? 'android'
  : /iPhone|iPad|iPod/i.test(ua) || touchMac ? 'ios'
    : 'desktop';
document.documentElement.dataset.os = os;

if (os === 'android' || os === 'desktop') {
  const card = document.querySelector(os === 'android' ? '.dl-android' : '.dl-ext');
  const top = card?.querySelector('.dl-top');
  if (top && !top.querySelector('.dl-pill-os')) {
    const pill = document.createElement('span');
    pill.className = 'dl-pill dl-pill-os';
    pill.textContent = os === 'android' ? 'For your phone' : 'For your computer';
    top.appendChild(pill);
  }
}

/* ---------- version and sizes from the pack step ---------- */

function bytes(n) {
  const mb = Number(n) / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(2)} MB` : `${Math.max(1, Math.round(Number(n) / 1024))} KB`;
}

fetch('/downloads/site.json', { cache: 'no-store' })
  .then((res) => (res.ok ? res.json() : null))
  .then((data) => {
    if (!data) return;
    document.querySelectorAll('[data-dl-version]').forEach((node) => {
      if (data.version) node.textContent = `v${data.version}`;
    });
    const apk = document.querySelector('[data-dl-apk-size]');
    const zip = document.querySelector('[data-dl-zip-size]');
    if (apk && data.apkBytes) apk.textContent = bytes(data.apkBytes);
    if (zip && data.zipBytes) zip.textContent = bytes(data.zipBytes);
  })
  .catch(() => { /* static fallbacks stay in place */ });
