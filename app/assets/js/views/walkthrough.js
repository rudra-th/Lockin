/* Lockin — the opening film.
   First run is four ideas and one permission screen: the promise and the name,
   the exam, the daily bar, then a real plan for the week. The plan asks whether
   every day looks the same or each weekday is different, and turns the answers
   into blocks. The last screen asks for every permission at once, and each one
   can be skipped.

   Rerunnable from You. Personalisation is skipped when the profile is
   already known, but the plan and the app picks stay. */

import { Store, uid } from '../store.js';
import { Router } from '../router.js';
import { el, daysUntil, daysLabel, parseHM, toHM, fmtMin, DAYS, normalizeSchedule } from '../util.js';
import { svg } from '../icons.js';
import { hint, openSheet } from '../ui.js';
import { setrow, stepper, timeField, toggle } from '../controls.js';
import {
  isNative, nativeStatus, blockingStatus, requestNotifications,
  openNotificationSettings, openAccessibilitySettings,
  openExactAlarmSettings, openFullScreenIntentSettings, openUsageAccessSettings,
  listLaunchableApps, appIcons, saveBlocking, syncStudy,
} from '../native.js';
import {
  PRIMARY_EXAMS, MORE_EXAMS, MONTHS, examById, examByName, examDateFor,
  expectedYear, formatExamMonth,
} from '../exams.js';
import { normalizeStudy } from '../../../shared/core/study.js';
import { brandIcon } from '../app-icons.js';
import { distractionSections } from '../distractions.js';
import { searchApps } from '../appsearch.js';

export function initWalkthrough(Router) {
  Router.register('/start', { mount, unmount });
}

/* ---------- first-run state ---------- */

const state = {
  name: '', exam: '', examId: '', examDate: '',
  month: 4, year: new Date().getFullYear(), hours: 2,
  /* The app picks are a draft until the last screen. They are also written to
     `flags.onboard` after every tap, so a killed app resumes with them. */
  picks: [], study: true,
  /* `picksLoaded` is true only once the phone's existing blocklist has been
     read. Saving before that would write an empty draft over a real list. */
  picksLoaded: false, serviceOn: false, apps: [], appsLoaded: false, icons: {},
  /* The plan is a draft too. Nothing reaches the store until the tour
     finishes, so Back can still change every answer. */
  plan: null, alerts: true, planReady: false, planWritten: false,
  tourHadSchedules: false,
};

let scenes = [];
let idx = 0;
let sceneCleanup = null;

function readProfile() {
  const p = Store.state.profile || {};
  const cat = examById(p.examId) || examByName(p.exam);
  const baseMonth = cat ? cat.month : 4;
  let month = baseMonth;
  let year = expectedYear(baseMonth, cat ? cat.day : 1);

  if (p.examDate) {
    const d = new Date(`${p.examDate}T12:00:00`);
    if (!Number.isNaN(d.getTime())) { month = d.getMonth(); year = d.getFullYear(); }
  }
  state.name = p.name || '';
  state.exam = p.exam || '';
  state.examId = cat ? cat.id : (p.exam ? 'custom' : '');
  state.examDate = p.examDate || '';
  state.month = month;
  state.year = year;
  state.study = normalizeStudy(Store.state.settings?.study).youtube === true;
  const goalHours = Math.round((Store.state.settings.goalMin || 120) / 60);
  state.hours = Math.max(1, Math.min(8, goalHours || 2));

  const studyMin = Math.max(30, Math.min(240, state.hours * 60));
  state.plan = {
    same: true,
    /* Same every day means every day: a first-run plan that skips today is
       the wrong first impression. Tapping a day turns study off for it. */
    days: [0, 1, 2, 3, 4, 5, 6],
    day: 1,
    sameTimes: planDefaults(studyMin),
    per: Array.from({ length: 7 }, (_, d) => ({
      ...planDefaults(studyMin),
      min: d === 0 || d === 6 ? 0 : studyMin,
    })),
    perReady: false,
    minimums: Store.state.settings.minimums?.on === true,
  };
  state.alerts = true;
  state.planReady = false;
  state.planWritten = false;
  state.tourHadSchedules = Store.schedules().length > 0;
}

function currentExam() {
  return examById(state.examId);
}

function chosenDate() {
  return examDateFor(currentExam(), state.month, state.year);
}

function syncProfile() {
  Store.setProfile(state.name, state.exam, state.examDate || '', state.examId);
}

/* ---------- navigation ---------- */

/** Keep the tour resumable: scene id, picks and the plan draft. */
function remember() {
  Store.set((s) => {
    s.flags.onboard = {
      step: scenes[idx] || 'intro',
      picks: [...state.picks],
      study: state.study === true,
      plan: state.plan,
      alerts: state.alerts === true,
    };
  });
}

function go(n) {
  idx = Math.max(0, Math.min(scenes.length - 1, n));
  remember();
  render();
  const host = document.getElementById('view');
  if (host) host.scrollTop = 0;
}

/** Write every choice once, then leave the tour for the chosen destination. */
async function applySetup() {
  Store.set((s) => {
    s.flags.onboarded = true;
    delete s.flags.onboard;
    s.settings.study = normalizeStudy({ ...s.settings.study, youtube: state.study === true });
  });
  Store.setProfile(state.name, state.exam, state.examDate || '', state.examId);
  /* The daily target is written by the hours scene's own Continue. Saving it
     here would round a 90-minute target to two hours on a replay that never
     shows that scene. */
  if (isNative && state.picksLoaded) {
    await saveBlocking({
      enabled: state.picks.length > 0,
      packages: state.picks,
      always: false,
    });
  }
  if (state.planReady && !state.tourHadSchedules) writePlan();
  await syncStudy();
}

async function finishHome() {
  await applySetup();
  Router.go('/home');
  hint(state.name
    ? `Locked in, ${state.name}. Add a task, then start the clock.`
    : 'Locked in. Add a task, then start the clock.');
}

