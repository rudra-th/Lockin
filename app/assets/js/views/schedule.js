/* Lockin — Plan: recurring blocks, alarms, and the day's tasks.
   A block is a local-time range plus days of the week. The alarm engine
   lives in alarms.js and reads the same store. The screen has one Add, one
   empty state, and one list: today's occurrences or the repeating template. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import {
  el, todayKey, addDays, prettyDate, parseKey, fmtMin, dateKey,
  spanMin, spanLabel, daysLabel, occurrencesOn, nextOccurrence, parseHM,
  DAYS, WEEKDAYS,
} from '../util.js';
import { svg } from '../icons.js';
import { taskList } from '../tasks.js';
import { openSheet, hint } from '../ui.js';
import { toggle, stepper, setrow } from '../controls.js';

export function initSchedule(router) {
  router.register('/schedule', { mount, unmount });
  /* old bookmarks and the old tab still land somewhere sensible */
  router.register('/plan', { mount: () => Router.go('/schedule'), unmount: null });
}

/* ---------- small time helpers ---------- */

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/* A dismissed occurrence stays on the calendar but stops being "next". */
function nextBlock(schedules, now) {
  return nextOccurrence(schedules, now,
    (occ) => Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start)));
}

function untilText(next, now) {
  const ms = next.ongoing ? next.end - now : next.start - now;
  const mins = Math.max(0, Math.ceil(ms / 60000));
  if (mins <= 1) return next.ongoing ? 'ends now' : 'starts now';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const body = h ? (m ? `${h}h ${pad(m)}m` : `${h}h`) : `${m} min`;
  return next.ongoing ? `ends in ${body}` : `in ${body}`;
}

