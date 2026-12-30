/* Focus — the set-up room and the full-screen stage.
 *
 * Setup: pick a mode, length and tasks, then hold the ring for a beat.
 * Stage: once a session exists it takes the whole window — a clock you can
 * read from across the room, the session's tasks, and two controls. */

import {
  state, setUi, liveSeconds, remainingSeconds, todayMinutes, fmtHM, fmtDuration,
  activeTaskList,
} from '../store.js';
import { buildNativePolicy, activeContext } from '../guard.js';
import {
  beginSession, togglePause, finishSession, setStageFullscreen, isStageFullscreen,
} from '../session-actions.js';
import { esc, toast } from '../ui.js';
import { icon, LOGO_MARK } from '../icons.js';
import { fmtClock } from '../core/time.js';

const HOLD_START_MS = 850;
const HOLD_END_MS = 1250;
const ARC_LEN = 2 * Math.PI * 252;
const PRESETS = [10, 15, 25, 45, 60, 90];

let draft = null;

function getDraft() {
  if (draft) return draft;
  const ui = state().ui || {};
  draft = {
    mode: ui.lastMode || 'timer',
    min: ui.lastMin || 25,
    breakMin: ui.lastBreakMin || 5,
    rounds: ui.lastRounds || 4,
    label: ui.lastLabel || '',
    taskIds: [],
  };
  return draft;
}

function refineDraft(patch) {
  Object.assign(getDraft(), patch);
  const d = getDraft();
  d.min = Math.max(5, Math.min(180, Math.round(d.min / 5) * 5));
  d.breakMin = Math.max(1, Math.min(30, Math.round(d.breakMin)));
  d.rounds = Math.max(1, Math.min(8, Math.round(d.rounds)));
}

function persistDraft() {
  const d = getDraft();
  setUi({
    lastMode: d.mode, lastMin: d.min, lastPomoMin: d.min, lastBreakMin: d.breakMin,
    lastRounds: d.rounds, lastLabel: d.label,
  });
  return d;
}

/* ---------- hold gesture (pointer + keyboard) ---------- */

function bindHold(btn, ms, onDone, onProgress) {
  let raf = 0;
  let start = 0;
  let fired = false;
  let active = false;

  function frame(now) {
    if (!active) return;
    const p = Math.min(1, (now - start) / ms);
    onProgress(p);
    if (p >= 1) {
      active = false;
      fired = true;
      onProgress(0);
      btn.classList.remove('holding');
      btn.classList.add('fired');
      onDone();
      setTimeout(() => btn.classList.remove('fired'), 420);
      return;
    }
    raf = requestAnimationFrame(frame);
  }
  function begin() {
    if (fired && active) return;
    active = true;
    fired = false;
    start = performance.now();
    btn.classList.add('holding');
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  }
  function cancel() {
    if (!active) return;
    active = false;
    cancelAnimationFrame(raf);
    btn.classList.remove('holding');
    onProgress(0);
  }
  function up(event) {
    if (btn.hasPointerCapture && event.pointerId !== undefined) {
      try { btn.releasePointerCapture(event.pointerId); } catch (_) { /* already released */ }
    }
    cancel();
  }
  btn.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    if (btn.setPointerCapture && event.pointerId !== undefined) {
      try { btn.setPointerCapture(event.pointerId); } catch (_) { /* fine */ }
    }
    begin();
  });
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('lostpointercapture', cancel);
  btn.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      begin();
    }
  });
  btn.addEventListener('keyup', (event) => {
    if (event.key === ' ' || event.key === 'Enter') cancel();
  });
  btn.addEventListener('blur', cancel);
  btn.addEventListener('contextmenu', (event) => event.preventDefault());
  return cancel;
}

