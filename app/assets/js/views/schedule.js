/* Lockin — Plan: a day you can paint.
   Pick a block from the brush row, then drag across a 24-hour grid of
   15-minute slots. A drag paints one range atomically; blocks can be moved
   and resized. Tapping a block opens the full editor for alerts, kind and
   lock. Weekly blocks are the template: a day edit becomes a one-date
   stand-in and the template stays untouched. Alerts, blocking and the
   bedtime nudge read the same store; `alarm-engine.js` owns ringing while
   the app is alive. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import { isTrial } from '../trial.js';
import {
  el, todayKey, addDays, fmtMin, dateKey, parseKey,
  spanMin, daysLabel, dayBlocks, plannedMinutes, kindMinutes, clamp,
  parseHM, toHM, DAYS, LOCKS,
  startOfWeek, weekDates, copyDayBlocks, repeatDayBlocks, repeatDayEveryDay, scopedScheduleFields,
  findScheduleOverlap,
  SLOT_MIN, COL_SLOTS, DAY_MIN,
  paintDraft, moveDraft, resizeDraft,
  blockSpan, crossesMidnight, todayPart, carryPart, minToHM,
  planDayCommit,
} from '../util.js';
import { svg } from '../icons.js';
import { taskList, openTaskComposer } from '../tasks.js';
import { openSheet, hint, isSheetOpen } from '../ui.js';
import { toggle, stepper, setrow, timeField, padHour } from '../controls.js';
import { ensureNotifyPermission } from '../nudge.js';
import { isNative, nativeStatus, onSpeech, speechStart, speechStop, speechCancel } from '../native.js';
import { AI_PROVIDERS, aiConfigProblem, loadAiConfig, saveAiConfig, requestPlan, listModels, preferModel } from '../ai.js';
import { buildPlanPrompt, fitBlocksToGaps, blocksToDrafts, blocksForPrompt } from '../../../shared/core/plan-ai.js';
import { openSavePdf, openImportPdf, openImportPlan } from './plan-pdf.js';
import { planFromParams } from '../../../shared/core/plan-link.js';
import {
  paletteBrushes, activityBrush, activityKey, validateActivityName,
} from '../../../shared/core/palette.js';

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

/* The paint grid. `drafts` are the editable blocks of the selected day in
   minutes; read-only pieces belong to a block that crosses midnight. */
const HOUR_H = 44;
const SLOT_H = HOUR_H / 4;
const COL_MIN = DAY_MIN / 2;
let trackEls = [];
let currentDrafts = [];
let currentReadOnly = [];
let currentNow = new Date();
let currentPaused = false;
let brush = null;
let erase = false;
let brushLock = false;
let brushLockReady = false;
let drag = null;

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

function header() {
  return el('header', { class: 'app-head' },
    el('div', { class: 'grow' }, el('h1', {}, 'Plan')),
    el('div', { class: 'plan-head-actions' },
      el('button', {
        class: 'plan-ai-btn', type: 'button', 'aria-label': 'Plan with AI',
        onclick: openPlanAi,
      },
        el('span', { class: 'plan-ai-btn-icon', 'aria-hidden': 'true', innerHTML: svg('spark', 15) }),
        el('span', {}, 'Plan with AI')),
      el('button', {
        class: 'iconbtn', type: 'button', 'aria-label': 'Add a block', title: 'Add a block',
        dataset: { planAdd: '' },
        innerHTML: svg('plus', 18),
        onclick: () => openEditor(),
      })),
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
  if (!paused && occs.length && !s.scheduleAlarms) warnings.push(alertsCallout());
  if (isNative && s.scheduleAlarms && nativeInfo && nativeInfo.exact === false) {
    warnings.push(el('button', {
      class: 'plan-note plan-note-link', type: 'button',
      onclick: () => Router.go('/settings?section=plan'),
    }, 'Alerts may be late · Fix'));
  }

  const isToday = selected === todayKey();
  return el('div', { class: 'plan-dayhead' },
    el('div', { class: 'plan-dayhead-top' },
      el('div', { class: 'plan-dayhead-title' },
        el('h2', {}, dayTitle(selected)),
        !isToday ? el('button', {
          class: 'plan-today-chip', type: 'button', 'aria-label': 'Jump to today',
          onclick: () => selectDay(todayKey()),
        }, 'Today') : null),
      el('span', { class: 'plan-sum' }, sum),
      !paused && s.scheduleAlarms ? alertsChip() : null),
    warnings,
    minimumsLine(occs));
}

/** Turning plan alerts on from anywhere: the day header, the editor. */
function enablePlanAlerts() {
  Store.set((st) => { st.settings.scheduleAlarms = true; });
  ensureNotifyPermission();
  hint('Alerts on. Blocks will ring before they start and when they end.');
}

function alertsCallout() {
  return el('div', { class: 'plan-alertcall' },
    el('span', { class: 'plan-alertcall-icon', 'aria-hidden': 'true', innerHTML: svg('bell', 16) }),
    el('div', { class: 'plan-alertcall-text' },
      el('strong', {}, 'Alerts are off'),
      el('span', {}, "Your blocks won't ring.")),
    el('button', {
      class: 'plan-alertcall-btn', type: 'button', 'aria-label': 'Turn plan alerts on',
      onclick: enablePlanAlerts,
    }, 'Turn on'));
}

function alertsChip() {
  return el('button', {
    class: 'plan-alertchip', type: 'button',
    'aria-label': 'Plan alerts are on. Open alert setup.',
    onclick: openPlanSetup,
  }, el('span', { class: 'plan-alertdot', 'aria-hidden': 'true' }), 'Alerts on');
}

/* ---------- the paint grid ---------- */

/* Brushes are the activities already on the plan, the saved palette, and the
   five starters. The core dedupes by name + kind, so alert settings never
   split a chip. */
function brushesFor(drafts) {
  return paletteBrushes({
    schedules: Store.schedules(),
    drafts,
    activities: Store.state.activities,
    remind: Store.state.settings.remindDefault,
    active: brush,
  });
}

function syncBrushes() {
  if (!hostEl) return;
  for (const node of hostEl.querySelectorAll('[data-brush-id]')) {
    node.setAttribute('aria-pressed', String(!erase && Boolean(brush) && node.dataset.brushId === brush.id));
  }
  const eraser = hostEl.querySelector('.plan-erase');
  if (eraser) eraser.setAttribute('aria-pressed', String(erase));
}

function kindLabel(kind) {
  return (KIND_META.find(([id]) => id === kind) || KIND_META[3])[1];
}

/* One small sheet does both jobs: name a new activity to paint with, and
   prune the ones you no longer use. Removing never touches painted blocks. */
function openActivitySheet() {
  const remind = Math.max(0, Number(Store.state.settings.remindDefault) || 0);
  let kind = 'other';

  openSheet('New activity', (close) => {
    const nameInp = el('input', {
      class: 'inp', maxlength: 24, placeholder: 'Gym', autocomplete: 'off',
      spellcheck: 'false', 'aria-label': 'Activity name',
    });
    const kindChips = el('div', { class: 'chips plan-kinds', role: 'group', 'aria-label': 'Kind' },
      KIND_META.map(([id, label, icon]) => el('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(kind === id),
        dataset: { kind: id },
        onclick: (ev) => {
          kind = id;
          for (const chip of kindChips.children) {
            chip.setAttribute('aria-pressed', String(chip.dataset.kind === id));
          }
          ev.currentTarget.blur();
        },
      }, el('span', { class: 'plan-chip-icon', innerHTML: svg(icon, 15) }), label)));

    const list = el('div', { class: 'plan-acts-list' });
    const divider = el('div', { class: 'plan-acts-divider' });
    const section = el('div', { class: 'plan-acts-sec' },
      divider,
      el('div', { class: 'plan-sec-head' }, el('h2', { class: 'plan-kicker' }, 'Your activities')),
      list);
    const paintList = () => {
      const saved = Store.activitiesList();
      section.hidden = !saved.length;
      list.replaceChildren(...saved.map((entry) => el('div', { class: 'plan-acts-row' },
        el('span', { class: 'plan-acts-name' }, entry.name),
        el('span', { class: 'sp' }),
        el('span', { class: 'plan-acts-kind' }, kindLabel(entry.kind)),
        el('button', {
          class: 'plan-textbtn plan-acts-remove', type: 'button',
          'aria-label': `Remove ${entry.name}`,
          onclick: () => {
            const snapshot = JSON.parse(JSON.stringify(Store.state.activities));
            if (!Store.removeActivity(entry.id)) return;
            if (brush && activityKey(brush) === activityKey(entry)) brush = null;
            paintList();
            paint();
            hint('Activity removed.', {
              action: {
                label: 'Undo',
                run: () => {
                  Store.set((st) => { st.activities = snapshot; });
                  brush = null;
                  paintList();
                  paint();
                  hint('Activity restored.');
                },
              },
            });
          },
        }, 'Remove'))));
    };

    const add = el('button', {
      class: 'btn btn-primary btn-block plan-save', type: 'button',
    }, 'Add activity');
    add.addEventListener('click', () => {
      const check = validateActivityName(nameInp.value, Store.state.activities);
      if (!check.ok) {
        hint(check.error);
        nameInp.focus();
        return;
      }
      const id = Store.addActivity({ name: check.name, kind });
      if (!id) {
        hint('You already have that activity.');
        nameInp.focus();
        return;
      }
      brush = activityBrush(Store.activity(id), remind);
      erase = false;
      close();
      paint();
      hint('Activity added. Paint it on the grid.');
    });

    paintList();
    return [
      el('p', { class: 'sheet-lede' }, 'Name it once, then paint it like any other block.'),
      el('label', { class: 'field plan-activity-name' },
        el('span', {}, 'Name'), nameInp),
      el('div', { class: 'field plan-scope' }, el('span', {}, 'Kind'), kindChips),
      el('p', { class: 'plan-helper' }, 'Kind sets the colour and how the block counts.'),
      el('div', { class: 'plan-sheet-foot' }, add),
      section,
    ];
  });
}

