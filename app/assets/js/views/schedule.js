/* Lockin — Plan: one day at a time.
   A block is a local-time range plus either days of the week or a single
   date. The page shows the selected day as a timeline of block rows and gap
   rows; editing happens in one sheet. Weekly blocks are the template and live
   behind the Weekly plan sheet. Alerts, blocking and the bedtime nudge read
   the same store; `alarm-engine.js` owns ringing while the app is alive. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import { isTrial } from '../trial.js';
import {
  el, todayKey, addDays, fmtMin, dateKey, parseKey, clockLabel,
  spanMin, daysLabel, dayBlocks, plannedMinutes, kindMinutes,
  parseHM, toHM, DAYS, LOCKS,
  startOfWeek, weekDates, copyDayBlocks, repeatDayBlocks,
} from '../util.js';
import { svg } from '../icons.js';
import { taskList } from '../tasks.js';
import { openSheet, hint, isSheetOpen } from '../ui.js';
import { toggle, stepper, setrow, timeField, padHour } from '../controls.js';
import { ensureNotifyPermission } from '../nudge.js';
import { isNative, nativeStatus } from '../native.js';

export function initSchedule(router) {
  router.register('/schedule', { mount, unmount });
  /* Old bookmarks and links land on the plan. */
  router.register('/plan', { mount: () => { Router.go('/schedule'); }, unmount: null });
}

/* ---------- names, labels, state ---------- */

const WEEK_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/* The plan week is Monday-first; `days` stays Sunday-first for old data. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const STRIP_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const KIND_META = [
  ['study', 'Study', 'book'],
  ['sleep', 'Sleep', 'moon'],
  ['rest', 'Rest', 'cup'],
  ['other', 'Other', 'dot'],
];

const KIND_LABEL = { study: 'Study', sleep: 'Sleep', rest: 'Rest', other: 'Other' };
const lockLabel = (lock) => (lock === 'apps' ? 'apps' : lock === 'phone' ? 'phone' : '');

let hostEl = null;
let ticker = 0;
let selected = todayKey();
let lastToday = todayKey();
let animateDay = false;
let nativeInfo = null;
let pendingFocus = '';
let paintQueued = false;
let offerTimer = 0;

const monthShort = (d) => d.toLocaleDateString(undefined, { month: 'short' });
const monthLong = (d) => d.toLocaleDateString(undefined, { month: 'long' });

/** "Thu 12 Nov" — the day header, and the subject of every sheet. */
function dayTitle(key) {
  const d = parseKey(key);
  return `${WEEK_SHORT[d.getDay()]} ${d.getDate()} ${monthShort(d)}`;
}