async function finishPlan() {
  await applySetup();
  Router.go('/schedule');
  hint(state.name
    ? `Planned, ${state.name}. Tap a gap to fill it.`
    : 'Planned. Tap a gap to fill it.');
}

/* ---------- tiny building blocks ---------- */

function kicker(text) {
  return el('div', { class: 'film-kicker' }, text);
}

function title(...parts) {
  return el('h1', { class: 'film-title', tabindex: '-1' }, ...parts);
}

function lede(text) {
  return el('p', { class: 'film-lede' }, text);
}

function primary(label, onclick) {
  return el('button', { class: 'btn btn-primary btn-block', onclick }, label);
}

function ghost(label, onclick) {
  return el('button', { class: 'film-ghost', onclick }, label);
}

function readout(main, sub) {
  return el('div', { class: 'film-readout' },
    el('span', { class: 'readout-main' }, main),
    sub ? el('span', { class: 'readout-sub' }, sub) : null,
  );
}

function appTile(app) {
  const icon = state.icons[app.package] || brandIcon(app.package, app.label);
  if (icon) {
    return el('span', { class: 'film-app-icon' },
      el('img', { src: icon, alt: '', loading: 'lazy' }));
  }
  const letter = String(app.label || app.package || '?').trim().charAt(0).toUpperCase() || '?';
  return el('span', { class: 'film-app-icon is-tile' }, el('span', {}, letter));
}

/* ---------- scenes ---------- */

function introScene() {
  const input = el('input', {
    class: 'film-input', id: 'film-name', value: state.name,
    placeholder: 'Your name', maxlength: 24, autocomplete: 'off', spellcheck: 'false',
    'aria-label': 'Your name',
    oninput: (ev) => { state.name = ev.target.value; },
    onkeydown: (ev) => { if (ev.key === 'Enter') { syncProfile(); go(idx + 1); } },
  });

  /* The app list is the slowest part of the tour; start reading it while the
     student is still typing a name. */
  prefetchApps();

  return [
    kicker('A study clock, built for focus'),
    title('Study has ', el('em', {}, 'a shape.')),
    lede('A daily target, a timetable, and a session that stays in front of you. No account needed.'),
    el('div', { class: 'film-sublabel' }, 'Your name (optional)'),
    el('label', { class: 'film-field' }, input),
    el('div', { class: 'film-meta' },
      el('span', {}, 'No account'), el('i'),
      el('span', {}, 'No ads'), el('i'),
      el('span', {}, 'On this phone')),
  ];
}

function examScene() {
  const cards = new Map();
  const primaryWrap = el('div', { class: 'exam-grid' });
  const moreWrap = el('div', { class: 'exam-grid exam-more-grid' });
  moreWrap.hidden = !MORE_EXAMS.includes(state.examId);
  const moreBtn = el('button', {
    class: 'exam-more-toggle', 'aria-expanded': String(!moreWrap.hidden),
    onclick: () => {
      moreWrap.hidden = !moreWrap.hidden;
      moreBtn.setAttribute('aria-expanded', String(!moreWrap.hidden));
      moreBtn.querySelector('span').textContent = moreWrap.hidden ? 'More exams' : 'Fewer exams';
    },
  }, el('span', {}, 'More exams'), el('i', { innerHTML: svg('caret', 15) }));

  const customInput = el('input', {
    class: 'film-input', value: examById(state.examId) ? '' : state.exam,
    placeholder: 'Type the exam', maxlength: 28, autocomplete: 'off', spellcheck: 'false',
    'aria-label': 'Your exam',
    oninput: (ev) => {
      state.exam = ev.target.value;
      state.examDate = state.exam ? examDateFor(null, state.month, state.year) : '';
      syncContinue();
      paintDate();
    },
    onkeydown: (ev) => { if (ev.key === 'Enter' && state.exam) continueNext(); },
  });
  const customWrap = el('div', { class: 'exam-custom' }, customInput);
  customWrap.hidden = state.examId !== 'custom';

  /* The date block belongs to a chosen exam. "Not sure yet" hides it and the
     tour carries on without a countdown. */
  const monthRow = el('div', { class: 'month-grid' });
  const yearRow = el('div', { class: 'year-row' });
  const approx = el('div', { class: 'film-readout date-readout' });
  const dateWrap = el('div', { class: 'film-date-wrap' }, monthRow, yearRow, approx);
  let monthBtns = [];
  let yearBtns = [];

  function examDay() {
    const ex = currentExam();
    return ex ? ex.day : 1;
  }

  function yearOptions() {
    const base = expectedYear(state.month, examDay());
    const set = new Set([base, base + 1, base + 2, base + 3, state.year]);
    return [...set].sort((a, b) => a - b).slice(0, 5);
  }

  function paintDate() {
    dateWrap.hidden = !state.exam.trim();
    if (dateWrap.hidden) return;
    monthBtns.forEach((b, m) => {
      b.classList.toggle('is-on', m === state.month);
      b.setAttribute('aria-pressed', String(m === state.month));
    });
    yearBtns.forEach((b) => {
      const y = Number(b.dataset.year);
      b.classList.toggle('is-on', y === state.year);
      b.setAttribute('aria-pressed', String(y === state.year));
    });
    const key = chosenDate();
    const d = daysUntil(key);
    approx.textContent = '';
    approx.append(
      el('span', { class: 'readout-main' }, formatExamMonth(key)),
      el('span', { class: 'readout-sub' }, d === 0 ? 'today' : d === 1 ? '1 day away' : `${d} days away`),
    );
    state.examDate = key;
  }

  function rebuildYears() {
    yearRow.textContent = '';
    yearBtns = yearOptions().map((y) => {
      const b = el('button', {
        class: 'year', 'aria-pressed': 'false', dataset: { year: String(y) },
        onclick: () => { state.year = y; paintDate(); },
      }, String(y));
      yearRow.append(b);
      return b;
    });
    paintDate();
  }

  function paint() {
    for (const [id, btn] of cards) {
      btn.classList.toggle('is-on', state.examId === id);
      btn.setAttribute('aria-pressed', String(state.examId === id));
    }
    customWrap.hidden = state.examId !== 'custom';
    paintDate();
  }

  function syncContinue() {
    nextBtn.disabled = !state.exam.trim();
  }

  function continueNext() {
    if (!state.exam.trim()) { hint('Pick an exam, or type your own.'); return; }
    state.exam = state.exam.trim();
    if (!state.examDate) state.examDate = chosenDate();
    syncProfile();
    go(idx + 1);
  }

  function card(id) {
    const ex = examById(id);
    const b = el('button', {
      class: 'exam-card', 'aria-pressed': 'false', dataset: { exam: id },
      onclick: () => {
        state.examId = id;
        state.exam = ex.name;
        state.month = ex.month;
        state.year = expectedYear(ex.month, ex.day);
        state.examDate = examDateFor(ex, state.month, state.year);
        paint();
        syncContinue();
        moreWrap.hidden = !MORE_EXAMS.includes(id);
        moreBtn.setAttribute('aria-expanded', String(!moreWrap.hidden));
        moreBtn.querySelector('span').textContent = moreWrap.hidden ? 'More exams' : 'Fewer exams';
      },
    }, el('b', {}, ex.name), el('span', {}, ex.window));
    cards.set(id, b);
    return b;
  }

  PRIMARY_EXAMS.forEach((id) => primaryWrap.append(card(id)));
  MORE_EXAMS.forEach((id) => moreWrap.append(card(id)));

  const other = el('button', {
    class: `exam-other${state.examId === 'custom' ? ' is-on' : ''}`,
    'aria-pressed': String(state.examId === 'custom'),
    onclick: () => {
      state.examId = 'custom';
      state.exam = customInput.value.trim();
      state.examDate = state.exam ? examDateFor(null, state.month, state.year) : '';
      [...cards.values()].forEach((b) => { b.classList.remove('is-on'); b.setAttribute('aria-pressed', 'false'); });
      other.classList.add('is-on');
      other.setAttribute('aria-pressed', 'true');
      customWrap.hidden = false;
      customInput.focus({ preventScroll: true });
      syncContinue();
      paintDate();
    },
  }, el('span', {}, 'Something else'), el('span', { class: 'other-arrow' }, '↗'));

  MONTHS.forEach((name, m) => {
    const b = el('button', {
      class: 'month', 'aria-pressed': 'false',
      onclick: () => {
        state.month = m;
        const base = expectedYear(m, examDay());
        if (state.year < base) state.year = base;
        rebuildYears();
      },
    }, name);
    monthBtns.push(b);
    monthRow.append(b);
  });

  rebuildYears();
  paint();

  const nextBtn = primary('Continue', continueNext);
  syncContinue();

  const unsure = ghost('Not sure yet', () => {
    state.exam = '';
    state.examId = '';
    state.examDate = '';
    syncProfile();
    go(idx + 1);
  });

  return [
    kicker('The target'),
    title('What are you ', el('em', {}, 'aiming at?')),
    lede('Pick the exam and the rough month. Home keeps the countdown; you can add it later.'),
    primaryWrap,
    moreBtn,
    moreWrap,
    other,
    customWrap,
    dateWrap,
    el('div', { class: 'film-spacer' }),
    nextBtn,
    unsure,
  ];
}