function brushRow(drafts) {
  const chips = brushesFor(drafts);
  if (!brush) brush = chips[0] || null;
  return el('div', { class: 'plan-tools' },
    el('div', { class: 'plan-brushes', role: 'group', 'aria-label': 'Brushes' },
      chips.map((b) => el('button', {
        class: 'plan-brush', type: 'button',
        dataset: { brushId: b.id, kind: b.kind },
        'aria-pressed': String(!erase && brush?.id === b.id),
        'aria-label': `Paint ${b.name}`,
        onclick: () => {
          brush = b;
          erase = false;
          syncBrushes();
        },
      }, el('span', { class: 'plan-brush-dot', 'aria-hidden': 'true' }), b.name)),
      el('button', {
        class: 'plan-brush plan-erase', type: 'button',
        'aria-pressed': String(erase),
        'aria-label': 'Erase',
        onclick: () => {
          erase = !erase;
          syncBrushes();
        },
      }, el('span', { class: 'plan-brush-dot', 'aria-hidden': 'true' }), 'Erase')),
    el('button', {
      class: 'plan-brush plan-addbrush', type: 'button',
      'aria-label': 'New activity', onclick: openActivitySheet,
    }, el('span', { class: 'plan-addbrush-icon', innerHTML: svg('plus', 18) })));
}

function gridHint(drafts) {
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches === true;
  if (coarse) {
    return brushLock
      ? 'Drag to paint · tap a block to edit'
      : (drafts.length ? 'Tap a slot to add · tap a block to edit' : 'Tap a slot to add a block');
  }
  return drafts.length
    ? 'Drag to paint · drag a block to move · tap to edit'
    : 'Pick a brush, then drag across the day';
}

function gridTop(drafts) {
  return el('div', { class: 'plan-grid-top' },
    el('p', { class: 'plan-grid-hint' }, gridHint(drafts)),
    el('button', {
      class: 'plan-brushmode', type: 'button',
      'aria-pressed': String(brushLock),
      'aria-label': brushLock
        ? 'Brush on. Turn off to scroll the page with a finger.'
        : 'Brush off. Turn on to paint with a finger.',
      onclick: (ev) => {
        brushLock = !brushLock;
        const btn = ev.currentTarget;
        btn.setAttribute('aria-pressed', String(brushLock));
        btn.setAttribute('aria-label', brushLock
          ? 'Brush on. Turn off to scroll the page with a finger.'
          : 'Brush off. Turn on to paint with a finger.');
        btn.textContent = brushLock ? 'Brush on' : 'Brush off';
        hostEl?.querySelector('.plan-grid')?.classList.toggle('is-brush', brushLock);
        const hintEl = hostEl?.querySelector('.plan-grid-hint');
        if (hintEl) hintEl.textContent = gridHint(currentDrafts);
      },
    }, brushLock ? 'Brush on' : 'Brush off'));
}

/* ---------- the day's drafts ---------- */

function dayModel(key) {
  const drafts = [];
  const readOnly = [];

  for (const occ of plannedFor(key)) {
    const s = occ.schedule;
    if (!s || s.enabled === false) continue;
    if (crossesMidnight(s)) {
      const part = todayPart(s);
      if (part && part.end > part.start) {
        readOnly.push({ start: part.start, end: part.end, schedule: s, from: 'today' });
      }
      continue;
    }
    const part = blockSpan(s);
    if (!part || part.end <= part.start) continue;
    drafts.push({
      key: s.id,
      origin: s.date ? 'dated' : 'weekly',
      scheduleId: s.id,
      name: s.name,
      kind: s.kind || 'other',
      start: part.start,
      end: part.end,
      alarm: s.alarm !== false,
      endAlert: s.endAlert !== false,
      remind: Math.max(0, Number(s.remind) || 0),
      lock: s.lock || 'off',
      replaces: s.replaces || null,
    });
  }

  /* A block from yesterday still running is part of this morning. */
  for (const occ of plannedFor(addDays(key, -1))) {
    const s = occ.schedule;
    if (!s || !crossesMidnight(s)) continue;
    const part = carryPart(s);
    if (part && part.end > part.start) {
      readOnly.push({ start: part.start, end: part.end, schedule: s, from: 'yesterday' });
    }
  }

  drafts.sort((a, b) => a.start - b.start || a.end - b.end);
  readOnly.sort((a, b) => a.start - b.start);
  return { drafts, readOnly };
}

/* ---------- blocks ---------- */

function openSegment(seg, readOnly) {
  const s = seg.schedule || Store.schedule(seg.scheduleId);
  if (!s) return;
  if (readOnly && !s.date) openEditor(s, { scope: 'week' });
  else openEditor(s);
}

function blockSeg(seg, start, end, opts = {}) {
  const top = ((start % COL_MIN) / SLOT_MIN) * SLOT_H;
  const height = ((end - start) / SLOT_MIN) * SLOT_H;
  const tiny = height < SLOT_H * 2;
  const label = `${seg.name}, ${minToHM(start)} to ${minToHM(end)}${seg.from === 'yesterday' ? ', from yesterday' : ''}`;
  const node = el('div', {
    class: `plan-gblock${opts.readOnly ? ' is-ro' : ''}${opts.live ? ' is-live' : ''}${opts.past ? ' is-past' : ''}${tiny ? ' is-tiny' : ''}`,
    style: `top:${top}px;height:${height}px`,
    dataset: {
      planRow: seg.scheduleId || '',
      kind: seg.kind || 'other',
      ...(opts.readOnly ? { ro: '1' } : { blockKey: seg.key }),
    },
    role: 'listitem',
    tabindex: '0',
    'aria-label': opts.readOnly
      ? `${label}. Press Enter to edit.`
      : `Edit ${label}.`,
  });

  if (!tiny) node.append(el('span', { class: 'plan-gname' }, seg.name));
  if (height >= HOUR_H) node.append(el('span', { class: 'plan-gtime' }, `${minToHM(start)}–${minToHM(end)}`));

  if (!opts.readOnly) {
    if (opts.first) node.append(el('span', { class: 'plan-gedge', dataset: { handle: 'start' }, 'aria-hidden': 'true' }));
    if (opts.last) node.append(el('span', { class: 'plan-gedge', dataset: { handle: 'end' }, 'aria-hidden': 'true' }));
  }

  node.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    openSegment(seg, opts.readOnly);
  });

  trackEls[Math.floor(start / COL_MIN)]?.append(node);
}

function renderBlocks(drafts, readOnly, now, paused) {
  for (const track of trackEls) {
    track?.querySelectorAll('.plan-gblock, .plan-gnow').forEach((n) => n.remove());
  }

  const today = selected === todayKey();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  /* Night segments are the quiet underlayer: an editable block on top of one
     is an overlap the plan already allows. */
  for (const r of readOnly) {
    const past = selected < todayKey() || (today && nowMin >= r.end);
    const live = today && !paused && nowMin >= r.start && nowMin < r.end;
    for (let col = 0; col < 2; col += 1) {
      const start = Math.max(r.start, col * COL_MIN);
      const end = Math.min(r.end, (col + 1) * COL_MIN);
      if (end <= start) continue;
      blockSeg({
        name: r.schedule.name,
        kind: r.schedule.kind || 'other',
        scheduleId: r.schedule.id,
        schedule: r.schedule,
        from: r.from,
      }, start, end, { readOnly: true, live, past });
    }
  }

  for (const d of drafts) {
    const past = selected < todayKey() || (today && nowMin >= d.end);
    const live = today && !paused && nowMin >= d.start && nowMin < d.end;
    for (let col = 0; col < 2; col += 1) {
      const start = Math.max(d.start, col * COL_MIN);
      const end = Math.min(d.end, (col + 1) * COL_MIN);
      if (end <= start) continue;
      blockSeg(d, start, end, {
        first: start === d.start,
        last: end === d.end,
        live,
        past,
      });
    }
  }

  if (today && !paused) {
    const col = nowMin < COL_MIN ? 0 : 1;
    const top = ((nowMin % COL_MIN) / SLOT_MIN) * SLOT_H;
    trackEls[col]?.append(el('div', {
      class: 'plan-gnow', style: `top:${top}px`, 'aria-hidden': 'true',
    }, el('i')));
  }
}