function weekRange(start) {
  const a = start;
  const b = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  if (a.getMonth() === b.getMonth()) {
    return `${a.getDate()} – ${b.getDate()} ${monthShort(a)}`;
  }
  return `${a.getDate()} ${monthShort(a)} – ${b.getDate()} ${monthShort(b)}`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function pastDay(key) {
  return key < todayKey();
}

function skipsNow() {
  return Store.skipCheck();
}

/* A weekly occurrence hidden because a day block on this date replaces it is
   not a skip: showing both would be two rows for one block. An explicitly
   skipped occurrence stays, dimmed, so it can be brought back. */
function dayView(key) {
  const all = dayBlocks(Store.schedules(), parseKey(key));
  const replaced = new Set(all
    .filter((o) => o.schedule.date && o.schedule.replaces)
    .map((o) => o.schedule.replaces));
  const rows = all.filter((o) => Boolean(o.schedule.date) || !replaced.has(o.schedule.id));
  const counted = rows.filter((o) => !Store.isBlockSkipped(o.schedule.id, key));
  return { rows, counted };
}

/** Every row the timeline shows, including a skipped occurrence. */
function occurrencesFor(key) {
  return dayView(key).rows;
}

/** Only what still counts: no skipped occurrence. */
function plannedFor(key) {
  return dayView(key).counted;
}

/* ---------- deep links and selection ---------- */

function dayFromParam(value) {
  if (!value) return null;
  if (value === 'today') return todayKey();
  if (value === 'tomorrow') return addDays(todayKey(), 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return dateKey(parseKey(value)) === value ? value : null;
}

function rememberSelection() {
  try {
    history.replaceState(null, '', `#/schedule?day=${selected}`);
  } catch (_) { /* a locked-down WebView may refuse; the page still works */ }
}

function selectDay(key) {
  if (key === selected) return;
  selected = key;
  animateDay = true;
  rememberSelection();
  paint();
  const status = document.getElementById('a11y-status');
  if (status) {
    const n = occurrencesFor(key).length;
    status.textContent = `${WEEK_LONG[parseKey(key).getDay()]} ${parseKey(key).getDate()}, ${n ? plural(n, 'block') : 'empty'}`;
  }
}

/* ---------- the page ---------- */

function header(hasAny) {
  return el('header', { class: 'app-head' },
    el('div', { class: 'grow' }, el('h1', {}, 'Plan')),
    hasAny ? el('button', {
      class: 'iconbtn', type: 'button', 'aria-label': 'Add a block', title: 'Add a block',
      dataset: { planAdd: '' },
      innerHTML: svg('plus', 18),
      onclick: () => openEditor(),
    }) : null,
  );
}

function weekStrip() {
  const start = startOfWeek(parseKey(selected));
  const days = weekDates(start);
  const isThisWeek = dateKey(start) === dateKey(startOfWeek());

  const rangeLabel = isThisWeek
    ? el('span', { class: 'plan-range' }, weekRange(start))
    : el('button', {
      class: 'plan-range plan-range-today', type: 'button',
      onclick: () => selectDay(todayKey()),
    }, 'Today');

  const strip = el('div', { class: 'plan-strip', role: 'group', 'aria-label': 'Week' },
    days.map((d, i) => {
      const key = dateKey(d);
      const isSelected = key === selected;
      const count = plannedFor(key).length;
      return el('button', {
        class: `plan-day${isSelected ? ' is-selected' : ''}${key === todayKey() ? ' is-today' : ''}`,
        type: 'button',
        'aria-pressed': String(isSelected),
        'aria-label': `${WEEK_LONG[d.getDay()]} ${d.getDate()} ${monthLong(d)}, ${count ? plural(count, 'block') : 'empty'}${isSelected ? ', selected' : ''}`,
        onclick: () => selectDay(key),
      },
        el('span', { class: 'plan-day-letter', 'aria-hidden': 'true' }, STRIP_LETTERS[i]),
        el('span', { class: 'plan-day-num', 'aria-hidden': 'true' }, d.getDate()),
        count ? el('i', { class: 'plan-day-dot', 'aria-hidden': 'true' }) : null);
    }));

  return el('div', { class: 'plan-week' },
    el('div', { class: 'plan-week-top' },
      rangeLabel,
      el('div', { class: 'plan-week-nav' },
        el('button', {
          class: 'iconbtn', type: 'button', 'aria-label': 'Previous week',
          innerHTML: svg('chevL', 18),
          onclick: () => selectDay(addDays(selected, -7)),
        }),
        el('button', {
          class: 'iconbtn', type: 'button', 'aria-label': 'Next week',
          innerHTML: svg('chevR', 18),
          onclick: () => selectDay(addDays(selected, 7)),
        }))),
    strip,
  );
}

function minimumsLine(occs) {
  const s = Store.state.settings;
  if (!s.minimums?.on || !occs.length) return null;

  const sleep = kindMinutes(occs, 'sleep');
  const study = kindMinutes(occs, 'study');

  const part = (label, minutes, floor) => el('span', { class: `plan-min-part${minutes >= floor ? ' is-met' : ''}` },
    el('span', {}, `${label} ${minutes ? fmtMin(minutes) : '–'} / ${fmtMin(floor)}`),
    minutes >= floor ? el('span', { class: 'plan-min-check', innerHTML: svg('check', 11) }) : null);

  return el('button', {
    class: 'plan-min', type: 'button',
    'aria-label': `Minimums. Sleep ${fmtMin(sleep)} of ${fmtMin(s.minimums.sleep)} planned. Study ${fmtMin(study)} of ${fmtMin(s.minimums.study)} planned.`,
    onclick: openMinimums,
  },
    part('Sleep', sleep, s.minimums.sleep),
    el('span', { class: 'plan-min-dot', 'aria-hidden': 'true' }, '·'),
    part('Study', study, s.minimums.study));
}

function dayHeader(occs) {
  const s = Store.state.settings;
  const paused = s.planOn === false;
  const sum = occs.length
    ? `${plural(occs.length, 'block')} · ${fmtMin(plannedMinutes(occs))}`
    : 'Nothing planned';

  const warnings = [];
  if (paused) {
    warnings.push(el('p', { class: 'plan-note' }, 'Plan paused · alerts and app blocking are off'));
  }
  if (occs.length && !s.scheduleAlarms) {
    warnings.push(el('div', { class: 'plan-alertrow' },
      el('span', {}, 'Alerts are off'),
      el('button', {
        class: 'plan-link', type: 'button', 'aria-label': 'Turn plan alerts on',
        onclick: () => openPlanSetup(),
      }, 'Turn on')));
  }
  if (isNative && s.scheduleAlarms && nativeInfo && nativeInfo.exact === false) {
    warnings.push(el('button', {
      class: 'plan-note plan-note-link', type: 'button',
      onclick: () => Router.go('/settings?section=plan'),
    }, 'Alerts may be late · Fix'));
  }

  return el('div', { class: 'plan-dayhead' },
    el('div', { class: 'plan-dayhead-top' },
      el('h2', {}, dayTitle(selected)),
      el('span', { class: 'plan-sum' }, sum)),
    warnings,
    minimumsLine(occs));
}

function blockRow(occ, now, paused) {
  const s = occ.schedule;
  const skipped = Store.isBlockSkipped(s.id, selected);
  const live = !paused && !skipped && now >= occ.start && now < occ.end;
  const past = !live && now >= occ.end;
  const state = skipped ? 'skipped' : live ? 'live' : past ? 'past' : 'next';
  const lock = lockLabel(s.lock);
  const alerts = Store.state.settings.scheduleAlarms
    && (s.alarm !== false || s.endAlert !== false || s.remind > 0);

  let meta = `${KIND_LABEL[s.kind] || 'Other'} · ${fmtMin(spanMin(s))}`;
  if (s.date) meta = `Once · ${meta}`;
  if (lock) meta += ` · ${lock}`;
  if (skipped) meta += ' · skipped';
  if (live) meta = `${s.date ? 'Once · ' : ''}Now · ends ${clockLabel(occ.end)}`;

  return el('button', {
    class: `plan-row is-${state}${paused ? ' is-paused' : ''}`,
    type: 'button',
    dataset: { planRow: s.id },
    'aria-label': `Edit ${s.name}, ${clockLabel(occ.start)} to ${clockLabel(occ.end)}, ${KIND_LABEL[s.kind] || 'Other'}${alerts ? ', alerts on' : ''}${lock ? `, ${lock} locked` : ''}${skipped ? ', skipped' : ''}`,
    onclick: () => openEditor(s),
  },
    el('span', { class: 'plan-times' },
      el('span', { class: 'plan-t1' }, clockLabel(occ.start)),
      el('span', { class: 'plan-t2' }, clockLabel(occ.end))),
    el('span', { class: 'plan-rail', 'aria-hidden': 'true' }),
    el('span', { class: 'plan-body' },
      el('span', { class: 'plan-title' }, s.name),
      el('span', { class: 'plan-meta' }, meta)),
    alerts ? el('span', { class: 'plan-bell', 'aria-hidden': 'true', innerHTML: svg('bell', 16) }) : null,
    el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 16) }));
}

function gapRow(start, end) {
  const a = clockLabel(start);
  const b = clockLabel(end);
  return el('button', {
    class: 'plan-gap', type: 'button',
    'aria-label': `Add a block from ${a} to ${b}`,
    onclick: () => openEditor(null, { start: a, end: b }),
  },
    el('span', { class: 'plan-gap-line', 'aria-hidden': 'true' }),
    el('span', { class: 'plan-gap-label' }, `+ ${a} - ${b}`),
    el('span', { class: 'plan-gap-line', 'aria-hidden': 'true' }));
}

function overnightRow(occ) {
  return el('button', {
    class: 'plan-overnight', type: 'button',
    'aria-label': `${occ.schedule.name} until ${clockLabel(occ.end)}, from yesterday`,
    /* A weekly block is edited as the template; a one-date block as itself. */
    onclick: () => openEditor(occ.schedule, occ.schedule.date ? {} : { scope: 'week' }),
  },
    el('span', { class: 'plan-overnight-glyph', innerHTML: svg('moon', 15) }),
    el('span', {}, `${occ.schedule.name} · until ${clockLabel(occ.end)}`));
}

function nowRow() {
  return el('div', { class: 'plan-now', 'aria-hidden': 'true' }, el('i', {}));
}

