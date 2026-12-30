/* Progress — the record. Today against the target, the week at a glance, a
   twelve-week heatmap, and the latest sessions. */

import {
  state, todayMinutes, goalMin, daySeconds, dayMet, streak, totalMinutes, weekKeys,
  recentDays, todayKey, fmtHM, fmtDuration, fmtDecimalHours, keyOf, parseDay,
} from '../store.js';
import { esc, ringSvg } from '../ui.js';
import { icon } from '../icons.js';

function bestDay() {
  const s = state();
  const byDay = {};
  for (const x of s.sessions) byDay[x.day] = (byDay[x.day] || 0) + (Number(x.sec) || 0);
  let best = { key: '', sec: 0 };
  for (const [key, sec] of Object.entries(byDay)) if (sec > best.sec) best = { key, sec };
  return best;
}

function avg7(now) {
  const keys = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(now - i * 86400000);
    keys.push(keyOf(d));
  }
  return keys.reduce((a, k) => a + daySeconds(k), 0) / 7 / 60;
}

function heatmapHtml() {
  const days = recentDays(84);
  const goal = goalMin() * 60;
  const first = parseDay(days[0]);
  const lead = (first.getDay() + 6) % 7; // Monday-first offset
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push('<span class="hm-cell empty"></span>');
  let metDays = 0;
  for (const key of days) {
    const sec = daySeconds(key);
    const ratio = sec / goal;
    if (ratio >= 1) metDays += 1;
    const lv = sec <= 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.5 ? 2 : ratio < 0.75 ? 3 : ratio < 1 ? 4 : 5;
    cells.push(`<span class="hm-cell lv-${lv} ${key === todayKey() ? 'today' : ''}" title="${key} · ${fmtDuration(sec)}"><span></span></span>`);
  }
  while (cells.length % 7 !== 0) cells.push('<span class="hm-cell empty"></span>');
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(`<div class="hm-week">${cells.slice(i, i + 7).join('')}</div>`);
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const firstD = parseDay(days[0]);
  return `<section class="card card-pad heatmap-card">
    <div class="card-head"><div><div class="eyebrow">Last 12 weeks</div><h2 class="card-title">Consistency, not heroics</h2></div>
      <div class="hm-legend"><span>less</span><i class="lv-0"></i><i class="lv-1"></i><i class="lv-2"></i><i class="lv-3"></i><i class="lv-4"></i><i class="lv-5"></i><span>more</span></div></div>
    <div class="hm-scroll">
      <div class="hm-months"><span>${mo[firstD.getMonth()]}</span></div>
      <div class="hm-weeks">${weeks.join('')}</div>
    </div>
    <div class="hm-foot">${icon('flame', 15)} <span><strong>${metDays}</strong> day${metDays === 1 ? '' : 's'} hit the ${fmtHM(goalMin())} goal in the last 12 weeks.</span></div>
  </section>`;
}

function weekBarsHtml(now) {
  const keys = weekKeys();
  const goal = goalMin();
  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const today = todayKey();
  const max = Math.max(goal * 1.4, ...keys.map((k) => daySeconds(k) / 60), 60);
  const goalY = Math.max(6, Math.min(94, (goal / max) * 100));
  const bars = keys.map((k, i) => {
    const mins = daySeconds(k) / 60;
    const h = mins > 0 ? Math.max(3, Math.min(100, (mins / max) * 100)) : 0;
    const met = mins >= goal;
    return `<div class="wb-col ${k === today ? 'today' : ''} ${k > today ? 'future' : ''}" title="${fmtHM(mins)}">
      <div class="wb-track">
        <span class="wb-goal" style="bottom:${goalY.toFixed(1)}%"></span>
        ${met ? `<span class="wb-flag">${icon('check', 11)}</span>` : ''}
        <div class="wb-bar ${met ? 'met' : ''}" style="height:${h.toFixed(1)}%"></div>
      </div>
      <span class="wb-val tnum">${mins >= 1 ? Math.round(mins) : '–'}</span>
      <span class="wb-day">${labels[i]}</span>
    </div>`;
  }).join('');
  const total = keys.reduce((a, k) => a + daySeconds(k), 0);
  return `<section class="card card-pad week-bars-card">
    <div class="card-head"><div><div class="eyebrow">This week</div><h2 class="card-title">${fmtHM(total / 60)} focused</h2></div>
      <span class="goal-chip">${icon('target', 14)} goal ${fmtHM(goal)}/day</span></div>
    <div class="wb-chart">
      <div class="wb-bars">${bars}</div>
    </div>
  </section>`;
}

