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
    if (open) nav?.classList.remove('is-hidden');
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
let navLastY = scrollY || 0;
const navSmall = matchMedia('(max-width: 1020px)');

function paintNav() {
  navTicking = false;
  const y = scrollY || 0;
  if (nav) {
    nav.classList.toggle('is-stuck', y > 12);
    const menuOpen = menu && !menu.hidden;
    if (reduceMotion || !navSmall.matches || menuOpen || y <= 64) {
      nav.classList.remove('is-hidden');
    } else if (y > navLastY + 2 && y > 96) {
      nav.classList.add('is-hidden');
    } else if (y < navLastY - 2) {
      nav.classList.remove('is-hidden');
    }
    navLastY = y;
  }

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
    if (button.dataset.wgLook) widget.dataset.look = button.dataset.wgLook;
    if (button.dataset.wgAccent) widget.dataset.accent = button.dataset.wgAccent;
    if (button.dataset.wgCanvas) widget.dataset.canvas = button.dataset.wgCanvas;
    if (button.dataset.wgStyle) widget.dataset.style = button.dataset.wgStyle;
  });
}

/* ---------- the scroll story: pinned phone follows the steps ---------- */

const story = document.querySelector('.story');

if (story) {
  const steps = [...story.querySelectorAll('.story-step')];
  const shots = [...story.querySelectorAll('.story-phone')];
  const railFill = story.querySelector('.story-rail-track i');
  const storyStage = story.querySelector('.story-stage');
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
    /* The band above a stuck stage closes the gap under the hidden nav. It
       only exists while the stage is actually pinned — before that it would
       paint over the heading that is still scrolling into place. */
    if (storyStage) {
      const pin = parseFloat(getComputedStyle(storyStage).top) || 72;
      storyStage.classList.toggle('is-stuck', storyStage.getBoundingClientRect().top <= pin + 0.5);
    }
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

/* ---------- one phone through hero → story → Plan → Focus ---------- */

if (!reduceMotion) {
  const heroVisual = document.querySelector('.hero-visual');
  const heroPhone = document.querySelector('.hero-visual .phone-main');
  const traveler = document.querySelector('.hero-traveler');
  const rig = traveler?.querySelector('.hero-traveler-rig');
  const glow = traveler?.querySelector('.hero-traveler-glow');
  const story = document.querySelector('.story');
  const storyGrid = document.querySelector('.story-grid');
  const stage = document.querySelector('.story-stage');
  const storyWrap = document.querySelector('.story-phone-wrap');
  const planPanel = document.querySelector('.panel-plan');
  const planPhone = planPanel?.querySelector('.phone-stage');
  const focusVisual = document.querySelector('.focus-visual');
  const focusPhone = focusVisual?.querySelector('.phone-dark');

  if (heroVisual && heroPhone && traveler && rig && story && storyGrid && stage && storyWrap && planPanel && planPhone && focusVisual && focusPhone) {
    const root = document.documentElement;
    const travImgs = {
      today: traveler.querySelector('.trav-today'),
      plan: traveler.querySelector('.trav-plan'),
      focus: traveler.querySelector('.trav-focus'),
      progress: traveler.querySelector('.trav-progress'),
    };
    travImgs.today?.classList.add('is-on');

    const BASE_W = 286;
    const BASE_H = (BASE_W * 16) / 9;
    const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const smooth = (from, to, v) => {
      const t = clamp((v - from) / (to - from));
      return t * t * (3 - 2 * t);
    };
    const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    /* Rotation helpers. The app views rise flat; the landing phone carries
       one continuous orientation across sections, so poses are quaternions
       blended with slerp and written as a single compositor transform. */
    const rad = (deg) => (deg * Math.PI) / 180;
    const qAxis = (axis, deg) => {
      const h = rad(deg) / 2;
      const s = Math.sin(h);
      return [Math.cos(h), axis === 'x' ? s : 0, axis === 'y' ? s : 0, axis === 'z' ? s : 0];
    };
    const qMul = (a, b) => [
      a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
      a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
      a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
      a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
    ];
    const qNorm = (q) => {
      const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      return q.map((v) => v / len);
    };
    const qSlerp = (a, b, t) => {
      let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
      let target = b;
      if (dot < 0) { dot = -dot; target = b.map((v) => -v); }
      if (dot > 0.9995) return qNorm(a.map((v, i) => v + (target[i] - v) * t));
      const theta = Math.acos(Math.min(1, dot));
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
    const qEulerZYX = (rz, ry, rx) => qMul(qAxis('z', rz), qMul(qAxis('y', ry), qAxis('x', rx)));
    const qFromMatrix = (m) => {
      const r00 = m.m11, r01 = m.m21, r02 = m.m31;
      const r10 = m.m12, r11 = m.m22, r12 = m.m32;
      const r20 = m.m13, r21 = m.m23, r22 = m.m33;
      const trace = r00 + r11 + r22;
      if (trace > 0) {
        const s = Math.sqrt(trace + 1) * 2;
        return qNorm([0.25 * s, (r21 - r12) / s, (r02 - r20) / s, (r10 - r01) / s]);
      }
      if (r00 > r11 && r00 > r22) {
        const s = Math.sqrt(1 + r00 - r11 - r22) * 2;
        return qNorm([(r21 - r12) / s, 0.25 * s, (r01 + r10) / s, (r02 + r20) / s]);
      }
      if (r11 > r22) {
        const s = Math.sqrt(1 + r11 - r00 - r22) * 2;
        return qNorm([(r02 - r20) / s, (r01 + r10) / s, 0.25 * s, (r12 + r21) / s]);
      }
      const s = Math.sqrt(1 + r22 - r00 - r11) * 2;
      return qNorm([(r10 - r01) / s, (r02 + r20) / s, (r12 + r21) / s, 0.25 * s]);
    };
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
    const originOf = (raw, w, h) => {
      const parts = (raw || '50% 50%').trim().split(/\s+/);
      return [lengthOf(parts[0], w), lengthOf(parts[1] ?? parts[0], h)];
    };
    /* Layout box in document space, ignoring the reveal's translate so the
       docks stay exact while sections fade up. */
    const untransformed = (node) => {
      const r = node.getBoundingClientRect();
      let left = r.left + scrollX;
      let top = r.top + scrollY;
      for (let el = node; el && el !== document.body; el = el.parentElement) {
        const t = getComputedStyle(el).transform;
        if (t && t !== 'none') {
          try {
            const m = new DOMMatrixReadOnly(t);
            if (m.is2D) { left -= m.m41; top -= m.m42; }
          } catch { /* ignore */ }
        }
      }
      return { left, top, width: r.width, height: r.height };
    };
    const boxSize = (node) => {
      const cs = getComputedStyle(node);
      return {
        w: parseFloat(cs.width) || node.offsetWidth,
        h: parseFloat(cs.height) || node.offsetHeight,
      };
    };

    let geometry = null;
    let heroPose = null;
    let currentShot = null;
    let active = false;
    let heroReady = false;
    let ticking = false;
    let refreshTick = false;

    function measureJourney() {
      const vw = innerWidth;
      const vh = innerHeight;
      const small = vw <= 960;

      /* Hero: where the real phone sits when the journey takes over. */
      const heroRect = heroPhone.getBoundingClientRect();
      const hpHero = boxSize(heroPhone);
      const heroStyle = getComputedStyle(heroVisual);
      const [heroPox, heroPoy] = originOf(heroStyle.perspectiveOrigin, heroVisual.offsetWidth, heroVisual.offsetHeight);
      const hero = {
        w: hpHero.w,
        h: hpHero.h,
        persp: parseFloat(heroStyle.perspective) || 1200,
        originX: heroPox,
        originY: heroPoy,
      };
      const bottomAtTop = heroRect.bottom + scrollY;
      const flightStartA = Math.max(0, bottomAtTop + 14 - vh);

      /* Story: sticky stage release, step centres and the wrap slot. */
      const gridDoc = untransformed(storyGrid);
      const stageRect = stage.getBoundingClientRect();
      const stageStyle = getComputedStyle(stage);
      const stageW = stageRect.width;
      const stageH = stageRect.height;
      const stickyTop = parseFloat(stageStyle.top) || 72;
      const [stagePox, stagePoy] = originOf(stageStyle.perspectiveOrigin, stageW, stageH);
      let wrapX = storyWrap.offsetLeft;
      let wrapY = storyWrap.offsetTop;
      if (storyWrap.offsetParent !== stage) {
        const sr = stage.getBoundingClientRect();
        const base = untransformed(storyWrap);
        wrapX = base.left - (sr.left + scrollX);
        wrapY = base.top - (sr.top + scrollY);
      }
      const wrapSize = boxSize(storyWrap);
      const stepCentres = [...story.querySelectorAll('.story-step')].map((step) => {
        const r = step.getBoundingClientRect();
        return r.top + r.height / 2 + scrollY;
      });
      const storyG = {
        docLeft: gridDoc.left,
        gridBottom: gridDoc.top + gridDoc.height,
        stageH,
        stickyTop,
        wrapX,
        wrapY,
        wrapW: wrapSize.w,
        wrapH: wrapSize.h,
        firstStep: stepCentres[0] ?? 0,
        lastStep: stepCentres[stepCentres.length - 1] ?? 1,
        line: vh * (small ? 0.72 : 0.5),
        persp: parseFloat(stageStyle.perspective) || 1300,
        originX: stagePox,
        originY: stagePoy,
      };
      /* On phones the story stage scrolls in with its heading and locks under
         the header. The traveler takes over only at that lock, so it never
         flies across the story copy on the way in. */
      const endA = Math.max(flightStartA + 1, gridDoc.top - stickyTop);
      const startA = small ? endA : flightStartA;
      storyG.pEnd = clamp((endA + storyG.line - storyG.firstStep) / Math.max(1, storyG.lastStep - storyG.firstStep));
      const startB = Math.max(endA + 1, storyG.gridBottom - stageH - stickyTop);

      /* Plan: the panel phone slot and its view() twist. */
      const planDoc = untransformed(planPanel);
      const planStyle = getComputedStyle(planPanel);
      const planSize = boxSize(planPhone);
      const [planPox, planPoy] = originOf(planStyle.perspectiveOrigin, planPanel.offsetWidth, planPanel.offsetHeight);
      const plan = {
        docLeft: planDoc.left,
        docTop: planDoc.top,
        offsetLeft: planPhone.offsetLeft,
        offsetTop: planPhone.offsetTop,
        w: planSize.w,
        h: planSize.h,
        persp: parseFloat(planStyle.perspective) || 1100,
        originX: planPox,
        originY: planPoy,
      };
      const planDocTop = plan.docTop + plan.offsetTop;
      const planCenterY = planDocTop + plan.h / 2;
      const endB = Math.max(startB + 1, planCenterY - vh * 0.5);

      /* Focus: the dark phone slot and its view() twist. */
      const focusDoc = untransformed(focusVisual);
      const focusStyle = getComputedStyle(focusVisual);
      const focusSize = boxSize(focusPhone);
      const [focusPox, focusPoy] = originOf(focusStyle.perspectiveOrigin, focusVisual.offsetWidth, focusVisual.offsetHeight);
      const focus = {
        docLeft: focusDoc.left,
        docTop: focusDoc.top,
        offsetLeft: focusPhone.offsetLeft,
        offsetTop: focusPhone.offsetTop,
        w: focusSize.w,
        h: focusSize.h,
        persp: parseFloat(focusStyle.perspective) || 1100,
        originX: focusPox,
        originY: focusPoy,
      };
      const focusDocTop = focus.docTop + focus.offsetTop;
      const focusCenterY = focusDocTop + focus.h / 2;
      const endC = Math.max(endB + 1, focusCenterY - vh * 0.5);
      const startC = Math.min(endC - 1, endB + (endC - endB) * 0.34);
      /* On phones the traveler carries the phone into the story only. Once
         the pinned stage releases, the phone hands back to the native Plan
         and Focus slots, which sit below their copy and scroll in cleanly
         instead of flying across the text. */
      const endJourney = small ? startB : focusDocTop + focus.h + 90;

      geometry = {
        vw, vh, hero, story: storyG, plan, focus,
        storyTop: gridDoc.top, storyBottom: gridDoc.top + gridDoc.height,
        startA, endA, startB, endB, startC, endC, endJourney,
        compact: hpHero.w < 250,
      };
    }

    function storyPAt(y) {
      const s = geometry.story;
      return clamp((y + s.line - s.firstStep) / Math.max(1, s.lastStep - s.firstStep));
    }
    function storyStageTopAt(y) {
      const s = geometry.story;
      const stickStart = geometry.storyTop - s.stickyTop;
      const release = geometry.storyBottom - s.stageH - s.stickyTop;
      if (y <= stickStart) return geometry.storyTop - y;
      if (y <= release) return s.stickyTop;
      return geometry.storyBottom - s.stageH - y;
    }
    function storyPose(p, stageTop) {
      const s = geometry.story;
      return {
        cx: s.docLeft + s.wrapX + s.wrapW / 2,
        cy: stageTop + s.wrapY + s.wrapH / 2 + (p - 0.5) * -26,
        w: s.wrapW,
        q: qMul(qAxis('y', (p - 0.5) * 30), qMul(qAxis('x', (0.5 - p) * 14), qAxis('z', (p - 0.5) * 5))),
        p: s.persp,
        ox: s.docLeft + s.originX,
        oy: stageTop + s.originY,
      };
    }
    function viewTwist(y, docTop, height) {
      const vp = clamp((y + geometry.vh - docTop) / (geometry.vh + height));
      return clamp((vp - 0.06) / 0.88);
    }
    function planPose(y) {
      const s = geometry.plan;
      const docTop = s.docTop + s.offsetTop;
      const q = viewTwist(y, docTop, s.h);
      return {
        cx: s.docLeft + s.offsetLeft + s.w / 2,
        cy: docTop + s.h / 2 - y + lerp(40, -40, q),
        w: s.w,
        q: qEulerZYX(1.5, lerp(-18, 16, q), lerp(7, -6, q)),
        p: s.persp,
        ox: s.docLeft + s.originX,
        oy: s.docTop - y + s.originY,
      };
    }
    function focusPose(y) {
      const s = geometry.focus;
      const docTop = s.docTop + s.offsetTop;
      const q = viewTwist(y, docTop, s.h);
      return {
        cx: s.docLeft + s.offsetLeft + s.w / 2,
        cy: docTop + s.h / 2 - y + lerp(40, -40, q),
        w: s.w,
        q: qEulerZYX(-2, lerp(18, -16, q), lerp(8, -7, q)),
        p: s.persp,
        ox: s.docLeft + s.originX,
        oy: s.docTop - y + s.originY,
      };
    }

    function captureHeroPose(y) {
      const m = matrixOf(heroPhone);
      const size = boxSize(heroPhone);
      const hero = geometry.hero;
      const pr = heroVisual.getBoundingClientRect();
      const shift = Math.max(0, y - geometry.startA);
      return {
        cx: pr.left + heroPhone.offsetLeft + size.w / 2 + (m ? m.m41 : 0),
        cy: pr.top + heroPhone.offsetTop + size.h / 2 + (m ? m.m42 : 0) + shift,
        w: size.w,
        q: m ? qFromMatrix(m) : [1, 0, 0, 0],
        p: hero.persp,
        ox: pr.left + hero.originX,
        oy: pr.top + hero.originY + shift,
      };
    }

    function mixPose(a, b, t, lift) {
      const arc = Math.sin(Math.PI * t);
      return {
        cx: lerp(a.cx, b.cx, t),
        cy: lerp(a.cy, b.cy, t) - lift * arc,
        w: lerp(a.w, b.w, t) * (1 + 0.022 * arc),
        q: qSlerp(a.q, b.q, t),
        p: lerp(a.p, b.p, t),
        ox: lerp(a.ox, b.ox, t),
        oy: lerp(a.oy, b.oy, t),
      };
    }

    function setShot(name, animate) {
      if (currentShot === name) return;
      currentShot = name;
      for (const key in travImgs) travImgs[key]?.classList.remove('is-on', 'rise');
      const next = travImgs[name];
      if (!next) return;
      next.classList.add('is-on');
      if (animate) next.classList.add('rise');
    }

    function storyShot() {
      const map = { plan: 'plan', hold: 'focus', keep: 'progress' };
      return map[story.dataset.active] || 'plan';
    }

    function poseAt(y) {
      const g = geometry;
      if (y < g.endA) {
        const t = clamp((y - g.startA) / Math.max(1, g.endA - g.startA));
        const e = easeInOutCubic(t);
        return {
          pose: mixPose(heroPose, storyPose(g.story.pEnd, g.story.stickyTop), e, g.compact ? 14 : 28),
          shot: e < 0.5 ? 'today' : 'plan',
          dark: smooth(0.6, 0.96, e),
        };
      }
      if (y < g.startB) {
        return { pose: storyPose(storyPAt(y), storyStageTopAt(y)), shot: storyShot(), dark: 1 };
      }
      if (y < g.endB) {
        const t = clamp((y - g.startB) / Math.max(1, g.endB - g.startB));
        const e = easeInOutCubic(t);
        return {
          pose: mixPose(storyPose(storyPAt(g.startB), storyStageTopAt(g.startB)), planPose(g.endB), e, g.compact ? 12 : 24),
          shot: e < 0.5 ? 'progress' : 'plan',
          dark: 1 - smooth(0.1, 0.62, e),
        };
      }
      if (y < g.startC) return { pose: planPose(y), shot: 'plan', dark: 0 };
      if (y < g.endC) {
        const t = clamp((y - g.startC) / Math.max(1, g.endC - g.startC));
        const e = easeInOutCubic(t);
        return {
          pose: mixPose(planPose(g.startC), focusPose(g.endC), e, g.compact ? 12 : 24),
          shot: e < 0.5 ? 'plan' : 'focus',
          dark: smooth(0.45, 0.9, e),
        };
      }
      return { pose: focusPose(y), shot: 'focus', dark: 1 };
    }

    function paintJourney() {
      ticking = false;
      if (!geometry || !heroReady) return;
      const y = scrollY || 0;
      if (y < geometry.startA - 0.5 || y > geometry.endJourney) {
        if (active) {
          root.classList.remove('handoff');
          active = false;
          heroPose = null;
        }
        return;
      }

      const justActivated = !active;
      if (justActivated) {
        active = true;
        root.classList.add('handoff');
      }
      if (!heroPose && y < geometry.endA) heroPose = captureHeroPose(y);

      const { pose, shot, dark } = poseAt(y);
      const scale = pose.w / BASE_W;
      rig.style.transform = `translate3d(${(pose.cx - BASE_W / 2).toFixed(2)}px, ${(pose.cy - BASE_H / 2).toFixed(2)}px, 0) ${qMatrix(pose.q)} scale(${scale.toFixed(4)})`;
      traveler.style.perspective = `${pose.p.toFixed(1)}px`;
      traveler.style.perspectiveOrigin = `${pose.ox.toFixed(1)}px ${pose.oy.toFixed(1)}px`;
      if (glow) {
        const o = (0.28 + 0.56 * dark).toFixed(2);
        if (glow.style.opacity !== o) glow.style.opacity = o;
      }
      setShot(shot, !justActivated);
    }

    function scheduleJourney() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(paintJourney);
    }
    function refreshJourney() {
      measureJourney();
      heroPose = null;
      paintJourney();
    }
    function scheduleRefresh() {
      if (refreshTick) return;
      refreshTick = true;
      requestAnimationFrame(() => {
        refreshTick = false;
        refreshJourney();
      });
    }

    refreshJourney();
    let heroWait = false;
    const markHeroReady = () => {
      if (!heroReady) {
        /* Never capture the hero pose while its entrance is still moving. */
        const heroIn = (heroVisual.getAnimations?.() || []).find((a) => (
          a.animationName === 'heroIn' && a.playState !== 'finished' && a.playState !== 'idle'
        ));
        if (heroIn) {
          if (!heroWait) {
            heroWait = true;
            heroIn.finished.then(() => { heroWait = false; markHeroReady(); }, () => markHeroReady());
          }
          return;
        }
        heroReady = true;
      }
      heroPose = null;
      scheduleRefresh();
    };
    heroVisual.addEventListener('animationend', (event) => {
      if (event.target === heroVisual && event.animationName === 'heroIn') markHeroReady();
    });
    setTimeout(markHeroReady, 1200);
    addEventListener('scroll', scheduleJourney, { passive: true });
    addEventListener('resize', scheduleRefresh, { passive: true });
    addEventListener('load', scheduleRefresh, { once: true });
    document.fonts?.ready.then(scheduleRefresh).catch(() => {});
    matchMedia('(max-width: 960px)').addEventListener?.('change', scheduleRefresh);
    setTimeout(scheduleRefresh, 700);
    document.addEventListener('transitionend', (event) => {
      const target = event.target;
      if (target instanceof Element && target.matches?.('.feature-visual, .panel-plan, .reveal')) scheduleRefresh();
    }, true);
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(scheduleRefresh);
      observer.observe(heroVisual);
      observer.observe(storyGrid);
      observer.observe(planPanel);
      observer.observe(focusVisual);
    }
  }
}