function timeline(occs, now, paused) {
  const nodes = [];

  /* A block from yesterday still running is part of this morning. */
  if (selected === todayKey()) {
    const yesterday = addDays(selected, -1);
    const carry = plannedFor(yesterday).filter((o) => o.start <= now && o.end > now);
    for (const occ of carry) nodes.push(overnightRow(occ));
  }

  const entries = [];
  let prevEnd = null;
  let prevName = '';
  let prevMaxEnd = 0;

  for (const occ of occs) {
    if (prevEnd && occ.start - prevEnd >= 15 * 60000) {
      entries.push({ kind: 'gap', start: prevEnd, end: occ.start });
    }
    const overlaps = prevMaxEnd > occ.start.getTime();
    entries.push({
      kind: 'block', occ, overlaps, overlapName: overlaps ? prevName : '',
    });
    prevEnd = prevEnd ? new Date(Math.max(prevEnd.getTime(), occ.end.getTime())) : occ.end;
    if (occ.end.getTime() > prevMaxEnd) {
      prevMaxEnd = occ.end.getTime();
      prevName = occ.schedule.name;
    }
  }

  /* The now line belongs above the row that is live or next. Rows are not
     proportional to time, so this is the honest place for it. */
  const nowAt = selected === todayKey() && !paused ? now.getTime() : 0;
  let nowPlaced = false;
  for (const entry of entries) {
    if (nowAt && !nowPlaced) {
      const endAt = entry.kind === 'block' ? entry.occ.end.getTime() : entry.end.getTime();
      if (endAt > nowAt) {
        nodes.push(nowRow());
        nowPlaced = true;
      }
    }
    if (entry.kind === 'gap') {
      nodes.push(gapRow(entry.start, entry.end));
    } else {
      nodes.push(blockRow(entry.occ, now, paused));
      if (entry.overlaps) {
        nodes.push(el('p', { class: 'plan-overlap' }, `Overlaps ${entry.overlapName}`));
      }
    }
  }
  if (nowAt && !nowPlaced) nodes.push(nowRow());

  return el('div', { class: 'plan-timeline' }, nodes);
}

function tomorrowLine(now) {
  const s = Store.state.settings;
  if (!s.planNudge || selected !== todayKey() || now.getHours() < 18) return null;
  const key = addDays(selected, 1);
  const planned = plannedFor(key);
  const open = !planned.length;
  return el('button', {
    class: `plan-tomorrow${open ? ' is-open' : ''}`, type: 'button',
    onclick: () => selectDay(key),
  },
    el('span', {}, open ? 'Tomorrow is open · Plan it' : `Tomorrow: ${plural(planned.length, 'block')} · ${fmtMin(plannedMinutes(planned))}`),
    el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 16) }));
}

function tasksSection() {
  const tasks = Store.tasksOn(selected);
  const done = tasks.filter((t) => t.doneAt).length;
  const today = selected === todayKey();

  return el('section', { class: 'plan-sec' },
    el('div', { class: 'plan-sec-head' },
      el('h2', { class: 'plan-kicker' }, 'Tasks'),
      tasks.length ? el('span', { class: 'pill' }, `${done}/${tasks.length} done`) : null),
    el('div', { class: 'card plan-tasks' },
      taskList(selected, tasks, {
        emptyText: 'No tasks for this day yet.',
        placeholder: today ? 'Add a task for today…' : `Add a task for ${dayTitle(selected)}…`,
        onChange: repaint,
      })));
}

function footerActions() {
  const weekly = Store.schedules().filter((s) => !s.date).length;
  const hasDay = plannedFor(selected).length > 0;
  return el('div', { class: 'plan-actions' },
    hasDay ? el('button', {
      class: 'plan-act', type: 'button', onclick: openCopy,
    }, 'Copy this day') : null,
    el('button', {
      class: 'plan-act', type: 'button', onclick: openWeekly,
    }, `Weekly plan${weekly ? ` · ${weekly}` : ''}`,
      el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 15) })));
}

function masterRow() {
  if (!Store.schedules().length) return null;
  return el('div', { class: 'plan-master' },
    el('span', {}, 'Plan on'),
    toggle(() => Store.planOn(), () => {
      Store.set((st) => { st.settings.planOn = st.settings.planOn === false; });
    }, 'Plan on'));
}

function emptyAll() {
  return el('div', { class: 'card plan-empty' },
    el('h2', {}, 'Give the day a shape.'),
    el('p', {}, 'Plan blocks. Lockin tells you when each one starts and ends.'),
    el('button', {
      class: 'btn btn-primary btn-block', type: 'button',
      onclick: () => openEditor(),
    }, 'Add a block'),
    el('button', {
      class: 'plan-textbtn', type: 'button',
      onclick: openWeekly,
    }, 'Use a weekly plan'));
}

function emptyDay() {
  return el('div', { class: 'plan-none' },
    el('p', {}, `Nothing planned for ${dayTitle(selected)}.`),
    el('div', { class: 'plan-none-actions' },
      el('button', {
        class: 'plan-textbtn', type: 'button',
        onclick: () => openEditor(),
      }, 'Add a block'),
      el('button', {
        class: 'plan-textbtn', type: 'button',
        onclick: openCopyFrom,
      }, 'Copy a day')));
}

function render(host) {
  const now = new Date();
  const schedules = Store.schedules();
  const rows = occurrencesFor(selected);
  const counted = plannedFor(selected);
  const paused = !Store.planOn();

  const day = el('div', { class: `plan-dayflow${animateDay ? ' is-entering' : ''}` },
    dayHeader(counted),
    schedules.length
      ? (rows.length ? timeline(rows, now, paused) : emptyDay())
      : emptyAll(),
    schedules.length ? tomorrowLine(now) : null);

  host.append(el('section', { class: 'view-anim plan' },
    header(schedules.length > 0),
    weekStrip(),
    day,
    tasksSection(),
    footerActions(),
    masterRow(),
  ));
}

/* ---------- repaint and live updates ---------- */

function paint() {
  if (!hostEl || Router.parse().path !== '/schedule') return;
  const scroll = hostEl.scrollTop;
  /* A repaint must not take keyboard focus off a row. */
  const active = document.activeElement;
  const keep = active && hostEl.contains(active) && active.dataset ? active.dataset.planRow : '';
  hostEl.textContent = '';
  render(hostEl);
  hostEl.scrollTop = scroll;
  animateDay = false;
  const target = pendingFocus || keep;
  if (pendingFocus) pendingFocus = '';
  if (target) {
    const selector = target === '+' ? '[data-plan-add]' : `[data-plan-row="${target}"]`;
    requestAnimationFrame(() => {
      hostEl?.querySelector(selector)?.focus({ preventScroll: true });
    });
  }
}

