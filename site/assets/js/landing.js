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

/* ---------- hero phone → pinned story phone handoff ---------- */

if (!reduceMotion) {
  const heroVisual = document.querySelector('.hero-visual');
  const heroPhone = document.querySelector('.hero-visual .phone-main');
  const traveler = document.querySelector('.hero-traveler');
  const rig = traveler?.querySelector('.hero-traveler-rig');
  const glow = traveler?.querySelector('.hero-traveler-glow');
  const todayShot = traveler?.querySelector('.trav-today');
  const planShot = traveler?.querySelector('.trav-plan');
  const phoneTraveler = traveler?.querySelector('.phone-traveler');
  const story = document.querySelector('.story');
  const storyGrid = document.querySelector('.story-grid');
  const stage = document.querySelector('.story-stage');
  const storyWrap = document.querySelector('.story-phone-wrap');

  if (heroVisual && heroPhone && traveler && rig && story && storyGrid && stage && storyWrap) {
    const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
    const lerp = (a, b, t) => a + (b - a) * t;
    const smooth = (from, to, value) => {
      const t = clamp((value - from) / (to - from));
      return t * t * (3 - 2 * t);
    };

    /* Rotation helpers: CSS transforms compose left-to-right, so the
       quaternion does too. Start pose is scroll-0 heroMainTwist + base tilt;
       end pose is the story wrap's arrival pose at --story-p = pEnd. */
    const rad = (deg) => (deg * Math.PI) / 180;
    const qMul = (a, b) => [
      a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
      a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
      a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
      a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
    ];
    const qAxis = (axis, deg) => {
      const h = rad(deg) / 2;
      const s = Math.sin(h);
      return [Math.cos(h), axis === 'x' ? s : 0, axis === 'y' ? s : 0, axis === 'z' ? s : 0];
    };
    const qNorm = (q) => {
      const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      return q.map((v) => v / len);
    };
    const qSlerp = (a, b, t) => {
      let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
      let target = b;
      if (dot < 0) { dot = -dot; target = b.map((v) => -v); }
      if (dot > 0.9995) return qNorm(a.map((v, i) => v + (target[i] - v) * t));
      const theta = Math.acos(dot);
      const sin = Math.sin(theta);
      const wa = Math.sin((1 - t) * theta) / sin;
      const wb = Math.sin(t * theta) / sin;
      return a.map((v, i) => v * wa + target[i] * wb);
    };
    const qMatrix = (q) => {
      const [w, x, y, z] = q;
      const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
      const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
      const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
      return `matrix3d(${r00.toFixed(6)},${r10.toFixed(6)},${r20.toFixed(6)},0,${r01.toFixed(6)},${r11.toFixed(6)},${r21.toFixed(6)},0,${r02.toFixed(6)},${r12.toFixed(6)},${r22.toFixed(6)},0,0,0,0,1)`;
    };
    const eulerQuat = (rz, ry, rx) => qMul(qAxis('z', rz), qMul(qAxis('y', ry), qAxis('x', rx)));

    const matrixOf = (node) => {
      const raw = getComputedStyle(node).transform;
      if (!raw || raw === 'none') return null;
      try { return new DOMMatrixReadOnly(raw); } catch { return null; }
    };
    const lengthOf = (raw, base) => {
      if (!raw) return 0;
      const value = raw.trim();
      return value.endsWith('%') ? (parseFloat(value) / 100) * base : parseFloat(value) || 0;
    };
    const originOf = (style, w, h) => {
      const parts = (style.perspectiveOrigin || '50% 50%').trim().split(/\s+/);
      return [lengthOf(parts[0], w), lengthOf(parts[1] ?? parts[0], h)];
    };

    /* box-shadow interpolation so the phone's edge and drop shadow morph from
       the warm hero shadow to the story's dark-band shadow. */
    const parseShadow = (raw) => {
      if (!raw || raw === 'none') return null;
      const layers = raw.split(/,(?![^(]*\))/).map((layer) => {
        const colorMatch = layer.match(/rgba?\(([^)]+)\)/);
        const inset = /\binset\b/.test(layer);
        const clean = layer.replace(/rgba?\([^)]+\)/, '').replace(/\binset\b/, '');
        const nums = (clean.match(/-?\d*\.?\d+(?:px)?/g) || []).map((n) => parseFloat(n));
        if (!colorMatch) return null;
        return { color: colorMatch[1].split(',').map(Number), nums, inset };
      });
      return layers.every(Boolean) ? layers : null;
    };
    const shadowAt = (a, b, t) => {
      if (!a || !b || a.length !== b.length) return null;
      const out = [];
      for (let i = 0; i < a.length; i++) {
        const la = a[i];
        const lb = b[i];
        if (la.nums.length !== lb.nums.length || la.inset !== lb.inset) return null;
        const c = la.color.map((v, k) => lerp(v, lb.color[k] ?? v, t));
        const alpha = c.length > 3 ? c[3].toFixed(3) : '1';
        const lengths = la.nums.map((v, k) => `${lerp(v, lb.nums[k], t).toFixed(2)}px`).join(' ');
        out.push(`rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${alpha}) ${lengths}${la.inset ? ' inset' : ''}`);
      }
      return out.join(', ');
    };

    const desktop = matchMedia('(min-width: 1081px)');
    const root = document.documentElement;
    let geometry = null;
    let handoffTick = false;

    function measureHandoff() {
      /* Hero slot at scroll 0, from layout boxes (immune to scroll twists). */
      const visualStyle = getComputedStyle(heroVisual);
      const visualRect = heroVisual.getBoundingClientRect();
      const visualMatrix = matrixOf(heroVisual);
      const visualShiftY = visualMatrix ? visualMatrix.m42 : 0;
      const visualTop = visualRect.top + scrollY - visualShiftY;
      const visualLeft = visualRect.left;

      const phoneStyle = getComputedStyle(heroPhone);
      const phoneMatrix = matrixOf(heroPhone);
      const phoneLift = parseFloat(phoneStyle.getPropertyValue('--lift')) || 0;
      const phoneW = parseFloat(phoneStyle.width) || heroPhone.offsetWidth;
      const phoneH = parseFloat(phoneStyle.height) || heroPhone.offsetHeight;
      const phoneOrigin = (phoneStyle.transformOrigin || '50% 50%').split(/\s+/);
      const phoneOX = lengthOf(phoneOrigin[0], phoneW) || phoneW / 2;
      const phoneOY = lengthOf(phoneOrigin[1], phoneH) || phoneH / 2;
      const startX = visualLeft + heroPhone.offsetLeft + phoneOX + (phoneMatrix ? phoneMatrix.m41 : 0);
      const startY = visualTop + heroPhone.offsetTop + phoneOY
        + ((phoneMatrix ? phoneMatrix.m42 : -phoneOY) - phoneLift);

      const vox = originOf(visualStyle, heroVisual.offsetWidth, heroVisual.offsetHeight);
      const startPersp = parseFloat(visualStyle.perspective);
      const start = {
        x: startX,
        y: startY,
        w: phoneW,
        h: phoneH,
        persp: Number.isFinite(startPersp) && startPersp > 0 ? startPersp : 1200,
        ox: visualLeft + vox[0],
        oy: visualTop + vox[1],
      };

      /* Story slot: the wrap's layout centre once the stage is pinned at
         scrollY = endY, including the --story-p arrival pose at that scroll. */
      const stageStyle = getComputedStyle(stage);
      const stageRect = stage.getBoundingClientRect();
      const stickyTop = parseFloat(stageStyle.top) || 0;
      const gridRect = storyGrid.getBoundingClientRect();
      const endY = Math.max(1, gridRect.top + scrollY - stickyTop);

      const steps = [...story.querySelectorAll('.story-step')];
      let pEnd = 0;
      if (steps.length) {
        const small = matchMedia('(max-width: 960px)');
        const line = innerHeight * (small.matches ? .72 : .5);
        const firstStep = steps[0].getBoundingClientRect();
        const lastStep = steps[steps.length - 1].getBoundingClientRect();
        const firstDoc = firstStep.top + firstStep.height / 2 + scrollY;
        const lastDoc = lastStep.top + lastStep.height / 2 + scrollY;
        const span = lastDoc - firstDoc;
        pEnd = span > 0 ? clamp((endY + line - firstDoc) / span) : 0;
      }

      const wrapStyle = getComputedStyle(storyWrap);
      const wrapW = parseFloat(wrapStyle.width) || storyWrap.offsetWidth;
      const wrapH = parseFloat(wrapStyle.height) || storyWrap.offsetHeight;
      let wrapX = storyWrap.offsetLeft;
      let wrapY = storyWrap.offsetTop;
      if (storyWrap.offsetParent !== stage) {
        const wRect = storyWrap.getBoundingClientRect();
        wrapX = wRect.left - stageRect.left;
        wrapY = wRect.top - stageRect.top;
      }
      const arrivalShift = (pEnd - .5) * -26;
      const target = {
        x: stageRect.left + wrapX + wrapW / 2,
        y: stickyTop + wrapY + wrapH / 2 + arrivalShift,
        w: wrapW,
        h: wrapH,
        persp: parseFloat(stageStyle.perspective) > 0 ? parseFloat(stageStyle.perspective) : 1300,
        ox: stageRect.left + originOf(stageStyle, stage.offsetWidth, stage.offsetHeight)[0],
        oy: stickyTop + originOf(stageStyle, stage.offsetWidth, stage.offsetHeight)[1],
        p: pEnd,
      };

      const qStart = eulerQuat(1.5, -12, 4);
      const qEnd = qMul(
        qAxis('y', (pEnd - .5) * 30),
        qMul(qAxis('x', (.5 - pEnd) * 14), qAxis('z', (pEnd - .5) * 5 - 2)),
      );

      const storyPhone = storyWrap.querySelector('.story-phone.is-on') || storyWrap.querySelector('.story-phone');
      const heroShadowRaw = getComputedStyle(heroPhone).boxShadow;
      const storyShadowRaw = storyPhone ? getComputedStyle(storyPhone).boxShadow : '';

      geometry = {
        start, target, endY, pEnd, qStart, qEnd,
        heroShadow: parseShadow(heroShadowRaw),
        storyShadow: parseShadow(storyShadowRaw),
        heroShadowRaw, storyShadowRaw,
        compact: start.w < 250,
        glowEndScale: .84 + pEnd * .32,
        glowEndOpacity: .68 + pEnd * .32,
      };
    }

    function paintHandoff() {
      if (!geometry) return;
      const y = scrollY || 0;
      const p = clamp(y / geometry.endY);
      /* Scroll offsets can be fractional; the stage is pinned within 1px of
         endY, so dock at that point to avoid a hover state at the seam. */
      const landed = y >= geometry.endY - 1;
      rig.dataset.p = p.toFixed(3);

      if (landed) {
        rig.style.visibility = 'hidden';
        storyWrap.style.setProperty('--handoff-land', '1');
        return;
      }
      storyWrap.style.setProperty('--handoff-land', '0');
      rig.style.visibility = 'visible';

      const { start, target, qStart, qEnd, compact } = geometry;
      const f = p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      const arc = Math.sin(Math.PI * f);
      const lift = compact ? 30 : 54;
      const swell = compact ? .035 : .055;
      const x = lerp(start.x, target.x, f);
      const py = lerp(start.y, target.y, f) - lift * arc;
      const w = lerp(start.w, target.w, f) * (1 + swell * arc);
      const h = w * (start.h / start.w);

      /* Slerp the two exact poses, then layer a gentle mid-flight swing. */
      const qBase = qSlerp(qStart, qEnd, f);
      const qSwing = qMul(qAxis('z', -5 * arc), qMul(qAxis('y', 14 * arc), qAxis('x', 4 * arc)));
      const q = qMul(qSwing, qBase);

      rig.style.width = `${w.toFixed(2)}px`;
      rig.style.height = `${h.toFixed(2)}px`;
      rig.style.transform = `translate3d(${(x - w / 2).toFixed(2)}px, ${(py - h / 2).toFixed(2)}px, 0) ${qMatrix(q)}`;
      traveler.style.perspective = `${lerp(start.persp, target.persp, f).toFixed(2)}px`;
      traveler.style.perspectiveOrigin = `${lerp(start.ox, target.ox, f).toFixed(2)}px ${lerp(start.oy, target.oy, f).toFixed(2)}px`;

      if (phoneTraveler) {
        const mixed = shadowAt(geometry.heroShadow, geometry.storyShadow, f);
        phoneTraveler.style.boxShadow = mixed || (f >= .5 ? geometry.storyShadowRaw : geometry.heroShadowRaw);
      }

      /* Screen change: the Plan screen slides up over Today inside the phone. */
      if (planShot && todayShot) {
        const raw = clamp((f - .44) / (.74 - .44));
        const slide = 1 - Math.pow(1 - raw, 3);
        planShot.style.transform = `translate3d(0, ${((1 - slide) * 104).toFixed(2)}%, 0)`;
      }

      if (glow) {
        const gs = lerp(.55, geometry.glowEndScale, f) + .05 * arc;
        const go = geometry.glowEndOpacity * smooth(.05, .3, f) + .12 * arc;
        glow.style.transform = `translate(-50%, -50%) scale(${gs.toFixed(4)})`;
        glow.style.opacity = go.toFixed(3);
      }
    }

    /* The handoff only exists in the two-column desktop hero. On phones and
       tablets the hero phone scrolls natively and the pinned story phone
       owns its own stage; the fixed traveler stays out of the way. */
    const refreshHandoff = () => {
      if (!desktop.matches) return;
      measureHandoff();
      paintHandoff();
    };
    const syncHandoff = () => {
      if (desktop.matches) {
        measureHandoff();
        root.classList.add('handoff');
        paintHandoff();
        return;
      }
      root.classList.remove('handoff');
      rig.style.visibility = 'hidden';
      storyWrap.style.removeProperty('--handoff-land');
    };
    const onHandoffScroll = () => {
      if (!desktop.matches || handoffTick) return;
      handoffTick = true;
      requestAnimationFrame(() => {
        handoffTick = false;
        if (desktop.matches) paintHandoff();
      });
    };

    syncHandoff();

    addEventListener('scroll', onHandoffScroll, { passive: true });
    addEventListener('resize', refreshHandoff, { passive: true });
    addEventListener('load', refreshHandoff, { once: true });
    document.fonts?.ready.then(refreshHandoff).catch(() => {});
    desktop.addEventListener?.('change', syncHandoff);
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(refreshHandoff);
      observer.observe(heroVisual);
      observer.observe(storyGrid);
      observer.observe(storyWrap);
    }
  }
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