function bindHoldRing(btn, ms, onDone, { color = '#c6f24e', onTickLabel = null } = {}) {
  const arc = btn.querySelector('.hold-arc');
  const C = 2 * Math.PI * 88;
  if (arc) {
    arc.style.strokeDasharray = `${C}`;
    arc.style.strokeDashoffset = `${C}`;
    arc.style.stroke = color;
  }
  return bindHold(btn, ms, onDone, (p) => {
    if (arc) arc.style.strokeDashoffset = `${C * (1 - p)}`;
    btn.style.setProperty('--p', String(p));
    btn.classList.toggle('hot', p > 0.55);
    if (onTickLabel) onTickLabel(p);
  });
}

/* ---------- setup view ---------- */

function segHtml(d) {
  const modes = [['timer', 'Timer', 'timer'], ['pomo', 'Pomodoro', 'layers'], ['stop', 'Stopwatch', 'clock']];
  return `<div class="seg" role="tablist" aria-label="Focus mode">
    ${modes.map(([id, label, ico]) => `<button class="seg-btn ${d.mode === id ? 'on' : ''}" role="tab" aria-selected="${d.mode === id}" data-mode="${id}">${icon(ico, 16)} ${label}</button>`).join('')}
  </div>`;
}

function lengthHtml(d) {
  if (d.mode === 'stop') {
    return `<div class="stop-note">${icon('clock', 18)} <div><strong>No timer.</strong> The stopwatch counts up and keeps blocking up until you hold End. Great for open-ended deep work.</div></div>`;
  }
  const presets = d.mode === 'pomo' ? [25, 30, 45, 50, 60] : PRESETS;
  const label = d.mode === 'pomo' ? 'Focus round' : 'Session length';
  return `<div class="field">
    <div class="field-label"><span>${label}</span><span class="field-hint">${d.mode === 'pomo' ? 'each round' : 'minutes'}</span></div>
    <div class="length-row">
      <button class="icon-btn round" data-step="-5" aria-label="Shorter">${icon('minus', 18)}</button>
      <div class="length-val"><span class="tnum">${d.min}</span><span class="length-unit">min</span></div>
      <button class="icon-btn round" data-step="5" aria-label="Longer">${icon('plus', 18)}</button>
    </div>
    <div class="presets">${presets.map((p) => `<button class="chip ${d.min === p ? 'on' : ''}" data-preset="${p}">${p}m</button>`).join('')}</div>
  </div>`;
}

function pomoHtml(d) {
  if (d.mode !== 'pomo') return '';
  return `<div class="pomo-grid">
    <div class="field">
      <div class="field-label"><span>Rounds</span></div>
      <div class="mini-stepper">
        <button class="icon-btn sm round" data-pomo="rounds" data-dir="-1" aria-label="Fewer rounds">${icon('minus', 14)}</button>
        <span class="tnum">${d.rounds}</span>
        <button class="icon-btn sm round" data-pomo="rounds" data-dir="1" aria-label="More rounds">${icon('plus', 14)}</button>
      </div>
    </div>
    <div class="field">
      <div class="field-label"><span>Break</span></div>
      <div class="mini-stepper">
        <button class="icon-btn sm round" data-pomo="breakMin" data-dir="-1" aria-label="Shorter break">${icon('minus', 14)}</button>
        <span class="tnum">${d.breakMin}<small>min</small></span>
        <button class="icon-btn sm round" data-pomo="breakMin" data-dir="1" aria-label="Longer break">${icon('plus', 14)}</button>
      </div>
    </div>
  </div>`;
}

function tasksPickHtml() {
  const s = state();
  const d = getDraft();
  const open = s.tasks.filter((t) => !t.done);
  if (!open.length) {
    return `<div class="pick-empty">No open tasks. <button class="link" data-go="today">Add one on Today</button></div>`;
  }
  return `<div class="pick-list">${open.slice(0, 6).map((t) => `<button class="pick ${d.taskIds.includes(t.id) ? 'on' : ''}" data-pick="${esc(t.id)}" aria-pressed="${d.taskIds.includes(t.id)}">
    <span class="pick-box">${icon('check', 13)}</span><span class="pick-text">${esc(t.text)}</span></button>`).join('')}</div>`;
}