function repaint() {
  if (paintQueued) return;
  paintQueued = true;
  queueMicrotask(() => { paintQueued = false; paint(); });
}

function onStoreChange() {
  repaint();
}

function tick() {
  if (!hostEl || Router.parse().path !== '/schedule') return;
  const t = todayKey();
  if (t !== lastToday) {
    if (selected === lastToday) selected = t;
    lastToday = t;
    paint();
    return;
  }
  /* A sheet or a typed task owns the screen; do not rebuild under it. */
  if (isSheetOpen()) return;
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
  paint();
}

async function loadNativeInfo() {
  if (!isNative) return;
  const st = await nativeStatus();
  nativeInfo = st;
  if (hostEl && Router.parse().path === '/schedule') paint();
}

function maybeOfferSetup() {
  if (isTrial) return;
  if (Store.state.settings.planSetupDone) return;
  if (!Store.schedules().length) return;
  offerTimer = setTimeout(() => {
    offerTimer = 0;
    if (Router.parse().path !== '/schedule' || isSheetOpen()) return;
    Store.set((st) => { st.settings.planSetupDone = true; });
    openPlanSetup();
  }, 700);
}

function mount(host, params = {}) {
  hostEl = host;
  selected = dayFromParam(params.day) || todayKey();
  lastToday = todayKey();
  pendingFocus = '';
  animateDay = false;
  render(host);
  clearInterval(ticker);
  ticker = setInterval(tick, 30000);
  document.addEventListener('lockin:changed', onStoreChange);
  addEventListener('visibilitychange', loadNativeInfo);
  loadNativeInfo();
  maybeOfferSetup();
}

function unmount() {
  clearInterval(ticker);
  ticker = 0;
  clearTimeout(offerTimer);
  offerTimer = 0;
  hostEl = null;
  nativeInfo = null;
  document.removeEventListener('lockin:changed', onStoreChange);
  removeEventListener('visibilitychange', loadNativeInfo);
}

/* ---------- alert setup ---------- */

/** The one-time "Make Plan yours" sheet; also reachable from You > Plan. */
export function openPlanSetup() {
  const s = Store.state.settings;
  let alerts = s.scheduleAlarms === true;
  let floors = s.minimums?.on === true;

  openSheet('Make Plan yours', (close) => {
    const floorsBody = el('div', { class: 'sheet-rows plan-floors' });
    const paintFloors = () => {
      floorsBody.replaceChildren(
        setrow('Sleep', 'A floor for planned sleep.',
          stepper(() => Store.state.settings.minimums.sleep,
            (v) => Store.set((st) => { st.settings.minimums.sleep = v; }),
            { lo: 360, hi: 600, step: 30, fmt: (v) => fmtMin(v) })),
        setrow('Study', 'A floor for planned study.',
          stepper(() => Store.state.settings.minimums.study,
            (v) => Store.set((st) => { st.settings.minimums.study = v; }),
            { lo: 60, hi: 600, step: 30, fmt: (v) => fmtMin(v) })),
        el('p', { class: 'tiny plan-sheet-note' }, 'Tag blocks as Sleep or Study to count them.'),
      );
      floorsBody.hidden = !floors;
    };

    const save = el('button', { class: 'btn btn-primary btn-block plan-save', type: 'button' }, 'Save');
    save.addEventListener('click', () => {
      Store.set((st) => {
        st.settings.scheduleAlarms = alerts;
        st.settings.minimums = { ...st.settings.minimums, on: floors };
        st.settings.planSetupDone = true;
      });
      if (alerts) ensureNotifyPermission();
      close();
      hint('Plan saved.');
    });

    paintFloors();
    return [
      el('p', { class: 'sheet-lede' }, 'Start and end alerts for your blocks, and quiet floors for the plan.'),
      setrow('Alerts', 'Start and end, quiet at the end.',
        toggle(() => alerts, () => {
          alerts = !alerts;
          paintFloors();
        }, 'Plan alerts')),
      setrow('Daily minimums', 'A floor, not a target. Optional.',
        toggle(() => floors, () => { floors = !floors; paintFloors(); }, 'Daily minimums')),
      floorsBody,
      el('div', { class: 'plan-sheet-foot' },
        save,
        el('button', {
          class: 'plan-textbtn', type: 'button',
          onclick: () => {
            Store.set((st) => {
              st.settings.planSetupDone = true;
              st.settings.minimums = { ...st.settings.minimums, on: false };
            });
            close();
          },
        }, 'Not now')),
    ];
  });
}

function openMinimums() {
  openSheet('Daily minimums', (close) => {
    const body = el('div', { class: 'sheet-rows plan-floors' });

    const paintFloors = () => {
      body.replaceChildren(
        setrow('Sleep', null,
          stepper(() => Store.state.settings.minimums.sleep,
            (v) => Store.set((st) => { st.settings.minimums.sleep = v; }),
            { lo: 360, hi: 600, step: 30, fmt: (v) => fmtMin(v) })),
        setrow('Study', null,
          stepper(() => Store.state.settings.minimums.study,
            (v) => Store.set((st) => { st.settings.minimums.study = v; }),
            { lo: 60, hi: 600, step: 30, fmt: (v) => fmtMin(v) })),
        el('p', { class: 'tiny plan-sheet-note' }, 'Counts the blocks you tag as Sleep or Study. A floor, not a target.'),
      );
      body.hidden = !(Store.state.settings.minimums.on === true);
    };

    const hasSleep = (() => {
      const week = weekDates(startOfWeek(parseKey(selected)));
      return week.some((d) => dayBlocks(Store.schedules(), d)
        .some((o) => (o.schedule.kind || 'other') === 'sleep'));
    })();

    paintFloors();
    return [
      setrow('Daily minimums', 'Off means no minimums line on the plan.',
        toggle(() => Store.state.settings.minimums.on === true, () => {
          Store.set((st) => { st.settings.minimums.on = !(st.settings.minimums.on === true); });
          paintFloors();
        }, 'Daily minimums')),
      body,
      hasSleep ? null : el('button', {
        class: 'plan-textbtn plan-textbtn-wide', type: 'button',
        onclick: () => {
          close();
          openEditor(null, { kind: 'sleep', scope: 'week', start: '23:00', end: '07:00' });
        },
      }, 'Add a sleep block'),
      el('div', { class: 'plan-sheet-foot' },
        el('button', { class: 'btn btn-primary btn-block plan-save', type: 'button', onclick: () => close() }, 'Done')),
    ];
  });
}