/* ---------- optional WebGPU backdrop behind the hero phones ----------
   Progressive enhancement only: the CSS glow, dial and dots already draw the
   hero. This adds a slow WebGPU light plane when the browser and device offer
   WebGPU and the visitor has not asked for reduced motion. Any failure leaves
   the CSS hero untouched; the DOM scroll motion is never replaced. */

if (!reduceMotion && 'gpu' in navigator) {
  const heroVisual = document.querySelector('.hero-visual');
  const canvas = heroVisual?.querySelector('.hero-gpu');
  if (heroVisual && canvas) {
    (async () => {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return;
      const device = await adapter.requestDevice();
      const context = canvas.getContext('webgpu');
      if (!context) return;
      const format = navigator.gpu.getPreferredCanvasFormat();
      context.configure({ device, format, alphaMode: 'premultiplied' });

      const shader = device.createShaderModule({
        code: `
          struct U { t: f32, pad: vec3<f32> };
          @group(0) @binding(0) var<uniform> u: U;
          struct V { @builtin(position) p: vec4<f32>, @location(0) uv: vec2<f32> };
          @vertex fn vs(@builtin(vertex_index) i: u32) -> V {
            var pts = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
            let xy = pts[i];
            var o: V;
            o.p = vec4<f32>(xy, 0.0, 1.0);
            o.uv = xy * 0.5 + 0.5;
            return o;
          }
          fn hash(p: vec2<f32>) -> f32 {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }
          fn noise(p: vec2<f32>) -> f32 {
            let i = floor(p);
            let f = fract(p);
            let w = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x),
              mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x),
              w.y
            );
          }
          @fragment fn fs(v: V) -> @location(0) vec4<f32> {
            let q = v.uv * vec2(1.7, 1.0);
            let t = u.t;
            let n1 = noise(q * 2.6 + vec2(t * 0.045, -t * 0.03));
            let n2 = noise(q * 2.0 + vec2(-t * 0.035, t * 0.05) + n1 * 1.4);
            let band = smoothstep(0.28, 0.86, 0.52 + (n2 - 0.5) * 0.9);
            let lime = vec3<f32>(0.78, 0.95, 0.34);
            let brass = vec3<f32>(0.88, 0.65, 0.31);
            let col = mix(brass, lime, smoothstep(0.15, 0.85, n1));
            let vig = smoothstep(1.0, 0.2, length(v.uv - vec2(0.54, 0.5)));
            let a = band * vig * 0.34;
            return vec4<f32>(col * a, a);
          }
        `,
      });
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: shader, entryPoint: 'vs' },
        fragment: { module: shader, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniform } }],
      });

      const resize = () => {
        const rect = heroVisual.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const w = Math.max(1, Math.round(rect.width * dpr));
        const h = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      };
      resize();
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(heroVisual);

      let raf = 0;
      let t0 = 0;
      let visible = true;
      const frame = (now) => {
        if (!visible || document.hidden) { raf = 0; return; }
        if (!t0) t0 = now;
        resize();
        device.queue.writeBuffer(uniform, 0, new Float32Array([(now - t0) / 1000, 0, 0, 0]));
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{
            view: context.getCurrentTexture().createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        raf = requestAnimationFrame(frame);
      };
      const play = () => {
        if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
      };
      const observer = new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (visible) play();
      }, { threshold: 0.02 });
      observer.observe(heroVisual);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) play(); });
      device.lost.then(() => {
        observer.disconnect();
        resizeObserver.disconnect();
        heroVisual.classList.remove('is-gpu');
      }).catch(() => {});
      heroVisual.classList.add('is-gpu');
      play();
    })().catch(() => { /* no WebGPU: keep the CSS hero */ });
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
  const card = document.querySelector(os === 'android' ? '.dl-android' : '.dl-desktop');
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
    const desktop = document.querySelector('[data-dl-desktop-size]');
    const portable = document.querySelector('[data-dl-portable-size]');
    if (desktop && data.desktopBytes) desktop.textContent = bytes(data.desktopBytes);
    if (portable && data.desktopPortableBytes) portable.textContent = bytes(data.desktopPortableBytes);
  })
  .catch(() => { /* static fallbacks stay in place */ });