function hoursScene() {
  const row = el('div', { class: 'hour-grid' });
  const read = readout('', '');
  const btns = [];

  function paint() {
    btns.forEach((b) => {
      const h = Number(b.dataset.hours);
      b.classList.toggle('is-on', h === state.hours);
      b.setAttribute('aria-pressed', String(h === state.hours));
    });
    read.textContent = '';
    read.append(
      el('span', { class: 'readout-main' }, `${state.hours}h`),
      el('span', { class: 'readout-sub' }, state.hours === 1 ? 'a gentle bar' : 'a real bar, not a fantasy'),
    );
  }

  for (let h = 1; h <= 8; h += 1) {
    const b = el('button', {
      class: 'hour', 'aria-pressed': 'false', dataset: { hours: String(h) },
      onclick: () => { state.hours = h; paint(); },
    }, el('b', {}, String(h)), el('span', {}, 'h'));
    btns.push(b);
    row.append(b);
  }
  paint();

  return [
    kicker('The daily bar'),
    title('How much is ', el('em', {}, 'a good day?')),
    lede('Not the perfect day. The one you would actually repeat tomorrow. You can change this any time in You.'),
    row,
    read,
    el('div', { class: 'film-spacer' }),
    primary('Continue', () => {
      Store.setGoal(state.hours * 60);
      syncProfile();
      go(idx + 1);
    }),
  ];
}

/* ---------- plan your day ---------- */

/* Monday first, like the Plan page. `days` itself stays JS-native: 0 is Sunday. */
const PLAN_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function planDefaults(minutes) {
  return { wake: '07:00', sleep: '23:00', study: '17:00', min: minutes };
}

function cloneTimes(times) {
  return { wake: times.wake, sleep: times.sleep, study: times.study, min: times.min };
}

/** Add minutes to "HH:MM", wrapping at midnight the way a block end does. */
function plusMinutes(hm, add) {
  const start = parseHM(hm);
  if (start == null) return hm;
  return toHM((start + add) % 1440);
}

function planLine(times) {
  const sleep = times.sleep || '--:--';
  const wake = times.wake || '--:--';
  if (!times.min) return `Sleep ${sleep}–${wake} · no study`;
  const start = times.study || '--:--';
  const end = parseHM(times.study) == null ? '--:--' : plusMinutes(times.study, times.min);
  return `Sleep ${sleep}–${wake} · Study ${start}–${end}`;
}

/** What stops the plan from being written, or an empty string. */
function planProblem() {
  const set = state.plan.same ? [state.plan.sameTimes] : state.plan.per;
  for (const times of set) {
    const wake = parseHM(times.wake);
    const sleep = parseHM(times.sleep);
    if (wake == null || sleep == null) return 'Every day needs a wake and a sleep time.';
    if (wake === sleep) return 'Wake and sleep cannot be the same time.';
    if (times.min > 0 && parseHM(times.study) == null) return 'Study needs a start time.';
  }
  return '';
}