/* ---------- copy, copy-from, repeat ---------- */

/** Save drafts and offer one undo for exactly the rows created. */
function copyWithUndo(drafts, label) {
  const ids = [];
  for (const draft of drafts) {
    const id = Store.saveSchedule(draft);
    if (id) ids.push(id);
  }
  if (!ids.length) {
    hint('Nothing new to copy.');
    return ids;
  }
  hint(label, {
    action: {
      label: 'Undo',
      run: () => {
        for (const id of ids) Store.deleteSchedule(id);
        hint('Copy undone.');
      },
    },
  });
  return ids;
}

function openCopy() {
  const occs = plannedFor(selected);
  if (!occs.length) return;

  const weekday = parseKey(selected).getDay();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(selected, i + 1));
  const picked = new Set();

  openSheet(`Copy ${WEEK_LONG[weekday]}`, (close) => {
    const grid = el('div', { class: 'plan-copydays' });
    const copyBtn = el('button', { class: 'btn btn-primary btn-block plan-save', type: 'button', disabled: true }, 'Copy');
    const weekBtn = el('button', { class: 'plan-textbtn plan-weekdays', type: 'button' }, 'Mon - Fri');

    const weekdays = dates.filter((k) => {
      const d = parseKey(k).getDay();
      return d >= 1 && d <= 5;
    });

    const paintButtons = () => {
      for (const btn of grid.querySelectorAll('button')) {
        btn.setAttribute('aria-pressed', String(picked.has(btn.dataset.day)));
      }
      const n = picked.size;
      copyBtn.disabled = n === 0;
      copyBtn.textContent = n ? `Copy to ${plural(n, 'day')}` : 'Copy';
      const allWeek = weekdays.length > 0 && weekdays.every((k) => picked.has(k));
      weekBtn.textContent = allWeek ? 'Clear weekdays' : 'Mon - Fri';
      weekBtn.setAttribute('aria-pressed', String(allWeek));
    };

    for (const key of dates) {
      const d = parseKey(key);
      const btn = el('button', {
        class: 'plan-copyday', type: 'button',
        dataset: { day: key },
        'aria-pressed': 'false',
        'aria-label': `${WEEK_LONG[d.getDay()]} ${d.getDate()}`,
        onclick: () => {
          if (picked.has(key)) picked.delete(key);
          else picked.add(key);
          paintButtons();
        },
      },
        el('span', { class: 'plan-copybox', 'aria-hidden': 'true', innerHTML: svg('check', 12) }),
        el('span', {}, `${WEEK_SHORT[d.getDay()]} ${d.getDate()}`));
      grid.append(btn);
    }

    weekBtn.addEventListener('click', () => {
      const allWeek = weekdays.every((k) => picked.has(k));
      for (const k of weekdays) {
        if (allWeek) picked.delete(k);
        else picked.add(k);
      }
      paintButtons();
    });

    copyBtn.addEventListener('click', () => {
      const drafts = copyDayBlocks(Store.schedules(), parseKey(selected),
        [...picked].map(parseKey), skipsNow());
      close();
      copyWithUndo(drafts, `Copied to ${plural(picked.size, 'day')}.`);
    });

    const weekly = Store.schedules().filter((s) => !s.date && s.days.includes(weekday)).length;
    const repeat = el('button', { class: 'plan-textbtn plan-repbtn', type: 'button' }, 'Repeat weekly');
    repeat.addEventListener('click', () => {
      const plan = repeatDayBlocks(Store.schedules(), parseKey(selected), skipsNow());
      for (const id of plan.dayBlockIds) Store.deleteSchedule(id);
      for (const u of plan.updates) {
        const schedule = Store.schedule(u.id);
        if (schedule) Store.saveSchedule({ ...schedule, days: u.days, date: null });
      }
      for (const id of plan.deletes) Store.deleteSchedule(id);
      for (const c of plan.creates) Store.saveSchedule(c);
      const skipIds = new Set((Store.state.blockSkips || [])
        .filter((row) => row.day === selected).map((row) => row.scheduleId));
      for (const id of skipIds) Store.unskipBlock(id, selected);
      close();
      hint(`${WEEK_LONG[weekday]} now repeats weekly.`);
    });

    const live = ['running', 'break', 'paused'].includes(Store.state.session?.phase);

    return [
      el('p', { class: 'sheet-lede' },
        `${plural(occs.length, 'block')} · ${fmtMin(plannedMinutes(occs))}. Pick the days to copy them to.`),
      grid,
      weekBtn,
      el('p', { class: 'tiny plan-sheet-note' }, 'Blocks only. Tasks stay put.'),
      el('div', { class: 'plan-repeat' },
        el('h3', {}, `Repeat every ${WEEK_LONG[weekday]}`),
        el('p', {}, `Use these ${plural(occs.length, 'block')} as the ${WEEK_LONG[weekday]} plan.`),
        el('p', {}, weekly
          ? `This replaces the ${plural(weekly, 'block')} currently repeating on ${WEEK_LONG[weekday]}s.`
          : `Nothing repeats on ${WEEK_LONG[weekday]}s yet.`),
        live ? el('p', { class: 'tiny' }, 'Your live session is not affected.') : null,
        repeat),
      el('div', { class: 'plan-sheet-foot' }, copyBtn),
    ];
  });
}

function openCopyFrom() {
  const past = Array.from({ length: 7 }, (_, i) => addDays(selected, -(i + 1)));
  const sources = past
    .map((key) => ({ key, occs: plannedFor(key) }))
    .filter((row) => row.occs.length);

  openSheet('Copy a day', (close) => {
    const rows = sources.map(({ key, occs }) => {
      const d = parseKey(key);
      return el('button', {
        class: 'plan-source', type: 'button',
        onclick: () => {
          const drafts = copyDayBlocks(Store.schedules(), parseKey(key), [parseKey(selected)], skipsNow());
          close();
          copyWithUndo(drafts, `Copied from ${dayTitle(key)}.`);
        },
      },
        el('span', { class: 'plan-source-day' }, `${WEEK_SHORT[d.getDay()]} ${d.getDate()} ${monthShort(d)}`),
        el('span', { class: 'plan-source-meta' }, `${plural(occs.length, 'block')} · ${fmtMin(plannedMinutes(occs))}`),
        el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 15) }));
    });

    return [
      el('p', { class: 'sheet-lede' }, `Bring an earlier day into ${dayTitle(selected)}.`),
      rows.length ? el('div', { class: 'plan-sources' }, rows)
        : el('p', { class: 'plan-weekly-empty' }, 'No earlier day has blocks yet.'),
      el('div', { class: 'plan-sheet-foot' },
        el('button', { class: 'btn btn-subtle btn-block plan-save', type: 'button', onclick: () => close() }, 'Close')),
    ];
  });
}

