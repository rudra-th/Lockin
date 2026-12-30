/* Lockin desktop — the first-run walkthrough.
 *
 * Five short scenes: who you are, how much a day should hold, a starter week,
 * what the guard should close, and a hand-off that can optionally connect
 * Google. Every scene can be skipped, replaying from Settings is safe, and
 * nothing is written until Finish — except the "onboarded" flag itself. */

import { state, goalMin, fmtHM, commit, setProfile, setSettings, saveBlock, addSite } from './store.js';
import { esc } from './ui.js';
import { LOGO_MARK, icon } from './icons.js';
import * as cloud from './cloud.js';

const SITE_CHOICES = ['youtube.com', 'instagram.com', 'x.com', 'reddit.com', 'tiktok.com', 'facebook.com'];
const GOAL_PRESETS = [60, 90, 120, 180, 240];
const PLANS = {
  morning: {
    title: 'Morning block',
    desc: 'Deep work before the day gets loud, Monday to Saturday.',
    blocks: [{ name: 'Deep work', start: '07:00', end: '08:30', days: [1, 2, 3, 4, 5, 6], kind: 'study' }],
  },
  evening: {
    title: 'Evening block',
    desc: 'One focused stretch after dinner, Monday to Friday.',
    blocks: [{ name: 'Evening focus', start: '19:30', end: '21:00', days: [1, 2, 3, 4, 5], kind: 'study' }],
  },
  both: {
    title: 'Morning + evening',
    desc: 'Two anchors a day — a short morning start and a longer evening block.',
    blocks: [
      { name: 'Morning start', start: '07:00', end: '08:00', days: [1, 2, 3, 4, 5, 6], kind: 'study' },
      { name: 'Evening focus', start: '19:30', end: '21:00', days: [1, 2, 3, 4, 5], kind: 'study' },
    ],
  },
  later: {
    title: 'I will plan it myself',
    desc: 'Skip the starter blocks and draw your week in Plan later.',
    blocks: [],
  },
};
const STEPS = ['Welcome', 'Daily target', 'Starter week', 'Guard', 'Ready'];

let host = null;
let draft = null;
let step = 0;
let onDone = null;
let keyHandler = null;
let busy = false;
let authError = '';

export function isWalkthroughOpen() {
  return Boolean(host && document.body.contains(host));
}

function freshDraft() {
  const s = state();
  return {
    name: s.profile.name || '',
    exam: s.profile.exam || '',
    goalMin: goalMin() || 120,
    template: s.schedules?.length ? 'keep' : 'morning',
    sites: new Set(SITE_CHOICES.slice(0, 4)),
    guardOn: s.settings.guardOn !== false,
  };
}

function close() {
  if (keyHandler) document.removeEventListener('keydown', keyHandler, true);
  keyHandler = null;
  if (host) host.remove();
  host = null;
  document.body.classList.remove('walkthrough-open');
  const done = onDone;
  onDone = null;
  if (typeof done === 'function') done();
}

function markOnboarded() {
  commit((s) => {
    s.flags = { ...(s.flags || {}), onboarded: true };
  }, { render: false });
}

/** Finish the walkthrough: apply the draft (or discard it on Skip). */
function finish({ skipped = false } = {}) {
  if (busy) return;
  if (!skipped) {
    const name = String(draft.name || '').trim().slice(0, 40);
    const exam = String(draft.exam || '').trim().slice(0, 50);
    // Only write what was actually filled in, so replaying the walkthrough
    // never blanks a profile that arrived from another device.
    const profilePatch = {};
    if (name) profilePatch.name = name;
    if (exam) profilePatch.exam = exam;
    if (Object.keys(profilePatch).length) setProfile(profilePatch);
    setSettings({ goalMin: draft.goalMin, guardOn: draft.guardOn });
    const existing = state().schedules || [];
    if (!existing.length && PLANS[draft.template]?.blocks?.length) {
      PLANS[draft.template].blocks.forEach((block, i) => {
        saveBlock({
          ...block,
          id: `sch_welcome_${i}_${Date.now().toString(36)}`,
          enabled: true,
          alarm: true,
          remind: 5,
          lock: 'off',
        });
      });
    }
    for (const hostName of draft.sites) {
      if (!state().sites?.[hostName]) addSite(hostName);
    }
  }
  commit((s) => {
    s.flags = { ...(s.flags || {}), onboarded: true };
  });
  close();
  window.dispatchEvent(new CustomEvent('lockin:walkthrough-done', { detail: { skipped } }));
}