/**
 * Turn the answers into weekly blocks. Days that share times share one block,
 * so a different-by-weekday plan stays a short template instead of seven rows.
 */
function planBlocks() {
  const p = state.plan;
  const out = [];
  const lock = state.picks.length ? 'apps' : null;
  const push = (name, start, end, days, kind, extra = {}) => {
    out.push({
      name, start, end,
      days: [...new Set(days)].sort(),
      date: null,
      enabled: true,
      alarm: true,
      endAlert: true,
      remind: 5,
      kind,
      lock,
      replaces: null,
      ...extra,
    });
  };

  if (p.same) {
    const t = p.sameTimes;
    const studyDays = p.days.length ? p.days : [1, 2, 3, 4, 5];
    /* Sleep every day; its end is the wake time, so the wake chime is the
       block's end alert rather than a separate alarm at bedtime. */
    push('Sleep', t.sleep, t.wake, [0, 1, 2, 3, 4, 5, 6], 'sleep',
      { alarm: false, remind: 0, lock: 'off' });
    if (t.min > 0) push('Study', t.study, plusMinutes(t.study, t.min), studyDays, 'study');
    return out;
  }

  const sleep = new Map();
  const study = new Map();
  for (const d of PLAN_DAY_ORDER) {
    const t = p.per[d];
    const sk = `${t.sleep}|${t.wake}`;
    if (!sleep.has(sk)) sleep.set(sk, { times: t, days: [] });
    sleep.get(sk).days.push(d);
    if (t.min > 0) {
      const tk = `${t.study}|${t.min}`;
      if (!study.has(tk)) study.set(tk, { times: t, days: [] });
      study.get(tk).days.push(d);
    }
  }
  for (const group of sleep.values()) {
    push('Sleep', group.times.sleep, group.times.wake, group.days, 'sleep',
      { alarm: false, remind: 0, lock: 'off' });
  }
  for (const group of study.values()) {
    push('Study', group.times.study, plusMinutes(group.times.study, group.times.min), group.days, 'study');
  }
  return out;
}

/** One write: the blocks, the Plan switch and the alerts choice. */
function writePlan() {
  if (state.planWritten) return;
  const blocks = planBlocks();
  if (!blocks.length) return;
  state.planWritten = true;
  Store.set((s) => {
    const now = Date.now();
    for (const block of blocks) {
      /* Same cleaner the Plan page uses: the generated blocks are ordinary
         blocks and must mean exactly what a hand-made one means. */
      const clean = normalizeSchedule({ ...block, id: uid('sch'), createdAt: now });
      if (clean) s.schedules.push(clean);
    }
    s.settings.planOn = true;
    s.settings.planSetupDone = true;
    s.settings.scheduleAlarms = state.alerts === true;
    s.settings.minimums = {
      on: state.plan.minimums === true,
      sleep: Number(s.settings.minimums?.sleep) || 480,
      study: Number(s.settings.minimums?.study) || 360,
    };
  });
}

function planExistingScene() {
  const blocks = Store.schedules();
  const study = blocks.filter((b) => b.kind === 'study').length;
  return [
    kicker('Plan your day'),
    title('Your week already ', el('em', {}, 'has a shape.')),
    lede(`${blocks.length} block${blocks.length === 1 ? '' : 's'} on the plan${study ? `, ${study} of them study` : ''}. Change anything on the Plan page.`),
    readout(`${blocks.length} blocks`, study ? `${study} study` : 'sleep and other blocks'),
  ];
}