/* ---------- the weekly template ---------- */

function weeklyRow(schedule) {
  const meta = `${KIND_LABEL[schedule.kind] || 'Other'} · ${fmtMin(spanMin(schedule))}${lockLabel(schedule.lock) ? ` · ${lockLabel(schedule.lock)}` : ''}`;
  let on = schedule.enabled !== false;
  const row = el('div', { class: `plan-wrow${on ? '' : ' is-off'}` });
  row.append(
    el('button', {
      class: 'plan-wmain', type: 'button',
      'aria-label': `Edit ${schedule.name}, ${schedule.start} to ${schedule.end}, ${daysLabel(schedule.days)}`,
      onclick: () => openEditor(schedule, { scope: 'week' }),
    },
      el('span', { class: 'plan-wtime' }, schedule.start),
      el('span', { class: 'plan-wbody' },
        el('span', { class: 'plan-wtitle' }, schedule.name),
        el('span', { class: 'plan-wmeta' }, meta)),
      el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 15) })),
    toggle(() => on, () => {
      Store.toggleSchedule(schedule.id);
      on = !on;
      row.classList.toggle('is-off', !on);
    }, `Enable ${schedule.name}`),
  );
  return row;
}

function openWeekly() {
  openSheet('Weekly plan', (close) => {
    const body = el('div', { class: 'plan-weekly' });
    const all = Store.schedules().filter((s) => !s.date);
    const nodes = [el('p', { class: 'plan-weekly-sub' }, 'These repeat every week.')];

    if (!all.length) {
      nodes.push(el('p', { class: 'plan-weekly-empty' },
        'The week is open. Add a weekly block, or copy a day from the plan.'));
    }

    for (const weekday of WEEK_ORDER) {
      const blocks = all
        .filter((s) => s.days.includes(weekday))
        .sort((a, b) => a.start.localeCompare(b.start));
      nodes.push(el('h3', { class: 'plan-wday' }, WEEK_SHORT[weekday]));
      if (!blocks.length) {
        nodes.push(el('button', {
          class: 'plan-wopen', type: 'button',
          'aria-label': `Add a ${WEEK_LONG[weekday]} block`,
          onclick: () => {
            close();
            openEditor(null, { scope: 'week', days: [weekday] });
          },
        }, el('span', {}, 'Open'), el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 15) })));
      } else {
        for (const schedule of blocks) nodes.push(weeklyRow(schedule));
      }
    }

    body.append(...nodes);
    return [
      body,
      el('div', { class: 'plan-sheet-foot' },
        el('button', {
          class: 'btn btn-primary btn-block plan-save', type: 'button',
          onclick: () => { close(); openEditor(null, { scope: 'week' }); },
        }, 'Add a weekly block')),
    ];
  });
}

/* ---------- the block editor ---------- */

/* Default start/end for a new block: the next quarter hour and ninety
   minutes, only while today still has a usable evening. */
function defaultTimes() {
  const now = new Date();
  if (selected === todayKey() && now.getHours() < 21) {
    let mins = now.getHours() * 60 + now.getMinutes();
    mins = Math.min(23 * 60 + 30, Math.ceil((mins + 1) / 15) * 15);
    return [toHM(mins), toHM(Math.min(23 * 60 + 59, mins + 90))];
  }
  return ['09:00', '10:30'];
}