function skipAll() {
  finish({ skipped: true });
}

/* ---------- scenes ---------- */

function welcomeHtml() {
  return `<div class="wt-scene">
    <div class="wt-mark">${LOGO_MARK}</div>
    <div class="wt-kicker">Welcome to Lockin</div>
    <h1 class="wt-title">Focus you can <span>hold in your hand.</span></h1>
    <p class="wt-lead">A timer, a weekly plan and a system guard that closes the sites and apps that pull you away. Everything is local first — the cloud is optional.</p>
    <div class="wt-name-grid">
      <label class="wt-field"><span>What should we call you?</span>
        <input class="wt-input" id="wt-name" maxlength="40" placeholder="Your name" autocomplete="off" value="${esc(draft.name)}"></label>
      <label class="wt-field"><span>What are you working toward? <em>optional</em></span>
        <input class="wt-input" id="wt-exam" maxlength="50" placeholder="e.g. Finals, JEE Advanced" autocomplete="off" value="${esc(draft.exam)}"></label>
    </div>
  </div>`;
}

function targetHtml() {
  const g = draft.goalMin;
  return `<div class="wt-scene">
    <div class="wt-kicker">Daily target</div>
    <h1 class="wt-title">How much focus makes a <span>good day?</span></h1>
    <p class="wt-lead">This sets the ring you fill in Focus. You can change it any time from Settings.</p>
    <div class="wt-goal">
      <div class="wt-goal-num" id="wt-goal-num">${esc(fmtHM(g))}</div>
      <div class="wt-goal-sub">of focused study a day</div>
    </div>
    <div class="wt-chips" role="group" aria-label="Daily goal presets">
      ${GOAL_PRESETS.map((m) => `<button type="button" class="wt-chip ${g === m ? 'is-on' : ''}" data-goal-preset="${m}">${esc(fmtHM(m))}</button>`).join('')}
    </div>
    <input class="range wt-range" id="wt-goal-range" type="range" min="15" max="480" step="15" value="${g}" aria-label="Daily goal in minutes">
    <div class="wt-range-ends"><span>15m</span><span>up to 8h</span></div>
  </div>`;
}

function planHtml() {
  const existing = state().schedules?.length || 0;
  const options = existing
    ? [['keep', 'Your current plan', `You already have ${existing} block${existing === 1 ? '' : 's'} in your week. The walkthrough will leave them untouched.`]]
    : Object.entries(PLANS).map(([key, plan]) => [key, plan.title, plan.desc, plan.blocks]);
  return `<div class="wt-scene">
    <div class="wt-kicker">Starter week</div>
    <h1 class="wt-title">Give your week <span>a shape.</span></h1>
    <p class="wt-lead">${existing ? 'Your plan is already built — keep it as it is, or edit it later in Plan.' : 'Pick a rhythm that feels realistic. It adds two or fewer blocks, and every block is editable in Plan.'}</p>
    <div class="wt-plan-grid ${existing ? 'is-single' : ''}">
      ${options.map(([key, title, desc, blocks]) => `<button type="button" class="wt-plan-card ${draft.template === key ? 'is-on' : ''}" data-template="${key}">
        <div class="wt-plan-top"><span class="wt-plan-title">${esc(title)}</span><span class="wt-radio"></span></div>
        <div class="wt-plan-desc">${esc(desc)}</div>
        ${Array.isArray(blocks) && blocks.length ? `<div class="wt-plan-time">${blocks.map((b) => `<span>${esc(b.start)} – ${esc(b.end)}</span>`).join('')}</div>` : ''}
      </button>`).join('')}
    </div>
  </div>`;
}

function guardHtml() {
  return `<div class="wt-scene">
    <div class="wt-kicker">Protection</div>
    <h1 class="wt-title">Close the door <span>while you work.</span></h1>
    <p class="wt-lead">The guard runs on this machine through a local proxy — no admin rights, no browser extension needed. It only blocks while a session or plan block is active.</p>
    <div class="wt-guard-switch">
      <div><div class="wt-guard-title">Turn the system guard on</div><div class="wt-guard-sub">Sites close in every browser while you focus. Switch it off any time in Settings.</div></div>
      <label class="switch"><input type="checkbox" id="wt-guard-on" ${draft.guardOn ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span></label>
    </div>
    <div class="wt-site-label">Starter blocklist <span>tick what usually distracts you</span></div>
    <div class="wt-chips wt-site-chips">
      ${SITE_CHOICES.map((h) => `<button type="button" class="wt-chip wt-site-chip ${draft.sites.has(h) ? 'is-on' : ''}" data-site="${h}">
        ${draft.sites.has(h) ? icon('check', 13, 2.2) : icon('plus', 13, 2)}${esc(h.replace(/^www\./, ''))}
      </button>`).join('')}
    </div>
    <p class="wt-fine">${esc('Daily limits, total blackout and app blocking live on the Blocking page.')}</p>
  </div>`;
}