function recentSessionsHtml(now) {
  const s = state();
  const list = [...s.sessions].sort((a, b) => b.endedAt - a.endedAt).slice(0, 9);
  if (!list.length) {
    return `<section class="card card-pad sessions-card">
      <div class="card-head"><div><div class="eyebrow">Log</div><h2 class="card-title">Recent sessions</h2></div></div>
      <div class="empty small"><div class="empty-ico">${icon('timer', 24)}</div><div class="empty-title">The log is empty</div><div class="empty-sub">Start a focus session and it lands here.</div></div>
    </section>`;
  }
  const rows = list.map((x) => {
    const d = new Date(x.startedAt);
    const dayStr = `${String(d.getDate()).padStart(2, '0')} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}`;
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const modeLabel = x.mode === 'pomo' ? 'Pomodoro' : x.mode === 'stop' ? 'Stopwatch' : 'Timer';
    return `<li class="session-row">
      <span class="session-dot mode-${x.mode}"></span>
      <div class="session-main">
        <div class="session-label">${esc(x.label || modeLabel)}</div>
        <div class="session-meta">${dayStr} · ${time} · ${modeLabel}${x.endedEarly ? ' · ended early' : ''}</div>
      </div>
      <span class="session-dur tnum">${fmtDuration(x.sec)}</span>
    </li>`;
  }).join('');
  return `<section class="card card-pad sessions-card">
    <div class="card-head"><div><div class="eyebrow">Log</div><h2 class="card-title">Recent sessions</h2></div><span class="count">${s.sessions.length} total</span></div>
    <ul class="session-list">${rows}</ul>
  </section>`;
}

export function render(ctx, now = Date.now()) {
  const s = state();
  const goal = goalMin();
  const todayMin = todayMinutes();
  const pct = Math.max(0, Math.min(1, todayMin / goal));
  const best = bestDay();
  const avg = avg7(now);
  const totalH = totalMinutes() / 60;
  const daysMet = (() => {
    const set = new Set();
    for (const x of s.sessions) if (dayMet(x.day)) set.add(x.day);
    return set.size;
  })();

  return `<div class="page page-progress">
    <header class="page-head">
      <div>
        <div class="eyebrow">Progress</div>
        <h1 class="title">Proof that the minutes <span class="soft">added up.</span></h1>
        <p class="sub">Measured in seconds, kept on this machine. ${daysMet} day${daysMet === 1 ? '' : 's'} over goal so far.</p>
      </div>
    </header>
    <div class="progress-stats stagger">
      <div class="card stat-card big"><div class="stat-ico">${icon('clock', 19)}</div><div><div class="stat-num tnum">${totalH.toFixed(1)}<span>h</span></div><div class="stat-lbl">focused all-time</div></div></div>
      <div class="card stat-card big"><div class="stat-ico flame">${icon('flame', 19)}</div><div><div class="stat-num tnum">${streak()}<span>d</span></div><div class="stat-lbl">current streak</div></div></div>
      <div class="card stat-card big"><div class="stat-ico lime">${icon('sparkle', 19)}</div><div><div class="stat-num tnum">${fmtDecimalHours(best.sec / 60)}<span>h</span></div><div class="stat-lbl">best day${best.key ? ` · ${best.key.slice(5)}` : ''}</div></div></div>
      <div class="card stat-card big"><div class="stat-ico teal">${icon('progress', 19)}</div><div><div class="stat-num tnum">${Math.round(avg)}<span>m</span></div><div class="stat-lbl">7-day average</div></div></div>
    </div>
    <div class="progress-grid stagger">
      <section class="card card-pad goal-card">
        <div class="goal-ring-wrap">
          ${ringSvg({ size: 232, stroke: 13, pct, color: '#c6f24e', color2: '#d9ff6e' })}
          <div class="goal-ring-center">
            <div class="goal-pct tnum">${Math.round(pct * 100)}<span>%</span></div>
            <div class="goal-cap">${dayMet(todayKey()) ? 'goal cleared' : 'of daily goal'}</div>
          </div>
        </div>
        <div class="goal-copy">
          <div class="eyebrow">Today</div>
          <h2 class="card-title">${dayMet(todayKey()) ? 'Target cleared.' : `${fmtHM(Math.max(0, goal - todayMin))} left to clear the target.`}</h2>
          <div class="goal-rows">
            <div class="goal-row"><span class="gr-dot lime"></span><span class="gr-label">Focused</span><span class="gr-val tnum">${fmtHM(todayMin)}</span></div>
            <div class="goal-row"><span class="gr-dot dim"></span><span class="gr-label">Daily target</span><span class="gr-val tnum">${fmtHM(goal)}</span></div>
            <div class="goal-row"><span class="gr-dot violet"></span><span class="gr-label">Streak</span><span class="gr-val tnum">${streak()} day${streak() === 1 ? '' : 's'}</span></div>
          </div>
          <button class="btn primary sm" data-go="focus">${icon('play', 15)} Add to today</button>
        </div>
      </section>
      ${weekBarsHtml(now)}
    </div>
    <div class="progress-grid lower stagger">
      ${heatmapHtml()}
      ${recentSessionsHtml(now)}
    </div>
  </div>`;
}

export function mount() {
  /* static */
}

export function tick() {
  /* static */
}