function planScene() {
  if (state.tourHadSchedules) return planExistingScene();

  const p = state.plan;
  const shape = el('div', { class: 'film-plan-shape' });
  const dayLabel = el('div', { class: 'film-sublabel' }, 'Study days');
  const days = el('div', { class: 'film-plan-days' });
  const panel = el('div', { class: 'film-plan-panel' });
  const summary = el('p', { class: 'film-plan-summary' });
  const copy = el('button', { class: 'film-plan-copy', type: 'button' });

  const sameBtn = el('button', {
    type: 'button', 'aria-pressed': 'true',
    onclick: () => setShape(true),
  }, 'Same times every day');
  const eachBtn = el('button', {
    type: 'button', 'aria-pressed': 'false',
    onclick: () => setShape(false),
  }, 'Different by weekday');
  shape.append(sameBtn, eachBtn);

  function activeTimes() {
    return p.same ? p.sameTimes : p.per[p.day];
  }

  function setShape(same) {
    if (p.same === same) return;
    p.same = same;
    /* The first time weekday mode is opened, start from the single answer.
       Days that were study days keep their length; the rest open as rest
       days, so unchecking Saturday before switching is not lost. */
    if (!same && !p.perReady) {
      p.per = Array.from({ length: 7 }, (_, d) => ({
        ...cloneTimes(p.sameTimes),
        min: p.days.includes(d) ? p.sameTimes.min : 0,
      }));
      p.perReady = true;
    }
    remember();
    paint();
  }

  function paintSummary() {
    summary.textContent = p.same
      ? `${planLine(p.sameTimes)} · ${daysLabel(p.days)}`
      : `${daysLabel([p.day])} · ${planLine(p.per[p.day])}`;
    copy.textContent = p.same ? '' : `Copy ${DAYS[p.day]} to every day`;
    copy.hidden = p.same;
  }

  function paintDays() {
    days.replaceChildren();
    dayLabel.textContent = p.same ? 'Study days' : 'Which day?';
    for (const d of PLAN_DAY_ORDER) {
      const on = p.same ? p.days.includes(d) : p.day === d;
      const filled = !p.same && p.per[d].min > 0;
      const b = el('button', {
        class: `film-plan-day${filled ? ' is-filled' : ''}`,
        type: 'button',
        'aria-label': daysLabel([d]),
        'aria-pressed': String(on),
        onclick: () => {
          if (p.same) {
            if (p.days.includes(d)) {
              if (p.days.length === 1) { hint('Keep at least one study day.'); return; }
              p.days = p.days.filter((x) => x !== d);
            } else {
              p.days = [...p.days, d].sort();
            }
          } else {
            p.day = d;
          }
          remember();
          paint();
        },
      }, DAYS[d]);
      days.append(b);
    }
  }

  function timeRow(label, desc, key, times) {
    const inp = timeField(label, times[key]);
    inp.classList.add('film-time');
    inp.addEventListener('input', () => {
      times[key] = inp.value;
      paintSummary();
    });
    inp.addEventListener('blur', () => { remember(); paintSummary(); });
    return setrow(label, desc, inp);
  }

  function paintPanel() {
    const times = activeTimes();
    panel.replaceChildren(
      timeRow('Wake', 'When the night ends.', 'wake', times),
      timeRow('Sleep', 'When the next one starts.', 'sleep', times),
      timeRow('Study starts', 'The block that keeps the day honest.', 'study', times),
      setrow('Study for', 'Set it to none for a rest day.', stepper(
        () => times.min,
        (v) => { times.min = v; paintSummary(); paintDays(); remember(); },
        { lo: 0, hi: 360, step: 15, fmt: (v) => (v ? fmtMin(v) : 'None') },
      )),
    );
  }

  function paint() {
    sameBtn.setAttribute('aria-pressed', String(p.same));
    eachBtn.setAttribute('aria-pressed', String(!p.same));
    paintDays();
    paintPanel();
    paintSummary();
  }

  copy.addEventListener('click', () => {
    if (p.same) return;
    const from = p.per[p.day];
    p.per = p.per.map(() => cloneTimes(from));
    remember();
    paint();
    hint(`${DAYS[p.day]} copied to every day.`);
  });

  paint();

  const floors = setrow('Daily minimums', 'A floor for planned sleep and study. 8h sleep, 6h study.',
    toggle(() => p.minimums === true, () => {
      p.minimums = p.minimums !== true;
      remember();
    }, 'Daily minimums'));

  const alerts = setrow('Start and end alerts', 'Study starts with a sound; sleep ends with a wake chime.',
    toggle(() => state.alerts === true, () => {
      state.alerts = state.alerts !== true;
      remember();
    }, 'Start and end alerts'));

  return [
    kicker('Plan your day'),
    title('Give the day ', el('em', {}, 'a shape.')),
    lede('Sleep, study, repeat. This becomes the weekly plan; you can change any block later.'),
    shape,
    dayLabel,
    days,
    copy,
    panel,
    summary,
    el('div', { class: 'film-sublabel' }, 'Keep me honest'),
    el('div', { class: 'film-plan-panel' }, floors, alerts),
  ];
}

/* ---------- the app picker ---------- */

/* ---------- the installed-app list ---------- */

/* Reading every launcher package is the one slow call in the tour. The intro
   starts it, the picker awaits the same promise, so arriving at the picker is
   instant instead of a "Reading installed apps…" flash. */
let appsPrefetch = null;

function prefetchApps() {
  if (state.appsLoaded) return Promise.resolve();
  if (appsPrefetch) return appsPrefetch;
  appsPrefetch = (async () => {
    try {
      if (!isNative) {
        state.appsLoaded = true;
        state.picksLoaded = true;
        return;
      }
      const [apps, status] = await Promise.all([
        listLaunchableApps({ includeProtected: true }),
        blockingStatus(),
      ]);
      state.apps = apps;
      state.appsLoaded = true;
      state.picksLoaded = true;
      state.serviceOn = Boolean(status?.service);
      if (!state.picks.length && Array.isArray(status?.packages)) state.picks = [...status.packages];
      const wanted = apps.map((app) => app.package).slice(0, 60);
      if (wanted.length) state.icons = await appIcons(wanted);
    } catch (_) {
      /* The picker still renders; "Show all apps" can try again later. */
      state.apps = [];
      state.appsLoaded = true;
      state.picksLoaded = true;
    }
  })();
  return appsPrefetch;
}

