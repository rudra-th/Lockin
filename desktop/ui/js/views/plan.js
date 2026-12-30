/* Plan — a proper week timetable. Twenty-four hours, seven columns, blocks
   that hold their shape overnight. Pick an activity brush and drag across the
   grid to paint (or erase) blocks; drag a block to move it, drag its edge to
   resize, click to edit. */

import {
  state, KINDS, weekKeys, parseDay, keyOf, saveBlock, deleteBlock, commit,
  activity as findActivity, activitiesList, addActivity, removeActivity, setActivities,
  fmtHM,
} from '../store.js';
import {
  occurrencesBetween, parseHM, toHM, DAYS, spanMin, normalizeSchedule, findScheduleOverlap,
} from '../core/schedule.js';
import {
  paletteBrushes, activityBrush, validateActivityName, STARTERS, MAX_ACTIVITY_NAME,
} from '../core/palette.js';
import { esc, openModal, confirmDialog, toast, tactile } from '../ui.js';
import { icon } from '../icons.js';
import { openAiPlanModal } from '../plan-ai-ui.js';

const HOUR_H = 56;
const DAY_MS = 86400000;
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const SNAP = 15;
const MIN_H = HOUR_H / 60;

let weekOffset = 0;
let planScroll = null;
let activeBrush = null;
let erase = false;
let currentBrushes = [];

function newId(prefix = 'sch') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function hmToMin(hm) {
  const m = parseHM(hm);
  return Number.isFinite(m) ? m : 0;
}

function minToHm(t) {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(t)));
  return toHM(clamped);
}

/** Minutes → "HH:MM" for a block start, where 1440 wraps to midnight. */
function clockStart(t) {
  const n = Math.max(0, Math.round(t));
  return toHM(n % 1440);
}

/** Minutes → "HH:MM" for a block end, where 1440 is midnight at day's end. */
function clockEnd(t) {
  const n = Math.max(0, Math.round(t));
  if (n >= 1440) return n % 1440 === 0 ? '00:00' : toHM(n % 1440);
  return toHM(n);
}

function kindMeta(kind) {
  return KINDS[kind] || KINDS.other;
}