function gridCard(now, model) {
  currentDrafts = model.drafts;
  currentReadOnly = model.readOnly;
  currentNow = now;
  currentPaused = !Store.planOn();
  trackEls = [];

  const cols = [0, 1].map((c) => {
    const track = el('div', {
      class: 'plan-gtrack',
      dataset: { col: String(c) },
      role: 'list',
      'aria-label': `${c === 0 ? 'Morning' : 'Evening'}, ${c === 0 ? 'midnight to noon' : 'noon to midnight'}`,
    });
    trackEls[c] = track;
    track.addEventListener('pointerdown', onGridPointerDown);
    const hours = el('div', { class: 'plan-ghours', 'aria-hidden': 'true' },
      Array.from({ length: 12 }, (_, i) => el('span', { class: 'plan-ghour' },
        String(c * 12 + i).padStart(2, '0'))));
    return el('div', { class: 'plan-gcol' },
      el('div', { class: 'plan-gcolhead', 'aria-hidden': 'true' }, c === 0 ? 'AM' : 'PM'),
      el('div', { class: 'plan-gbody' }, hours, track));
  });

  const card = el('div', { class: 'plan-gridcard' },
    gridTop(model.drafts),
    brushRow(model.drafts),
    el('div', { class: `plan-grid${brushLock ? ' is-brush' : ''}` }, cols));
  renderBlocks(currentDrafts, currentReadOnly, now, currentPaused);
  return card;
}

/* ---------- gestures ---------- */

function renderBlocksOnly() {
  renderBlocks(currentDrafts, currentReadOnly, currentNow, currentPaused);
}

function slotInTrack(col, y) {
  const rect = trackEls[col]?.getBoundingClientRect();
  if (!rect || !rect.height) return -1;
  const row = clamp(Math.floor((y - rect.top) / (rect.height / COL_SLOTS)), 0, COL_SLOTS - 1);
  return col * COL_SLOTS + row;
}

function paintTo(base, from, to) {
  const next = paintDraft(base, erase ? null : brush, from, to, 'paint');
  if (JSON.stringify(next) === JSON.stringify(currentDrafts)) return false;
  currentDrafts = next;
  renderBlocksOnly();
  return true;
}

function autoScrollOnEdge(y) {
  if (!hostEl) return;
  const rect = hostEl.getBoundingClientRect();
  if (y < rect.top + 64) hostEl.scrollBy(0, -16);
  else if (y > rect.bottom - 64) hostEl.scrollBy(0, 16);
}

function bindGridDrag(e) {
  if (!drag?.deferred) {
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch (_) { /* fine */ }
  }
  window.addEventListener('pointermove', onGridPointerMove);
  window.addEventListener('pointerup', onGridPointerUp);
  window.addEventListener('pointercancel', onGridPointerCancel);
}

function unbindGridDrag() {
  window.removeEventListener('pointermove', onGridPointerMove);
  window.removeEventListener('pointerup', onGridPointerUp);
  window.removeEventListener('pointercancel', onGridPointerCancel);
}

function onGridPointerDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (drag) return;

  const col = Number(e.currentTarget.dataset.col);
  const slot = slotInTrack(col, e.clientY);
  if (slot < 0) return;

  const blockEl = e.target.closest('.plan-gblock');
  const handle = e.target.closest('[data-handle]');
  const base = currentDrafts.slice();

  if (blockEl?.dataset.ro === '1') {
    /* A night segment from a block that crosses midnight: tap it to edit,
       drag over it to paint on top of it. */
    drag = {
      mode: 'ro', blockId: blockEl.dataset.planRow, base,
      anchorSlot: slot, col, x: e.clientX, y: e.clientY,
      pointerId: e.pointerId, moved: false,
    };
    bindGridDrag(e);
    return;
  }

  if (blockEl && handle) {
    const key = blockEl.dataset.blockKey;
    if (!currentDrafts.some((d) => d.key === key)) return;
    e.preventDefault();
    drag = {
      mode: 'resize', edge: handle.dataset.handle, blockKey: key, base,
      col, x: e.clientX, y: e.clientY, pointerId: e.pointerId, last: null,
    };
    bindGridDrag(e);
    return;
  }

  if (blockEl) {
    e.preventDefault();
    /* A tap edits the block. A drag moves it, unless a brush (or the
       eraser) is held deliberately over it: then the drag paints. */
    drag = {
      mode: 'maybe', blockKey: blockEl.dataset.blockKey, base,
      anchorSlot: slot, col, x: e.clientX, y: e.clientY,
      pointerId: e.pointerId, moved: false,
      paintOnDrag: erase || Boolean(brush && brushLock),
    };
    bindGridDrag(e);
    return;
  }

  if (!brush && !erase) return;
  const deferred = e.pointerType === 'touch' && !brushLock;
  drag = {
    mode: 'paint', anchorSlot: slot, currentSlot: slot, base,
    col, x: e.clientX, y: e.clientY, pointerId: e.pointerId,
    moved: false, deferred,
  };
  if (!deferred) {
    e.preventDefault();
    paintTo(base, slot, slot);
    drag.moved = true;
  }
  bindGridDrag(e);
}

function onGridPointerMove(e) {
  if (!drag || drag.pointerId !== e.pointerId) return;
  const travel = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);

  if (drag.mode === 'ro') {
    if (travel > 6 && (brush || erase)) {
      const slot = slotInTrack(drag.col, e.clientY);
      if (slot < 0) return;
      drag.mode = 'paint';
      drag.currentSlot = slot;
      drag.x = e.clientX;
      drag.y = e.clientY;
      e.preventDefault();
      paintTo(drag.base, drag.anchorSlot, slot);
      return;
    }
    if (travel > 8) drag.moved = true;
    return;
  }

  if (drag.deferred) {
    if (travel > 10) {
      drag = null;
      unbindGridDrag();
    }
    return;
  }

  if (drag.mode === 'maybe') {
    if (travel < 6) return;
    const b = drag.base.find((d) => d.key === drag.blockKey);
    if (!b) return;
    drag.moved = true;
    const slot = slotInTrack(drag.col, e.clientY);
    if (slot < 0) return;
    if (drag.paintOnDrag) {
      drag.mode = 'paint';
      drag.currentSlot = slot;
      paintTo(drag.base, drag.anchorSlot, slot);
      return;
    }
    drag.mode = 'move';
    drag.grab = drag.anchorSlot * SLOT_MIN - b.start;
    drag.last = b.start;
  }

  if (drag.mode === 'paint') {
    if (e.pointerType === 'touch' && brushLock) autoScrollOnEdge(e.clientY);
    const slot = slotInTrack(drag.col, e.clientY);
    if (slot < 0) return;
    if (slot === drag.currentSlot) return;
    drag.currentSlot = slot;
    paintTo(drag.base, drag.anchorSlot, slot);
    return;
  }

  const slot = slotInTrack(drag.col, e.clientY);
  if (slot < 0) return;

  if (drag.mode === 'move') {
    const b = drag.base.find((d) => d.key === drag.blockKey);
    if (!b) return;
    const len = b.end - b.start;
    let start = slot * SLOT_MIN - drag.grab;
    start = clamp(start, 0, DAY_MIN - len);
    start = Math.round(start / SLOT_MIN) * SLOT_MIN;
    if (start === drag.last) return;
    drag.last = start;
    currentDrafts = moveDraft(drag.base, drag.blockKey, start);
    renderBlocksOnly();
    return;
  }

  if (drag.mode === 'resize') {
    const rect = trackEls[drag.col]?.getBoundingClientRect();
    let minute = slot * SLOT_MIN;
    if (rect && drag.edge === 'end' && e.clientY >= rect.bottom - 2) {
      minute = (drag.col + 1) * COL_MIN;
    }
    if (rect && drag.edge === 'start' && e.clientY <= rect.top + 2) {
      minute = drag.col * COL_MIN;
    }
    if (minute === drag.last) return;
    drag.last = minute;
    currentDrafts = resizeDraft(drag.base, drag.blockKey, drag.edge, minute);
    renderBlocksOnly();
  }
}

function changedFrom(base) {
  return JSON.stringify(base) !== JSON.stringify(currentDrafts);
}