function openEditor(schedule = null, opts = {}) {
  const editing = Boolean(schedule);
  const fromWeekly = editing && !schedule.date;
  const dayBlock = editing && Boolean(schedule.date);
  /* A day block is edited where it lives; a weekly block is edited through
     the day in front of the user. */
  const subject = dayBlock ? schedule.date : selected;
  const weekday = parseKey(subject).getDay();
  const scopeLocked = dayBlock || opts.scope === 'week';
  let scope = scopeLocked ? 'week' : 'day';
  if (dayBlock) scope = 'day';

  const defaults = opts.start && opts.end ? [opts.start, opts.end] : defaultTimes();
  const settings = Store.state.settings;

  const draft = editing
    ? { ...schedule, days: [...schedule.days] }
    : {
      name: '',
      start: defaults[0],
      end: defaults[1],
      days: opts.days ? [...opts.days] : [weekday],
      enabled: true,
      alarm: true,
      endAlert: true,
      remind: Number(settings.remindDefault) || 0,
      kind: opts.kind || 'study',
      lock: 'off',
      date: subject,
      replaces: null,
    };

  openSheet(editing ? 'Edit block' : 'New block', (close) => {
    const nameInp = el('input', {
      class: 'inp', maxlength: 40, value: draft.name,
      placeholder: 'Morning deep work', autocomplete: 'off', spellcheck: 'false',
      'aria-label': 'Block name',
    });
    const startInp = timeField('Start time', draft.start);
    const endInp = timeField('End time', draft.end);

    const daysPicker = el('div', { class: 'daypick' },
      DAYS.map((label, i) => el('button', {
        type: 'button', class: 'daypick-btn',
        'aria-pressed': String(draft.days.includes(i)),
        'aria-label': WEEK_LONG[i],
        onclick: (ev) => {
          const on = draft.days.includes(i);
          draft.days = on ? draft.days.filter((d) => d !== i) : [...draft.days, i].sort();
          ev.currentTarget.setAttribute('aria-pressed', String(!on));
          update();
        },
      }, label)));
    const daysWrap = el('div', { class: 'field plan-days' }, el('span', {}, 'Days'), daysPicker);

    const scopeSeg = el('div', { class: 'segmented plan-scope-seg', role: 'group', 'aria-label': 'Applies to' },
      el('button', {
        class: 'seg-btn', type: 'button', dataset: { scope: 'day' }, 'aria-pressed': String(scope === 'day'),
        onclick: () => { scope = 'day'; syncScope(); },
      }, 'This day'),
      el('button', {
        class: 'seg-btn', type: 'button', dataset: { scope: 'week' }, 'aria-pressed': String(scope === 'week'),
        onclick: () => { scope = 'week'; syncScope(); },
      }, `Every ${WEEK_LONG[weekday]}`));
    const scopeWrap = el('div', { class: 'field plan-scope' },
      el('span', {}, 'Applies to'), scopeSeg);

    const makeWeekly = dayBlock
      ? el('button', {
        class: 'plan-textbtn plan-makeweekly', type: 'button',
        onclick: () => { scope = 'week'; syncScope(); },
      }, 'Make weekly')
      : null;

    const kindChips = el('div', { class: 'chips plan-kinds', role: 'group', 'aria-label': 'Kind' },
      KIND_META.map(([id, label, icon]) => el('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(draft.kind === id),
        dataset: { kind: id },
        onclick: (ev) => {
          draft.kind = id;
          for (const chip of kindChips.children) {
            chip.setAttribute('aria-pressed', String(chip.dataset.kind === id));
          }
          ev.currentTarget.blur();
        },
      }, el('span', { class: 'plan-chip-icon', innerHTML: svg(icon, 15) }), label)));

    const lockSeg = el('div', { class: 'segmented plan-lockseg', role: 'group', 'aria-label': 'Lock during this block' },
      LOCKS.map((id) => el('button', {
        class: 'seg-btn', type: 'button', 'aria-pressed': String((draft.lock || 'off') === id),
        dataset: { lock: id },
        disabled: id === 'phone' && !isNative,
        onclick: () => {
          draft.lock = id;
          for (const btn of lockSeg.children) {
            btn.setAttribute('aria-pressed', String(btn.dataset.lock === id));
          }
          paintLockHelp();
        },
      }, id === 'off' ? 'Off' : id === 'apps' ? 'Apps' : 'Phone')));
    const lockHelp = el('p', { class: 'plan-helper' });
    const lockBlock = el('div', { class: 'field plan-lock' },
      el('span', {}, 'Lock'), lockSeg, lockHelp);

    const lede = el('p', { class: 'sheet-lede' });
    const preview = el('div', { class: 'plan-preview' });
    const save = el('button', { class: 'btn btn-primary btn-block plan-save', type: 'button' });

    function currentFields() {
      return {
        name: nameInp.value,
        start: padHour(startInp.value),
        end: padHour(endInp.value),
        days: scope === 'week' ? [...draft.days] : [weekday],
        enabled: draft.enabled !== false,
        alarm: draft.alarm !== false,
        endAlert: draft.endAlert !== false,
        remind: draft.remind,
        kind: draft.kind,
        lock: draft.lock || 'off',
        date: scope === 'day' ? subject : null,
      };
    }

    function paintLockHelp() {
      const lock = draft.lock || 'off';
      lockHelp.replaceChildren();
      if (lock === 'off') {
        lockHelp.append('Nothing is blocked.');
        return;
      }
      if (lock === 'apps') {
        lockHelp.append('Your blocked apps stay blocked until the block ends. ');
        lockHelp.append(el('button', {
          class: 'plan-link', type: 'button',
          onclick: () => { close(); Router.go('/control?section=blocking'); },
        }, 'Set up app blocking'));
        return;
      }
      lockHelp.append(isNative
        ? 'Apps stay blocked. Tap Start on the alert to pin the phone. '
        : 'Phone lock is Android only. ');
      if (isNative && nativeInfo && !nativeInfo.accessibility && !nativeInfo.deviceOwner) {
        lockHelp.append(el('button', {
          class: 'plan-link', type: 'button',
          onclick: () => { close(); Router.go('/control?section=kiosk'); },
        }, 'Set up phone lock'));
      }
    }

    function previewBits(fields) {
      const bits = [];
      const start = parseHM(fields.start);
      const end = parseHM(fields.end);
      const span = spanMin({ start: fields.start, end: fields.end });
      const valid = start != null && end != null && start !== end;

      bits.push(valid ? `${fields.start} – ${fields.end} · ${fmtMin(span)}` : 'Pick a real start and end');

      if (fields.date) {
        bits.push('Once');
        bits.push(dayTitle(subject));
      } else {
        bits.push(daysLabel(fields.days));
      }
      if (valid && start > end) bits.push('crosses midnight');

      if (editing) {
        if (schedule.date && schedule.replaces && fields.date) {
          const replaced = Store.schedule(schedule.replaces);
          bits.push(`Replaces the weekly ${replaced?.name || 'block'} block.`);
        }
        if (!schedule.date && fields.date) {
          bits.push(`Replaces the weekly ${schedule.name} block.`);
        }
        if (schedule.date && !fields.date && fields.days.includes(weekday)) {
          bits.push('This becomes the weekly plan.');
        }
      }

      if (pastDay(subject)) bits.push('This day is in the past. Alerts will not ring.');

      if (valid) {
        const day = parseKey(subject);
        const dStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(start / 60), start % 60);
        const dEnd = new Date(dStart.getTime() + span * 60000);
        const other = dayBlocks(Store.schedules(), day)
          .find((o) => o.schedule.id !== schedule?.id
            && o.start < dEnd && o.end > dStart);
        if (other) bits.push(`Overlaps ${other.schedule.name} ${other.schedule.start} - ${other.schedule.end}`);
      }

      if (fromWeekly && scope === 'week' && schedule.days.includes(weekday)
        && !fields.days.includes(weekday)) {
        bits.push(`This removes ${WEEK_LONG[weekday]} from the block.`);
      }

      return bits;
    }

    function update() {
      const fields = currentFields();
      preview.replaceChildren(...previewBits(fields).map((text) => el('span', {}, text)));
      const bad = parseHM(fields.start) == null || parseHM(fields.end) == null
        || fields.start === fields.end;
      preview.classList.toggle('is-bad', bad);
      save.textContent = editing ? 'Save changes'
        : scope === 'week' ? 'Add weekly block' : 'Add to this day';
      lede.textContent = scope === 'week'
        ? 'A local-time block that repeats every week.'
        : 'A local-time block for this day. It does not change the weekly plan.';
    }

    function syncScope() {
      for (const btn of scopeSeg.children) {
        btn.setAttribute('aria-pressed', String(btn.dataset.scope === scope));
      }
      daysWrap.hidden = scope !== 'week';
      if (makeWeekly) makeWeekly.hidden = scope === 'week';
      if (scope === 'week' && !draft.days.length) draft.days = [weekday];
      for (let i = 0; i < daysPicker.children.length; i += 1) {
        daysPicker.children[i].setAttribute('aria-pressed', String(draft.days.includes(i)));
      }
      update();
    }

    const alertsBox = el('div', { class: 'sheet-rows plan-alerts' });
    function renderAlerts() {
      if (!Store.state.settings.scheduleAlarms) {
        alertsBox.replaceChildren(setrow('Alerts are off',
          'Start and end alerts for your plan.',
          el('button', {
            class: 'plan-link', type: 'button', 'aria-label': 'Turn plan alerts on',
            onclick: () => {
              Store.set((st) => { st.settings.scheduleAlarms = true; });
              ensureNotifyPermission();
              renderAlerts();
            },
          }, 'Turn on')));
        return;
      }
      const rows = [
        setrow('Start alert', 'Full-screen on Android.',
          toggle(() => draft.alarm !== false, () => { draft.alarm = draft.alarm === false; }, 'Start alert')),
      ];
      if (Store.state.settings.endAlerts !== false) {
        rows.push(setrow('End alert', 'Quiet.',
          toggle(() => draft.endAlert !== false, () => { draft.endAlert = draft.endAlert === false; }, 'End alert')));
      } else {
        rows.push(setrow('End alerts are off', 'Turn them on in Plan settings.',
          el('button', {
            class: 'plan-link', type: 'button',
            onclick: () => { close(); Router.go('/settings?section=plan'); },
          }, 'Fix')));
      }
      rows.push(setrow('Remind', 'A quieter warning before the block.',
        stepper(() => draft.remind, (v) => { draft.remind = v; },
          { lo: 0, hi: 30, step: 5, fmt: (v) => (v === 0 ? 'Off' : `${v} min`) })));
      alertsBox.replaceChildren(...rows);
    }
    renderAlerts();

    const deleteBtn = editing ? (() => {
      const label = el('span', {}, 'Delete block');
      const btn = el('button', {
        class: 'plan-delete', type: 'button',
        onclick: () => {
          if (btn.dataset.armed !== '1') {
            btn.dataset.armed = '1';
            label.textContent = 'Tap again to delete';
            setTimeout(() => {
              if (!btn.isConnected) return;
              btn.dataset.armed = '';
              label.textContent = 'Delete block';
            }, 4000);
            return;
          }
          const rows = [...(hostEl?.querySelectorAll('[data-plan-row]') || [])];
          const at = rows.findIndex((n) => n.dataset.planRow === schedule.id);
          const next = rows[at + 1]?.dataset.planRow || rows[at - 1]?.dataset.planRow || '+';
          if (schedule.date && schedule.replaces) Store.unskipBlock(schedule.replaces, schedule.date);
          Store.deleteSchedule(schedule.id);
          close();
          hint('Block deleted.');
          pendingFocus = next;
        },
      }, svg('trash', 15), label);
      return btn;
    })() : null;

    save.addEventListener('click', () => {
      const fields = currentFields();
      const start = parseHM(fields.start);
      const end = parseHM(fields.end);
      if (start == null || end == null || start === end) {
        hint('That block needs a real start and end.');
        return;
      }
      if (scope === 'week' && !fields.days.length) {
        hint('Pick at least one day.');
        return;
      }

      let id;
      let replacesSource = false;
      if (editing && scope === 'week' && dayBlock) {
        /* Make weekly: this block becomes the template row for its weekday. */
        id = Store.saveSchedule({ ...schedule, ...fields, id: schedule.id, date: null, replaces: null });
        if (schedule.replaces) {
          const source = Store.schedule(schedule.replaces);
          if (source && fields.days.includes(weekday)) {
            const days = source.days.filter((d) => d !== weekday);
            if (days.length) Store.saveSchedule({ ...source, days, date: null });
            else Store.deleteSchedule(source.id);
          } else {
            Store.unskipBlock(schedule.replaces, subject);
          }
        }
        hint('Now repeats weekly.');
      } else if (editing && scope === 'week') {
        id = Store.saveSchedule({ ...schedule, ...fields, id: schedule.id, date: null });
        hint('Weekly block updated.');
      } else if (editing && dayBlock) {
        id = Store.saveSchedule({ ...schedule, ...fields, id: schedule.id, date: subject, days: [weekday] });
        hint('Block updated.');
      } else if (editing) {
        /* A weekly block edited for one day: a day block stands in for it, so
           the template stays untouched. Editing again updates that stand-in. */
        const standIn = Store.schedules()
          .find((x) => x.date === subject && x.replaces === schedule.id);
        id = Store.saveSchedule({ ...fields, id: standIn?.id, date: subject, days: [weekday], replaces: schedule.id });
        replacesSource = Boolean(id) && !standIn;
        hint('Block updated for this day.');
      } else if (scope === 'week') {
        id = Store.saveSchedule({ ...fields, date: null });
        hint('Weekly block added.');
      } else {
        id = Store.saveSchedule({ ...fields, date: subject });
        hint('Block added.');
      }

      if (!id) {
        hint('That block needs a start, an end and at least one day.');
        return;
      }
      if (replacesSource) Store.skipBlock(schedule.id, subject);
      close();
      pendingFocus = id;
    });

    if (!scopeLocked) scopeSeg.hidden = false;
    if (makeWeekly) makeWeekly.hidden = scope === 'week';
    daysWrap.hidden = scope !== 'week';
    update();
    paintLockHelp();

    /* A skipped occurrence and a day block that stands in for a weekly one
       are both states of this date, so they are stated plainly here. */
    const standIn = fromWeekly
      ? Store.schedules().find((x) => x.date === subject && x.replaces === schedule.id)
      : null;
    const skippedHere = editing && !standIn && Store.isBlockSkipped(schedule.id, subject);
    const dayStateRow = standIn
      ? setrow('Replaced this day', `${standIn.name} stands in on ${dayTitle(subject)}.`,
        el('button', {
          class: 'plan-link', type: 'button',
          onclick: () => { close(); openEditor(standIn); },
        }, 'Open'))
      : skippedHere
        ? setrow('Skipped', `No alerts or blocking on ${dayTitle(subject)}.`,
          el('button', {
            class: 'plan-link', type: 'button',
            onclick: () => {
              Store.unskipBlock(schedule.id, subject);
              close();
              hint('Block restored.');
            },
          }, 'Restore'))
        : null;

    return [
      lede,
      el('label', { class: 'field' }, el('span', {}, 'Name'), nameInp),
      el('div', { class: 'timepair' },
        el('label', { class: 'field' }, el('span', {}, 'Starts'), startInp),
        el('label', { class: 'field' }, el('span', {}, 'Ends'), endInp)),
      scopeLocked ? null : scopeWrap,
      makeWeekly,
      daysWrap,
      el('div', { class: 'field' }, el('span', {}, 'Kind'), kindChips),
      alertsBox,
      dayStateRow,
      lockBlock,
      preview,
      el('div', { class: 'plan-sheet-foot' }, save, deleteBtn),
    ];
  });
}