function rangeLabel(start, end) {
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const sameMonth = start.getMonth() === end.getMonth();
  if (sameMonth) return `${mo[start.getMonth()]} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`;
  return `${mo[start.getMonth()]} ${start.getDate()} – ${mo[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
}

/* ---------- activity brushes ---------- */

function resolveBrushes() {
  const s = state();
  const base = paletteBrushes({
    schedules: s.schedules || [],
    activities: s.activities || [],
    remind: Math.max(0, Number(s.settings?.remindBefore) || 0),
  });
  if (!activeBrush || !base.some((b) => b.id === activeBrush.id)) {
    activeBrush = base[0] || null;
  }
  currentBrushes = base;
  return base;
}

function hintText() {
  if (erase) return 'Erase mode — drag across the grid to clear blocks on those days · click a block to edit';
  return `Brush “${activeBrush?.name || '—'}” — drag across the grid to paint · drag a block to move it · drag its edge to resize · click to edit`;
}

function modeHtml() {
  if (erase) return 'Erase mode — drag over the grid to clear what’s under it';
  return `Painting <strong>${esc(activeBrush?.name || '—')}</strong> — drag across the grid to paint`;
}

function paletteHtml() {
  const chips = currentBrushes.map((b) => {
    const k = kindMeta(b.kind);
    const on = !erase && activeBrush?.id === b.id;
    return `<button type="button" class="brush-chip" data-brush="${esc(b.id)}" aria-pressed="${on}" title="Paint ${esc(b.name)}" style="--kc:${k.color}">
      <span class="brush-dot"></span><span class="brush-name">${esc(b.name)}</span>
    </button>`;
  }).join('');
  return `<div class="plan-palette" data-plan-palette>
    <div class="plan-palette-head">
      <span class="plan-palette-kicker">${icon('layers', 14)} <span>Activity presets</span></span>
      <span class="plan-palette-mode" data-palette-mode>${modeHtml()}</span>
    </div>
    <div class="plan-brushes" role="group" aria-label="Activity brushes">
      ${chips}
      <button type="button" class="brush-chip brush-erase" data-brush-erase aria-pressed="${erase}" title="Drag over blocks to erase them">
        <span class="brush-dot"></span><span class="brush-name">Erase</span>
      </button>
      <button type="button" class="brush-chip brush-add" data-brush-add title="Add a new activity preset">
        ${icon('plus', 15)}<span class="brush-name">New activity</span>
      </button>
    </div>
  </div>`;
}

function syncPalette(root) {
  if (!root) return;
  root.querySelectorAll('[data-brush]').forEach((el) => {
    el.setAttribute('aria-pressed', String(!erase && Boolean(activeBrush) && el.dataset.brush === activeBrush.id));
  });
  const eraser = root.querySelector('[data-brush-erase]');
  if (eraser) eraser.setAttribute('aria-pressed', String(erase));
  const mode = root.querySelector('[data-palette-mode]');
  if (mode) mode.innerHTML = modeHtml();
  const hint = root.querySelector('[data-plan-hint-text]');
  if (hint) hint.textContent = hintText();
  root.querySelector('.plan-cols')?.classList.toggle('is-erase', erase);
}

function openActivitySheet(ctx) {
  const remind = Math.max(0, Number(state().settings?.remindBefore) || 0);
  let kind = 'other';
  let lastRemoved = null;

  const kindChips = Object.entries(KINDS).map(([k, v]) => `<label class="kind-opt ${k === kind ? 'on' : ''}" style="--kc:${v.color}">
      <input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span class="kind-dot"></span><span>${v.label}</span>
    </label>`).join('');

  const body = `<p class="plan-activity-lede">Name it once, then paint it across your week like any other block. Removing a preset never touches blocks already on the grid.</p>
    <form class="form activity-form" data-activity-form autocomplete="off">
      <div class="field">
        <label class="field-label" for="act-name"><span>Name</span></label>
        <input class="input lg" id="act-name" name="name" maxlength="${MAX_ACTIVITY_NAME}" placeholder="e.g. Gym, Revision, Mock test" required>
      </div>
      <div class="field">
        <span class="field-label"><span>Kind</span></span>
        <div class="kind-pick">${kindChips}</div>
      </div>
      <p class="form-note is-info">Kind sets the colour and how the block counts toward your day.</p>
      <p class="form-error" data-form-error hidden></p>
    </form>
    <div class="plan-acts-sec" data-acts-sec hidden>
      <div class="plan-acts-head"><span>Your activities</span><span class="plan-acts-count" data-acts-count></span></div>
      <div class="plan-acts-list" data-acts-list></div>
    </div>`;

  openModal({
    title: 'Activity presets',
    eyebrow: 'New activity',
    width: 480,
    body,
    footer: `<button class="btn ghost" data-modal-close>Close</button>
      <button class="btn primary" data-activity-add>${icon('plus', 17)} Add activity</button>`,
    onMount(wrap, api) {
      const form = wrap.querySelector('[data-activity-form]');
      const nameInp = form.querySelector('#act-name');
      const error = form.querySelector('[data-form-error]');
      const sec = wrap.querySelector('[data-acts-sec]');
      const countEl = wrap.querySelector('[data-acts-count]');
      const listEl = wrap.querySelector('[data-acts-list]');

      form.querySelectorAll('input[name="kind"]').forEach((radio) => radio.addEventListener('change', () => {
        form.querySelectorAll('.kind-opt').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
      }));

      const paintList = () => {
        const saved = activitiesList();
        sec.hidden = !saved.length && !lastRemoved;
        countEl.textContent = saved.length ? String(saved.length) : '';
        listEl.innerHTML = saved.map((entry) => {
          const k = kindMeta(entry.kind);
          return `<div class="plan-acts-row">
            <span class="plan-act-dot" style="--kc:${k.color}"></span>
            <span class="plan-acts-name">${esc(entry.name)}</span>
            <span class="plan-acts-kind">${esc(k.label)}</span>
            <button type="button" class="btn ghost sm plan-acts-remove" data-act-remove="${esc(entry.id)}" aria-label="Remove ${esc(entry.name)}">Remove</button>
          </div>`;
        }).join('') + (lastRemoved
          ? `<div class="plan-acts-row is-undone"><span class="plan-acts-name">Removed “${esc(lastRemoved.name)}”</span><button type="button" class="link" data-acts-undo>Undo</button></div>`
          : '');
        listEl.querySelectorAll('[data-act-remove]').forEach((btn) => btn.addEventListener('click', () => {
          const id = btn.dataset.actRemove;
          const entry = activitiesList().find((a) => a.id === id);
          if (!entry) return;
          const snapshot = JSON.parse(JSON.stringify(state().activities || []));
          if (!removeActivity(id)) return;
          resolveBrushes();
          lastRemoved = { name: entry.name, snapshot };
          paintList();
          ctx.rerender();
          toast(`“${entry.name}” removed — painted blocks stay`, 'info');
        }));
        listEl.querySelector('[data-acts-undo]')?.addEventListener('click', () => {
          if (!lastRemoved) return;
          setActivities(lastRemoved.snapshot);
          lastRemoved = null;
          paintList();
          ctx.rerender();
          toast('Activity restored', 'good');
        });
      };

      const add = () => {
        error.hidden = true;
        const check = validateActivityName(nameInp.value, state().activities || []);
        if (!check.ok) {
          error.textContent = check.error;
          error.hidden = false;
          nameInp.focus();
          return;
        }
        const picked = form.querySelector('input[name="kind"]:checked')?.value;
        const id = addActivity({ name: check.name, kind: KINDS[picked] ? picked : 'other' });
        if (!id) {
          error.textContent = 'You already have that activity.';
          error.hidden = false;
          nameInp.focus();
          return;
        }
        activeBrush = activityBrush(findActivity(id), remind);
        erase = false;
        api.close();
        ctx.rerender();
        toast(`Activity added — “${check.name}” is your brush`, 'good');
      };

      paintList();
      wrap.querySelector('[data-activity-add]').addEventListener('click', add);
      form.addEventListener('submit', (event) => { event.preventDefault(); add(); });
      nameInp.focus();
    },
  });
}

/* ---------- painting & erasing ---------- */

/** An absolute end minute (may pass 24:00) → "HH:MM", midnight as 00:00. */
function clockEndAbs(b) {
  const rem = b % 1440;
  return rem === 0 ? '00:00' : toHM(rem);
}

/* Cut [startMin, endMin) out of every weekly block on `day`, trimming or
   splitting what is left so the weekly template keeps its other days. Also
   handles blocks that cross midnight: the evening half lives on the day
   before, and its spill-over morning on `day` is trimmed here too. */
function cutDay(day, startMin, endMin, schedules) {
  const out = [];
  let changed = 0;
  const prev = (day + 6) % 7;
  const next = (day + 1) % 7;
  for (const sch of schedules) {
    const days = Array.isArray(sch.days) ? sch.days : [];
    if (sch.date || !days.length) { out.push(sch); continue; }
    const s = parseHM(sch.start);
    const len = spanMin(sch);
    if (s == null || len <= 0) { out.push(sch); continue; }
    const endAbs = s + len;
    const makesOwn = days.includes(day) && s < endMin && endAbs > startMin;
    const spillEnd = endAbs - 1440;
    const makesSpill = spillEnd > 0 && days.includes(prev) && spillEnd > startMin && endMin > 0;
    if (!makesOwn && !makesSpill) { out.push(sch); continue; }
    changed += 1;

    /* Groups of surviving pieces keyed by start|absoluteEnd, unioning days. */
    const parts = new Map();
    const addPart = (d, start, end) => {
      if (end <= start) return;
      const key = `${start}|${end}`;
      if (!parts.has(key)) parts.set(key, { start, end, days: new Set() });
      parts.get(key).days.add(d);
    };

    let rest = days.slice();
    if (makesOwn) {
      rest = rest.filter((d) => d !== day);
      /* Left of the cut on the original day. */
      if (s < startMin) addPart(day, s, Math.min(endAbs, startMin));
      /* Right of the cut: may start at midnight on the next day. */
      const rStart = Math.max(s, endMin);
      if (endAbs > rStart) {
        if (rStart >= 1440) addPart(next, rStart - 1440, endAbs - rStart);
        else addPart(day, rStart, endAbs);
      }
    }
    if (makesSpill) {
      rest = rest.filter((d) => d !== prev);
      /* The evening portion on the day before stays (no longer spilling). */
      addPart(prev, s, 1440);
      /* Morning spill left of the cut on the target day. */
      if (startMin > 0) addPart(day, 0, Math.min(spillEnd, startMin));
      /* Morning spill right of the cut on the target day. */
      const lStart = Math.max(0, endMin);
      if (spillEnd > lStart) addPart(day, lStart, spillEnd);
    }

    if (rest.length) out.push({ ...sch, days: rest });

    let first = true;
    for (const part of parts.values()) {
      if (!part.days.size) continue;
      const piece = normalizeSchedule({
        ...sch,
        id: '',
        date: undefined,
        days: [...part.days].sort(),
        start: clockStart(part.start),
        end: clockEndAbs(part.end),
      });
      if (!piece) continue;
      piece.id = first ? sch.id : newId('sch');
      first = false;
      out.push(piece);
    }
  }
  return { out, changed };
}

function applyPaint(days, startMin, endMin) {
  if (!days.length) return;
  const paintBrush = erase ? null : activeBrush;
  let next = (state().schedules || []).slice();
  let changed = 0;
  for (const d of days) {
    const cut = cutDay(d, startMin, endMin, next);
    next = cut.out;
    changed += cut.changed;
  }
  if (paintBrush) {
    const fresh = normalizeSchedule({
      id: newId('sch'),
      createdAt: Date.now(),
      name: paintBrush.name,
      start: clockStart(startMin),
      end: clockEnd(endMin),
      days: [...new Set(days)].sort(),
      enabled: true,
      alarm: paintBrush.alarm !== false,
      endAlert: paintBrush.endAlert !== false,
      remind: Math.max(0, Number(paintBrush.remind) || 0),
      kind: paintBrush.kind,
      lock: paintBrush.lock || 'off',
    });
    if (fresh) next.push(fresh);
  } else if (!changed) {
    toast('Nothing to erase there', 'info');
    return;
  }
  commit((st) => { st.schedules = next; });
  const labels = days.map((d) => DAYS[d]).join(', ');
  const spanLbl = `${minToHm(startMin)}–${clockEnd(endMin)}`;
  if (paintBrush) toast(`“${paintBrush.name}” painted on ${labels} · ${spanLbl}`, 'good');
  else toast(`Erased ${labels} · ${spanLbl}`, 'info');
  tactile('snap');
}

/* ---------- the week grid ---------- */

function computeEvents(dates) {
  const s = state();
  const gridStart = dates[0].getTime();
  const gridEnd = dates[6].getTime() + DAY_MS;
  const occs = occurrencesBetween(s.schedules || [], new Date(gridStart), new Date(gridEnd));
  const out = [];
  for (const occ of occs) {
    const a = Math.max(occ.start.getTime(), gridStart);
    const b = Math.min(occ.end.getTime(), gridEnd);
    if (b <= a) continue;
    const col = Math.min(6, Math.max(0, Math.floor((a - gridStart) / DAY_MS)));
    const top = ((a - gridStart) % DAY_MS) / 60000 * (HOUR_H / 60);
    const height = (b - a) / 60000 * (HOUR_H / 60);
    out.push({ occ, col, top, height, startMs: occ.start.getTime(), endMs: occ.end.getTime(), clippedTop: occ.start.getTime() < gridStart });
  }
  return out;
}

function eventHtml(ev, now) {
  const { occ, top, height } = ev;
  const kind = KINDS[occ.schedule.kind] ? occ.schedule.kind : 'study';
  const live = ev.occ.start.getTime() <= now && now < ev.occ.end.getTime();
  const compact = height < 40;
  const tiny = height < 26;
  const label = `${toHM((new Date(ev.startMs).getHours() * 60) + new Date(ev.startMs).getMinutes())}–${toHM((new Date(ev.endMs).getHours() * 60) + new Date(ev.endMs).getMinutes())}`;
  return `<button class="ev kind-${kind} ${compact ? 'compact' : ''} ${tiny ? 'tiny' : ''} ${live ? 'live' : ''} ${occ.schedule.enabled === false ? 'off' : ''} ${ev.clippedTop ? 'clipped' : ''}"
      data-ev="${esc(occ.schedule.id)}" data-col="${ev.col}" style="top:${top.toFixed(1)}px;height:${Math.max(20, height - 2).toFixed(1)}px;--kc:${KINDS[kind].color}" title="${esc(occ.schedule.name)} · ${label} — drag to move, drag an edge to resize">
      <span class="ev-bar"></span>
      <span class="ev-body">
        <span class="ev-name">${esc(occ.schedule.name)}</span>
        ${compact ? '' : `<span class="ev-time tnum">${label}</span>`}
      </span>
      ${live ? '<span class="ev-live-dot"></span>' : ''}
      <span class="ev-edge ev-edge-top" aria-hidden="true"></span>
      <span class="ev-edge ev-edge-bot" aria-hidden="true"></span>
    </button>`;
}

export function render(ctx, now = Date.now()) {
  const keys = weekKeys(weekOffset);
  const dates = keys.map(parseDay);
  const today = keyOf(new Date(now));
  const events = computeEvents(dates);
  const gridStart = dates[0].getTime();
  const gridEnd = dates[6].getTime() + DAY_MS;

  resolveBrushes();

  let planned = 0;
  let study = 0;
  for (const ev of events) {
    const clipped = Math.max(0, Math.min(ev.endMs, gridEnd) - Math.max(ev.startMs, gridStart)) / 60000;
    planned += clipped;
    if (ev.occ.schedule.kind === 'study') study += clipped;
  }
  const activeCount = new Set(events.map((e) => e.occ.schedule.id)).size;

  const nowDate = new Date(now);
  const nowIdx = keys.indexOf(today);
  const nowLine = nowIdx >= 0
    ? `<div class="now-line" style="top:${(((nowDate.getHours() * 60 + nowDate.getMinutes()) + nowDate.getSeconds() / 60) * HOUR_H / 60).toFixed(1)}px;--col:${nowIdx}"><span class="now-dot"></span><span class="now-tag tnum">${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}</span></div>`
    : '';

  const headCells = dates.map((d) => {
    const k = keyOf(d);
    const isToday = k === today;
    return `<div class="plan-day-head ${isToday ? 'today' : ''} ${d.getDay() === 0 || d.getDay() === 6 ? 'weekend' : ''}">
      <span class="pd-name">${DAYS[d.getDay()]}</span>
      <span class="pd-num tnum">${d.getDate()}</span>
    </div>`;
  }).join('');

  const hourLabels = [];
  for (let h = 0; h < 24; h += 1) hourLabels.push(`<div class="plan-hour"><span>${h === 0 ? '' : String(h).padStart(2, '0') + ':00'}</span></div>`);

  const cols = dates.map((d, i) => {
    const colEvents = events.filter((e) => e.col === i).sort((a, b) => a.top - b.top);
    return `<div class="plan-col ${keyOf(d) === today ? 'today' : ''}" data-col="${i}" style="height:${24 * HOUR_H}px">
      ${colEvents.map((e) => eventHtml(e, now)).join('')}
    </div>`;
  }).join('');

  return `<div class="page page-plan">
    <header class="page-head">
      <div>
        <div class="eyebrow">Timetable</div>
        <h1 class="title">The shape of your week.</h1>
        <p class="sub">Blocks become guard rails: while a block runs, your listed sites stay shut.</p>
      </div>
      <div class="head-actions">
        <div class="week-nav">
          <button class="icon-btn" data-week="-1" aria-label="Previous week">${icon('left', 18)}</button>
          <button class="btn ghost sm ${weekOffset === 0 ? 'on' : ''}" data-week="0">This week</button>
          <button class="icon-btn" data-week="1" aria-label="Next week">${icon('right', 18)}</button>
        </div>
        <button class="btn ghost ai-btn" data-ai>${icon('sparkle', 16)} Plan with AI</button>
        <button class="btn primary" data-new>${icon('plus', 17)} New block</button>
      </div>
    </header>
    <div class="plan-stats stagger">
      <div class="card stat-card"><div class="stat-ico">${icon('layers', 18)}</div><div><div class="stat-num tnum">${Math.round(planned / 60)}<span>h</span></div><div class="stat-lbl">planned this week</div></div></div>
      <div class="card stat-card"><div class="stat-ico lime">${icon('book', 18)}</div><div><div class="stat-num tnum">${Math.round(study / 60)}<span>h</span></div><div class="stat-lbl">study blocks</div></div></div>
      <div class="card stat-card"><div class="stat-ico violet">${icon('plan', 18)}</div><div><div class="stat-num tnum">${activeCount}</div><div class="stat-lbl">blocks in rotation</div></div></div>
      <div class="card stat-card week-card"><div class="week-label">${icon('plan', 16)} <span>${rangeLabel(dates[0], dates[6])}</span></div>
        <div class="week-legend">${Object.entries(KINDS).map(([k, v]) => `<span class="legend"><i style="background:${v.color}"></i>${v.label}</span>`).join('')}</div></div>
    </div>
    <section class="card plan-board">
      ${paletteHtml()}
      <div class="plan-scroll" data-plan-scroll>
        <div class="plan-inner">
          <div class="plan-head-row">
            <div class="plan-gutter"></div>
            ${headCells}
          </div>
          <div class="plan-body">
            <div class="plan-hours">${hourLabels.join('')}</div>
            <div class="plan-cols ${erase ? 'is-erase' : ''}">
              ${cols}
              ${nowLine}
            </div>
          </div>
        </div>
      </div>
      <div class="plan-hint">${icon('sparkle', 14)} <span data-plan-hint-text>${esc(hintText())}</span></div>
    </section>
  </div>`;
}

export function mount(ctx, root) {
  root.querySelectorAll('[data-week]').forEach((btn) => btn.addEventListener('click', () => {
    weekOffset = Number(btn.dataset.week) || 0;
    ctx.rerender();
  }));
  root.querySelector('[data-new]')?.addEventListener('click', () => {
    openBlockModal(ctx, null, { brush: erase ? null : activeBrush });
  });
  root.querySelector('[data-ai]')?.addEventListener('click', () => {
    openAiPlanModal(ctx, { weekOffset });
  });

  root.querySelectorAll('[data-brush]').forEach((btn) => btn.addEventListener('click', () => {
    const found = currentBrushes.find((b) => b.id === btn.dataset.brush);
    if (!found) return;
    activeBrush = found;
    erase = false;
    syncPalette(root);
  }));
  root.querySelector('[data-brush-erase]')?.addEventListener('click', () => {
    erase = !erase;
    if (!erase) resolveBrushes();
    syncPalette(root);
  });
  root.querySelector('[data-brush-add]')?.addEventListener('click', () => openActivitySheet(ctx));

  bindDrag(root, ctx);
  const scroller = root.querySelector('[data-plan-scroll]');
  if (scroller) {
    scroller.scrollTop = planScroll != null ? planScroll : Math.max(0, 6.5 * HOUR_H);
    scroller.addEventListener('scroll', () => { planScroll = scroller.scrollTop; }, { passive: true });
  }
}

/* Click-and-drag planning: with a brush picked, dragging empty space paints
   blocks across the days you cross; the eraser clears the same range. Blocks
   move across days, edges resize, and a plain click or drag on the New block
   button opens the editor. Snaps to 15 minutes. */
function bindDrag(root, ctx) {
  const colsWrap = root.querySelector('.plan-cols');
  const colEls = [...root.querySelectorAll('.plan-col')];
  if (!colsWrap || !colEls.length) return;
  const keys = weekKeys(weekOffset);
  const dayOf = (i) => parseDay(keys[i]).getDay();

  function colAtX(clientX) {
    let best = 0;
    let dist = Infinity;
    for (let i = 0; i < colEls.length; i += 1) {
      const r = colEls[i].getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right) return i;
      const d = clientX < r.left ? r.left - clientX : clientX - r.right;
      if (d < dist) { dist = d; best = i; }
    }
    return best;
  }

  function snappedAt(clientY, colEl) {
    const r = colEl.getBoundingClientRect();
    const raw = ((clientY - r.top) / MIN_H) / SNAP;
    return Math.max(0, Math.min(24 * 60 / SNAP, Math.round(raw))) * SNAP;
  }

  function track(onMove, onUp, onCancel) {
    const move = (ev) => onMove(ev);
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      onUp(ev);
    };
    const cancel = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      document.body.classList.remove('plan-dragging');
      colsWrap.classList.remove('is-dragging');
      if (onCancel) onCancel();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return cancel;
  }

  colEls.forEach((col) => {
    col.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const hitEv = event.target.closest('.ev');
      const colIdx = Number(col.dataset.col);
      const r = col.getBoundingClientRect();
      const anchor = Math.max(0, Math.min(1440 - SNAP, Math.floor(((event.clientY - r.top) / MIN_H) / SNAP) * SNAP));
      const startX = event.clientX;
      const startY = event.clientY;
      const paintMode = erase || Boolean(activeBrush);
      let moved = false;
      let cur = anchor;
      let endCol = colIdx;
      const ghosts = new Map();
      event.preventDefault();

      const clearGhosts = () => {
        for (const g of ghosts.values()) g.remove();
        ghosts.clear();
        colEls.forEach((c) => c.classList.remove('drag-active'));
      };

      const drawGhosts = (a, b, label) => {
        if (!paintMode) {
          let g = ghosts.get(colIdx);
          if (!g) {
            g = document.createElement('div');
            g.className = 'ev-ghost';
            col.append(g);
            ghosts.set(colIdx, g);
            col.classList.add('drag-active');
          }
          g.style.top = `${a * MIN_H}px`;
          g.style.height = `${(b - a) * MIN_H}px`;
          g.dataset.label = label;
          return;
        }
        const lo = Math.min(colIdx, endCol);
        const hi = Math.max(colIdx, endCol);
        for (let i = 0; i < colEls.length; i += 1) {
          const on = i >= lo && i <= hi;
          let g = ghosts.get(i);
          if (!on) {
            if (g) { g.remove(); ghosts.delete(i); }
            colEls[i].classList.remove('drag-active');
            continue;
          }
          if (!g) {
            g = document.createElement('div');
            g.className = `ev-ghost ${erase ? 'is-erase' : 'is-paint'}`;
            if (!erase && activeBrush) g.style.setProperty('--kc', kindMeta(activeBrush.kind).color);
            colEls[i].append(g);
            ghosts.set(i, g);
            colEls[i].classList.add('drag-active');
          }
          g.style.top = `${a * MIN_H}px`;
          g.style.height = `${(b - a) * MIN_H}px`;
          g.dataset.label = label;
        }
      };

      track((ev) => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        if (!moved) {
          moved = true;
          document.body.classList.add('plan-dragging');
          colsWrap.classList.add('is-dragging');
        }
        cur = snappedAt(ev.clientY, col);
        if (cur === anchor) cur = ev.clientY >= startY ? Math.min(1440, anchor + SNAP) : Math.max(0, anchor - SNAP);
        endCol = paintMode ? colAtX(ev.clientX) : colIdx;
        const a = Math.min(anchor, cur);
        const b = Math.max(anchor, cur);
        const label = `${minToHm(a)} – ${clockEnd(b)}${paintMode ? ` · ${erase ? 'erase' : (activeBrush?.name || '')}` : ''}`;
        drawGhosts(a, b, label);
      }, () => {
        clearGhosts();
        document.body.classList.remove('plan-dragging');
        colsWrap.classList.remove('is-dragging');
        if (moved) {
          const a = Math.min(anchor, cur);
          const b = Math.max(anchor, cur);
          if (paintMode) {
            const lo = Math.min(colIdx, endCol);
            const hi = Math.max(colIdx, endCol);
            const days = [];
            for (let i = lo; i <= hi; i += 1) {
              const d = dayOf(i);
              if (!days.includes(d)) days.push(d);
            }
            applyPaint(days, a, b);
          } else {
            openBlockModal(ctx, null, {
              start: minToHm(a),
              end: clockEnd(b),
              days: [dayOf(colIdx)],
            });
          }
        } else if (hitEv) {
          const sch = state().schedules.find((x) => x.id === hitEv.dataset.ev);
          if (sch) openBlockModal(ctx, sch);
        } else if (!erase) {
          const startMin = Math.min(23 * 60, Math.floor(anchor / 30) * 30);
          const day = dayOf(colIdx);
          const days = day === 0 || day === 6 ? [day] : [1, 2, 3, 4, 5];
          openBlockModal(ctx, null, {
            start: minToHm(startMin),
            end: toHM(Math.min(1439, startMin + 60)),
            days,
            brush: activeBrush,
          });
        }
      }, () => { clearGhosts(); });
    });
  });

  root.querySelectorAll('[data-ev]').forEach((btn) => {
    btn.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || erase) return;
      const sch = state().schedules.find((x) => x.id === btn.dataset.ev);
      if (!sch) return;
      const col = btn.closest('.plan-col');
      if (!col) return;
      const origCol = Number(col.dataset.col);
      const rect = btn.getBoundingClientRect();
      const mode = event.clientY >= rect.bottom - 8 ? 'end' : event.clientY <= rect.top + 8 ? 'start' : 'move';
      const origStart = hmToMin(sch.start);
      let origEnd = hmToMin(sch.end);
      if (origEnd <= origStart) origEnd += 1440;
      const dur = origEnd - origStart;
      const origDays = Array.isArray(sch.days) ? [...sch.days] : [];
      const startX = event.clientX;
      const startY = event.clientY;
      const timeEl = btn.querySelector('.ev-time');
      let moved = false;
      let targetCol = origCol;
      let newStart = origStart;
      let newEnd = origEnd;
      let newDays = origDays;
      let lastLabel = '';
      event.preventDefault();
      event.stopPropagation();

      const clean = () => {
        btn.classList.remove('dragging');
        document.body.classList.remove('plan-dragging');
        colsWrap.classList.remove('is-dragging');
      };

      track((ev) => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        if (!moved) {
          moved = true;
          btn.classList.add('dragging');
          document.body.classList.add('plan-dragging');
          colsWrap.classList.add('is-dragging');
        }
        const delta = Math.round(((ev.clientY - startY) / MIN_H) / SNAP) * SNAP;
        if (mode === 'move') {
          targetCol = colAtX(ev.clientX);
          const s = Math.max(0, Math.min(1440 - dur, origStart + delta));
          newStart = s;
          newEnd = s + dur;
          if (btn.parentElement !== colEls[targetCol]) colEls[targetCol].append(btn);
          btn.style.top = `${newStart * MIN_H}px`;
          btn.style.height = `${Math.max(20, dur * MIN_H - 2)}px`;
          if (targetCol !== origCol) {
            const from = dayOf(origCol);
            const to = dayOf(targetCol);
            newDays = [...new Set(origDays.map((d) => (d === from ? to : d)))].sort();
            if (!newDays.length) newDays = [to];
          } else {
            newDays = origDays;
          }
        } else if (mode === 'end') {
          newEnd = Math.max(origStart + SNAP, Math.min(1440, origEnd + delta));
          btn.style.height = `${Math.max(20, (newEnd - newStart) * MIN_H - 2)}px`;
        } else {
          newStart = Math.min(origEnd - SNAP, Math.max(0, origStart + delta));
          btn.style.top = `${newStart * MIN_H}px`;
          btn.style.height = `${Math.max(20, (newEnd - newStart) * MIN_H - 2)}px`;
        }
        if (timeEl) {
          const label = `${minToHm(newStart % 1440)}–${minToHm(newEnd % 1440)}`;
          if (label !== lastLabel) { lastLabel = label; timeEl.textContent = label; }
        }
      }, () => {
        clean();
        if (!moved) {
          openBlockModal(ctx, sch);
          return;
        }
        const s = newStart % 1440;
        let endStr = newEnd >= 1440 || newEnd % 1440 === 0 ? '00:00' : toHM(newEnd % 1440);
        if (toHM(s) === endStr) endStr = '23:59';
        tactile('snap');
        const saved = saveBlock({
          ...sch,
          start: toHM(s),
          end: endStr,
          days: newDays,
          date: undefined,
        });
        if (saved) {
          toast(mode === 'move'
            ? `“${sch.name}” moved to ${toHM(s)}–${endStr}`
            : `“${sch.name}” resized to ${(newEnd - newStart)} min`, 'good');
        }
      }, () => { clean(); ctx.rerender(); });
    });
  });
}

export function tick() {
  /* the now-line is refreshed with the view on guard ticks */
}

/* ---------- block editor ---------- */

function dayChips(selected) {
  return ORDER.map((d) => `<label class="day-chip ${selected.includes(d) ? 'on' : ''}">
    <input type="checkbox" name="days" value="${d}" ${selected.includes(d) ? 'checked' : ''}>
    <span>${DAYS[d]}</span>
  </label>`).join('');
}

function presetChoices() {
  const out = [];
  const seen = new Set();
  const push = (name, kind) => {
    const clean = String(name || '').trim();
    const key = `${clean.toLowerCase()}|${kind}`;
    if (!clean || seen.has(key)) return;
    seen.add(key);
    out.push({ name: clean, kind: kindMeta(kind) === KINDS[kind] ? kind : 'other' });
  };
  for (const a of activitiesList()) push(a.name, a.kind);
  for (const st of STARTERS) push(st.name, st.kind);
  return out;
}

function openBlockModal(ctx, existing, preset = {}) {
  const isEdit = Boolean(existing);
  const presetBrush = preset.brush || null;
  const base = existing || {
    name: presetBrush?.name || '',
    start: preset.start || '09:00',
    end: preset.end || '10:00',
    days: Array.isArray(preset.days) && preset.days.length ? preset.days : [1, 2, 3, 4, 5],
    kind: presetBrush?.kind || 'study',
    enabled: true,
    alarm: presetBrush ? presetBrush.alarm !== false : true,
    remind: presetBrush ? Math.max(0, Number(presetBrush.remind) || 0) : 5,
  };
  const kind = KINDS[base.kind] ? base.kind : 'study';
  const presets = presetChoices();
  const presetMatch = (p) => p.kind === kind && p.name.toLowerCase() === String(base.name).trim().toLowerCase();
  const body = `<form class="form block-form" data-block-form autocomplete="off">
    <div class="field">
      <label class="field-label" for="blk-name"><span>Name</span></label>
      <input class="input lg" id="blk-name" name="name" maxlength="60" placeholder="e.g. Deep work, Physics PYQs, Sleep" value="${esc(base.name)}" required>
      <div class="name-presets" aria-label="Activity presets">
        ${presets.map((p) => `<button type="button" class="name-preset ${presetMatch(p) ? 'on' : ''}" data-preset-name="${esc(p.name)}" data-preset-kind="${p.kind}" style="--kc:${kindMeta(p.kind).color}"><span class="name-preset-dot"></span>${esc(p.name)}</button>`).join('')}
      </div>
    </div>
    <div class="field">
      <span class="field-label"><span>Kind</span></span>
      <div class="kind-pick">${Object.entries(KINDS).map(([k, v]) => `<label class="kind-opt ${k === kind ? 'on' : ''}" style="--kc:${v.color}">
        <input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span class="kind-dot"></span><span>${v.label}</span></label>`).join('')}</div>
    </div>
    <div class="field-row">
      <div class="field"><label class="field-label" for="blk-start"><span>Starts</span></label><input class="input tnum" id="blk-start" type="time" name="start" value="${esc(base.start)}" required></div>
      <div class="field"><label class="field-label" for="blk-end"><span>Ends</span></label><input class="input tnum" id="blk-end" type="time" name="end" value="${esc(base.end)}" required></div>
    </div>
    <p class="form-note" data-overnight-note hidden>Crosses midnight — the block runs into the next morning and is shown on both days.</p>
    <div class="field">
      <span class="field-label"><span>Days</span>
        <span class="day-quick"><button type="button" class="link" data-days-quick="weekdays">Weekdays</button><button type="button" class="link" data-days-quick="all">Every day</button><button type="button" class="link" data-days-quick="none">Clear</button></span>
      </span>
      <div class="day-chips">${dayChips(base.days || [])}</div>
    </div>
    <div class="form-toggles">
      <label class="check-row"><input type="checkbox" name="enabled" ${base.enabled !== false ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span><span>Blocks sites while it runs</span></label>
      <label class="check-row"><input type="checkbox" name="alarm" ${base.alarm !== false ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span><span>Notify when it starts</span></label>
      <label class="check-row"><input type="checkbox" name="remindOn" ${Number(base.remind) > 0 ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span><span>Heads-up before</span>
        <select class="select sm" name="remind">
          ${[5, 10, 15, 30].map((m) => `<option value="${m}" ${(Number(base.remind) || 5) === m ? 'selected' : ''}>${m} min</option>`).join('')}
        </select>
      </label>
    </div>
    <div class="block-summary">
      <span class="block-dur" data-block-dur></span>
      <span class="block-overlap" data-block-overlap hidden></span>
    </div>
    <p class="form-error" data-form-error hidden></p>
  </form>`;

  openModal({
    title: isEdit ? 'Edit block' : 'New block',
    eyebrow: isEdit ? 'Timetable' : 'Add to the week',
    width: 560,
    body,
    footer: `${isEdit ? `<button class="btn danger-ghost" data-block-delete>${icon('trash', 16)} Delete</button><span class="spacer"></span>` : ''}
      <button class="btn ghost" data-modal-close>Cancel</button>
      <button class="btn primary" data-block-save>${icon('check', 17)} ${isEdit ? 'Save block' : 'Add block'}</button>`,
    onMount(wrap, api) {
      const form = wrap.querySelector('[data-block-form]');
      const nameEl = form.querySelector('#blk-name');
      const startEl = form.querySelector('[name="start"]');
      const endEl = form.querySelector('[name="end"]');
      const note = form.querySelector('[data-overnight-note]');
      const error = form.querySelector('[data-form-error]');
      const durEl = form.querySelector('[data-block-dur]');
      const overlapEl = form.querySelector('[data-block-overlap]');
      const weekDates = weekKeys(weekOffset).map(parseDay);

      const checkedDays = () => ORDER.filter((d) => form.querySelector(`input[name="days"][value="${d}"]`)?.checked);

      const updateSummary = () => {
        const sm = hmToMin(startEl.value);
        const em = hmToMin(endEl.value);
        const sameOrEmpty = !startEl.value || !endEl.value || sm === em;
        const dur = sameOrEmpty ? 0 : (em > sm ? em - sm : em + 1440 - sm);
        const overMidnight = !sameOrEmpty && em <= sm;
        note.hidden = !overMidnight;
        durEl.textContent = dur ? `${fmtHM(dur)} block` : 'Set a start and end';
        durEl.classList.toggle('is-over', overMidnight);
        const days = checkedDays();
        const ov = dur && days.length
          ? findScheduleOverlap(state().schedules || [], {
            start: startEl.value, end: endEl.value, days, id: existing?.id,
          }, weekDates, { ignoreIds: existing?.id ? [existing.id] : [] })
          : null;
        if (ov) {
          const d = parseDay(ov.date);
          overlapEl.hidden = false;
          overlapEl.textContent = `Overlaps “${ov.schedule.name}” on ${DAYS[d.getDay()]} (${ov.schedule.start}–${ov.schedule.end})`;
        } else {
          overlapEl.hidden = true;
          overlapEl.textContent = '';
        }
      };

      const markPreset = (name) => {
        const activeKind = form.querySelector('input[name="kind"]:checked')?.value || 'study';
        const key = `${String(name || '').trim().toLowerCase()}|${activeKind}`;
        form.querySelectorAll('.name-preset').forEach((chip) => {
          chip.classList.toggle('on', `${chip.dataset.presetName.toLowerCase()}|${chip.dataset.presetKind}` === key);
        });
      };

      startEl.addEventListener('input', updateSummary);
      endEl.addEventListener('input', updateSummary);
      nameEl.addEventListener('input', () => markPreset(nameEl.value));
      updateSummary();

      form.querySelectorAll('[data-preset-name]').forEach((chip) => chip.addEventListener('click', () => {
        nameEl.value = chip.dataset.presetName;
        const pk = chip.dataset.presetKind;
        const radio = form.querySelector(`input[name="kind"][value="${pk}"]`);
        if (radio) {
          radio.checked = true;
          form.querySelectorAll('.kind-opt').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
        }
        markPreset(chip.dataset.presetName);
        updateSummary();
      }));

      form.querySelectorAll('[data-days-quick]').forEach((btn) => btn.addEventListener('click', () => {
        const mode = btn.dataset.daysQuick;
        const days = mode === 'all' ? [0, 1, 2, 3, 4, 5, 6] : mode === 'weekdays' ? [1, 2, 3, 4, 5] : [];
        form.querySelectorAll('input[name="days"]').forEach((box) => {
          box.checked = days.includes(Number(box.value));
          box.closest('.day-chip').classList.toggle('on', box.checked);
        });
        updateSummary();
      }));
      form.querySelectorAll('input[name="days"]').forEach((box) => box.addEventListener('change', () => {
        box.closest('.day-chip').classList.toggle('on', box.checked);
        updateSummary();
      }));
      form.querySelectorAll('input[name="kind"]').forEach((radio) => radio.addEventListener('change', () => {
        form.querySelectorAll('.kind-opt').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
        markPreset(nameEl.value);
        updateSummary();
      }));

      const save = () => {
        const data = new FormData(form);
        const name = String(data.get('name') || '').trim();
        const start = String(data.get('start') || '');
        const end = String(data.get('end') || '');
        const days = ORDER.filter((d) => data.getAll('days').map(Number).includes(d));
        error.hidden = true;
        if (!name) { error.textContent = 'Give the block a name.'; error.hidden = false; return; }
        if (!start || !end || start === end) { error.textContent = 'Start and end need to be different times.'; error.hidden = false; return; }
        if (!days.length) { error.textContent = 'Pick at least one day.'; error.hidden = false; return; }
        const remindOn = data.get('remindOn') !== null;
        saveBlock({
          id: existing?.id,
          name,
          start,
          end,
          days,
          kind: KINDS[String(data.get('kind'))] ? String(data.get('kind')) : 'study',
          enabled: data.get('enabled') !== null,
          alarm: data.get('alarm') !== null,
          endAlert: existing?.endAlert ?? presetBrush?.endAlert ?? false,
          remind: remindOn ? Number(data.get('remind')) || 5 : 0,
          lock: existing?.lock || presetBrush?.lock || 'off',
        });
        api.close();
        toast(isEdit ? 'Block updated' : `“${name}” added to the week`, 'good');
      };
      wrap.querySelector('[data-block-save]').addEventListener('click', save);
      form.addEventListener('submit', (event) => { event.preventDefault(); save(); });
      wrap.querySelector('[data-block-delete]')?.addEventListener('click', async () => {
        const yes = await confirmDialog({
          title: 'Delete this block?',
          body: `“${existing.name}” will be removed from the timetable. Focus history is untouched.`,
          confirm: 'Delete block', danger: true,
        });
        if (!yes) return;
        deleteBlock(existing.id);
        api.close();
        toast('Block removed', 'info');
      });
    },
  });
}