function shortUntil(ms) {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${pad(m)}m` : `${h}h`;
}

/* ---------- the day ring ---------- */

const RING = { size: 220, cx: 110, cy: 110, r: 84 };

function polar(frac, r = RING.r) {
  const a = frac * Math.PI * 2 - Math.PI / 2;
  return [RING.cx + r * Math.cos(a), RING.cy + r * Math.sin(a)];
}

function arcPath(f0, f1) {
  const span = Math.max(0.0001, Math.min(0.9999, f1 - f0));
  const [x0, y0] = polar(f0);
  const [x1, y1] = polar(f0 + span);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${RING.r} ${RING.r} 0 ${span > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function fracOf(date) {
  const mins = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  return mins / 1440;
}

function dayRing(occs, now, next) {
  const graph = el('svg', {
    class: 'dayring', viewBox: `0 0 ${RING.size} ${RING.size}`,
    'aria-hidden': 'true', focusable: 'false',
  });

  graph.append(el('circle', { cx: RING.cx, cy: RING.cy, r: RING.r, class: 'dr-track' }));

  for (const occ of occs) {
    const startFrac = fracOf(occ.start);
    const endFrac = fracOf(occ.end);
    const state = now >= occ.end ? 'past' : now >= occ.start ? 'now' : 'next';
    const cls = `dr-block is-${state}`;
    if (!sameDay(occ.start, occ.end)) {
      graph.append(el('path', { d: arcPath(startFrac, 1), class: cls }));
      graph.append(el('path', { d: arcPath(0, endFrac), class: cls }));
    } else {
      graph.append(el('path', { d: arcPath(startFrac, endFrac), class: cls }));
    }
  }

  const deg = fracOf(now) * 360;
  graph.append(el('g', { 'data-now-hand': '', transform: `rotate(${deg} ${RING.cx} ${RING.cy})` },
    el('line', { x1: RING.cx, y1: RING.cy, x2: RING.cx, y2: RING.cy - (RING.r - 11), class: 'dr-hand' }),
    el('circle', { cx: RING.cx, cy: RING.cy - (RING.r - 11), r: 2.5, class: 'dr-hand-dot' })));

  const center = el('div', { class: 'dr-center' },
    el('b', {}, hhmm(next ? next.start : now)));

  const label = occs.length
    ? `${occs.length} block${occs.length === 1 ? '' : 's'} today. ${next ? `Next: ${next.schedule.name} at ${hhmm(next.start)}.` : ''}`
    : 'No blocks today.';

  return el('div', { class: 'dayring-wrap', role: 'img', 'aria-label': label }, graph, center);
}

/* ---------- the plan ---------- */

/* Empty on purpose: the ring is the shape the screen is asking for, and the
   one Add below it is the only way out. */
function planEmpty(now) {
  return el('div', { class: 'card plan-empty' },
    el('div', { class: 'plan-empty-ring' }, dayRing([], now, null)),
    el('p', { class: 'plan-empty-kicker' }, 'Your day'),
    el('h2', { class: 'plan-empty-title' }, 'Give the day a shape.'),
    el('p', { class: 'plan-empty-copy' },
      'A block is a time range and the days it repeats. It can ring at the start.'),
    el('button', {
      class: 'btn btn-primary btn-block', type: 'button',
      onclick: () => openEditor(),
    }, svg('plus', 16), 'Add a block'),
  );
}

/* One line for the next block. The timeline below carries the block itself;
   this is only the countdown the screen is watched for. */
function nextLine(now) {
  const next = nextBlock(Store.schedules(), now);
  if (!next) {
    return el('div', { class: 'plan-next is-empty' },
      el('span', { class: 'plan-next-kicker' }, 'Plan'),
      el('span', { class: 'plan-next-body' },
        el('b', {}, 'Nothing ahead.'),
        el('span', { class: 'plan-next-meta' }, 'Every block is off — switch the plan back on below.')));
  }

  return el('button', {
    class: 'plan-next', type: 'button',
    onclick: () => openEditor(next.schedule),
    'aria-label': `Edit ${next.schedule.name}`,
  },
    el('span', { class: 'plan-next-kicker' }, next.ongoing ? 'Now' : 'Next'),
    el('span', { class: 'plan-next-body' },
      el('b', {}, next.schedule.name),
      el('span', { class: 'plan-next-meta' },
        el('span', { 'data-next-in': '' }, untilText(next, now)),
        el('span', { class: 'plan-next-dot', 'aria-hidden': 'true' }, '·'),
        el('span', { 'data-next-sub': '' }, next.ongoing ? `ends ${hhmm(next.end)}` : `at ${hhmm(next.start)}`))),
    el('span', { class: 'plan-next-go', innerHTML: svg('chevR', 16) }),
  );
}

/** The page-level pause switch: it controls every block, so it sits outside
    the list. */
function masterRow() {
  const schedules = Store.schedules();
  if (!schedules.length) return null;
  const enabled = schedules.filter((s) => s.enabled).length;
  return el('div', { class: 'sched-master' },
    el('span', { class: 'sched-master-label' }, enabled
      ? `Plan on · ${enabled}/${schedules.length}`
      : 'Plan paused'),
    toggle(() => enabled > 0, () => setAllSchedules(!(enabled > 0)), 'Pause or resume every block'));
}

/** Pause or resume every recurring block at once. */
function setAllSchedules(on) {
  Store.set((st) => {
    st.schedules.forEach((s) => { s.enabled = on; });
  });
}

/* ---------- today ---------- */

/* The visible list is one of two views of the same blocks. The choice is
   module-level so a toggle or a boundary repaint does not throw it away. */
let planView = 'today';

function todayList(now) {
  const occs = occurrencesOn(Store.schedules(), now);
  if (!occs.length) {
    return el('div', { class: 'sched-empty' },
      el('div', { class: 'sched-empty-glyph', innerHTML: svg('calendar', 25) }),
      el('div', { class: 'sched-empty-txt' },
        el('b', {}, 'Nothing today.'),
        el('span', {}, 'Blocks repeat on their own days. Add one, or open Blocks to see the template.')));
  }

  return el('div', { class: 'sched-daylist' }, occs.map((occ) => {
    const skipped = Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start));
    const state = skipped ? 'skipped' : now >= occ.end ? 'past' : now >= occ.start ? 'now' : 'next';
    const stateText = skipped ? 'Skipped' : state === 'now' ? 'Now' : state === 'past' ? 'Done' : shortUntil(occ.start - now);
    return el('button', {
      class: `sched-slot is-${state}`,
      onclick: () => openEditor(occ.schedule),
      'aria-label': `Edit ${occ.schedule.name}, ${spanLabel(occ.schedule)}${skipped ? ', skipped today' : ''}`,
    },
      el('span', { class: 'slot-time' }, occ.schedule.start),
      el('span', { class: 'slot-rail' }, el('i', {})),
      el('span', { class: 'slot-body' },
        el('b', {}, occ.schedule.name),
        el('span', {}, `${occ.schedule.end} · ${fmtMin(spanMin(occ.schedule))}`)),
      el('span', { class: 'slot-state' }, stateText));
  }));
}

/* ---------- repeating blocks ---------- */

function scheduleRow(sch) {
  const sw = toggle(() => sch.enabled, () => Store.toggleSchedule(sch.id));
  sw.setAttribute('aria-label', `${sch.enabled ? 'Disable' : 'Enable'} ${sch.name}`);
  sw.setAttribute('title', `${sch.enabled ? 'Disable' : 'Enable'} ${sch.name}`);

  return el('div', { class: `sched-row${sch.enabled ? '' : ' is-off'}` },
    el('button', {
      class: 'sched-row-main',
      onclick: () => openEditor(sch),
      'aria-label': `Edit ${sch.name}`,
    },
      el('span', { class: 'sched-row-mark' }),
      el('span', { class: 'sched-row-txt' },
        el('b', {}, sch.name),
        el('span', {}, `${spanLabel(sch)} · ${daysLabel(sch.days)}`))),
    el('div', { class: 'sched-row-side' }, sw));
}

function blocksList() {
  return el('div', { class: 'sched-rows' }, Store.schedules().map(scheduleRow));
}

/* Today and Blocks are the same data seen two ways, so they share one
   segment instead of stacking as two sections that both describe the plan. */
function planList(now) {
  const todayBtn = el('button', {
    class: 'seg-btn', type: 'button', 'aria-pressed': String(planView === 'today'),
    onclick: () => { planView = 'today'; paint(); },
  }, 'Today');
  const blocksBtn = el('button', {
    class: 'seg-btn', type: 'button', 'aria-pressed': String(planView === 'blocks'),
    onclick: () => { planView = 'blocks'; paint(); },
  }, 'Blocks');
  const body = el('div', { class: 'plan-body' });

  function paint() {
    todayBtn.setAttribute('aria-pressed', String(planView === 'today'));
    blocksBtn.setAttribute('aria-pressed', String(planView === 'blocks'));
    body.replaceChildren(planView === 'today' ? todayList(now) : blocksList());
  }

  paint();
  return el('div', { class: 'plan-list' },
    el('div', { class: 'segmented plan-seg', role: 'group', 'aria-label': 'Plan view' }, todayBtn, blocksBtn),
    body,
  );
}

/* ---------- tasks ---------- */

function taskDayCard(day) {
  const tasks = Store.tasksOn(day);
  const done = tasks.filter((t) => t.doneAt).length;
  const long = parseKey(day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  return el('div', { class: 'card' },
    el('div', { class: 'taskdayhead' },
      el('div', {},
        el('h2', {}, prettyDate(day)),
        el('div', { class: 'taskday-date' }, long)),
      el('span', { class: `pill${tasks.length && done === tasks.length ? ' acc' : ''}` },
        tasks.length ? `${done}/${tasks.length} done` : 'nothing yet')),
    taskList(day, tasks, {
      emptyText: day === todayKey()
        ? 'No tasks yet. Add the first thing you want to finish.'
        : 'Tomorrow is open. Add what you want waiting for you.',
      placeholder: day === todayKey() ? 'Add a task for today…' : 'Add a task for tomorrow…',
      onChange: rerender,
    }));
}

function tasksSection() {
  const t = todayKey();
  return el('section', { class: 'sched-sec' },
    el('div', { class: 'sched-sec-head' },
      el('h2', {}, 'Tasks'),
      el('span', { class: 'sched-sec-meta' }, 'Today & tomorrow')),
    taskDayCard(t),
    taskDayCard(addDays(t, 1)));
}

/* ---------- the editor ---------- */

/* "9:30" reads fine to a person; the store and the block rows want "09:30". */
const padHour = (value) => String(value || '').replace(/^(\d):/, '0$1:');

/* Native time fields follow the phone's locale, which shows AM/PM on an
   en-US device while every label in the app reads 24-hour. A masked field
   keeps one format everywhere: type the digits and the colon writes itself,
   so 930 is 9:30 and 0930 is 09:30. */
function timeField(label, value) {
  const inp = el('input', {
    class: 'inp', type: 'text', inputmode: 'numeric',
    value, placeholder: '09:00', autocomplete: 'off', spellcheck: 'false',
    'aria-label': `${label}, 24-hour time`,
  });
  inp.addEventListener('input', () => {
    const typed = inp.value.slice(0, inp.selectionStart).replace(/\D/g, '').length;
    const digits = inp.value.replace(/\D/g, '').slice(0, 4);
    let text = digits;
    if (digits.length === 3) {
      /* 930 can only be 9:30; 093 can only be 09:3. */
      text = Number(digits.slice(0, 2)) <= 23
        ? `${digits.slice(0, 2)}:${digits.slice(2)}`
        : `${digits[0]}:${digits.slice(1)}`;
    } else if (digits.length === 4) {
      text = `${digits.slice(0, 2)}:${digits.slice(2)}`;
    }
    inp.value = text;
    /* Leave the caret after the same digit it was after, so changing one
       digit in the middle does not throw the caret to the end. */
    let pos = 0;
    let seen = 0;
    while (pos < text.length && seen < typed) {
      if (/\d/.test(text[pos])) seen += 1;
      pos += 1;
    }
    inp.setSelectionRange(pos, pos);
  });
  /* A single-digit hour is natural to type, but it is not HH:MM yet: pad it
     once the field is done being edited. */
  inp.addEventListener('blur', () => {
    const padded = padHour(inp.value.trim());
    if (padded === inp.value) return;
    inp.value = padded;
    inp.dispatchEvent(new Event('input'));
  });
  return inp;
}

function openEditor(schedule = null) {
  const editing = Boolean(schedule);
  const draft = schedule
    ? { ...schedule, days: [...schedule.days] }
    : {
        name: '', start: '09:00', end: '10:30', days: [...WEEKDAYS],
        enabled: true, alarm: true, remind: Store.state.settings.remindDefault ?? 5,
      };

  openSheet(editing ? 'Edit block' : 'New block', (close) => {
    const nameInp = el('input', {
      class: 'inp', maxlength: 40, value: draft.name,
      placeholder: 'Morning deep work', autocomplete: 'off', spellcheck: 'false',
      'aria-label': 'Block name',
    });
    const startInp = timeField('Start time', draft.start);
    const endInp = timeField('End time', draft.end);

    const dayBtns = DAYS.map((label, i) => {
      const b = el('button', {
        type: 'button', class: 'daypick-btn', 'aria-pressed': String(draft.days.includes(i)),
        'aria-label': label,
        onclick: () => {
          const on = draft.days.includes(i);
          draft.days = on ? draft.days.filter((d) => d !== i) : [...draft.days, i].sort();
          b.setAttribute('aria-pressed', String(!on));
          updatePreview();
        },
      }, label);
      return b;
    });

    const preview = el('div', { class: 'sched-preview' });
    const save = el('button', { class: 'btn btn-primary', type: 'button' }, editing ? 'Save changes' : 'Add block');

    function updatePreview() {
      const startValue = padHour(startInp.value);
      const endValue = padHour(endInp.value);
      const start = parseHM(startValue);
      const end = parseHM(endValue);
      const span = spanMin({ start: startValue, end: endValue });
      const overnight = start != null && end != null && span > 0 && end < start;
      const valid = span > 0 && draft.days.length > 0;

      preview.replaceChildren(...[
        el('span', {}, span ? `${startValue} – ${endValue}` : 'Pick a start and end'),
        el('span', {}, span ? fmtMin(span) : '—'),
        el('span', {}, daysLabel(draft.days)),
        overnight ? el('span', { class: 'sched-overnight' }, 'crosses midnight') : null,
      ].filter(Boolean));
      preview.classList.toggle('is-bad', !valid);
    }

    save.addEventListener('click', () => {
      draft.name = nameInp.value;
      draft.start = padHour(startInp.value);
      draft.end = padHour(endInp.value);
      const id = Store.saveSchedule(draft);
      if (!id) { hint('That block needs a start, an end and at least one day.'); return; }
      close();
      hint(editing ? 'Block updated.' : 'Block added.');
    });

    startInp.addEventListener('input', updatePreview);
    endInp.addEventListener('input', updatePreview);
    nameInp.addEventListener('input', () => { draft.name = nameInp.value; });

    const alarmRow = setrow('Alarm at start',
      'A full-screen alarm and a notification when the block begins.',
      toggle(() => draft.alarm, () => { draft.alarm = !draft.alarm; }));

    const remindRow = setrow('Reminder',
      'A quieter warning before the block. Off means no early notice.',
      stepper(() => draft.remind, (v) => { draft.remind = v; },
        { lo: 0, hi: 30, step: 5, fmt: (v) => (v === 0 ? 'Off' : `${v} min`) }));

    const parts = [
      el('p', { class: 'sheet-lede' },
        'A local-time block that repeats on the days you choose. It does not run a session — it rings, then you decide.'),
      el('label', { class: 'field' }, el('span', {}, 'Name'), nameInp),
      el('div', { class: 'timepair' },
        el('label', { class: 'field' }, el('span', {}, 'Starts'), startInp),
        el('label', { class: 'field' }, el('span', {}, 'Ends'), endInp)),
      el('div', { class: 'field' }, el('span', {}, 'Days'), el('div', { class: 'daypick' }, dayBtns)),
      preview,
      el('div', { class: 'sheet-rows' }, alarmRow, remindRow),
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn-subtle', type: 'button', onclick: () => close() }, 'Cancel'),
        save),
    ];

    if (editing) {
      const delLabel = el('span', {}, 'Delete block');
      const del = el('button', {
        class: 'btn btn-danger btn-block sched-delete', type: 'button',
        onclick: () => {
          if (del.dataset.armed !== '1') {
            del.dataset.armed = '1';
            delLabel.textContent = 'Click again to delete';
            setTimeout(() => {
              if (!del.isConnected) return;
              del.dataset.armed = '';
              delLabel.textContent = 'Delete block';
            }, 4000);
            return;
          }
          Store.deleteSchedule(schedule.id);
          close();
          hint('Block deleted.');
        },
      }, svg('trash', 15), delLabel);
      parts.push(del);
    }

    updatePreview();
    return parts;
  });
}

/* ---------- render / live updates ---------- */

let hostEl = null;
let ticker = 0;
let liveKey = null;

function nextKey(now) {
  const next = nextBlock(Store.schedules(), now);
  return next ? `${next.schedule.id}:${next.start.getTime()}:${next.ongoing ? 1 : 0}` : 'none';
}

function render(host) {
  const now = new Date();
  const schedules = Store.schedules();
  host.append(el('section', { class: 'view-anim stagger' },
    el('div', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h1', {}, 'Plan')),
      /* One Add. While the plan is empty the card below owns it, so the
         empty screen never offers the same action twice. */
      schedules.length
        ? el('button', {
          class: 'iconbtn', 'aria-label': 'Add a block', title: 'Add a block',
          innerHTML: svg('plus', 18), onclick: () => openEditor(),
        })
        : null),
    schedules.length ? nextLine(now) : planEmpty(now),
    schedules.length ? masterRow() : null,
    schedules.length ? planList(now) : null,
    tasksSection(),
  ));
  liveKey = nextKey(now);
}

function rerender() {
  if (!hostEl || Router.parse().path !== '/schedule') return;
  const scroll = hostEl.scrollTop;
  hostEl.textContent = '';
  render(hostEl);
  hostEl.scrollTop = scroll;
}

function paintLive() {
  if (!hostEl || Router.parse().path !== '/schedule') return;
  const now = new Date();
  const key = nextKey(now);
  if (key !== liveKey) { rerender(); return; }

  const next = nextBlock(Store.schedules(), now);
  const inEl = hostEl.querySelector('[data-next-in]');
  const subEl = hostEl.querySelector('[data-next-sub]');
  if (next && inEl) inEl.textContent = untilText(next, now);
  if (next && subEl) subEl.textContent = next.ongoing ? `ends ${hhmm(next.end)}` : `at ${hhmm(next.start)}`;

  const hand = hostEl.querySelector('[data-now-hand]');
  if (hand) hand.setAttribute('transform', `rotate(${fracOf(now) * 360} ${RING.cx} ${RING.cy})`);
}

function mount(host) {
  hostEl = host;
  liveKey = null;
  render(host);
  clearInterval(ticker);
  ticker = setInterval(paintLive, 30000);
  document.addEventListener('lockin:changed', rerender);
}

function unmount() {
  clearInterval(ticker);
  ticker = 0;
  document.removeEventListener('lockin:changed', rerender);
}