function holdRingHtml(d) {
  const stop = d.mode === 'stop';
  const center = stop ? '0:00' : `${String(d.min).padStart(2, '0')}:00`;
  const sub = d.mode === 'pomo' ? `Round 1 of ${d.rounds}` : stop ? 'until you end it' : `${d.min} minutes of focus`;
  return `<div class="hold-wrap">
    <button class="hold-ring" type="button" data-hold aria-label="Hold to start focus">
      <svg viewBox="0 0 220 220" aria-hidden="true">
        <circle class="hold-track" cx="110" cy="110" r="88" fill="none" stroke-width="9"/>
        <circle class="hold-arc" cx="110" cy="110" r="88" fill="none" stroke-width="9" stroke-linecap="round" transform="rotate(-90 110 110)"/>
      </svg>
      <span class="hold-inner">
        <span class="hold-clock tnum">${center}</span>
        <span class="hold-cap">${esc(sub)}</span>
        <span class="hold-cta">${icon('play', 15)} <span data-hold-label>Hold to start</span></span>
      </span>
      <span class="hold-glow" aria-hidden="true"></span>
    </button>
    <p class="hold-hint">Press and hold for a beat. Letting go early cancels.</p>
  </div>`;
}

function lockPreviewHtml(now) {
  const s = state();
  const policy = buildNativePolicy(now);
  const ctxNow = activeContext(now);
  const listed = Object.entries(s.sites || {}).filter(([, e]) => e.on !== false);
  const rows = [];
  if (policy.blocked.length) {
    rows.push(`<li>${icon('globe', 15)} <span><strong>${policy.blocked.length} site${policy.blocked.length === 1 ? '' : 's'}</strong> blocked while the session runs</span></li>`);
  } else if (!listed.length) {
    rows.push(`<li class="warn">${icon('globe', 15)} <span>No sites on your list yet — <button class="link" data-go="blocking">add some in Blocking</button></span></li>`);
  } else {
    rows.push(`<li>${icon('globe', 15)} <span>${listed.length} listed site${listed.length === 1 ? '' : 's'} will block when you start</span></li>`);
  }
  if (policy.blockAll && policy.appsActive) {
    rows.push(`<li>${icon('lock', 15)} <span><strong>Total blackout</strong> + ${policy.blockedApps.length} app${policy.blockedApps.length === 1 ? '' : 's'} closed on start</span></li>`);
  } else if (policy.blockAll) {
    rows.push(`<li>${icon('lock', 15)} <span><strong>Total blackout</strong> — every non-local site blocked</span></li>`);
  } else if (policy.appsActive) {
    rows.push(`<li>${icon('apps', 15)} <span><strong>${policy.blockedApps.length} app${policy.blockedApps.length === 1 ? '' : 's'}</strong> closed on start: ${esc(policy.blockedApps.slice(0, 3).join(', '))}${policy.blockedApps.length > 3 ? '…' : ''}</span></li>`);
  } else if (s.settings.blockApps && s.apps.length) {
    rows.push(`<li>${icon('apps', 15)} <span>${s.apps.length} app${s.apps.length === 1 ? '' : 's'} guarded during focus</span></li>`);
  }
  if (s.settings.guardOn === false) {
    rows.unshift(`<li class="warn">${icon('unlock', 15)} <span>The guard is switched off — nothing blocks in the browser. <button class="link" data-go="settings">Turn it on</button></span></li>`);
  }
  const contextNote = ctxNow.focusing
    ? ''
    : ctxNow.occ
      ? `<div class="context-note">${icon('plan', 15)} <span><strong>${esc(ctxNow.occ.schedule.name)}</strong> is active right now — blocking is already up.</span></div>`
      : ctxNow.manual
        ? `<div class="context-note">${icon('lock', 15)} <span>Manual site lock is up until it runs out.</span></div>`
        : '';
  return `<section class="card card-pad preview-card">
    <div class="eyebrow">The deal</div>
    <h2 class="card-title">When you start</h2>
    ${contextNote}
    <ul class="deal-list">${rows.join('')}</ul>
    <div class="deal-foot">${icon('blocking', 15)} <span>Runs through a local proxy on <span class="mono">127.0.0.1</span>, system-wide — not just inside this app.</span></div>
  </section>`;
}