function appsScene() {
  const list = el('div', { class: 'film-apps' });
  const count = el('p', { class: 'film-apps-count', 'aria-live': 'polite' });
  const moreBtn = el('button', {
    class: 'btn btn-subtle btn-block', type: 'button',
    onclick: () => openAppSheet(paint),
  }, svg('grid', 16), 'Show all apps');
  /* The picker reads installed packages; the browser has none to show. */
  moreBtn.hidden = !isNative;

  let serviceRow = null;
  /* "Not now" is a decision for this visit only; a repaint must not undo it. */
  let serviceDismissed = false;

  function togglePick(pkg) {
    const at = state.picks.indexOf(pkg);
    if (at >= 0) state.picks.splice(at, 1); else state.picks.push(pkg);
    remember();
    paint();
  }

  function appRow(app, on, extra = null) {
    return el('button', {
      class: `film-app${on ? ' is-on' : ''}`,
      type: 'button',
      'aria-pressed': String(on),
      title: app.package,
      onclick: () => togglePick(app.package),
    },
      appTile(app),
      el('span', { class: 'film-app-txt' }, el('b', {}, app.label), extra),
      el('span', { class: 'film-app-check' }, on ? svg('check', 13) : ''));
  }

  function serviceNotice() {
    if (!isNative || state.picks.length === 0 || serviceDismissed) return null;
    if (state.serviceOn) {
      return el('p', { class: 'film-fine is-ok' },
        'App blocking is on. Those apps are covered while a session runs.');
    }
    return el('div', { class: 'film-apps-service' },
      el('p', {}, 'One permission makes those picks real: app blocking needs the accessibility service. It reads package names only.'),
      el('div', { class: 'film-apps-service-act' },
        el('button', {
          class: 'btn btn-subtle btn-sm', type: 'button',
          onclick: () => openAccessibilitySettings(),
        }, 'Enable'),
        el('button', {
          class: 'film-ghost', type: 'button',
          onclick: () => { serviceDismissed = true; paint(); },
        }, 'Not now')));
  }

  function paint() {
    list.replaceChildren();
    const n = state.picks.length;
    count.textContent = n
      ? `${n} app${n === 1 ? '' : 's'} will be covered while you study.`
      : 'Nothing chosen yet. You can add apps later in Phone.';

    if (!state.appsLoaded) {
      list.append(el('p', { class: 'film-apps-empty' }, 'Reading installed apps…'));
      return;
    }
    if (!isNative) {
      list.append(el('p', { class: 'film-apps-empty' },
        'App blocking is Android-only. The browser extension covers sites instead.'));
      return;
    }

    const sections = distractionSections(state.apps);
    if (!sections.length) {
      list.append(el('p', { class: 'film-apps-empty' },
        'None of the usual distraction apps are installed. Show all apps finds the rest.'));
      return;
    }
    for (const section of sections) {
      const chosen = section.apps.filter((app) => state.picks.includes(app.pkg)).length;
      list.append(el('div', { class: 'film-app-group' },
        el('div', { class: 'film-app-head' },
          el('span', {}, section.group),
          el('span', { class: 'film-app-head-n' }, chosen ? `${chosen}/${section.apps.length}` : '')),
        ...section.apps.map((app) => {
          const real = state.apps.find((row) => row.package === app.pkg) || app;
          return appRow({ package: app.pkg, label: app.name || real.label }, state.picks.includes(app.pkg));
        })));
    }

    if (state.picks.includes('com.google.android.youtube')) {
      list.append(el('div', { class: 'film-study' },
        el('div', { class: 'film-study-txt' },
          el('b', {}, 'Open YouTube as a study library'),
          el('span', {}, 'Your channel list, plus Education videos. Shorts, the feed and comments stay gone.')),
        (() => {
          const btn = el('button', {
            class: 'switch', type: 'button', role: 'switch',
            'aria-checked': String(state.study === true),
            'aria-label': 'Open YouTube as a study library',
            onclick: () => {
              state.study = state.study !== true;
              btn.setAttribute('aria-checked', String(state.study === true));
              remember();
            },
          });
          return btn;
        })()));
    }

    if (serviceRow) serviceRow.remove();
    serviceRow = serviceNotice();
    if (serviceRow) list.append(serviceRow);
  }

  async function load() {
    await prefetchApps();
    paint();
  }

  const onVisible = () => { if (!document.hidden) refreshService(); };
  async function refreshService() {
    if (!isNative) return;
    const status = await blockingStatus();
    const next = Boolean(status?.service);
    if (next !== state.serviceOn) { state.serviceOn = next; paint(); }
  }
  addEventListener('visibilitychange', onVisible);
  sceneCleanup = () => removeEventListener('visibilitychange', onVisible);

  paint();
  setTimeout(load, 0);

  return [
    kicker('What steals the time'),
    title('Choose what ', el('em', {}, 'disappears.')),
    lede('These apps are covered while a session runs. Nothing is pre-selected, and every choice is reversible.'),
    list,
    count,
    moreBtn,
  ];
}

function openAppSheet(paintCard) {
  const search = el('input', {
    class: 'inp', type: 'search', placeholder: 'Search apps',
    'aria-label': 'Search every app', autocomplete: 'off', spellcheck: 'false',
  });
  const list = el('div', { class: 'app-list film-sheet-list' });
  let q = '';

  function render() {
    list.replaceChildren();
    if (!state.appsLoaded) {
      list.append(el('p', { class: 'app-empty' }, 'Reading installed apps…'));
      return;
    }
    const matches = searchApps(state.apps, q);
    if (!matches.length) {
      list.append(el('p', { class: 'app-empty' }, 'No app matches that.'));
      return;
    }
    for (const app of matches) {
      if (app.protected) {
        list.append(el('div', { class: 'app-row is-protected', title: app.package },
          el('span', { class: 'app-check' }, svg('lock', 12)),
          el('span', { class: 'app-name' }, app.label),
          el('span', { class: 'app-keep' }, 'Never blocked')));
        continue;
      }
      const on = state.picks.includes(app.package);
      const row = el('button', {
        class: `app-row${on ? ' on' : ''}`, type: 'button',
        'aria-pressed': String(on), title: app.package,
        onclick: () => {
          const at = state.picks.indexOf(app.package);
          if (at >= 0) state.picks.splice(at, 1); else state.picks.push(app.package);
          remember();
          render();
          paintCard();
        },
      },
        el('span', { class: 'app-check' }, on ? svg('check', 13) : ''),
        appTile(app),
        el('span', { class: 'app-name' }, app.label),
        el('span', { class: 'app-pkg' }, app.package.split('.').slice(-2).join('.')));
      list.append(row);
    }
  }

  search.oninput = () => { q = search.value.trim(); render(); };
  search.onkeydown = (ev) => { if (ev.key === 'Enter') ev.preventDefault(); };
  render();

  openSheet('Every app', (close) => [
    el('p', { class: 'sheet-lede' },
      'Search by the name on the icon or the name in the package. The dialer, launcher and Settings are always allowed.'),
    search,
    list,
    el('button', {
      class: 'btn btn-primary btn-block', type: 'button', style: 'margin-top:12px',
      onclick: close,
    }, 'Done'),
  ]);
}

/* ---------- permissions ---------- */

function permissionRow(icon, name, desc) {
  const pill = el('span', { class: 'film-perm-pill', hidden: true }, 'On');
  const btn = el('button', { class: 'btn btn-subtle btn-sm', disabled: true }, 'Check');
  const row = el('div', { class: 'film-perm' },
    el('span', { class: 'film-perm-icon', innerHTML: svg(icon, 18) }),
    el('div', { class: 'film-perm-txt' },
      el('b', {}, name),
      el('span', {}, desc),
    ),
    el('div', { class: 'film-perm-act' }, pill, btn),
  );
  return { row, pill, btn };
}