function commitDrafts(before) {
  const plan = planDayCommit(selected, currentDrafts, before);
  if (!plan.updates.length && !plan.creates.length && !plan.deletes.length && !plan.skips.length) {
    renderBlocksOnly();
    return;
  }

  const snapshot = JSON.parse(JSON.stringify({
    schedules: Store.state.schedules,
    blockSkips: Store.state.blockSkips || [],
  }));

  for (const u of plan.updates) {
    const s = Store.schedule(u.id);
    if (s) Store.saveSchedule({ ...s, start: u.start, end: u.end });
  }
  for (const draft of plan.creates) Store.saveSchedule(draft);
  for (const id of plan.deletes) Store.deleteSchedule(id);
  for (const id of plan.skips) Store.skipBlock(id, selected);

  hint('Day updated.', {
    action: {
      label: 'Undo',
      run: () => {
        Store.set((st) => {
          st.schedules = snapshot.schedules;
          st.blockSkips = snapshot.blockSkips;
        });
        hint('Plan undone.');
      },
    },
  });
}

function onGridPointerUp(e) {
  if (!drag || drag.pointerId !== e.pointerId) return;
  const d = drag;
  drag = null;
  unbindGridDrag();

  if (d.mode === 'ro') {
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 8) {
      const s = Store.schedule(d.blockId);
      if (s) openEditor(s, s.date ? {} : { scope: 'week' });
    }
    return;
  }

  if (d.mode === 'maybe') {
    if (!d.moved) {
      const s = Store.schedule(d.base.find((x) => x.key === d.blockKey)?.scheduleId);
      if (s) openEditor(s);
      return;
    }
  }

  if (d.deferred) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) {
      renderBlocksOnly();
      return;
    }
    /* A tap on an empty slot is the quickest way to add a block by hand:
       open the editor with that time filled in for an hour. */
    const startMin = clamp(d.anchorSlot * SLOT_MIN, 0, DAY_MIN - SLOT_MIN);
    const endMin = Math.min(DAY_MIN, startMin + 60);
    openEditor(null, { start: minToHM(startMin), end: minToHM(endMin) });
    return;
  }

  if (!changedFrom(d.base)) {
    renderBlocksOnly();
    return;
  }
  commitDrafts(d.base);
}

function onGridPointerCancel() {
  if (!drag) return;
  const d = drag;
  drag = null;
  unbindGridDrag();
  currentDrafts = d.base;
  renderBlocksOnly();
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
        onAdd: () => openTaskComposer({ day: selected, onChange: repaint }),
      })));
}

function resetDay() {
  const dated = Store.schedules().filter((s) => s.date === selected);
  const skips = (Store.state.blockSkips || []).filter((r) => r.day === selected);
  if (!dated.length && !skips.length) return;

  const snapshot = JSON.parse(JSON.stringify({
    schedules: Store.state.schedules,
    blockSkips: Store.state.blockSkips || [],
  }));

  for (const s of dated) Store.deleteSchedule(s.id);
  for (const r of skips) Store.unskipBlock(r.scheduleId, selected);

  hint('Day reset to the weekly plan.', { action: undoPlan(snapshot, 'Reset undone.') });
}

/** The whole plan — templates, dated blocks and skips — for one-tap Undo. */
function planSnapshot() {
  return JSON.parse(JSON.stringify({
    schedules: Store.state.schedules,
    blockSkips: Store.state.blockSkips || [],
  }));
}

function undoPlan(snapshot, message) {
  return {
    label: 'Undo',
    run: () => {
      Store.set((st) => {
        st.schedules = snapshot.schedules;
        st.blockSkips = snapshot.blockSkips;
      });
      hint(message);
    },
  };
}

function footerActions() {
  const weekly = Store.schedules().filter((s) => !s.date).length;
  const hasDay = plannedFor(selected).length > 0;
  const canReset = Store.schedules().some((s) => s.date === selected)
    || (Store.state.blockSkips || []).some((r) => r.day === selected);

  return el('div', { class: 'plan-actions' },
    hasDay ? el('button', {
      class: 'plan-act', type: 'button', onclick: openCopy,
    }, 'Copy this day') : el('button', {
      class: 'plan-act', type: 'button', onclick: openCopyFrom,
    }, 'Copy a day'),
    canReset ? el('button', {
      class: 'plan-act', type: 'button', onclick: resetDay,
    }, 'Reset this day') : null,
    el('button', {
      class: 'plan-act', type: 'button', onclick: openWeekly,
    }, `Weekly plan${weekly ? ` · ${weekly}` : ''}`,
      el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 15) })),
    el('button', {
      class: 'plan-act', type: 'button', onclick: () => openSavePdf(selected),
    }, 'Save & share',
      el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('download', 15) })),
    el('button', {
      class: 'plan-act', type: 'button', onclick: () => openImportPdf(selected),
    }, 'Import a PDF',
      el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('upload', 15) })));
}

function masterRow() {
  if (!Store.schedules().length) return null;
  return el('div', { class: 'plan-master' },
    el('span', {}, 'Plan on'),
    toggle(() => Store.planOn(), () => {
      Store.set((st) => { st.settings.planOn = st.settings.planOn === false; });
    }, 'Plan on'));
}