function recentHtml(now) {
  const s = state();
  const list = [...s.sessions].sort((a, b) => b.endedAt - a.endedAt).slice(0, 4);
  const rows = list.map((x) => {
    const d = new Date(x.startedAt);
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const dayDiff = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(x.startedAt).setHours(0, 0, 0, 0)) / 86400000);
    const when = dayDiff === 0 ? time : dayDiff === 1 ? `Yest ${time}` : `${d.getDate()}/${d.getMonth() + 1}`;
    return `<li class="recent-row">
      <span class="recent-dot mode-${x.mode}"></span>
      <div class="recent-main"><div class="recent-label">${esc(x.label || (x.mode === 'pomo' ? 'Pomodoro' : x.mode === 'stop' ? 'Stopwatch' : 'Timer'))}</div>
        <div class="recent-meta">${when}${x.endedEarly ? ' · ended early' : ''}</div></div>
      <span class="recent-sec tnum">${fmtDuration(x.sec)}</span>
    </li>`;
  }).join('');
  return `<section class="card card-pad recent-card">
    <div class="card-head"><div><div class="eyebrow">Today so far</div><h2 class="card-title">${fmtHM(todayMinutes())} focused</h2></div>
      <button class="btn ghost sm" data-go="progress">All ${icon('arrow', 14)}</button></div>
    ${rows ? `<ul class="recent-list">${rows}</ul>` : `<div class="empty small"><div class="empty-ico">${icon('timer', 24)}</div><div class="empty-title">No sessions yet</div><div class="empty-sub">Your first hold-to-start begins the record.</div></div>`}
  </section>`;
}

export function render(ctx, now = Date.now()) {
  const d = getDraft();
  const label = d.label || '';
  return `<div class="page page-focus">
    <header class="page-head">
      <div>
        <div class="eyebrow">Focus room</div>
        <h1 class="title">Decide now. <span class="soft">Then just start.</span></h1>
        <p class="sub">Pick a mode, hold the ring, and let the guard keep the web out of the way.</p>
      </div>
    </header>
    <div class="focus-grid stagger">
      <section class="card setup-card">
        ${segHtml(d)}
        <div class="setup-body">
          <div class="setup-left">
            ${lengthHtml(d)}
            ${pomoHtml(d)}
            <div class="field">
              <div class="field-label"><span>What is this session for?</span><span class="field-hint">optional</span></div>
              <input class="input" data-focus-label maxlength="80" placeholder="e.g. Rotational motion PYQs" value="${esc(label)}">
            </div>
            <div class="field">
              <div class="field-label"><span>Tasks in the room</span><span class="field-hint">${d.taskIds.length} picked</span></div>
              ${tasksPickHtml()}
            </div>
          </div>
          <div class="setup-right">
            ${holdRingHtml(d)}
          </div>
        </div>
      </section>
      <aside class="focus-side stagger">
        ${lockPreviewHtml(now)}
        ${recentHtml(now)}
      </aside>
    </div>
  </div>`;
}

function autoLabel(d) {
  if (d.label.trim()) return d.label.trim();
  return d.mode === 'pomo' ? 'Pomodoro' : d.mode === 'stop' ? 'Deep work' : 'Focus session';
}

