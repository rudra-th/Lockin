/* Today — the landing view: where today stands, what is next, and one obvious
   way to start. */

import {
  state, todayMinutes, goalMin, daySeconds, todayKey, weekKeys, fmtHM, fmtDuration,
  fmtDecimalHours, greeting, examDays, streak, toggleTask, addTask, removeTask, clearDoneTasks,
} from '../store.js';
import { occurrencesBetween, nextOccurrence } from '../core/schedule.js';
import { guardStatus } from '../guard.js';
import { quickStart } from '../session-actions.js';
import { esc, ringSvg, fmtCountdown } from '../ui.js';
import { icon } from '../icons.js';

const DAY_MS = 86400000;

function dateLine(now) {
  const d = new Date(now);
  const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  return `${wd}, ${mo} ${d.getDate()}`;
}

function hm(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function heroHtml(now) {
  const s = state();
  const goal = goalMin();
  const mins = Math.min(goal, todayMinutes());
  const pct = Math.max(0, Math.min(1, mins / goal));
  const remaining = Math.max(0, goal - todayMinutes());
  const met = remaining <= 0;
  const live = s.session;
  let cta;
  if (live) {
    cta = `<button class="btn primary lg" data-act="stage">${icon('focus', 20)} Open the focus stage</button>`;
  } else {
    cta = `<button class="btn primary lg" data-act="start">${icon('play', 20)} Start focus</button>
      <button class="btn ghost lg" data-go="focus">Set up a session ${icon('arrow', 16)}</button>`;
  }
  return `<section class="card hero-card">
    <div class="hero-glow"></div>
    <div class="hero-copy">
      <div class="eyebrow"><span class="dot-live"></span>Focus today</div>
      <div class="hero-num"><span class="num-giant tnum">${Math.floor(mins)}</span><span class="num-of">/ ${fmtHM(goal)}</span></div>
      <p class="hero-sub">${met ? 'Daily goal cleared. Everything from here is surplus.' : `${fmtHM(remaining)} to go. ${fmtDecimalHours(mins)} hours banked.`}</p>
      <div class="hero-actions">
        ${cta}
      </div>
      <div class="hero-meta">
        <span>${icon('check', 15)} ${Math.round(pct * 100)}% of goal</span>
        <span>${icon('clock', 15)} ${state().sessions.filter((x) => x.day === todayKey()).length} sessions today</span>
        <span>${icon('flame', 15)} ${streak()} day streak</span>
      </div>
    </div>
    <div class="hero-ring">
      ${ringSvg({ size: 300, stroke: 16, pct, color: '#c6f24e', color2: '#d9ff6e', className: 'hero-rings' })}
      <div class="hero-ring-center">
        <div class="ring-pct tnum">${Math.round(pct * 100)}<span>%</span></div>
        <div class="ring-cap">of daily goal</div>
      </div>
    </div>
  </section>`;
}

function planHtml(now) {
  const s = state();
  const day = new Date(now);
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(dayStart.getTime() + DAY_MS);
  const occs = occurrencesBetween(s.schedules || [], dayStart, dayEnd)
    .sort((a, b) => a.start - b.start);
  const nowMs = now;
  let body;
  if (!occs.length) {
    body = `<div class="empty"><div class="empty-ico">${icon('plan', 26)}</div>
      <div class="empty-title">No blocks today</div>
      <div class="empty-sub">A timetable decides before temptation does.</div>
      <button class="btn ghost sm" data-go="plan">${icon('plus', 15)} Add a block</button></div>`;
  } else {
    body = `<ul class="timeline">${occs.slice(0, 6).map((o) => {
      const live = o.start.getTime() <= nowMs && nowMs < o.end.getTime();
      const past = o.end.getTime() <= nowMs;
      const dur = Math.max(1, Math.round((o.end - o.start) / 60000));
      return `<li class="tl-row ${live ? 'live' : ''} ${past ? 'past' : ''}" style="--k:${KIND_COLOR(o.schedule)}">
        <div class="tl-time tnum">${hm(o.start)}</div>
        <div class="tl-rail"><span class="tl-dot"></span></div>
        <div class="tl-main"><div class="tl-name">${esc(o.schedule.name)}</div>
          <div class="tl-meta">${hm(o.start)} – ${hm(o.end)} · ${fmtHM(dur)}${live ? ' · now' : ''}</div></div>
        <div class="tl-tag">${live ? `<span class="pill live">Live</span>` : past ? '<span class="pill">Done</span>' : `<span class="tl-until">in <span class="tnum" data-until="${o.start.getTime()}" data-fmt="clock">${fmtCountdown(o.start.getTime() - now)}</span></span>`}</div>
      </li>`;
    }).join('')}</ul>${occs.length > 6 ? `<div class="more-note">+ ${occs.length - 6} more in the week plan</div>` : ''}`;
  }
  return `<section class="card card-pad timeline-card">
    <div class="card-head"><div><div class="eyebrow">Today's rhythm</div><h2 class="card-title">The plan</h2></div>
      <button class="btn ghost sm" data-go="plan">Open week ${icon('arrow', 14)}</button></div>
    ${body}
  </section>`;
}

function KIND_COLOR(schedule) {
  return { study: '#c6f24e', sleep: '#8b7cff', rest: '#5ed0c4', other: '#ffb454' }[schedule?.kind] || '#c6f24e';
}

function tasksHtml(now) {
  const s = state();
  const open = s.tasks.filter((t) => !t.done);
  const done = s.tasks.filter((t) => t.done);
  const ordered = [...open, ...done];
  const rows = ordered.map((t) => `<li class="task ${t.done ? 'done' : ''}">
      <label class="task-main">
        <input type="checkbox" data-task="${esc(t.id)}" ${t.done ? 'checked' : ''}>
        <span class="task-box">${icon('check', 14)}</span>
        <span class="task-text">${esc(t.text)}</span>
      </label>
      <button class="icon-btn sm task-del" data-task-del="${esc(t.id)}" aria-label="Remove task">${icon('x', 15)}</button>
    </li>`).join('');
  return `<section class="card card-pad tasks-card">
    <div class="card-head"><div><div class="eyebrow">One at a time</div><h2 class="card-title">Tasks <span class="count">${open.length ? `${open.length} open` : 'clear'}</span></h2></div>
      ${done.length ? `<button class="btn ghost sm" data-act="clear-done">Clear done</button>` : ''}</div>
    <form class="task-add" data-form="task-add" autocomplete="off">
      <span class="task-add-ico">${icon('plus', 17)}</span>
      <input class="task-input" name="text" placeholder="What are you working on?" maxlength="140" required>
      <button class="btn primary sm" type="submit">Add</button>
    </form>
    ${ordered.length ? `<ul class="task-list">${rows}</ul>` : `<div class="empty small"><div class="empty-ico">${icon('book', 24)}</div><div class="empty-title">Nothing on the list</div><div class="empty-sub">Name the next thing — focus follows it.</div></div>`}
  </section>`;
}

function guardHtml(now) {
  const s = state();
  const st = guardStatus();
  const listed = Object.entries(s.sites || {}).filter(([, e]) => e.on !== false).length;
  const active = Boolean(st?.active);
  let stateText = 'Ready';
  let detail;
  let cls = 'idle';
  if (!s.settings.guardOn) {
    stateText = 'Off';
    detail = 'The guard is switched off in Settings.';
    cls = 'off';
  } else if (active) {
    cls = 'live';
    stateText = 'Blocking';
    detail = st.reason || 'Sites are locked';
  } else {
    detail = `${listed} site${listed === 1 ? '' : 's'} ready · ${s.apps.length} app${s.apps.length === 1 ? '' : 's'}`;
  }
  const until = active && st.untilMs > now ? `<div class="guard-count"><span class="tnum" data-until="${st.untilMs}" data-fmt="clock">${fmtCountdown(st.untilMs - now)}</span> <span>until it lifts</span></div>` : '';
  return `<section class="card card-pad guard-mini guard-${cls}">
    <div class="guard-mini-top">
      <div class="guard-badge">${icon(active ? 'lock' : 'blocking', 20)}</div>
      <div class="guard-mini-copy"><div class="eyebrow">Guard</div><div class="guard-state">${esc(stateText)}</div></div>
      <button class="icon-btn sm" data-go="blocking" aria-label="Manage blocking">${icon('arrow', 16)}</button>
    </div>
    ${until}
    <p class="guard-detail">${esc(detail)}</p>
  </section>`;
}

function streakHtml(now) {
  const goal = goalMin() * 60;
  const keys = weekKeys();
  const today = todayKey();
  const label = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const bars = keys.map((k, i) => {
    const sec = daySeconds(k);
    const h = Math.max(6, Math.min(100, Math.round((sec / goal) * 100)));
    const met = sec >= goal;
    return `<div class="mini-bar-col ${k === today ? 'today' : ''} ${met ? 'met' : ''}" title="${fmtDuration(sec)}">
      <div class="mini-bar-track"><div class="mini-bar" style="height:${h}%"></div></div>
      <span class="mini-bar-lbl">${label[i]}</span></div>`;
  }).join('');
  const weekSec = keys.reduce((a, k) => a + daySeconds(k), 0);
  return `<section class="card card-pad streak-card">
    <div class="streak-head">
      <div><div class="eyebrow">Momentum</div><div class="streak-num"><span class="tnum">${streak()}</span><span class="streak-unit">day streak</span></div></div>
      <div class="streak-flame">${icon('flame', 22)}</div>
    </div>
    <div class="mini-bars">${bars}</div>
    <div class="streak-foot">${fmtHM(weekSec / 60)} this week · goal ${fmtHM(goalMin())}/day</div>
  </section>`;
}

export function render(ctx, now = Date.now()) {
  const s = state();
  const name = s.profile.name?.trim();
  const hello = `${greeting()}${name ? `, ${esc(name.split(' ')[0])}` : ''}.`;
  const days = examDays();
  const sub = s.profile.exam
    ? `${esc(s.profile.exam)}${days !== null ? ` in <strong>${days} day${days === 1 ? '' : 's'}</strong>` : ''}. One block at a time.`
    : 'One block at a time. The day adds up.';
  const next = nextOccurrence(s.schedules || [], new Date(now));
  const nextCard = next
    ? `<section class="card card-pad next-card" style="--k:${KIND_COLOR(next.schedule)}">
        <div class="eyebrow">${next.ongoing ? 'Happening now' : 'Next up'}</div>
        <div class="next-name">${esc(next.schedule.name)}</div>
        <div class="next-time tnum">${hm(next.start)} – ${hm(next.end)}</div>
        <div class="next-bar"><span></span></div>
        <div class="next-when">${next.ongoing
    ? `ends in <strong class="tnum" data-until="${next.end.getTime()}" data-fmt="clock">${fmtCountdown(next.end.getTime() - now)}</strong>`
    : `starts in <strong class="tnum" data-until="${next.start.getTime()}" data-fmt="clock">${fmtCountdown(next.start.getTime() - now)}</strong>`}</div>
      </section>`
    : `<section class="card card-pad next-card next-empty">
        <div class="eyebrow">Next up</div>
        <div class="next-name">Nothing scheduled</div>
        <div class="next-when">Your timetable is open. <button class="link" data-go="plan">Lay out the week</button></div>
      </section>`;

  return `<div class="page page-today">
    <header class="page-head">
      <div>
        <div class="eyebrow">${dateLine(now)}${s.profile.exam && days !== null ? ` · ${days} days to ${esc(s.profile.exam)}` : ''}</div>
        <h1 class="title">${hello}</h1>
        <p class="sub">${sub}</p>
      </div>
      <div class="head-actions">
        <button class="btn ghost" data-go="progress">${icon('progress', 17)} Progress</button>
        <button class="btn ghost" data-go="blocking">${icon('blocking', 17)} Blocking
          ${s.settings.guardOn !== false ? '<span class="dot-live"></span>' : ''}</button>
      </div>
    </header>
    <div class="today-grid stagger">
      ${heroHtml(now)}
      <aside class="today-side stagger">
        ${nextCard}
        ${guardHtml(now)}
        ${streakHtml(now)}
      </aside>
    </div>
    <div class="today-lower stagger">
      ${planHtml(now)}
      ${tasksHtml(now)}
    </div>
  </div>`;
}

export function mount(ctx, root) {
  root.querySelector('[data-act="start"]')?.addEventListener('click', () => {
    quickStart();
  });
  root.querySelector('[data-act="stage"]')?.addEventListener('click', () => {
    ctx.toast('Session is live — it is on the stage right now', 'info');
  });
  root.querySelector('[data-form="task-add"]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input[name="text"]');
    const text = input.value.trim();
    if (!text) return;
    addTask(text);
  });
  root.querySelectorAll('[data-task]').forEach((box) => {
    box.addEventListener('change', () => toggleTask(box.dataset.task));
  });
  root.querySelectorAll('[data-task-del]').forEach((btn) => {
    btn.addEventListener('click', () => removeTask(btn.dataset.taskDel));
  });
  root.querySelector('[data-act="clear-done"]')?.addEventListener('click', () => clearDoneTasks());
}

export function tick() {
  /* countdowns are updated by the shell through [data-until] */
}