function render(host) {
  const now = new Date();
  const model = dayModel(selected);
  const counted = plannedFor(selected);

  const day = el('div', { class: `plan-dayflow${animateDay ? ' is-entering' : ''}` },
    dayHeader(counted),
    counted.length ? null : emptyDayCta(),
    gridCard(now, model),
    Store.schedules().length ? tomorrowLine(now) : null);

  host.append(el('section', { class: 'view-anim plan' },
    header(),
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

/* Move the "now" line without rebuilding the page every thirty seconds. */
function updateNowLine() {
  if (!hostEl) return;
  for (const node of hostEl.querySelectorAll('.plan-gnow')) node.remove();
  const now = new Date();
  currentNow = now;
  if (selected !== todayKey() || currentPaused) return;
  const tracks = hostEl.querySelectorAll('.plan-gtrack');
  if (tracks.length < 2) return;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const col = nowMin < COL_MIN ? 0 : 1;
  const top = ((nowMin % COL_MIN) / SLOT_MIN) * SLOT_H;
  tracks[col].append(el('div', { class: 'plan-gnow', style: `top:${top}px`, 'aria-hidden': 'true' }, el('i')));
}

function tick() {
  if (!hostEl || Router.parse().path !== '/schedule') return;
  if (drag) return;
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
  /* Rebuild when the clock crosses a block edge (live state flips) or when
     the after-six tomorrow line should appear or go; otherwise a cheap
     now-line move is all the day needs. */
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const edge = selected === t && (
    currentDrafts.some((d) => d.start === nowMin || d.end === nowMin)
    || currentReadOnly.some((r) => r.start === nowMin || r.end === nowMin));
  const wantTomorrow = Store.state.settings.planNudge !== false
    && selected === t && now.getHours() >= 18 && Store.schedules().length > 0;
  const hasTomorrow = Boolean(hostEl.querySelector('.plan-tomorrow'));
  if (edge || wantTomorrow !== hasTomorrow) paint();
  else updateNowLine();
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
  if (!brushLockReady) {
    brushLock = window.matchMedia?.('(pointer: coarse)')?.matches === true;
    brushLockReady = true;
  }
  render(host);
  clearInterval(ticker);
  ticker = setInterval(tick, 30000);
  document.addEventListener('lockin:changed', onStoreChange);
  addEventListener('visibilitychange', loadNativeInfo);
  loadNativeInfo();
  maybeOfferSetup();
  const shared = planFromParams(params);
  if (shared) {
    try { history.replaceState(null, '', '#/schedule'); } catch (_) { /* the sheet still opens */ }
    setTimeout(() => {
      if (Router.parse().path === '/schedule') openImportPlan(shared.schedules);
    }, 0);
  }
  if (params.add === 'task') {
    /* The Tasks widget's "+ Add task" lands straight in the composer. */
    try { history.replaceState(null, '', '#/schedule'); } catch (_) { /* the sheet still opens */ }
    setTimeout(() => {
      if (Router.parse().path === '/schedule' && !isSheetOpen()) {
        openTaskComposer({ day: selected, onChange: repaint });
      }
    }, 0);
  }
}

function unmount() {
  clearInterval(ticker);
  ticker = 0;
  clearTimeout(offerTimer);
  offerTimer = 0;
  if (drag) {
    drag = null;
    unbindGridDrag();
  }
  hostEl = null;
  nativeInfo = null;
  trackEls = [];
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
      const snapshot = planSnapshot();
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
      hint(`${WEEK_LONG[weekday]} now repeats weekly.`, { action: undoPlan(snapshot, 'Weekly repeat undone.') });
    });

    const live = ['running', 'break', 'paused'].includes(Store.state.session?.phase);

    const everyBtn = el('button', { class: 'plan-textbtn plan-everybtn', type: 'button' }, 'Make every day the same');
    everyBtn.addEventListener('click', () => {
      const snapshot = planSnapshot();
      const plan = repeatDayEveryDay(Store.schedules(), parseKey(selected), skipsNow());
      for (const id of plan.deletes) Store.deleteSchedule(id);
      for (const c of plan.creates) Store.saveSchedule(c);
      for (const row of [...(Store.state.blockSkips || [])]) {
        if (row.day === selected) Store.unskipBlock(row.scheduleId, selected);
      }
      close();
      hint(`Every day now matches ${WEEK_LONG[weekday]}.`,
        { action: undoPlan(snapshot, 'Every day undone.') });
    });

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
      el('div', { class: 'plan-repeat plan-everyday' },
        el('h3', {}, 'Same every day'),
        el('p', {}, `Use these ${plural(occs.length, 'block')} as the plan for all seven days.`),
        el('p', {}, 'This replaces the weekly plan and its one-day changes. Separate dated blocks stay.'),
        everyBtn),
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
  const row = el('div', {
    class: `plan-wrow${schedule.enabled !== false ? '' : ' is-off'}`,
    dataset: { planId: schedule.id },
  });
  row.append(
    el('button', {
      class: 'plan-wmain', type: 'button',
      'aria-label': `Edit ${schedule.name}, ${schedule.start} to ${schedule.end}, ${daysLabel(schedule.days)}`,
      onclick: () => openEditor(Store.schedule(schedule.id) || schedule, { scope: 'week' }),
    },
      el('span', { class: 'plan-wtime' }, schedule.start),
      el('span', { class: 'plan-wbody' },
        el('span', { class: 'plan-wtitle' }, schedule.name),
        el('span', { class: 'plan-wmeta' }, meta)),
      el('span', { class: 'plan-go', 'aria-hidden': 'true', innerHTML: svg('chevR', 15) })),
    toggle(() => Store.schedule(schedule.id)?.enabled !== false, () => {
      Store.toggleSchedule(schedule.id);
      const on = Store.schedule(schedule.id)?.enabled !== false;
      /* The same weekly block is listed under each of its days. */
      for (const node of document.querySelectorAll('.plan-wrow')) {
        if (node.dataset.planId === schedule.id) node.classList.toggle('is-off', !on);
      }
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
  const spanDays = fromWeekly && schedule.days.length > 1;
  /* Make weekly reveals the scope control: until it is used, a dated block
     is a dated block and offers no scope to pick. */
  let revealed = !dayBlock;
  let scope = dayBlock ? 'day'
    : fromWeekly ? (schedule.days.length === 7 ? 'every' : 'week')
      : (opts.scope === 'week' ? 'week' : 'day');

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
          syncScope();
        },
      }, label)));
    const daysAll = el('button', { class: 'plan-days-all', type: 'button' });
    const daysWrap = el('div', { class: 'field plan-days' },
      el('div', { class: 'plan-days-head' }, el('span', {}, 'Days'), daysAll), daysPicker);

    const scopeSeg = el('div', { class: 'segmented plan-scope-seg', role: 'group', 'aria-label': 'Applies to' },
      el('button', {
        class: 'seg-btn', type: 'button', dataset: { scope: 'day' }, 'aria-pressed': String(scope === 'day'),
        onclick: () => { scope = 'day'; syncScope(); },
      }, 'This day'),
      el('button', {
        class: 'seg-btn', type: 'button', dataset: { scope: 'week' }, 'aria-pressed': String(scope === 'week'),
        onclick: () => { scope = 'week'; syncScope(); },
      }, fromWeekly && spanDays ? 'Weekly' : `Every ${WEEK_LONG[weekday]}`),
      el('button', {
        class: 'seg-btn', type: 'button', dataset: { scope: 'every' }, 'aria-pressed': String(scope === 'every'),
        onclick: () => { scope = 'every'; syncScope(); },
      }, 'Every day'));
    const scopeWrap = el('div', { class: 'field plan-scope' },
      el('span', {}, 'Applies to'), scopeSeg);

    const makeWeekly = dayBlock
      ? el('button', {
        class: 'plan-textbtn plan-makeweekly', type: 'button',
        onclick: () => { revealed = true; scope = 'week'; syncScope(); },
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
        ...scopedScheduleFields(scope, { subject, weekday, days: draft.days }),
        enabled: draft.enabled !== false,
        alarm: draft.alarm !== false,
        endAlert: draft.endAlert !== false,
        remind: draft.remind,
        kind: draft.kind,
        lock: draft.lock || 'off',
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

    function overlapDates(fields) {
      if (fields.date) return [parseKey(fields.date)];
      const days = Array.isArray(fields.days) ? fields.days : [];
      if (!days.length) return [];
      return weekDates(startOfWeek(parseKey(subject))).filter((d) => days.includes(d.getDay()));
    }

    function editorOverlap(fields) {
      const start = parseHM(fields.start);
      const end = parseHM(fields.end);
      if (start == null || end == null || start === end) return null;
      const ignore = [schedule?.id];
      if (editing && schedule) {
        for (const x of Store.schedules()) {
          if (x.replaces === schedule.id) ignore.push(x.id);
        }
      }
      const skipSource = schedule?.replaces || '';
      return findScheduleOverlap(Store.schedules(), fields, overlapDates(fields), {
        ignoreIds: ignore,
        isSkipped: (occ) => Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start))
          || (Boolean(skipSource) && occ.schedule.id === skipSource && dateKey(occ.start) === subject),
      });
    }

    function overlapText(overlap, fields) {
      const other = overlap.schedule;
      const many = !fields.date && (fields.days || []).length > 1;
      const day = many ? ` on ${WEEK_LONG[parseKey(overlap.date).getDay()]}` : '';
      return `Overlaps ${other.name} ${other.start} - ${other.end}${day}`;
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
        const overlap = editorOverlap(fields);
        if (overlap) bits.push(`${overlapText(overlap, fields)}. Pick a free time.`);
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
      const overlap = editorOverlap(fields);
      const bad = parseHM(fields.start) == null || parseHM(fields.end) == null
        || fields.start === fields.end
        || (scope === 'week' && !fields.days.length)
        || Boolean(overlap);
      preview.classList.toggle('is-bad', bad);
      save.textContent = editing ? 'Save changes'
        : scope === 'week' ? 'Add weekly block'
          : scope === 'every' ? 'Add every-day block' : 'Add to this day';
      lede.textContent = scope === 'week'
        ? 'A local-time block that repeats every week.'
        : scope === 'every'
          ? 'A local-time block that repeats every day.'
          : 'A local-time block for this day. It does not change the weekly plan.';
      daysAll.textContent = draft.days.length === 7 ? 'Clear' : 'Every day';
    }

    function syncScope() {
      for (const btn of scopeSeg.children) {
        btn.setAttribute('aria-pressed', String(btn.dataset.scope === scope));
      }
      daysWrap.hidden = scope !== 'week';
      scopeWrap.hidden = dayBlock && !revealed;
      if (makeWeekly) makeWeekly.hidden = revealed;
      if (scope === 'week' && !draft.days.length) draft.days = [weekday];
      for (let i = 0; i < daysPicker.children.length; i += 1) {
        daysPicker.children[i].setAttribute('aria-pressed', String(draft.days.includes(i)));
      }
      update();
    }

    daysAll.addEventListener('click', () => {
      draft.days = draft.days.length === 7 ? [] : [0, 1, 2, 3, 4, 5, 6];
      syncScope();
    });

    const alertsBox = el('div', { class: 'sheet-rows plan-alerts' });
    function renderAlerts() {
      if (!Store.state.settings.scheduleAlarms) {
        alertsBox.replaceChildren(setrow('Alerts are off',
          'Start and end alerts for your plan.',
          el('button', {
            class: 'plan-link', type: 'button', 'aria-label': 'Turn plan alerts on',
            onclick: () => {
              enablePlanAlerts();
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
      const overlap = editorOverlap(fields);
      if (overlap) {
        hint(`${overlapText(overlap, fields)}. Pick a free time.`);
        return;
      }

      let id;
      let replacesSource = false;
      if (editing && scope === 'every') {
        const snapshot = planSnapshot();
        id = Store.saveSchedule({ ...schedule, ...fields, id: schedule.id, date: null, replaces: null });
        if (schedule.replaces) {
          /* A seven-day version supersedes its source template and every
             stand-in made from it. */
          for (const s of [...Store.schedules()]) {
            if (s.id === schedule.replaces || s.replaces === schedule.replaces) Store.deleteSchedule(s.id);
          }
        }
        hint('Now repeats every day.', { action: undoPlan(snapshot, 'Save undone.') });
      } else if (editing && scope === 'week' && dayBlock) {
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
      } else if (scope === 'every') {
        id = Store.saveSchedule({ ...fields, date: null });
        hint('Block added for every day.');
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

    if (makeWeekly) makeWeekly.hidden = revealed;
    scopeWrap.hidden = dayBlock && !revealed;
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
      scopeWrap,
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

/* ---------- Plan with AI ---------- */

function emptyDayCta() {
  return el('div', { class: 'plan-ai-cta' },
    el('div', { class: 'plan-ai-cta-copy' },
      el('strong', {}, 'This day is open'),
      el('span', {}, 'Describe your day and let AI draft it, or add a block yourself.')),
    el('div', { class: 'plan-ai-cta-actions' },
      el('button', {
        class: 'plan-ai-cta-btn is-primary', type: 'button',
        onclick: openPlanAi,
      },
        el('span', { class: 'plan-ai-btn-icon', 'aria-hidden': 'true', innerHTML: svg('spark', 15) }),
        'Plan with AI'),
      el('button', {
        class: 'plan-ai-cta-btn', type: 'button',
        onclick: () => openEditor(),
      }, 'Add a block')));
}

const AI_SUGGESTIONS = [
  ['Study day', 'Wake at 7, breakfast, study from 9 to 12 and 4 to 6, lunch at 1, dinner at 8, wind down by 10:30.'],
  ['Classes & revision', 'Classes from 9 to 1, lunch, revision 3 to 5, gym at 6, dinner at 8, study one hour at 9.'],
  ['Rest & reset', 'Sleep in until 9, slow breakfast, a walk at 11, light reading in the afternoon, early dinner and sleep by 11.'],
];

function openPlanAi() {
  let cfg = loadAiConfig();
  let proposed = [];
  let removed = new Set();
  let mode = 'replace';
  let loading = false;
  let error = '';

  const startModel = dayModel(selected);
  const startFixed = startModel.readOnly.map((r) => ({ start: r.start, end: r.end }));
  const startBusy = [
    ...startModel.drafts.map((d) => ({ name: d.name, kind: d.kind, start: d.start, end: d.end })),
    ...startModel.readOnly.map((r) => ({
      name: r.schedule?.name || 'Block', kind: r.schedule?.kind || 'other',
      start: r.start, end: r.end,
    })),
  ];
  const hasExisting = startBusy.length > 0;

  openSheet('Plan with AI', (close) => {
    const errorEl = el('p', { class: 'plan-ai-error', role: 'alert', hidden: true });

    const showError = (message) => {
      error = String(message || '');
      errorEl.textContent = error;
      errorEl.hidden = !error;
    };

    /* --- provider setup (collapsed once configured) --- */
    const keyHintEl = el('p', { class: 'plan-helper plan-ai-keyhint' });
    const providerRow = el('button', {
      class: 'plan-ai-provider-row', type: 'button', 'aria-expanded': 'false',
    });
    const setupPanel = el('div', { class: 'plan-ai-setup', hidden: true });

    const providerChips = el('div', {
      class: 'chips plan-ai-providers', role: 'group', 'aria-label': 'AI provider',
    }, AI_PROVIDERS.map((p) => el('button', {
      class: 'chip', type: 'button', dataset: { provider: p.id },
      'aria-pressed': String(cfg.provider === p.id),
      onclick: () => {
        const switching = p.id !== cfg.provider;
        /* A key belongs to one provider: never send it to another host. */
        cfg = { ...cfg, provider: p.id, baseUrl: p.baseUrl, model: p.model, ...(switching ? { apiKey: '' } : {}) };
        saveAiConfig(cfg);
        if (switching) {
          modelSelect.hidden = true;
          modelSelect.replaceChildren();
        }
        syncSetup();
        updateDraftState();
      },
    }, p.name)));

    const keyInp = el('input', {
      class: 'inp', type: 'password', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'Paste your API key', 'aria-label': 'API key',
    });
    const modelInp = el('input', {
      class: 'inp', type: 'text', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'Model name', 'aria-label': 'Model',
    });
    const baseInp = el('input', {
      class: 'inp', type: 'url', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'https://…/chat/completions', 'aria-label': 'Endpoint address',
    });
    keyInp.value = cfg.apiKey;
    modelInp.value = cfg.model;
    baseInp.value = cfg.baseUrl;

    keyInp.addEventListener('input', () => {
      cfg = { ...cfg, apiKey: keyInp.value.trim() };
      saveAiConfig(cfg);
      updateDraftState();
    });
    modelInp.addEventListener('input', () => {
      cfg = { ...cfg, model: modelInp.value.trim() };
      saveAiConfig(cfg);
      paintProviderRow();
      updateDraftState();
    });
    baseInp.addEventListener('input', () => {
      cfg = { ...cfg, baseUrl: baseInp.value.trim() };
      saveAiConfig(cfg);
      paintProviderRow();
      updateDraftState();
    });

    const modelSelect = el('select', {
      class: 'inp plan-ai-models', hidden: true, 'aria-label': 'Available models',
    });
    const fetchBtn = el('button', {
      class: 'plan-textbtn plan-ai-fetch', type: 'button',
    }, 'Fetch models');
    modelSelect.addEventListener('change', () => {
      cfg = { ...cfg, model: modelSelect.value };
      modelInp.value = cfg.model;
      saveAiConfig(cfg);
      paintProviderRow();
      updateDraftState();
    });
    fetchBtn.addEventListener('click', async () => {
      if (fetchBtn.disabled) return;
      fetchBtn.disabled = true;
      fetchBtn.textContent = 'Fetching…';
      showError('');
      try {
        const models = await listModels(cfg);
        modelSelect.replaceChildren(...models.map((id) => el('option', { value: id }, id)));
        const current = preferModel(models, cfg.model, cfg.provider);
        modelSelect.value = current;
        modelSelect.hidden = false;
        if (current !== cfg.model) {
          cfg = { ...cfg, model: current };
          modelInp.value = current;
          saveAiConfig(cfg);
          paintProviderRow();
          updateDraftState();
        }
      } catch (err) {
        showError(String(err?.message || 'Could not fetch models.'));
      } finally {
        fetchBtn.disabled = false;
        fetchBtn.textContent = 'Fetch models';
      }
    });

    setupPanel.append(
      providerChips,
      el('label', { class: 'field' }, el('span', {}, 'API key'), keyInp),
      keyHintEl,
      el('div', { class: 'plan-ai-two' },
        el('div', { class: 'field' }, el('span', {}, 'Model'),
          el('div', { class: 'plan-ai-modelrow' }, modelInp, fetchBtn),
          modelSelect),
        el('label', { class: 'field' }, el('span', {}, 'Endpoint'), baseInp)),
      el('p', { class: 'plan-helper' }, 'BYOK: the key stays on this device (never synced) and goes only to the provider you chose.'),
    );

    function paintProviderRow() {
      const p = AI_PROVIDERS.find((x) => x.id === cfg.provider) || AI_PROVIDERS[0];
      providerRow.setAttribute('aria-expanded', String(!setupPanel.hidden));
      providerRow.replaceChildren(
        el('span', { class: 'plan-ai-provider-name' }, `${p.name}${cfg.model ? ` · ${cfg.model}` : ''}`),
        el('span', { class: 'plan-ai-provider-change' }, setupPanel.hidden ? 'Change' : 'Done'));
    }

    function syncSetup() {
      for (const btn of providerChips.querySelectorAll('[data-provider]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.provider === cfg.provider));
      }
      if (document.activeElement !== keyInp) keyInp.value = cfg.apiKey;
      if (document.activeElement !== modelInp) modelInp.value = cfg.model;
      if (document.activeElement !== baseInp) baseInp.value = cfg.baseUrl;
      const p = AI_PROVIDERS.find((x) => x.id === cfg.provider) || AI_PROVIDERS[0];
      keyHintEl.textContent = `${p.keyHint}. Stored only on this device — never synced.`;
      paintProviderRow();
    }

    providerRow.addEventListener('click', () => {
      setupPanel.hidden = !setupPanel.hidden;
      paintProviderRow();
    });

    /* --- the description --- */
    const descInp = el('textarea', {
      class: 'inp plan-ai-text', rows: '3', maxlength: '700',
      placeholder: 'Wake at 7, classes 9 to 1, gym at 6, study physics for two hours after dinner…',
      'aria-label': 'Describe your day',
    });
    descInp.addEventListener('input', () => {
      updateDraftState();
      if (error) showError('');
    });
    let micBtnAction = () => {};
    let voiceOpen = false;
    let voiceState = 'idle';
    let voicePartial = '';
    let voiceOff = null;
    let voiceTimer = 0;
    let voiceStarting = false;

    const voiceStatus = el('p', { class: 'voice-status', role: 'status', 'aria-live': 'polite' }, 'Listening');
    const voiceText = el('p', { class: 'voice-text' }, 'Say what your day looks like — classes, study, gym, dinner.');
    const voiceBars = el('div', { class: 'voice-bars', 'aria-hidden': 'true' },
      ...Array.from({ length: 7 }, () => el('i')));
    const voiceOrb = el('button', {
      class: 'voice-orb', type: 'button', 'aria-label': 'Stop listening',
    },
      el('span', { class: 'voice-orb-ring', 'aria-hidden': 'true' }),
      el('span', { class: 'voice-orb-core', 'aria-hidden': 'true', innerHTML: svg('mic', 26) }));
    const voiceStage = el('div', { class: 'voice-stage' }, voiceBars, voiceOrb);
    const voiceMainBtn = el('button', { class: 'btn btn-primary btn-block voice-main', type: 'button' }, 'Done');
    const voiceCancelBtn = el('button', { class: 'btn btn-subtle btn-block voice-cancel', type: 'button' }, 'Cancel');
    const voicePanel = el('div', {
      class: 'voice-panel', hidden: true, role: 'group', 'aria-label': 'Voice input',
    },
      el('div', { class: 'voice-head' },
        el('span', { class: 'voice-dot', 'aria-hidden': 'true' }),
        voiceStatus),
      voiceStage,
      voiceText,
      el('div', { class: 'voice-actions' }, voiceCancelBtn, voiceMainBtn));

    function clearVoiceTimer() {
      if (voiceTimer) { clearTimeout(voiceTimer); voiceTimer = 0; }
    }

    function paintVoiceListening() {
      voiceState = 'listening';
      voicePanel.classList.remove('is-starting', 'is-stopping', 'is-error');
      voicePanel.classList.add('is-listening');
      voiceStatus.textContent = 'Listening';
      if (!voicePartial) voiceText.textContent = 'Say what your day looks like — classes, study, gym, dinner.';
      voiceText.classList.remove('is-error');
      voiceMainBtn.disabled = false;
      voiceMainBtn.textContent = 'Done';
      voiceCancelBtn.disabled = false;
      voiceCancelBtn.textContent = 'Cancel';
      voiceOrb.disabled = false;
      voiceOrb.setAttribute('aria-label', 'Stop listening');
      clearVoiceTimer();
      voiceTimer = setTimeout(() => {
        if (voiceState !== 'listening') return;
        if (voicePartial) acceptVoice(voicePartial);
        else showVoiceError("I didn't catch that. Tap and speak again.");
      }, 45000);
    }

    function paintVoiceStopping() {
      voiceState = 'stopping';
      voicePanel.classList.remove('is-listening', 'is-error');
      voicePanel.classList.add('is-stopping');
      voiceStatus.textContent = 'Finishing…';
      voiceMainBtn.disabled = true;
      voiceMainBtn.textContent = 'Finishing…';
      voiceCancelBtn.disabled = false;
      voiceCancelBtn.textContent = 'Cancel';
      voiceOrb.disabled = true;
      clearVoiceTimer();
      voiceTimer = setTimeout(() => {
        if (voiceState !== 'stopping') return;
        if (voicePartial) acceptVoice(voicePartial);
        else showVoiceError("I didn't catch that. Tap and speak again.");
      }, 4000);
    }

    function showVoiceError(message) {
      clearVoiceTimer();
      voiceState = 'error';
      voicePanel.classList.remove('is-starting', 'is-listening', 'is-stopping');
      voicePanel.classList.add('is-error');
      voiceStatus.textContent = 'Voice input';
      voiceText.textContent = String(message || "I didn't catch that. Tap and speak again.");
      voiceText.classList.add('is-error');
      voiceMainBtn.disabled = false;
      voiceMainBtn.textContent = 'Try again';
      voiceCancelBtn.disabled = false;
      voiceCancelBtn.textContent = 'Close';
      voiceOrb.disabled = false;
      voiceOrb.setAttribute('aria-label', 'Try voice input again');
      voiceStage.style.setProperty('--voice-level', '0');
      void speechCancel();
    }

    function hideVoice(shouldCancel, focusBack = true) {
      clearVoiceTimer();
      if (!voiceOpen && voicePanel.hidden) return;
      voiceOpen = false;
      voiceState = 'idle';
      voicePartial = '';
      if (voiceOff) { voiceOff(); voiceOff = null; }
      if (shouldCancel) void speechCancel();
      voicePanel.hidden = true;
      voicePanel.classList.remove('is-starting', 'is-listening', 'is-stopping', 'is-error');
      voiceStage.style.setProperty('--voice-level', '0');
      const sheet = descInp.closest('.sheet');
      if (sheet) sheet.classList.remove('is-voice');
      if (focusBack && descInp.isConnected) descInp.focus({ preventScroll: true });
    }

    function acceptVoice(text) {
      const clean = String(text || '').trim();
      if (!clean) { showVoiceError("I didn't catch that. Tap and speak again."); return; }
      const cur = descInp.value.trim();
      descInp.value = cur ? `${cur} ${clean}` : clean;
      updateDraftState();
      showError('');
      hideVoice(false);
      hint('Added to your day.');
    }

    function handleSpeechEvent(ev) {
      if (!voiceOpen || !ev) return;
      const type = String(ev.type || '');
      if (type === 'level') {
        const raw = Number(ev.level) || 0;
        const lvl = Math.max(0, Math.min(1, (raw + 2) / 12));
        voiceStage.style.setProperty('--voice-level', lvl.toFixed(2));
        return;
      }
      if (type === 'ready') return;
      if (type === 'speech') {
        if (voiceState === 'listening') voiceStatus.textContent = 'Hearing you…';
        return;
      }
      if (type === 'partial') {
        const t = String(ev.text || '').trim();
        if (t) {
          voicePartial = t;
          voiceText.textContent = t;
          voiceText.classList.remove('is-error');
        }
        return;
      }
      if (type === 'end') {
        if (voiceState === 'listening') paintVoiceStopping();
        return;
      }
      if (type === 'result') {
        const t = String(ev.text || '').trim() || voicePartial;
        acceptVoice(t);
        return;
      }
      if (type === 'error') {
        const code = Number(ev.code) || 0;
        if (voicePartial && (voiceState === 'stopping' || code === 6 || code === 7)) {
          acceptVoice(voicePartial);
          return;
        }
        showVoiceError(String(ev.message || "I didn't catch that. Tap and speak again."));
      }
    }

    async function beginVoice() {
      if (!isNative) {
        showError('Voice input is only available in the Android app.');
        return;
      }
      if (voiceStarting || voiceState === 'listening' || voiceState === 'stopping') return;
      voiceStarting = true;
      if (!voiceOff) voiceOff = await onSpeech(handleSpeechEvent);
      if (!voicePanel.isConnected) { voiceStarting = false; return; }
      const wasOpen = voiceOpen;
      voiceOpen = true;
      voicePartial = '';
      voiceState = 'starting';
      voicePanel.hidden = false;
      const sheet = descInp.closest('.sheet');
      if (sheet) sheet.classList.add('is-voice');
      voiceText.classList.remove('is-error');
      voiceText.textContent = 'Say what your day looks like — classes, study, gym, dinner.';
      voicePanel.classList.remove('is-listening', 'is-stopping', 'is-error');
      voicePanel.classList.add('is-starting');
      voiceStatus.textContent = 'Starting microphone…';
      voiceMainBtn.disabled = true;
      voiceMainBtn.textContent = 'Done';
      voiceCancelBtn.disabled = false;
      voiceCancelBtn.textContent = 'Cancel';
      voiceOrb.disabled = true;
      voiceOrb.setAttribute('aria-label', 'Voice input');
      voiceStage.style.setProperty('--voice-level', '0');
      if (!wasOpen) voicePanel.scrollIntoView({ block: 'nearest' });
      const res = await speechStart({ lang: (navigator.language || 'en-US') });
      voiceStarting = false;
      if (!voiceOpen) {
        void speechCancel();
        return;
      }
      if (!res || !res.ok) {
        showVoiceError(String(res?.error || 'Voice input is not available on this device.'));
        return;
      }
      if (voiceState === 'starting') paintVoiceListening();
    }

    function stopVoice() {
      if (voiceState !== 'listening') return;
      paintVoiceStopping();
      void speechStop();
    }

    micBtnAction = () => {
      if (voiceState === 'error') beginVoice();
      else if (!voiceOpen) beginVoice();
    };
    voiceMainBtn.addEventListener('click', () => {
      if (voiceState === 'error') beginVoice();
      else if (voiceState === 'listening') stopVoice();
    });
    voiceOrb.addEventListener('click', () => {
      if (voiceState === 'error') beginVoice();
      else if (voiceState === 'listening') stopVoice();
    });
    voiceCancelBtn.addEventListener('click', () => hideVoice(true));

    const micBtn = isNative ? el('button', {
      class: 'plan-ai-mic', type: 'button', 'aria-label': 'Speak your day',
      onclick: () => micBtnAction(),
    },
      el('span', { class: 'plan-ai-btn-icon', 'aria-hidden': 'true', innerHTML: svg('mic', 15) }),
      el('span', { class: 'plan-ai-mic-label' }, 'Speak')) : null;

    const suggChips = el('div', { class: 'chips plan-ai-sugg', role: 'group', 'aria-label': 'Example days' },
      AI_SUGGESTIONS.map(([label, text]) => el('button', {
        class: 'chip', type: 'button',
        onclick: () => {
          descInp.value = text;
          updateDraftState();
          showError('');
          descInp.focus();
        },
      }, label)));

    const draftBtn = el('button', {
      class: 'btn btn-primary btn-block plan-save plan-ai-draft', type: 'button', disabled: true,
    }, 'Draft my day');

    function updateDraftState() {
      draftBtn.disabled = loading || !descInp.value.trim();
      draftBtn.textContent = loading ? 'Drafting your day…' : 'Draft my day';
      draftBtn.setAttribute('aria-busy', String(loading));
    }

    /* --- review --- */
    const review = el('div', { class: 'plan-ai-review' });

    function effectiveBlocks() {
      const out = [];
      proposed.forEach((b, i) => {
        if (removed.has(i)) return;
        const segs = fitBlocksToGaps([b], mode === 'fill' && hasExisting ? startBusy : startFixed);
        for (const s of segs) out.push({ ...s, src: i });
      });
      out.sort((a, b) => a.start - b.start || a.end - b.end);
      return out;
    }

    function paintReview() {
      if (!proposed.length) { review.replaceChildren(); return; }
      const blocks = effectiveBlocks();
      const total = blocks.reduce((sum, b) => sum + (b.end - b.start), 0);
      const kept = proposed.filter((_, i) => !removed.has(i)).length;
      const shownSources = new Set(blocks.map((b) => b.src));
      const skipped = kept - shownSources.size;
      const nodes = [];

      nodes.push(el('div', { class: 'plan-ai-review-head' },
        el('h3', {}, 'Your day, drafted'),
        el('span', { class: 'plan-ai-count' },
          blocks.length ? `${plural(blocks.length, 'block')} · ${fmtMin(total)}` : 'No blocks')));

      if (hasExisting) {
        nodes.push(el('div', { class: 'plan-ai-mode' },
          el('div', { class: 'segmented plan-ai-mode-seg', role: 'group', 'aria-label': 'How to use the draft' },
            el('button', {
              class: 'seg-btn', type: 'button', 'aria-pressed': String(mode === 'replace'),
              onclick: () => { mode = 'replace'; paintReview(); },
            }, 'Replace day'),
            el('button', {
              class: 'seg-btn', type: 'button', 'aria-pressed': String(mode === 'fill'),
              onclick: () => { mode = 'fill'; paintReview(); },
            }, 'Fill empty gaps')),
          el('p', { class: 'plan-helper' }, mode === 'replace'
            ? (startModel.drafts.length
              ? "Clears this day's blocks and uses the draft instead."
              : 'Overnight blocks stay put; the draft fits around them.')
            : 'Keeps your blocks and fits the draft into free time.')));
      }

      if (!blocks.length) {
        nodes.push(el('p', { class: 'plan-ai-empty' }, kept
          ? 'No free time for these blocks. Try Replace day or rephrase your day.'
          : 'Nothing selected. Draft again to get a fresh list.'));
      } else {
        const list = el('div', { class: 'plan-ai-list' });
        for (const b of blocks) {
          list.append(el('div', { class: 'plan-ai-row', dataset: { kind: b.kind || 'other' } },
            el('span', { class: 'plan-ai-dot', 'aria-hidden': 'true' }),
            el('div', { class: 'plan-ai-row-main' },
              el('span', { class: 'plan-ai-name' }, b.name),
              el('span', { class: 'plan-ai-meta' },
                `${minToHM(b.start)} – ${minToHM(b.end)} · ${KIND_LABEL[b.kind] || 'Other'}`)),
            el('button', {
              class: 'plan-ai-remove', type: 'button',
              'aria-label': `Remove ${b.name}`,
              onclick: () => { removed.add(b.src); paintReview(); },
            }, el('span', { 'aria-hidden': 'true', innerHTML: svg('x', 15) }))));
        }
        nodes.push(list);
      }

      if (skipped > 0) {
        nodes.push(el('p', { class: 'plan-helper' },
          `${plural(skipped, 'block')} fall on busy time and will be skipped.`));
      }

      const applyBtn = el('button', {
        class: 'btn btn-primary btn-block plan-save plan-ai-apply', type: 'button',
        disabled: !blocks.length,
      }, hasExisting && mode === 'replace' && startModel.drafts.length
        ? `Replace day with ${plural(blocks.length, 'block')}`
        : `Add ${plural(blocks.length, 'block')}`);

      applyBtn.addEventListener('click', () => {
        const modelNow = dayModel(selected);
        const before = modelNow.drafts.map((d) => ({ ...d }));
        const busyNow = [
          ...modelNow.drafts.map((d) => ({ start: d.start, end: d.end })),
          ...modelNow.readOnly.map((r) => ({ start: r.start, end: r.end })),
        ];
        /* Overnight / crossing-midnight segments are not editable here, so
           they stay put in either mode and the draft must avoid them. */
        const fixedBusy = modelNow.readOnly.map((r) => ({ start: r.start, end: r.end }));
        const keptNow = proposed.filter((_, i) => !removed.has(i));
        const fill = mode === 'fill' && busyNow.length > 0;
        const chosen = fitBlocksToGaps(keptNow, fill ? busyNow : fixedBusy);
        if (!chosen.length) {
          showError('No free time for those blocks. Try Replace day or rephrase your day.');
          return;
        }
        const remind = Math.max(0, Number(Store.state.settings.remindDefault) || 0);
        const drafts = blocksToDrafts(chosen, remind);
        const snapshot = planSnapshot();
        const plan = planDayCommit(selected, fill ? [...before, ...drafts] : drafts, before);
        for (const draft of plan.creates) Store.saveSchedule(draft);
        for (const id of plan.deletes) Store.deleteSchedule(id);
        for (const id of plan.skips) Store.skipBlock(id, selected);
        for (const u of plan.updates) {
          const s = Store.schedule(u.id);
          if (s) Store.saveSchedule({ ...s, start: u.start, end: u.end });
        }
        close();
        hint(mode === 'replace' && before.length
          ? `Day replaced with ${plural(chosen.length, 'block')}.`
          : `${plural(chosen.length, 'block')} added.`,
        { action: undoPlan(snapshot, 'AI plan undone.') });
      });

      nodes.push(el('div', { class: 'plan-ai-apply-row' }, applyBtn));
      review.replaceChildren(...nodes);
    }

    draftBtn.addEventListener('click', async () => {
      if (loading) return;
      const description = descInp.value.trim();
      if (!description) {
        showError('Describe your day first — a sentence is enough.');
        return;
      }
      const problem = aiConfigProblem(cfg);
      if (problem) {
        setupPanel.hidden = false;
        paintProviderRow();
        showError(problem);
        return;
      }
      showError('');
      loading = true;
      updateDraftState();
      const now = new Date();
      const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const prompt = buildPlanPrompt({
        date: selected,
        dayLabel: dayTitle(selected),
        nowLabel: selected === todayKey() ? clock : '',
        description,
        existing: blocksForPrompt(startBusy),
        activities: (Store.activitiesList?.() || []).map((a) => ({ name: a.name, kind: a.kind })),
        minimums: Store.state.settings.minimums,
      });
      try {
        const result = await requestPlan(cfg, prompt);
        proposed = result.blocks;
        removed = new Set();
        mode = hasExisting ? 'fill' : 'replace';
        showError('');
        paintReview();
      } catch (err) {
        showError(String(err?.message || 'Could not draft your day.'));
      } finally {
        loading = false;
        updateDraftState();
      }
    });

    setupPanel.hidden = !aiConfigProblem(cfg);
    syncSetup();
    updateDraftState();

    document.addEventListener('lockin:sheet-closed', () => {
      if (voiceOpen) hideVoice(true, false);
      else if (voiceOff) { voiceOff(); voiceOff = null; }
    }, { once: true });

    return [
      el('p', { class: 'sheet-lede' },
        `Describe ${selected === todayKey() ? 'today' : dayTitle(selected)} and get a draft of blocks to review. Nothing is saved until you tap apply.`),
      providerRow,
      setupPanel,
      el('div', { class: 'plan-ai-desc-head' },
        el('span', { class: 'plan-ai-label' }, 'Your day'),
        micBtn),
      voicePanel,
      descInp,
      suggChips,
      errorEl,
      draftBtn,
      review,
    ];
  });
}