export function mount(ctx, root) {
  const d = getDraft();
  root.querySelectorAll('[data-mode]').forEach((btn) => btn.addEventListener('click', () => {
    refineDraft({ mode: btn.dataset.mode });
    ctx.rerender();
  }));
  root.querySelectorAll('[data-step]').forEach((btn) => btn.addEventListener('click', () => {
    const delta = Number(btn.dataset.step) || 5;
    if (getDraft().mode === 'pomo') refineDraft({ min: Math.max(10, d.min + delta) });
    else refineDraft({ min: Math.max(5, d.min + delta) });
    ctx.rerender();
  }));
  root.querySelectorAll('[data-preset]').forEach((btn) => btn.addEventListener('click', () => {
    refineDraft({ min: Number(btn.dataset.preset) || 25 });
    ctx.rerender();
  }));
  root.querySelectorAll('[data-pomo]').forEach((btn) => btn.addEventListener('click', () => {
    const key = btn.dataset.pomo;
    const dir = Number(btn.dataset.dir) || 1;
    refineDraft({ [key]: d[key] + dir });
    ctx.rerender();
  }));
  root.querySelectorAll('[data-pick]').forEach((btn) => btn.addEventListener('click', () => {
    const id = btn.dataset.pick;
    const idx = d.taskIds.indexOf(id);
    if (idx >= 0) d.taskIds.splice(idx, 1);
    else d.taskIds.push(id);
    ctx.rerender();
  }));
  const labelInput = root.querySelector('[data-focus-label]');
  if (labelInput) {
    labelInput.addEventListener('input', () => {
      // typing must not re-render the room: patch the draft and the stage copy only
      getDraft().label = labelInput.value.slice(0, 80);
    });
  }
  const hold = root.querySelector('[data-hold]');
  if (hold) {
    const labelEl = hold.querySelector('[data-hold-label]');
    bindHoldRing(hold, HOLD_START_MS, () => {
      const cur = getDraft();
      persistDraft();
      let label = cur.label.trim() || autoLabel(cur);
      const sess = beginSession({
        mode: cur.mode,
        min: cur.min,
        breakMin: cur.breakMin,
        rounds: cur.rounds,
        label,
        taskIds: [...cur.taskIds],
      });
      if (!sess) toast('A session is already running', 'warn');
    }, {
      color: d.mode === 'pomo' ? '#8b7cff' : d.mode === 'stop' ? '#5ed0c4' : '#c6f24e',
      onTickLabel: (p) => {
        if (labelEl) labelEl.textContent = p > 0.02 ? (p > 0.6 ? 'Keep holding…' : 'Holding…') : 'Hold to start';
      },
    });
  }
}

export function tick() {
  /* the hold ring drives itself with rAF */
}

/* ---------- the stage ---------- */