function paintPerm(item, { on = false, blocked = false, label = 'Allow', blockedLabel = 'Blocked', action = 'Settings', onClick = null } = {}) {
  item.pill.hidden = !on && !blocked;
  item.pill.textContent = blocked ? blockedLabel : 'On';
  item.pill.classList.toggle('on', on);
  item.btn.hidden = on;
  item.btn.textContent = blocked ? action : label;
  item.btn.disabled = false;
  item.btn.onclick = onClick;
}

function permissionsScene() {
  const native = isNative;
  const notif = permissionRow('bell', 'Notifications', 'Block alerts, round ends and the daily reminder.');
  const exact = native ? permissionRow('clock', 'Exact alarms', 'Ring on time while Lockin is closed.') : null;
  const full = native ? permissionRow('phone', 'Full-screen alerts', 'A block start can take the lock screen.') : null;
  const usage = native ? permissionRow('chart', 'Usage access', 'Screen time, by app.') : null;
  const access = native && state.picks.length
    ? permissionRow('shield', 'App blocking', 'Cover the apps you picked while you study.')
    : null;

  const items = [notif, exact, full, usage, access].filter(Boolean);
  const list = el('div', { class: 'film-perms' }, ...items.map((item) => item.row));
  const allBtn = el('button', { class: 'btn btn-subtle btn-block film-perms-all', type: 'button' }, 'Allow all');
  const doneLine = el('p', { class: 'film-fine is-ok', hidden: true }, 'Everything is on. Lockin can reach you.');
  const stepLine = el('p', { class: 'film-fine' },
    'Android asks one screen at a time. Come back after each and the next one is ready.');

  let notifDenied = false;

  function paintWeb() {
    /* One permission on the web: the row's own Allow is the whole list. */
    allBtn.hidden = true;
    stepLine.hidden = true;
    if (!('Notification' in window)) {
      paintPerm(notif, {
        blocked: true, blockedLabel: 'Unavailable', action: 'Why?',
        onClick: () => hint('This browser does not support notifications.'),
      });
      return;
    }
    if (!window.isSecureContext) {
      paintPerm(notif, {
        blocked: true, blockedLabel: 'Needs HTTPS', action: 'Why?',
        onClick: () => hint('Notifications need HTTPS or localhost.'),
      });
      return;
    }
    const permission = Notification.permission;
    if (permission === 'granted') {
      paintPerm(notif, { on: true });
      doneLine.hidden = false;
    } else if (permission === 'denied') {
      paintPerm(notif, {
        blocked: true, action: 'Help',
        onClick: () => hint('Allow notifications for this site in your browser settings.'),
      });
    } else {
      paintPerm(notif, {
        label: 'Allow',
        onClick: async () => {
          notif.btn.disabled = true;
          try { await Notification.requestPermission(); } catch (_) { /* denied is a valid answer */ }
          paintWeb();
        },
      });
    }
  }

  async function askNativeNotifications() {
    notif.btn.disabled = true;
    try { await requestNotifications(); } catch (_) { /* denied is a valid answer */ }
    const status = await nativeStatus();
    notifDenied = !status?.notifications;
    allBtn.disabled = false;
    await paintNative();
  }

  async function paintNative() {
    const status = await nativeStatus();
    if (!status) {
      for (const [item, open] of [
        [notif, openNotificationSettings],
        [exact, openExactAlarmSettings],
        [full, openFullScreenIntentSettings],
        [usage, openUsageAccessSettings],
        [access, openAccessibilitySettings],
      ]) {
        if (!item) continue;
        paintPerm(item, {
          blocked: true, blockedLabel: 'Unavailable', action: 'Settings',
          onClick: () => open(),
        });
      }
      allBtn.hidden = true;
      stepLine.hidden = true;
      return;
    }

    if (status.notifications) paintPerm(notif, { on: true });
    else if (notifDenied) {
      paintPerm(notif, {
        blocked: true, action: 'Settings',
        onClick: () => openNotificationSettings(),
      });
    } else {
      paintPerm(notif, { label: 'Allow', onClick: askNativeNotifications });
    }

    if (exact) {
      if (status.exact) paintPerm(exact, { on: true });
      else paintPerm(exact, { label: 'Allow', onClick: () => openExactAlarmSettings() });
    }
    if (full) {
      if (status.fullScreen) paintPerm(full, { on: true });
      else paintPerm(full, { label: 'Allow', onClick: () => openFullScreenIntentSettings() });
    }
    if (usage) {
      if (status.usage) paintPerm(usage, { on: true });
      else paintPerm(usage, { label: 'Allow', onClick: () => openUsageAccessSettings() });
    }
    if (access) {
      if (status.accessibility) paintPerm(access, { on: true });
      else paintPerm(access, { label: 'Allow', onClick: () => openAccessibilitySettings() });
    }
    state.serviceOn = Boolean(status.accessibility);

    const missing = [
      !status.notifications,
      exact && !status.exact,
      full && !status.fullScreen,
      usage && !status.usage,
      access && !status.accessibility,
    ].filter(Boolean).length;
    doneLine.hidden = missing > 0;
    allBtn.hidden = missing === 0;
    stepLine.hidden = missing === 0;
    allBtn.textContent = !status.notifications
      ? 'Allow notifications'
      : `Allow the next one${missing > 1 ? ` · ${missing} left` : ''}`;
  }

  async function allowAll() {
    if (!native) {
      if (!('Notification' in window)) return;
      allBtn.disabled = true;
      try { await Notification.requestPermission(); } catch (_) { /* denied is fine */ }
      allBtn.disabled = false;
      paintWeb();
      return;
    }
    const status = await nativeStatus();
    if (!status) return;
    if (!status.notifications) {
      await askNativeNotifications();
      return;
    }
    if (!status.exact) { openExactAlarmSettings(); return; }
    if (!status.fullScreen) { openFullScreenIntentSettings(); return; }
    if (!status.usage) { openUsageAccessSettings(); return; }
    if (access && !status.accessibility) openAccessibilitySettings();
  }
  allBtn.addEventListener('click', allowAll);
  allBtn.addEventListener('click', () => { allBtn.disabled = true; });

  const refresh = async () => {
    if (!document.contains(list)) {
      if (sceneCleanup) { sceneCleanup(); sceneCleanup = null; }
      return;
    }
    allBtn.disabled = false;
    if (native) await paintNative();
    else paintWeb();
  };
  const onVisible = () => { if (!document.hidden) refresh(); };
  addEventListener('visibilitychange', onVisible);
  sceneCleanup = () => removeEventListener('visibilitychange', onVisible);
  setTimeout(refresh, 0);

  return [
    kicker('Last, the permissions'),
    title('Let Lockin ', el('em', {}, 'reach you.')),
    lede(native
      ? 'All in one place. The clock still runs without them; blocking and exact alarms need their own switch. You can change any of this later in You → Android.'
      : 'Optional. Notifications arrive while Lockin is open.'),
    list,
    allBtn,
    stepLine,
    doneLine,
    el('p', { class: 'film-fine' }, native
      ? 'Nothing here leaves the phone. The accessibility service reads package names only — never screen content, text or keystrokes.'
      : 'Android adds app blocking and screen time. On the web, notifications need a live Lockin tab.'),
  ];
}