function readyHtml() {
  const user = cloud.currentUser();
  const plan = state().schedules?.length ? state().schedules.length + ' blocks kept' : (PLANS[draft.template]?.blocks?.length ? PLANS[draft.template].title : 'No starter blocks');
  const sites = [...draft.sites];
  const name = String(draft.name || '').trim();
  return `<div class="wt-scene">
    <div class="wt-kicker">Ready</div>
    <h1 class="wt-title">${name ? `${esc(name)}, you're` : "You're"} <span>ready to lock in.</span></h1>
    <p class="wt-lead">Here is how Lockin starts out. Nothing here is permanent — every piece can be changed later.</p>
    <div class="wt-summary">
      <div class="wt-sum-row"><span class="wt-sum-ico">${icon('target', 16)}</span><div><b>${esc(fmtHM(draft.goalMin))} a day</b><small>Daily target</small></div></div>
      <div class="wt-sum-row"><span class="wt-sum-ico">${icon('plan', 16)}</span><div><b>${esc(plan)}</b><small>Starter week</small></div></div>
      <div class="wt-sum-row"><span class="wt-sum-ico">${icon('blocking', 16)}</span><div><b>${draft.guardOn ? 'Guard on' : 'Guard off'} · ${sites.length} site${sites.length === 1 ? '' : 's'}</b><small>${sites.length ? esc(sites.join(', ')) : 'No sites selected yet'}</small></div></div>
    </div>
    <div class="wt-auth ${user ? 'is-in' : ''}">
      <div class="wt-auth-copy">
        <div class="wt-auth-title">${user ? `Signed in as ${esc(user.email || user.displayName || 'Google')}` : 'Sync with your phone and extension'}</div>
        <div class="wt-auth-sub">${user ? 'Your plan, focus history and daily total travel between devices. You can sign out from Settings.' : 'Optional. Sign in with Google to share your plan, focus history and daily total across phone, browser and desktop.'}</div>
      </div>
      ${user ? `<span class="wt-auth-check">${icon('check', 18, 2.2)}</span>` : `<button type="button" class="wt-btn wt-btn-ghost wt-google" id="wt-google" ${busy ? 'disabled' : ''}>${icon('globe', 16)} ${busy ? 'Waiting for your browser…' : 'Continue with Google'}</button>`}
    </div>
    ${authError ? `<p class="wt-auth-error">${esc(authError)}</p>` : ''}
    <p class="wt-fine">${icon('lock', 13)} Everything stays on this machine unless you sign in.</p>
  </div>`;
}

/* ---------- painting ---------- */

function bodyFor(i) {
  if (i === 0) return welcomeHtml();
  if (i === 1) return targetHtml();
  if (i === 2) return planHtml();
  if (i === 3) return guardHtml();
  return readyHtml();
}

function collectInputs() {
  if (step !== 0) return;
  const name = host?.querySelector('#wt-name');
  const exam = host?.querySelector('#wt-exam');
  if (name) draft.name = name.value;
  if (exam) draft.exam = exam.value;
}

function paint({ direction = 1 } = {}) {
  if (!host) return;
  const last = STEPS.length - 1;
  host.innerHTML = `<div class="wt-shell" role="dialog" aria-modal="true" aria-label="Lockin setup">
    <div class="wt-top">
      <div class="wt-brand"><span class="wt-brand-mark">${LOGO_MARK}</span><span class="wt-brand-name">LOCKIN</span><span class="wt-brand-badge">Setup</span></div>
      <div class="wt-top-right">
        <span class="wt-count">${step + 1} / ${STEPS.length}</span>
        <button type="button" class="wt-skip" data-wt-skip>Skip setup</button>
      </div>
    </div>
    <div class="wt-progress" aria-hidden="true">${STEPS.map((label, i) => `<span class="wt-seg ${i < step ? 'is-done' : ''} ${i === step ? 'is-on' : ''}" title="${esc(label)}"></span>`).join('')}</div>
    <div class="wt-card">
      <div class="wt-body ${direction < 0 ? 'is-back' : ''}" data-wt-body>${bodyFor(step)}</div>
      <div class="wt-foot">
        ${step > 0 ? `<button type="button" class="wt-btn wt-btn-ghost" data-wt-back>${icon('left', 15)} Back</button>` : '<span></span>'}
        ${step < last
    ? `<button type="button" class="wt-btn wt-btn-primary" data-wt-next>${step === 0 ? 'Start setup' : 'Continue'} ${icon('right', 15)}</button>`
    : `<button type="button" class="wt-btn wt-btn-primary" data-wt-finish>Enter Lockin ${icon('arrow', 15)}</button>`}
      </div>
    </div>
    <div class="wt-hint">Esc skips setup · you can replay it from Settings any time</div>
  </div>`;
  bind();
}

function bind() {
  if (!host) return;
  host.querySelector('[data-wt-skip]')?.addEventListener('click', skipAll);
  host.querySelector('[data-wt-back]')?.addEventListener('click', () => {
    collectInputs();
    step = Math.max(0, step - 1);
    paint({ direction: -1 });
  });
  host.querySelector('[data-wt-next]')?.addEventListener('click', () => {
    collectInputs();
    step = Math.min(STEPS.length - 1, step + 1);
    paint();
  });
  host.querySelector('[data-wt-finish]')?.addEventListener('click', () => finish());
  if (step === 0) {
    const name = host.querySelector('#wt-name');
    name?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        collectInputs();
        step = 1;
        paint();
      }
    });
    setTimeout(() => name?.focus(), 60);
  }
  if (step === 1) {
    const range = host.querySelector('#wt-goal-range');
    const label = host.querySelector('#wt-goal-num');
    host.querySelectorAll('[data-goal-preset]').forEach((btn) => btn.addEventListener('click', () => {
      draft.goalMin = Number(btn.dataset.goalPreset);
      paint();
    }));
    range?.addEventListener('input', () => {
      draft.goalMin = Math.max(15, Math.min(480, Number(range.value) || 120));
      if (label) label.textContent = fmtHM(draft.goalMin);
      host.querySelectorAll('[data-goal-preset]').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.goalPreset) === draft.goalMin));
    });
  }
  if (step === 2) {
    host.querySelectorAll('[data-template]').forEach((btn) => btn.addEventListener('click', () => {
      draft.template = btn.dataset.template;
      paint();
    }));
  }
  if (step === 3) {
    host.querySelector('#wt-guard-on')?.addEventListener('change', (e) => {
      draft.guardOn = e.target.checked;
    });
    host.querySelectorAll('[data-site]').forEach((btn) => btn.addEventListener('click', () => {
      const site = btn.dataset.site;
      if (draft.sites.has(site)) draft.sites.delete(site);
      else draft.sites.add(site);
      paint();
    }));
  }
  if (step === 4) {
    host.querySelector('#wt-google')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      authError = '';
      paint();
      try {
        await cloud.signIn();
      } catch (err) {
        authError = String(err?.message || err || 'Sign-in did not finish.');
      } finally {
        busy = false;
        paint();
      }
    });
  }
  host.querySelector('[data-wt-body]')?.scrollTo?.(0, 0);
}

/** Open the walkthrough. Safe to call when it is already open. */
export function openWalkthrough({ replay = false, done = null } = {}) {
  if (isWalkthroughOpen()) return;
  draft = freshDraft();
  step = 0;
  busy = false;
  authError = '';
  onDone = done;
  host = document.createElement('div');
  host.className = 'walkthrough';
  host.id = 'walkthrough';
  host.dataset.replay = replay ? '1' : '0';
  document.body.append(host);
  document.body.classList.add('walkthrough-open');
  keyHandler = (e) => {
    if (!isWalkthroughOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      skipAll();
    }
  };
  document.addEventListener('keydown', keyHandler, true);
  paint();
}

/** Open once on a fresh install; skip silently when already onboarded.
    A machine that already has a record is treated as onboarded, so an update
    never interrupts an existing user — they can replay it from Settings. */
export function maybeOpenWalkthrough() {
  if (typeof location !== 'undefined' && /[?&]demo=1/.test(location.search)) return;
  if (state().flags?.onboarded) return;
  const s = state();
  const fresh = !s.profile.name && !s.sessions.length && !s.schedules.length && !s.tasks.length && !Object.keys(s.sites || {}).length;
  if (!fresh) {
    markOnboarded();
    return;
  }
  openWalkthrough();
}