function stageClock(session, now) {
  if (session.phase === 'break') {
    const rem = Math.max(0, Math.ceil(((session.breakEndsAt || now) - now) / 1000));
    const total = Math.max(1, (session.breakMin || 5) * 60);
    return { text: fmtClock(rem), pct: Math.max(0, Math.min(1, rem / total)), mode: 'break' };
  }
  if (session.mode === 'stop') {
    const sec = liveSeconds(session, now);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    return { text: h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`, pct: (sec % 3600) / 3600, mode: 'stop' };
  }
  const rem = remainingSeconds(session, now);
  const total = Math.max(1, Math.round(((session.plannedEnd || now) - session.startedAt) / 1000));
  return { text: fmtClock(rem), pct: Math.max(0, Math.min(1, rem / total)), mode: session.mode };
}

function stagePips(session) {
  if (session.mode !== 'pomo') return '';
  let out = '';
  for (let i = 1; i <= session.rounds; i += 1) {
    const cls = session.phase === 'break' && i === session.round ? 'now' : i < session.round || (session.phase === 'focus' && i === session.round) ? 'on' : '';
    out += `<span class="pip ${cls}"></span>`;
  }
  return `<div class="stage-pips" title="Round ${session.round} of ${session.rounds}">${out}</div>`;
}

export function renderStage(now = Date.now()) {
  const s = state();
  const session = s.session;
  if (!session) return '';
  const d = stageClock(session, now);
  const paused = Boolean(session.pausedAt);
  const isBreak = session.phase === 'break';
  const taskList = activeTaskList();
  const policy = buildNativePolicy(now);
  const blockedCount = policy.blockAll ? 'All sites' : policy.blocked.length ? `${policy.blocked.length} site${policy.blocked.length === 1 ? '' : 's'}` : 'No sites listed';
  const centerKicker = isBreak ? 'Break' : session.mode === 'pomo' ? `Round ${session.round} / ${session.rounds}` : session.mode === 'stop' ? 'Elapsed' : paused ? 'Paused' : 'Remaining';
  const pct = d.pct;
  const offset = ARC_LEN * (1 - pct);
  const color = isBreak ? 'var(--teal)' : paused ? 'var(--amber)' : session.mode === 'pomo' ? 'url(#stageGradPomo)' : session.mode === 'stop' ? 'var(--teal)' : 'url(#stageGrad)';
  const tasksHtml = taskList.length
    ? `<ul class="stage-tasks">${taskList.map((t) => `<li class="${t.done ? 'done' : ''}"><span class="stage-task-dot"></span><span>${esc(t.text)}</span></li>`).join('')}</ul>`
    : `<div class="stage-quote">“The quality of your day is decided in the first hour you defend.”</div>`;

  return `<div class="stage ${isBreak ? 'is-break' : ''} ${paused ? 'is-paused' : ''} mode-${session.mode}" data-phase="${session.phase}">
    <div class="stage-bg" aria-hidden="true"><span class="orb orb-1"></span><span class="orb orb-2"></span><span class="orb orb-3"></span><div class="stage-grid"></div></div>
    <header class="stage-top">
      <div class="stage-brand">${LOGO_MARK}<span>LOCKIN</span></div>
      <div class="stage-top-right">
        ${session.mode === 'pomo' ? stagePips(session) : ''}
        <button class="stage-icon-btn" data-stage-fs title="${isStageFullscreen() ? 'Leave full screen' : 'Full screen'}" aria-label="Toggle full screen">${icon(isStageFullscreen() ? 'shrink' : 'expand', 18)}</button>
      </div>
    </header>
    <div class="stage-mid">
      <div class="stage-ring-wrap">
        <div class="stage-pulse ring-a" aria-hidden="true"></div>
        <div class="stage-pulse ring-b" aria-hidden="true"></div>
        <svg class="stage-svg" viewBox="0 0 600 600" aria-hidden="true">
          <defs>
            <linearGradient id="stageGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9ff6e"/><stop offset="1" stop-color="#c6f24e"/></linearGradient>
            <linearGradient id="stageGradPomo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c6f24e"/><stop offset="1" stop-color="#8b7cff"/></linearGradient>
            <filter id="stageGlow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="14" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
          </defs>
          <circle class="stage-track" cx="300" cy="300" r="252" fill="none" stroke-width="5"/>
          <circle class="stage-track-ticks" cx="300" cy="300" r="236" fill="none" stroke-width="18" stroke-dasharray="1.4 24"/>
          <circle class="stage-arc" data-stage-arc cx="300" cy="300" r="252" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round"
            stroke-dasharray="${ARC_LEN.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 300 300)" filter="url(#stageGlow)"/>
        </svg>
        <div class="stage-center">
          <div class="stage-center-kicker" data-stage-kicker>${esc(centerKicker)}</div>
          <div class="stage-clock tnum" data-stage-clock>${d.text}</div>
          <div class="stage-center-sub">${isBreak ? 'stand up · breathe · look far away' : paused ? 'blocking stays up while paused' : esc(session.mode === 'stop' ? 'counting up' : session.mode === 'pomo' ? `${session.min}m round · ${session.breakMin}m break` : `${session.min} minutes`)}</div>
        </div>
      </div>
    </div>
    <footer class="stage-bottom">
      <div class="stage-task-panel">
        <div class="stage-task-head">${icon('book', 15)} <span>${isBreak ? 'Next up' : 'In this room'}</span></div>
        ${tasksHtml}
      </div>
      <div class="stage-controls">
        <div class="stage-side-info">
          <span class="stage-chip">${icon('blocking', 14)} ${blockedCount}</span>
          ${policy.blockAll ? `<span class="stage-chip chip-lock">${icon('lock', 14)} Blackout</span>` : ''}
          ${policy.appsActive ? `<span class="stage-chip">${icon('apps', 14)} ${policy.blockedApps.length} apps</span>` : ''}
        </div>
        <div class="stage-buttons">
          ${isBreak
    ? `<button class="btn primary lg stage-main-btn" data-stage-skip>${icon('play', 18)} Start next round now</button>`
    : `<button class="btn ghost lg stage-pause-btn" data-stage-pause>${icon(paused ? 'play' : 'pause', 18)} ${paused ? 'Resume' : 'Pause'}</button>`}
        </div>
        <div class="stage-side-info right">
          ${isBreak
    ? `<span class="stage-small">Break ${session.breakMin} min · auto-starts round ${Math.min(session.rounds, session.round + 1)}</span>`
    : `<button class="hold-end ${paused ? 'is-paused' : ''}" data-hold-end type="button" aria-label="Hold to end the session">
                <svg viewBox="0 0 44 44" aria-hidden="true"><circle class="he-track" cx="22" cy="22" r="19" fill="none" stroke-width="3"/><circle class="he-arc" cx="22" cy="22" r="19" fill="none" stroke-width="3" stroke-linecap="round" transform="rotate(-90 22 22)"/></svg>
                <span class="he-ico">${icon('stop', 15)}</span>
                <span class="he-label" data-hold-end-label>Hold to end</span>
              </button>`}
        </div>
      </div>
      <div class="stage-foot-note">${isBreak ? 'A break is part of the work. Blocking resumes on its own.' : `${icon('bell', 13)} Ctrl + Shift + F reopens this stage from anywhere · closing the window keeps Lockin in the tray`}</div>
    </footer>
  </div>`;
}

export function mountStage(ctx, root) {
  const s = state();
  const session = s.session;
  if (!session) return;
  root.querySelector('[data-stage-pause]')?.addEventListener('click', () => togglePause());
  root.querySelector('[data-stage-skip]')?.addEventListener('click', async () => {
    const { skipBreak } = await import('../store.js');
    skipBreak();
  });
  root.querySelector('[data-stage-fs]')?.addEventListener('click', () => {
    setStageFullscreen(!isStageFullscreen(), { force: true });
    setTimeout(() => ctx.rerender(), 120);
  });
  const endBtn = root.querySelector('[data-hold-end]');
  if (endBtn) {
    const arc = endBtn.querySelector('.he-arc');
    const C = 2 * Math.PI * 19;
    const label = endBtn.querySelector('[data-hold-end-label]');
    if (arc) {
      arc.style.strokeDasharray = `${C}`;
      arc.style.strokeDashoffset = `${C}`;
    }
    bindHold(endBtn, HOLD_END_MS, () => {
      finishSession();
    }, (p) => {
      if (arc) arc.style.strokeDashoffset = `${C * (1 - p)}`;
      endBtn.classList.toggle('hot', p > 0.4);
      if (label) label.textContent = p > 0.02 ? 'Keep holding…' : 'Hold to end';
    });
  }
  // after mounting, set the clock/arc immediately so there is no stale frame
  tickStage(ctx);
}

let lastArc = '';

export function tickStage(ctx, now = Date.now()) {
  const session = state().session;
  const stage = document.querySelector('#stage-root .stage');
  if (!session || !stage) return;
  const d = stageClock(session, now);
  const clockEl = stage.querySelector('[data-stage-clock]');
  if (clockEl && clockEl.textContent !== d.text) clockEl.textContent = d.text;
  const arc = stage.querySelector('[data-stage-arc]');
  if (arc) {
    const off = (ARC_LEN * (1 - d.pct)).toFixed(2);
    if (lastArc !== off && arc.getAttribute('stroke-dashoffset') !== off) {
      arc.setAttribute('stroke-dashoffset', off);
      lastArc = off;
    }
  }
  // pause state may change without the view knowing (e.g. shortcut); renderAll keeps it in sync
}

export function holdEndReset() {
  /* reserved for future stage shortcuts */
}