/* ---------- render ---------- */

const RENDERERS = {
  intro: introScene,
  exam: examScene,
  hours: hoursScene,
  apps: appsScene,
  plan: planScene,
  permissions: permissionsScene,
};

function buildScenes(replay) {
  const hasProfile = !!(state.name && state.exam && state.examDate);
  const base = replay && hasProfile ? ['intro'] : ['intro', 'exam', 'hours'];
  base.push('plan');
  /* App blocking is Android-only: on the web the picker scene would be a dead
     step that says "not here", so it is not part of that tour. */
  if (isNative) base.push('apps');
  base.push('permissions');
  return base;
}

function sceneFooter(kind) {
  if (kind === 'intro') {
    return [
      primary('Begin', () => { syncProfile(); go(idx + 1); }),
      ghost('Skip the tour', () => { finishHome(); }),
    ];
  }
  if (kind === 'plan') {
    return [
      primary('Continue', () => {
        const problem = planProblem();
        if (problem) { hint(problem); return; }
        state.planReady = true;
        remember();
        go(idx + 1);
      }),
      ghost('Back', () => go(idx - 1)),
    ];
  }
  if (kind === 'apps') {
    return [
      primary('Continue', () => go(idx + 1)),
      ghost('Back', () => go(idx - 1)),
    ];
  }
  if (kind === 'permissions') {
    return [
      primary('Open my plan', () => { finishPlan(); }),
      ghost('Back', () => go(idx - 1)),
    ];
  }
  return [];
}

function render() {
  if (sceneCleanup) { sceneCleanup(); sceneCleanup = null; }
  document.body.dataset.mode = 'onboard';
  const host = document.getElementById('view');
  host.textContent = '';

  const kind = scenes[idx];
  const bodyParts = RENDERERS[kind]();
  const footParts = sceneFooter(kind);

  const top = el('header', { class: 'film-top' },
    el('div', { class: 'film-bar' },
      idx > 0
        ? el('button', {
            class: 'film-back', 'aria-label': 'Back', innerHTML: svg('chevL', 18),
            onclick: () => go(idx - 1),
          })
        : el('div', { class: 'film-brand' }, el('i', { class: 'brand-dot' }), 'Lockin'),
      el('div', { class: 'film-bar-meta' },
        /* Personalisation can be abandoned from any step, not just the first:
           the tour is optional, and the exit should never be a secret. */
        idx > 0 && (kind === 'exam' || kind === 'hours' || kind === 'plan' || kind === 'apps')
          ? el('button', {
              class: 'film-skip', type: 'button',
              onclick: () => { finishHome(); },
            }, 'Skip')
          : null,
        el('span', { class: 'film-step' }, `${String(idx + 1).padStart(2, '0')} / ${String(scenes.length).padStart(2, '0')}`),
      ),
    ),
    el('div', { class: 'film-track' }, el('i', { style: `width:${((idx + 1) / scenes.length) * 100}%` })),
  );

  const scene = el('div', { class: 'film-scene' }, ...bodyParts);
  const body = el('div', { class: 'film-body' }, scene);
  const foot = footParts.length ? el('footer', { class: 'film-foot' }, ...footParts) : null;

  host.append(el('section', { class: 'film' }, top, body, foot));

  /* A scene change replaces the buttons that had focus. Move focus to the new
     heading so a keyboard or screen-reader user lands at the top of the scene
     instead of on the body. */
  const heading = host.querySelector('.film-title');
  if (heading) heading.focus({ preventScroll: true });
}

/* ---------- mounting ---------- */

function mount(host, params) {
  const replay = params?.replay === '1';
  if (Store.state.flags.onboarded && !replay) {
    Router.go('/home');
    return;
  }
  readProfile();
  scenes = buildScenes(replay);
  idx = 0;

  /* Resume a tour that was killed. A replay starts clean on purpose. */
  const saved = Store.state.flags.onboard;
  if (!replay && saved && typeof saved === 'object') {
    const at = scenes.indexOf(saved.step);
    if (at > 0) idx = at;
    if (Array.isArray(saved.picks)) {
      state.picks = saved.picks.filter((pkg) => typeof pkg === 'string');
    }
    if (typeof saved.study === 'boolean') state.study = saved.study;
    if (saved.plan && typeof saved.plan === 'object' && saved.plan.sameTimes) {
      state.plan = {
        ...state.plan,
        ...saved.plan,
        sameTimes: { ...state.plan.sameTimes, ...saved.plan.sameTimes },
        per: Array.isArray(saved.plan.per) && saved.plan.per.length === 7
          ? saved.plan.per.map((t) => ({ ...planDefaults(0), ...t }))
          : state.plan.per,
      };
    }
    if (typeof saved.alerts === 'boolean') state.alerts = saved.alerts;
  }

  render();
}

function unmount() {
  if (sceneCleanup) { sceneCleanup(); sceneCleanup = null; }
  document.body.dataset.mode = '';
}
