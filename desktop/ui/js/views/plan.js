/* Plan — a proper week timetable. Twenty-four hours, seven columns, blocks
   that hold their shape overnight. Click empty space to add, click a block to
   edit. */

import {
  state, KINDS, weekKeys, parseDay, keyOf, saveBlock, deleteBlock,
} from '../store.js';
import { occurrencesBetween, parseHM, toHM, DAYS } from '../core/schedule.js';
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

function hmToMin(hm) {
  const m = parseHM(hm);
  return Number.isFinite(m) ? m : 0;
}

function minToHm(t) {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(t)));
  return toHM(clamped);
}

function rangeLabel(start, end) {
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const sameMonth = start.getMonth() === end.getMonth();
  if (sameMonth) return `${mo[start.getMonth()]} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`;
  return `${mo[start.getMonth()]} ${start.getDate()} – ${mo[end.getMonth()]} ${end.getDate()}, ${end.getFullYear()}`;
}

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
      <div class="plan-scroll" data-plan-scroll>
        <div class="plan-inner">
          <div class="plan-head-row">
            <div class="plan-gutter"></div>
            ${headCells}
          </div>
          <div class="plan-body">
            <div class="plan-hours">${hourLabels.join('')}</div>
            <div class="plan-cols">
              ${cols}
              ${nowLine}
            </div>
          </div>
        </div>
      </div>
      <div class="plan-hint">${icon('sparkle', 14)} Click or drag across empty space to draw a block · drag a block to move it · drag its edge to resize · click to edit.</div>
    </section>
  </div>`;
}

export function mount(ctx, root) {
  root.querySelectorAll('[data-week]').forEach((btn) => btn.addEventListener('click', () => {
    weekOffset = Number(btn.dataset.week) || 0;
    ctx.rerender();
  }));
  root.querySelector('[data-new]')?.addEventListener('click', () => openBlockModal(ctx, null));
  root.querySelector('[data-ai]')?.addEventListener('click', () => {
    openAiPlanModal(ctx, { weekOffset });
  });
  bindDrag(root, ctx);
  const scroller = root.querySelector('[data-plan-scroll]');
  if (scroller) {
    scroller.scrollTop = planScroll != null ? planScroll : Math.max(0, 6.5 * HOUR_H);
    scroller.addEventListener('scroll', () => { planScroll = scroller.scrollTop; }, { passive: true });
  }
}

/* Click-and-drag planning: drag empty space to draw a block, drag a block to
   move it (across days too), drag its top or bottom edge to resize. Snaps to
   15 minutes. A plain click still opens the editor. */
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

  function endLabel(min) {
    return min >= 1440 ? '23:59' : minToHm(min);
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
      if (event.button !== 0 || event.target.closest('.ev')) return;
      const colIdx = Number(col.dataset.col);
      const r = col.getBoundingClientRect();
      const anchor = Math.max(0, Math.min(1440 - SNAP, Math.floor(((event.clientY - r.top) / MIN_H) / SNAP) * SNAP));
      const startX = event.clientX;
      const startY = event.clientY;
      let moved = false;
      let cur = anchor;
      let ghost = null;
      event.preventDefault();

      const paint = (a, b) => {
        if (!ghost) {
          ghost = document.createElement('div');
          ghost.className = 'ev-ghost';
          col.append(ghost);
          col.classList.add('drag-active');
        }
        ghost.style.top = `${a * MIN_H}px`;
        ghost.style.height = `${(b - a) * MIN_H}px`;
        ghost.dataset.label = `${minToHm(a)} – ${endLabel(b)}`;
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
        paint(Math.min(anchor, cur), Math.max(anchor, cur));
      }, () => {
        if (ghost) ghost.remove();
        col.classList.remove('drag-active');
        document.body.classList.remove('plan-dragging');
        colsWrap.classList.remove('is-dragging');
        if (moved) {
          tactile('snap');
          const a = Math.min(anchor, cur);
          const b = Math.max(anchor, cur);
          openBlockModal(ctx, null, {
            start: minToHm(a),
            end: endLabel(b),
            days: [dayOf(colIdx)],
          });
        } else {
          const startMin = Math.min(23 * 60, Math.floor(anchor / 30) * 30);
          const day = dayOf(colIdx);
          const days = day === 0 || day === 6 ? [day] : [1, 2, 3, 4, 5];
          openBlockModal(ctx, null, {
            start: minToHm(startMin),
            end: minToHm(Math.min(1439, startMin + 60)),
            days,
          });
        }
      }, () => col.classList.remove('drag-active'));
    });
  });

  root.querySelectorAll('[data-ev]').forEach((btn) => {
    btn.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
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

function dayChips(selected) {
  return ORDER.map((d) => `<label class="day-chip ${selected.includes(d) ? 'on' : ''}">
    <input type="checkbox" name="days" value="${d}" ${selected.includes(d) ? 'checked' : ''}>
    <span>${DAYS[d]}</span>
  </label>`).join('');
}

function openBlockModal(ctx, existing, preset = {}) {
  const isEdit = Boolean(existing);
  const base = existing || {
    name: '', start: preset.start || '09:00', end: preset.end || '10:00',
    days: Array.isArray(preset.days) && preset.days.length ? preset.days : [1, 2, 3, 4, 5],
    kind: 'study', enabled: true, alarm: true, remind: 5,
  };
  const kind = KINDS[base.kind] ? base.kind : 'study';
  const body = `<form class="form block-form" data-block-form autocomplete="off">
    <div class="field">
      <label class="field-label" for="blk-name"><span>Name</span></label>
      <input class="input lg" id="blk-name" name="name" maxlength="60" placeholder="e.g. Deep work, Physics PYQs, Sleep" value="${esc(base.name)}" required>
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
          ${[5, 10, 15, 30].map((m) => `<option value="${m}" ${Number(base.remind || 5) === m ? 'selected' : ''}>${m} min</option>`).join('')}
        </select>
      </label>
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
      const startEl = form.querySelector('[name="start"]');
      const endEl = form.querySelector('[name="end"]');
      const note = form.querySelector('[data-overnight-note]');
      const error = form.querySelector('[data-form-error]');
      const syncOvernight = () => {
        const over = hmToMin(endEl.value) <= hmToMin(startEl.value) && endEl.value !== startEl.value;
        note.hidden = !over;
      };
      startEl.addEventListener('input', syncOvernight);
      endEl.addEventListener('input', syncOvernight);
      syncOvernight();
      form.querySelectorAll('[data-days-quick]').forEach((btn) => btn.addEventListener('click', () => {
        const mode = btn.dataset.daysQuick;
        const days = mode === 'all' ? [0, 1, 2, 3, 4, 5, 6] : mode === 'weekdays' ? [1, 2, 3, 4, 5] : [];
        form.querySelectorAll('input[name="days"]').forEach((box) => {
          box.checked = days.includes(Number(box.value));
          box.closest('.day-chip').classList.toggle('on', box.checked);
        });
      }));
      form.querySelectorAll('input[name="days"]').forEach((box) => box.addEventListener('change', () => {
        box.closest('.day-chip').classList.toggle('on', box.checked);
      }));
      form.querySelectorAll('input[name="kind"]').forEach((radio) => radio.addEventListener('change', () => {
        form.querySelectorAll('.kind-opt').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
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
          endAlert: false,
          remind: remindOn ? Number(data.get('remind')) || 5 : 0,
          lock: existing?.lock || 'off',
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
