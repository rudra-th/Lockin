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
import { el, daysUntil, daysLabel, parseHM, toHM, fmtMin, nudgeAtHM, DAYS, normalizeSchedule } from '../util.js';
import { svg } from '../icons.js';
import { hint, openSheet } from '../ui.js';
import { setrow, toggle, stepper, timeField } from '../controls.js';
import {
  isNative, nativeStatus, blockingStatus, requestNotifications,
  openNotificationSettings, openAccessibilitySettings,
  openExactAlarmSettings, openFullScreenIntentSettings, openUsageAccessSettings,
  listLaunchableApps, appIcons, saveBlocking, syncStudy,
  strictStatus, openStudyYouTube, testAlarm,
} from '../native.js';
import {
  PRIMARY_EXAMS, MORE_EXAMS, MONTHS, examById, examByName, examDateFor,
  expectedYear, formatExamMonth,
} from '../exams.js';
import {
  normalizeStudy, STUDY_CHANNELS, STUDY_FLOOR_MIN, STUDY_FLOOR_MAX,
} from '../../../shared/core/study.js';
import {
  recommendedSetup, studyFloorForGoal, weekendTargetFor,
} from '../../../shared/core/setup.js';
import { brandIcon } from '../app-icons.js';
import { distractionSections } from '../distractions.js';
import { searchApps } from '../appsearch.js';
import { AI_PROVIDERS, aiConfigProblem, loadAiConfig, saveAiConfig } from '../ai.js';
import { previewTone } from '../sound.js';
import { accountState } from '../account.js';
import { RUNNING } from '../update.js';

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
  plan: null, planReady: false, planWritten: false,
  tourHadSchedules: false,
  /* Every setting the tour teaches lives in one draft, filled with the
     recommended setup on a first run. Replays start from what is already
     chosen, so nothing a student customised is overwritten. */
  setup: null,
};

let scenes = [];
let idx = 0;
let sceneCleanup = null;
let isReplay = false;

/* ---------- the setup draft ---------- */

function draftFromSettings() {
  const s = Store.state.settings || {};
  const study = normalizeStudy(s.study);
  const pomo = s.pomo || {};
  const minimums = s.minimums || {};
  const rule = Store.goalRule();
  return {
    theme: s.theme || 'dark',
    look: s.look || 'study',
    accent: s.accent || 'lime',
    wakelock: s.wakelock !== false,
    notifs: s.notifs === true,
    nudge: s.nudge !== false,
    nudgeAt: Number.isFinite(Number(s.nudgeAt)) ? Number(s.nudgeAt) : 20 * 60,
    scheduleAlarms: s.scheduleAlarms === true,
    alarmSound: s.alarmSound !== false,
    alarmVibrate: s.alarmVibrate !== false,
    alarmFullScreen: s.alarmFullScreen !== false,
    endAlerts: s.endAlerts !== false,
    alarmTone: s.alarmTone || 'bell',
    tactile: s.tactile !== false,
    remindDefault: Number.isFinite(Number(s.remindDefault)) ? Number(s.remindDefault) : 5,
    planNudge: s.planNudge !== false,
    planNudgeAt: Number.isFinite(Number(s.planNudgeAt)) ? Number(s.planNudgeAt) : 21 * 60 + 30,
    planOn: s.planOn !== false,
    pomo: {
      focus: Number(pomo.focus) || 25,
      break: Number(pomo.break) || 5,
      cycles: Number(pomo.cycles) || 3,
    },
    study: {
      youtube: study.youtube === true,
      floorMin: study.floorMin || 5,
      channels: Array.isArray(study.channels) ? [...study.channels] : [...STUDY_CHANNELS],
    },
    minimums: {
      on: minimums.on === true,
      sleep: Number(minimums.sleep) || 480,
      study: Number(minimums.study) || 360,
    },
    weekends: Boolean(rule?.days?.sat && rule?.days?.sun),
  };
}

function recommendedDraft() {
  const base = draftFromSettings();
  const rec = recommendedSetup(state.hours * 60);
  return {
    ...base,
    theme: rec.theme,
    look: rec.look,
    accent: rec.accent,
    wakelock: rec.wakelock,
    notifs: rec.notifs,
    nudge: rec.nudge,
    nudgeAt: rec.nudgeAt,
    scheduleAlarms: rec.scheduleAlarms,
    alarmSound: rec.alarmSound,
    alarmVibrate: rec.alarmVibrate,
    alarmFullScreen: rec.alarmFullScreen,
    endAlerts: rec.endAlerts,
    alarmTone: rec.alarmTone,
    tactile: rec.tactile,
    remindDefault: rec.remindDefault,
    planNudge: rec.planNudge,
    planNudgeAt: rec.planNudgeAt,
    planOn: rec.planOn,
    pomo: { ...rec.pomo },
    study: { ...base.study, youtube: rec.study.youtube, floorMin: rec.study.floorMin },
    minimums: { ...rec.minimums },
    weekends: true,
  };
}

function mergeDraft(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  const out = {
    ...base,
    pomo: { ...base.pomo },
    study: { ...base.study },
    minimums: { ...base.minimums },
  };
  for (const key of ['theme', 'look', 'accent', 'alarmTone']) {
    if (typeof saved[key] === 'string' && saved[key]) out[key] = saved[key];
  }
  for (const key of [
    'wakelock', 'notifs', 'nudge', 'scheduleAlarms', 'alarmSound', 'alarmVibrate',
    'alarmFullScreen', 'endAlerts', 'tactile', 'planNudge', 'planOn', 'weekends',
  ]) {
    if (typeof saved[key] === 'boolean') out[key] = saved[key];
  }
  for (const key of ['nudgeAt', 'remindDefault', 'planNudgeAt']) {
    if (Number.isFinite(Number(saved[key]))) out[key] = Number(saved[key]);
  }
  for (const group of ['pomo', 'study', 'minimums']) {
    const src = saved[group];
    if (!src || typeof src !== 'object') continue;
    for (const key of Object.keys(out[group])) {
      if (group === 'study' && key === 'channels') {
        if (Array.isArray(src.channels) && src.channels.length) out.study.channels = [...src.channels];
      } else if (typeof out[group][key] === 'boolean') {
        if (typeof src[key] === 'boolean') out[group][key] = src[key];
      } else if (Number.isFinite(Number(src[key]))) {
        out[group][key] = Number(src[key]);
      }
    }
  }
  return out;
}

/** Write the draft's settings into the store. Theme, look and accent update the
    document live, which is what makes the appearance scene feel immediate. */
function applySettingsDraft() {
  const d = state.setup;
  if (!d) return;
  state.study = d.study.youtube === true;
  Store.set((s) => {
    const st = s.settings;
    st.theme = d.theme;
    st.look = d.look;
    st.accent = d.accent;
    st.wakelock = d.wakelock === true;
    st.notifs = d.notifs === true;
    st.nudge = d.nudge === true;
    st.nudgeAt = d.nudgeAt;
    st.scheduleAlarms = d.scheduleAlarms === true;
    st.alarmSound = d.alarmSound === true;
    st.alarmVibrate = d.alarmVibrate === true;
    st.alarmFullScreen = d.alarmFullScreen === true;
    st.endAlerts = d.endAlerts === true;
    st.alarmTone = d.alarmTone;
    st.tactile = d.tactile === true;
    st.remindDefault = d.remindDefault;
    st.planNudge = d.planNudge === true;
    st.planNudgeAt = d.planNudgeAt;
    st.planOn = d.planOn === true;
    st.pomo = { ...d.pomo };
    st.study = normalizeStudy({
      ...st.study,
      youtube: d.study.youtube === true,
      floorMin: d.study.floorMin,
    });
    st.minimums = { ...d.minimums };
  });
}

/** Keep the weekday rule in step with the "lighter weekends" choice. */
function applyWeekends() {
  const d = state.setup;
  if (!d) return;
  const target = d.weekends ? weekendTargetFor(state.hours * 60) : 0;
  const days = Store.goalRule()?.days || {};
  if ((days.sat || 0) === target && (days.sun || 0) === target) return;
  Store.setGoalWeek('sat', target);
  Store.setGoalWeek('sun', target);
}

function commitDraft({ weekends = true } = {}) {
  applySettingsDraft();
  if (weekends) applyWeekends();
  remember();
}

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
  state.setup = isReplay ? draftFromSettings() : recommendedDraft();
  state.study = state.setup.study.youtube === true;

  const studyMin = Math.max(30, Math.min(360, Math.round((state.hours * 60) / 15) * 15));
  state.plan = {
    days: [0, 1, 2, 3, 4, 5, 6],
    study: '17:00',
    min: studyMin,
    aiOn: false,
  };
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
      setup: state.setup,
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
  if (state.setup) {
    applySettingsDraft();
    applyWeekends();
  }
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
      if (state.setup) {
        state.setup.minimums.study = studyFloorForGoal(state.hours * 60);
        applySettingsDraft();
        applyWeekends();
      }
      syncProfile();
      go(idx + 1);
    }),
  ];
}

/* ---------- plan your day ---------- */

/* Monday first, like the Plan page. `days` itself stays JS-native: 0 is Sunday. */
const PLAN_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Add minutes to "HH:MM", wrapping at midnight the way a block end does. */
function plusMinutes(hm, add) {
  const start = parseHM(hm);
  if (start == null) return hm;
  return toHM((start + add) % 1440);
}

/** What stops the plan from being written, or an empty string. */
function planProblem() {
  const p = state.plan;
  if (!Array.isArray(p.days) || !p.days.length) return 'Pick at least one study day.';
  if (parseHM(p.study) == null) return 'Add a study start time.';
  if (!(Number(p.min) > 0)) return 'Choose how long you study.';
  if (p.aiOn === true) {
    const problem = aiConfigProblem(loadAiConfig());
    if (problem) return `AI: ${problem}`;
  }
  return '';
}

/** Turn the answers into one weekly Study block. */
function planBlocks() {
  const p = state.plan;
  if (!Array.isArray(p.days) || !p.days.length || !(Number(p.min) > 0)) return [];
  const start = parseHM(p.study);
  if (start == null) return [];
  return [{
    name: 'Study',
    start: p.study,
    end: plusMinutes(p.study, Number(p.min)),
    days: [...new Set(p.days)].sort(),
    date: null,
    enabled: true,
    alarm: true,
    endAlert: true,
    remind: 5,
    kind: 'study',
    lock: state.picks.length ? 'apps' : null,
    replaces: null,
  }];
}

/** One write: the block and the Plan switch. */
function writePlan() {
  if (state.planWritten) return;
  const blocks = planBlocks();
  if (!blocks.length) return;
  state.planWritten = true;
  Store.set((s) => {
    const now = Date.now();
    for (const block of blocks) {
      /* Same cleaner the Plan page uses: the generated block is an ordinary
         block and must mean exactly what a hand-made one means. */
      const clean = normalizeSchedule({ ...block, id: uid('sch'), createdAt: now });
      if (clean) s.schedules.push(clean);
    }
    s.settings.planOn = true;
    s.settings.planSetupDone = true;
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

function aiConfigFields(cfg, onChange) {
  const wrap = el('div', { class: 'film-plan-ai-setup' });
  const provider = AI_PROVIDERS.find((x) => x.id === cfg.provider) || AI_PROVIDERS[0];
  const chips = el('div', { class: 'chips film-plan-ai-providers', role: 'group', 'aria-label': 'AI provider' });
  const keyInp = el('input', {
    class: 'inp', type: 'password', autocomplete: 'off', spellcheck: 'false',
    placeholder: provider.id === 'ollama' ? 'Not needed for Ollama' : 'Paste your API key',
    'aria-label': 'API key',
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

  const baseField = el('label', { class: 'field' }, el('span', {}, 'Endpoint'), baseInp);
  const keyField = el('label', { class: 'field' }, el('span', {}, 'API key'), keyInp);
  const hint = el('p', { class: 'film-plan-ai-hint' });

  function refresh() {
    const p = AI_PROVIDERS.find((x) => x.id === cfg.provider) || AI_PROVIDERS[0];
    for (const b of chips.querySelectorAll('[data-provider]')) {
      b.setAttribute('aria-pressed', String(b.dataset.provider === cfg.provider));
    }
    baseField.hidden = p.id !== 'custom';
    baseInp.required = p.id === 'custom';
    keyField.hidden = p.id === 'ollama';
    keyInp.placeholder = p.id === 'ollama' ? 'Not needed for Ollama' : 'Paste your API key';
    hint.textContent = `${p.keyHint}. Stored only on this device — never synced.`;
  }

  for (const p of AI_PROVIDERS) {
    chips.append(el('button', {
      class: 'chip', type: 'button', dataset: { provider: p.id },
      'aria-pressed': String(cfg.provider === p.id),
      onclick: () => {
        const switching = p.id !== cfg.provider;
        cfg.provider = p.id;
        cfg.baseUrl = p.baseUrl;
        cfg.model = p.model;
        if (switching) cfg.apiKey = '';
        baseInp.value = cfg.baseUrl;
        modelInp.value = cfg.model;
        keyInp.value = cfg.apiKey;
        saveAiConfig(cfg);
        refresh();
        onChange();
      },
    }, p.name));
  }
  keyInp.addEventListener('input', () => { cfg.apiKey = keyInp.value.trim(); saveAiConfig(cfg); });
  modelInp.addEventListener('input', () => { cfg.model = modelInp.value.trim(); saveAiConfig(cfg); });
  baseInp.addEventListener('input', () => { cfg.baseUrl = baseInp.value.trim(); saveAiConfig(cfg); });

  wrap.append(
    chips,
    keyField,
    el('label', { class: 'field' }, el('span', {}, 'Model'), modelInp),
    baseField,
    hint,
  );
  refresh();
  return wrap;
}

function planScene() {
  if (state.tourHadSchedules) return planExistingScene();

  const p = state.plan;
  const days = el('div', { class: 'film-plan-days' });
  const panel = el('div', { class: 'film-plan-panel' });
  const summary = el('p', { class: 'film-plan-summary' });
  const aiPanel = el('div', { class: 'film-plan-ai' });
  const aiSetup = el('div', { class: 'film-plan-ai-slot' });

  function paintDays() {
    days.replaceChildren();
    for (const d of PLAN_DAY_ORDER) {
      const on = p.days.includes(d);
      days.append(el('button', {
        class: 'film-plan-day',
        type: 'button',
        'aria-label': daysLabel([d]),
        'aria-pressed': String(on),
        onclick: () => {
          if (p.days.includes(d)) {
            if (p.days.length === 1) { hint('Keep at least one study day.'); return; }
            p.days = p.days.filter((x) => x !== d);
          } else {
            p.days = [...p.days, d].sort();
          }
          remember();
          paint();
        },
      }, DAYS[d]));
    }
  }

  function paintSummary() {
    const start = parseHM(p.study) == null ? '--:--' : p.study;
    const end = parseHM(p.study) == null ? '--:--' : plusMinutes(p.study, Number(p.min) || 0);
    const every = p.days.length === 7;
    summary.textContent = `${every ? 'Every day' : daysLabel(p.days)} · ${start}–${end}`;
  }

  function paintPanel() {
    const startInput = timeField('Study starts', p.study);
    startInput.classList.add('film-time');
    startInput.addEventListener('input', () => {
      p.study = startInput.value;
      remember();
      paintSummary();
    });
    startInput.addEventListener('blur', () => { remember(); paintSummary(); });
    panel.replaceChildren(
      setrow('Study starts', 'When your study block begins.', startInput),
      setrow('Study for', 'The length of each study block.', stepper(
        () => p.min,
        (v) => { p.min = v; remember(); paintSummary(); },
        { lo: 15, hi: 360, step: 15, fmt: (v) => fmtMin(v) },
      )),
    );
  }

  function paintAi() {
    aiPanel.replaceChildren();
    const choices = el('div', { class: 'film-plan-shape film-plan-ai-shape' },
      el('button', {
        type: 'button', 'aria-pressed': String(p.aiOn === true),
        onclick: () => { p.aiOn = true; remember(); paintAi(); },
      }, 'Connect AI'),
      el('button', {
        type: 'button', 'aria-pressed': String(p.aiOn !== true),
        onclick: () => { p.aiOn = false; remember(); paintAi(); },
      }, 'Not now'));
    aiPanel.append(
      el('p', { class: 'film-plan-ai-title' }, 'Want to talk and plan with AI?'),
      el('p', { class: 'film-plan-ai-desc' }, 'Optional. Adds Plan with AI to the Plan page. On the phone, tap the mic on your keyboard to dictate.'),
      choices,
    );
    if (p.aiOn === true) {
      const cfg = loadAiConfig();
      aiSetup.replaceChildren(aiConfigFields(cfg, () => { remember(); }));
      aiPanel.append(aiSetup);
    } else {
      aiSetup.replaceChildren();
    }
  }

  function paint() {
    paintDays();
    paintPanel();
    paintSummary();
    paintAi();
  }

  paint();

  return [
    kicker('Plan your day'),
    title('Give the day ', el('em', {}, 'a shape.')),
    lede('Pick your study days, when you start and how long you go. This becomes one weekly Study block; change it any time on the Plan page.'),
    el('div', { class: 'film-sublabel' }, 'Study days'),
    days,
    panel,
    summary,
    aiPanel,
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
              if (state.setup) state.setup.study.youtube = state.study === true;
              btn.setAttribute('aria-checked', String(state.study === true));
              if (state.setup) commitDraft({ weekends: false });
              else remember();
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

/* ---------- settings scenes ---------- */

const FILM_LOOKS = [
  { id: 'study', name: 'Study', desc: 'Fraunces, black glass. The default.' },
  { id: 'warm', name: 'Warm', desc: 'Brass light, warm charcoal.' },
  { id: 'nocturne', name: 'Nocturne', desc: 'Inter and mono, tighter radii.' },
  { id: 'momentum', name: 'Momentum', desc: 'A big ring, pill controls, more glow.' },
];
const FILM_ACCENTS = ['lime', 'brass', 'violet', 'amber', 'cyan', 'rose'];
const FILM_THEMES = [['system', 'System'], ['dark', 'Dark'], ['dim', 'Dim']];
const FILM_TONES = [['bell', 'Bell'], ['soft', 'Soft'], ['pulse', 'Pulse']];

function capWord(word) {
  return String(word || '').charAt(0).toUpperCase() + String(word || '').slice(1);
}

function lookName(id) {
  return FILM_LOOKS.find((l) => l.id === id)?.name || 'Study';
}

function themeName(id) {
  return FILM_THEMES.find((t) => t[0] === id)?.[1] || 'Dark';
}

function filmChip(text, tone = '') {
  return el('span', { class: 'film-chip' + (tone ? ' is-' + tone : '') }, text);
}

function filmCardHead(iconName, title, meta) {
  return el('div', { class: 'film-card-head' },
    el('span', { class: 'film-card-ico', 'aria-hidden': 'true', innerHTML: svg(iconName, 17) }),
    el('span', { class: 'film-card-title' }, title),
    meta ? el('span', { class: 'film-card-meta' }, meta) : null);
}

function lookScene() {
  const d = state.setup;
  const stage = el('div', { class: 'film-look-stage' });
  const lookGrid = el('div', { class: 'look-grid film-look-grid', role: 'group', 'aria-label': 'Look' });
  const accentRow = el('div', { class: 'accent-row film-accent-row', role: 'group', 'aria-label': 'Accent' });
  const themeSeg = el('div', { class: 'segmented film-seg', role: 'group', 'aria-label': 'Canvas' });

  function paintStage() {
    stage.replaceChildren(
      el('div', { class: 'film-look-orb' },
        el('span', { class: 'film-look-aa' }, 'Aa'),
        el('i', { class: 'film-look-spark' })),
      el('div', { class: 'film-look-meta' },
        el('b', {}, lookName(d.look)),
        el('span', {}, capWord(d.accent) + ' accent · ' + themeName(d.theme) + ' canvas')));
  }

  function paintLook() {
    for (const b of lookGrid.children) {
      const on = b.dataset.lookPick === d.look;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
    }
  }

  function paintAccent() {
    for (const b of accentRow.children) {
      const on = b.dataset.accentPick === d.accent;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
    }
  }

  function paintTheme() {
    for (const b of themeSeg.children) {
      b.setAttribute('aria-pressed', String(b.dataset.themePick === d.theme));
    }
  }

  for (const look of FILM_LOOKS) {
    lookGrid.append(el('button', {
      class: 'look-opt film-look-opt', type: 'button', dataset: { lookPick: look.id },
      'aria-pressed': String(d.look === look.id),
      onclick: () => {
        d.look = look.id;
        commitDraft({ weekends: false });
        paintLook();
        paintStage();
      },
    },
      el('span', { class: 'look-thumb', 'data-preview': look.id }),
      el('span', { class: 'look-copy' }, el('b', {}, look.name), el('span', {}, look.desc)),
      look.id === 'study' ? el('span', { class: 'look-tag' }, 'Default') : null));
  }

  for (const accent of FILM_ACCENTS) {
    accentRow.append(el('button', {
      class: 'accent-dot film-accent-dot', type: 'button', dataset: { pick: accent, accentPick: accent },
      'aria-pressed': String(d.accent === accent),
      'aria-label': capWord(accent) + ' accent',
      onclick: () => {
        d.accent = accent;
        commitDraft({ weekends: false });
        paintAccent();
        paintStage();
      },
    }, el('span', { class: 'film-accent-check', 'aria-hidden': 'true', innerHTML: svg('check', 15) })));
  }

  for (const [id, label] of FILM_THEMES) {
    themeSeg.append(el('button', {
      class: 'seg-btn', type: 'button', dataset: { themePick: id },
      'aria-pressed': String(d.theme === id),
      onclick: () => {
        d.theme = id;
        commitDraft({ weekends: false });
        paintTheme();
        paintStage();
      },
    }, label));
  }

  paintStage();
  return [
    kicker('The room you study in'),
    title('Make it ', el('em', {}, 'yours.')),
    lede('Pick a look, an accent and a canvas. The whole app changes as you tap — nothing to save.'),
    stage,
    el('div', { class: 'film-sublabel' }, 'Look'),
    lookGrid,
    el('div', { class: 'film-sublabel' }, 'Accent'),
    accentRow,
    el('div', { class: 'film-sublabel' }, 'Canvas'),
    themeSeg,
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('user', 'Your name and exam', 'optional'),
      el('p', {}, 'You can add a name and an exam countdown later in You → Profile. Nothing here needs an account.')),
  ];
}

function focusScene() {
  const d = state.setup;
  const goal = state.hours * 60;
  const wkValue = el('span', { class: 'film-inline-readout' });
  const studyPanel = el('div', { class: 'film-panel' });
  const sample = el('div', { class: 'film-chip-row' },
    ...STUDY_CHANNELS.slice(0, 3).map((ch) => filmChip(ch)),
    filmChip('+' + Math.max(0, STUDY_CHANNELS.length - 3) + ' more'));

  function paintWeekend() {
    wkValue.textContent = d.weekends
      ? fmtMin(weekendTargetFor(goal)) + ' on Sat & Sun'
      : 'Same ' + fmtMin(goal) + ' every day';
    const btn = weekendSwitch;
    if (btn) btn.setAttribute('aria-checked', String(d.weekends));
  }

  const weekendSwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.weekends),
    'aria-label': 'Lighter weekends',
    onclick: () => {
      d.weekends = !d.weekends;
      commitDraft();
      paintWeekend();
    },
  });

  const studySwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.study.youtube === true),
    'aria-label': 'Study only YouTube', dataset: { studyYoutube: '1' },
    onclick: () => {
      d.study.youtube = !d.study.youtube;
      commitDraft({ weekends: false });
      studySwitch.setAttribute('aria-checked', String(d.study.youtube === true));
    },
  });

  const floorStepper = stepper(
    () => d.study.floorMin,
    (v) => { d.study.floorMin = v; commitDraft({ weekends: false }); },
    { lo: STUDY_FLOOR_MIN, hi: STUDY_FLOOR_MAX, step: 1, suffix: 'm' });

  studyPanel.append(
    setrow('Study only', 'YouTube without Shorts, the feed or comments. Only listed channels and Education videos.', studySwitch),
    setrow('Minimum length', 'Shorter videos never count as study.', floorStepper),
    el('div', { class: 'film-panel-foot' }, sample),
    isNative
      ? el('div', { class: 'film-panel-foot' },
          el('p', { class: 'film-fine' }, 'With blocking on, the YouTube app opens this instead.'),
          el('button', {
            class: 'btn btn-subtle btn-sm film-inline-btn', type: 'button',
            onclick: () => openStudyYouTube(),
          }, el('span', { class: 'film-btn-ico', innerHTML: svg('play', 15) }), 'Open study YouTube'))
      : el('p', { class: 'film-fine film-panel-foot' }, STUDY_CHANNELS.length + ' study channels ship already listed. Add or remove any in You → Focus.'));

  return [
    kicker('The daily bar, tuned'),
    title('A target you can ', el('em', {}, 'keep.')),
    lede('Your daily target is ' + fmtMin(goal) + '. These choices make the rest of the week fit around it.'),
    el('div', { class: 'film-panel' },
      setrow('Lighter weekends', 'Saturday and Sunday aim for half the weekday bar.', weekendSwitch),
      el('div', { class: 'film-panel-foot' }, wkValue)),
    el('div', { class: 'film-sublabel' }, 'Study only YouTube'),
    studyPanel,
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('plus', 'Add focus time by hand', '1m – 12h'),
      el('p', {}, 'Already studied away from the timer? Log a finished session in one tap from Focus or Progress. It counts toward the same day.')),
    el('p', { class: 'film-fine' }, 'Weekday targets, channel list and manual sessions all live in You → Focus.'),
  ];
}

function rhythmScene() {
  const d = state.setup;
  const ring = el('div', { class: 'film-ring' });
  const ringCenter = el('div', { class: 'film-ring-center' });
  ring.append(ringCenter);

  function paintRing() {
    const p = d.pomo;
    const total = Math.max(1, p.focus + p.break);
    const pct = Math.round((p.focus / total) * 100);
    ring.style.setProperty('--p', pct + '%');
    ringCenter.replaceChildren(
      el('b', {}, p.focus + 'm'),
      el('span', {}, p.cycles + (p.cycles === 1 ? ' round' : ' rounds')),
      el('i', {}, p.break + 'm break'));
  }

  const nudgeRow = setrow('Daily focus nudge',
    'A gentle reminder if today’s bar is still open.',
    null);
  const nudgeControl = toggle(
    () => d.nudge,
    () => {
      d.nudge = !d.nudge;
      commitDraft({ weekends: false });
      paintNudge();
    });
  nudgeRow.append(nudgeControl);
  const timeRow = setrow('Nudge time', 'When the evening check-in arrives.',
    stepper(
      () => d.nudgeAt,
      (v) => { d.nudgeAt = v; commitDraft({ weekends: false }); },
      { lo: 0, hi: 23 * 60 + 30, step: 30, fmt: (v) => nudgeAtHM(v) }));

  function paintNudge() {
    nudgeControl.setAttribute('aria-checked', String(d.nudge === true));
    timeRow.hidden = !d.nudge;
  }

  const notifSwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.notifs === true),
    'aria-label': 'Session notifications',
    onclick: () => {
      d.notifs = !d.notifs;
      commitDraft({ weekends: false });
      notifSwitch.setAttribute('aria-checked', String(d.notifs === true));
      if (d.notifs) {
        if (isNative) Promise.resolve(requestNotifications()).catch(() => {});
        else if ('Notification' in window && Notification.permission === 'default') {
          try { Promise.resolve(Notification.requestPermission()).catch(() => {}); } catch (_) { /* optional */ }
        }
      }
    },
  });

  paintRing();
  paintNudge();
  return [
    kicker('The rhythm of a session'),
    title('Focus, then ', el('em', {}, 'breathe.')),
    lede('Pomodoro splits work into rounds with a real break between them. Pick a rhythm that feels sustainable.'),
    el('div', { class: 'film-rhythm' },
      ring,
      el('div', { class: 'film-panel film-rhythm-panel' },
        setrow('Focus round', 'Length of one work round.', stepper(
          () => d.pomo.focus,
          (v) => { d.pomo.focus = v; commitDraft({ weekends: false }); paintRing(); },
          { lo: 5, hi: 180, step: 5, suffix: 'm' })),
        setrow('Break', 'The pause between rounds.', stepper(
          () => d.pomo.break,
          (v) => { d.pomo.break = v; commitDraft({ weekends: false }); paintRing(); },
          { lo: 1, hi: 60, step: 1, suffix: 'm' })),
        setrow('Rounds', 'Before the long break.', stepper(
          () => d.pomo.cycles,
          (v) => { d.pomo.cycles = v; commitDraft({ weekends: false }); paintRing(); },
          { lo: 1, hi: 9, step: 1 })))),
    el('div', { class: 'film-sublabel' }, 'While you focus'),
    el('div', { class: 'film-panel' },
      setrow('Keep screen awake', 'The display stays on while a session runs.',
        toggle(() => d.wakelock, () => { d.wakelock = !d.wakelock; commitDraft({ weekends: false }); })),
      setrow('Session notifications', 'A quiet banner shows what you are working on.',
        notifSwitch),
      nudgeRow,
      timeRow),
    el('p', { class: 'film-fine' }, isNative
      ? 'Notifications ask for Android permission the first time a session needs them.'
      : 'On the web, notifications arrive only while a Lockin tab is open.'),
  ];
}

function alertsScene() {
  const d = state.setup;
  const wave = el('div', { class: 'film-wave', 'aria-hidden': 'true' },
    ...Array.from({ length: 13 }, (_, i) => el('i', { style: '--i:' + i })));
  const soundPanel = el('div', { class: 'film-panel film-sound-panel' });
  const toneSeg = el('div', { class: 'segmented film-seg film-tone-seg', role: 'group', 'aria-label': 'Alarm tone' });
  const nativeBox = el('div', { class: 'film-panel film-status-panel' });
  const alertSwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.scheduleAlarms === true),
    'aria-label': 'Plan alerts',
    onclick: () => {
      d.scheduleAlarms = !d.scheduleAlarms;
      commitDraft({ weekends: false });
      paintAlerts();
      if (d.scheduleAlarms) {
        if (isNative) Promise.resolve(requestNotifications()).catch(() => {});
        else if ('Notification' in window && Notification.permission === 'default') {
          try { Promise.resolve(Notification.requestPermission()).catch(() => {}); } catch (_) { /* optional */ }
        }
      }
    },
  });

  function paintAlerts() {
    alertSwitch.setAttribute('aria-checked', String(d.scheduleAlarms === true));
    soundPanel.hidden = !d.scheduleAlarms;
  }

  function paintTone() {
    for (const b of toneSeg.children) {
      b.setAttribute('aria-pressed', String(b.dataset.tone === d.alarmTone));
    }
  }

  for (const [id, label] of FILM_TONES) {
    toneSeg.append(el('button', {
      class: 'seg-btn', type: 'button', dataset: { tone: id },
      'aria-pressed': String(d.alarmTone === id),
      onclick: () => {
        d.alarmTone = id;
        previewTone(id);
        commitDraft({ weekends: false });
        paintTone();
      },
    }, label));
  }

  function toggleRow(label, desc, key) {
    return setrow(label, desc, toggle(() => d[key] === true, () => {
      d[key] = !d[key];
      commitDraft({ weekends: false });
    }));
  }

  soundPanel.append(
    toggleRow('Alert when a session ends', 'A sound and a line when the timer finishes.', 'endAlerts'),
    toggleRow('Alarm sound', 'Play a tone when a block starts.', 'alarmSound'),
    toggleRow('Vibrate', 'A short pattern under alarms.', 'alarmVibrate'),
    toggleRow('Tactile taps', 'A whisper of a click under controls.', 'tactile'),
    ...(isNative ? [toggleRow('Full-screen alert', 'Shows the alert over a locked screen.', 'alarmFullScreen')] : []),
    setrow('Alarm tone', 'Tap to hear it.', toneSeg),
    setrow('Default reminder', 'For a new block; each block can change it.', stepper(
      () => d.remindDefault,
      (v) => { d.remindDefault = v; commitDraft({ weekends: false }); },
      { lo: 0, hi: 30, step: 5, fmt: (v) => (v ? v + ' min before' : 'Off') })),
  );

  if (isNative) {
    const rows = [];
    const statusItems = [
      ['Notifications', 'openNotificationSettings'],
      ['Exact alarms', 'openExactAlarmSettings'],
      ['Full-screen alerts', 'openFullScreenIntentSettings'],
    ];
    for (const [label, kind] of statusItems) {
      const pill = el('span', { class: 'film-perm-pill is-off' }, '…');
      const btn = el('button', {
        class: 'btn btn-subtle btn-sm', type: 'button',
        onclick: () => {
          if (kind === 'openNotificationSettings') openNotificationSettings();
          else if (kind === 'openExactAlarmSettings') openExactAlarmSettings();
          else openFullScreenIntentSettings();
        },
      }, 'Open');
      rows.push({ label, pill });
      nativeBox.append(el('div', { class: 'film-perm' },
        el('span', { class: 'film-perm-icon', 'aria-hidden': 'true', innerHTML: svg('bell', 18) }),
        el('div', { class: 'film-perm-txt' }, el('b', {}, label), el('span', {}, 'Android permission for alerts.')),
        el('div', { class: 'film-perm-act' }, pill, btn)));
    }
    nativeBox.append(el('div', { class: 'film-panel-foot film-act-row' },
      el('button', {
        class: 'btn btn-subtle btn-sm film-inline-btn', type: 'button',
        onclick: () => { Promise.resolve(testAlarm()).catch(() => {}); },
      }, el('span', { class: 'film-btn-ico', innerHTML: svg('play', 15) }), 'Test an alert')));
    const refresh = async () => {
      const status = await nativeStatus();
      if (!status) return;
      const stateOf = (label) => {
        if (label === 'Notifications') return Boolean(status.notifications);
        if (label === 'Exact alarms') return Boolean(status.exact);
        return Boolean(status.fullScreen);
      };
      for (const row of rows) {
        const on = stateOf(row.label);
        row.pill.textContent = on ? 'On' : 'Off';
        row.pill.classList.toggle('is-off', !on);
      }
    };
    const onVisible = () => { if (!document.hidden) refresh(); };
    addEventListener('visibilitychange', onVisible);
    const prevCleanup = sceneCleanup;
    sceneCleanup = () => {
      removeEventListener('visibilitychange', onVisible);
      if (prevCleanup) prevCleanup();
    };
    setTimeout(refresh, 0);
  } else {
    nativeBox.append(filmCardHead('bell', 'Rings while Lockin is open', 'web'),
      el('p', {}, 'The Android app rings when it is closed. On the web, exact and full-screen alarms need the installed app.'));
  }

  paintAlerts();
  return [
    kicker('Never miss a block'),
    title('A bell that ', el('em', {}, 'reaches you.')),
    lede('Plan alerts combine reminders, a sound and vibration. Every one is on by default so a new plan works straight away.'),
    wave,
    el('div', { class: 'film-panel' },
      setrow('Plan alerts', 'Reminders and alarms for every block in your plan.', alertSwitch)),
    soundPanel,
    nativeBox,
    el('p', { class: 'film-fine' }, 'Change all of this under You → Plan. Individual blocks can override the defaults in the editor.'),
  ];
}

function boundsScene() {
  const d = state.setup;
  const bar = el('div', { class: 'film-daybar', 'aria-hidden': 'true' },
    el('i', { class: 'is-sleep', style: 'width:33%' }),
    el('i', { class: 'is-study', style: 'width:25%' }),
    el('i', { class: 'is-free', style: 'width:42%' }));
  const legend = el('div', { class: 'film-daybar-legend' });
  const timeInp = timeField('Bedtime nudge time', nudgeAtHM(d.planNudgeAt));
  timeInp.classList.add('film-time-input');
  timeInp.addEventListener('change', () => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(timeInp.value.trim());
    if (!m) { timeInp.value = nudgeAtHM(d.planNudgeAt); return; }
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) { timeInp.value = nudgeAtHM(d.planNudgeAt); return; }
    d.planNudgeAt = h * 60 + min;
    timeInp.value = nudgeAtHM(d.planNudgeAt);
    commitDraft({ weekends: false });
  });
  const nudgeSwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.planNudge !== false),
    'aria-label': 'Bedtime nudge',
    onclick: () => {
      d.planNudge = !d.planNudge;
      commitDraft({ weekends: false });
      paintNudge();
    },
  });
  const minSwitch = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(d.minimums.on === true),
    'aria-label': 'Night minimums',
    onclick: () => {
      d.minimums.on = !d.minimums.on;
      commitDraft({ weekends: false });
      paintMinimums();
    },
  });
  const minBody = el('div', { class: 'film-panel film-min-body' },
    setrow('Sleep floor', 'Hours reserved for sleep.', stepper(
      () => d.minimums.sleep,
      (v) => { d.minimums.sleep = v; commitDraft({ weekends: false }); paintLegend(); },
      { lo: 360, hi: 600, step: 30, fmt: (v) => fmtMin(v) })),
    setrow('Study floor', 'Minimum study time before the day ends.', stepper(
      () => d.minimums.study,
      (v) => { d.minimums.study = v; commitDraft(); paintLegend(); },
      { lo: 60, hi: 600, step: 30, fmt: (v) => fmtMin(v) })),
    el('p', { class: 'film-fine film-panel-foot' }, 'Counts the blocks you tag as Sleep or Study. A floor, not a target. Tag blocks in the editor.'));

  function paintLegend() {
    legend.replaceChildren(
      el('span', { class: 'film-legend-item' }, el('i', { class: 'is-sleep' }), fmtMin(d.minimums.sleep) + ' sleep'),
      el('span', { class: 'film-legend-item' }, el('i', { class: 'is-study' }), fmtMin(d.minimums.study) + ' study'),
      el('span', { class: 'film-legend-item' }, el('i', { class: 'is-free' }), 'the rest of the day'));
  }

  function paintNudge() {
    nudgeSwitch.setAttribute('aria-checked', String(d.planNudge !== false));
    timeInp.disabled = d.planNudge === false;
    timeInp.closest('.setrow')?.classList.toggle('is-off', d.planNudge === false);
  }

  function paintMinimums() {
    minSwitch.setAttribute('aria-checked', String(d.minimums.on === true));
    minBody.classList.toggle('is-off', d.minimums.on !== true);
  }

  const quickTimes = el('div', { class: 'film-chip-row' },
    ...['20:30', '21:30', '22:30'].map((label) => el('button', {
      class: 'film-chipbtn', type: 'button',
      onclick: () => {
        const m = parseHM(label);
        if (m == null) return;
        d.planNudgeAt = m;
        timeInp.value = label;
        commitDraft({ weekends: false });
      },
    }, label)));

  paintLegend();
  paintNudge();
  paintMinimums();
  return [
    kicker('Guard the edges of the day'),
    title('Sleep and study have ', el('em', {}, 'floors.')),
    lede('A bedtime nudge arrives only when tomorrow has no blocks yet. Minimums keep sleep and study from being squeezed out.'),
    el('div', { class: 'film-card film-bounds-visual' },
      bar,
      legend),
    el('div', { class: 'film-panel' },
      setrow('Bedtime nudge', 'Only when tomorrow has no blocks.', nudgeSwitch),
      setrow('At', 'A quiet prompt to shape tomorrow.', timeInp),
      el('div', { class: 'film-panel-foot' }, quickTimes)),
    el('div', { class: 'film-panel' },
      setrow('Night minimums', 'Set floors for sleep and study.', minSwitch)),
    minBody,
    el('p', { class: 'film-fine' }, 'Both the nudge and the minimums can be changed later in You → Plan.'),
  ];
}

function handsetScene() {
  const nfcSamples = ['Focus 25m', 'Focus 50m', 'Pomodoro', 'Stopwatch', 'Open plan', 'Open website'];
  const widgetGroups = [
    ['Daily', 'Today, Focus now, Streak & week, Today’s tasks'],
    ['Plan & study', 'Timetable, Next block, Exam countdown'],
    ['Glance & shortcuts', 'Screen time, Study actions'],
  ];
  if (!isNative) {
    return [
      kicker('The handset'),
      title('Carry Lockin in your ', el('em', {}, 'pocket.')),
      lede('Everything works in this browser. The Android app adds app blocking, closed-app alarms, widgets and NFC tags.'),
      el('div', { class: 'film-card film-apk-card' },
        el('div', { class: 'film-apk-phone', 'aria-hidden': 'true' },
          el('i', { class: 'film-apk-notch' }),
          el('i', { class: 'film-apk-ring' }),
          el('span', {}, 'Lockin')),
        el('div', { class: 'film-apk-copy' },
          el('b', {}, 'Lockin for Android'),
          el('span', {}, 'APK · free · no store needed')),
        el('a', {
          class: 'btn btn-subtle btn-block film-inline-btn', href: '/downloads/lockin.apk', download: '',
        }, el('span', { class: 'film-btn-ico', innerHTML: svg('download', 15) }), 'Download for Android')),
      el('div', { class: 'film-list' },
        ...[
          ['shield', 'App blocking', 'Cover chosen apps while a session runs.'],
          ['bell', 'Closed-app alerts', 'Exact alarms and full-screen alerts.'],
          ['spark', 'Widgets', 'Focus now, next block and study shortcuts on the home screen.'],
          ['phone', 'NFC tags', 'Tap a tag to start focus, a pomodoro or the timer.'],
          ['book', 'Screen time', 'Per-app foreground time, stored on the phone.'],
        ].map(([icon, title, desc]) => el('div', { class: 'film-list-row' },
          el('span', { class: 'film-list-ico', 'aria-hidden': 'true', innerHTML: svg(icon, 17) }),
          el('span', { class: 'film-list-txt' }, el('b', {}, title), el('span', {}, desc))))),
      el('p', { class: 'film-fine' }, 'The APK lives in the repo under downloads/. Install it once; updates are checked inside You → About.'),
    ];
  }

  const permList = el('div', { class: 'film-perms film-handset-perms' });
  const rows = [];
  function permRow(icon, label, desc, open) {
    const pill = el('span', { class: 'film-perm-pill is-off' }, '…');
    const btn = el('button', {
      class: 'btn btn-subtle btn-sm', type: 'button',
      onclick: open,
    }, 'Open');
    rows.push({ label, pill });
    permList.append(el('div', { class: 'film-perm' },
      el('span', { class: 'film-perm-icon', 'aria-hidden': 'true', innerHTML: svg(icon, 18) }),
      el('div', { class: 'film-perm-txt' }, el('b', {}, label), el('span', {}, desc)),
      el('div', { class: 'film-perm-act' }, pill, btn)));
  }
  permRow('bell', 'Notifications', 'Session banners and closed-app alerts.', () => openNotificationSettings());
  permRow('lock', 'Accessibility service', 'Sees which app is in front so blocking works. Never reads content, text or keystrokes.', () => openAccessibilitySettings());
  permRow('book', 'Usage access', 'Reads per-app foreground time for screen time.', () => openUsageAccessSettings());
  permRow('shield', 'Uninstall lock', 'Blocks uninstall while Lockin stays on this phone.', () => openAccessibilitySettings());

  const refresh = async () => {
    const status = await nativeStatus();
    if (status) {
      for (const row of rows) {
        let on = false;
        if (row.label === 'Notifications') on = Boolean(status.notifications);
        else if (row.label === 'Accessibility service') on = Boolean(status.accessibility);
        else if (row.label === 'Usage access') on = Boolean(status.usage);
        else if (row.label === 'Uninstall lock') {
          const strict = await strictStatus();
          on = Boolean(strict?.keepInstalled);
          row.pill.textContent = on ? 'On' : (strict?.deviceOwner ? 'Off' : 'Not set');
          row.pill.classList.toggle('is-off', !on);
          continue;
        }
        row.pill.textContent = on ? 'On' : 'Off';
        row.pill.classList.toggle('is-off', !on);
      }
    }
  };
  const onVisible = () => { if (!document.hidden) refresh(); };
  addEventListener('visibilitychange', onVisible);
  const prevCleanup = sceneCleanup;
  sceneCleanup = () => {
    removeEventListener('visibilitychange', onVisible);
    if (prevCleanup) prevCleanup();
  };
  setTimeout(refresh, 0);

  return [
    kicker('The handset'),
    title('Blocking, widgets and ', el('em', {}, 'tags.')),
    lede('These are the Android-only extras. Permissions were asked a moment ago; this is the live state, and you can reopen any of them later in You → Android.'),
    permList,
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('spark', 'Home screen widgets', '3 groups'),
      el('div', { class: 'film-widget-groups' },
        ...widgetGroups.map(([title, items]) => el('div', { class: 'film-widget-row' },
          el('b', {}, title), el('span', {}, items))))),
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('phone', 'NFC tags', 'one tap'),
      el('p', {}, 'Write a tag with a curated action — no typing. Tap it later to start focus, a pomodoro, the timer or open a page.'),
      el('div', { class: 'film-chip-row' }, ...nfcSamples.map((label) => filmChip(label)))),
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('shield', 'Keep installed', 'device owner'),
      el('p', {}, 'Device owner is optional. Turning on Keep installed stops the uninstall button and is managed from You → Android.')),
    el('p', { class: 'film-fine' }, 'Accessibility reads package names only — never screen content, text or keystrokes.'),
  ];
}

function accountScene() {
  const account = accountState();
  const trial = Boolean(account.trial);
  const name = account.user?.name || account.user?.email || (trial ? 'Demo week' : '');
  const statusTitle = trial ? 'Demo week · local only'
    : account.user ? 'Signed in' : 'Signed out · fully offline';
  const statusCopy = trial
    ? 'Everything you do in the demo week stays on this phone. Sign in when you want sync across devices.'
    : account.user
      ? (name ? name + ' · ' : '') + 'Your plan, settings and focus history sync across signed-in devices.'
      : 'Lockin works without an account. Sign in only when you want the same plan on another device.';

  return [
    kicker('The cloud, optional'),
    title('Sync only if ', el('em', {}, 'you want it.')),
    lede('No account is needed for anything. Signing in with Google adds sync, a pairing code for the browser, and a shared space.'),
    el('div', { class: 'film-card film-cloud-card' },
      el('div', { class: 'film-cloud-diagram', 'aria-hidden': 'true' },
        el('span', { class: 'film-cloud-dev' }, el('i', { class: 'film-cloud-ico', innerHTML: svg('phone', 18) }), 'Phone'),
        el('span', { class: 'film-cloud-line' }, el('i'), el('i'), el('i')),
        el('span', { class: 'film-cloud-node' }, el('i', { class: 'film-cloud-ico', innerHTML: svg('cloud', 18) }), 'Cloud'),
        el('span', { class: 'film-cloud-line is-b' }, el('i'), el('i'), el('i')),
        el('span', { class: 'film-cloud-dev' }, el('i', { class: 'film-cloud-ico', innerHTML: svg('book', 18) }), 'Browser')),
      el('div', { class: 'film-cloud-status' },
        el('b', {}, statusTitle),
        el('span', {}, statusCopy))),
    el('div', { class: 'film-list' },
      ...[
        ['cloud', 'Sync now', 'Google sign-in mirrors settings, plan, tasks and focus history.'],
        ['book', 'Pairing code', 'Connects the browser extension so study-only YouTube works.'],
        ['user', 'Shared space', 'Share a plan with a study partner; revoke any device from You → Account.'],
        ['trash', 'Delete cloud data', 'Remove the cloud copy at any time without touching this phone.'],
      ].map(([icon, title, desc]) => el('div', { class: 'film-list-row' },
        el('span', { class: 'film-list-ico', 'aria-hidden': 'true', innerHTML: svg(icon, 17) }),
        el('span', { class: 'film-list-txt' }, el('b', {}, title), el('span', {}, desc))))),
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('message', 'Tell us what to fix', 'You → Feedback'),
      el('p', {}, 'Share an idea or report a problem. Sign in to send it, then follow every reply under Your requests.')),
    el('p', { class: 'film-fine' }, 'Account controls live under You → Account. Signing out never deletes local data.'),
  ];
}

function recordScene() {
  return [
    kicker('Yours to keep'),
    title('Your record, ', el('em', {}, 'portable.')),
    lede('Everything you put into Lockin can leave with you. Export a backup, a readable copy, or a calendar file for your plan.'),
    el('div', { class: 'film-list' },
      ...[
        ['download', 'Export backup', 'One JSON file with every setting and session. Restore it on any device.'],
        ['book', 'Plain JSON', 'Human-readable data without device keys or pairing codes.'],
        ['calendar', 'Plan as .ics', 'Drop your timetable into any calendar app.'],
        ['refresh', 'Restore backup', 'Import a backup file and pick up exactly where you left off.'],
        ['trash', 'Erase all data', 'Wipe local Lockin data and return to the start.'],
        ['phone', 'Install as app', 'Add Lockin to your home screen when the browser offers it.'],
      ].map(([icon, title, desc]) => el('div', { class: 'film-list-row' },
        el('span', { class: 'film-list-ico', 'aria-hidden': 'true', innerHTML: svg(icon, 17) }),
        el('span', { class: 'film-list-txt' }, el('b', {}, title), el('span', {}, desc))))),
    el('div', { class: 'film-card film-note-card' },
      filmCardHead('spark', 'Updates & about', RUNNING),
      el('p', {}, 'Lockin checks for a new build from You → About. Nothing in beta right now. Version ' + RUNNING + ' at lockin.surge.sh, made by Rudra.'),
      el('p', { class: 'film-fine' }, 'You can rerun this tour any time from You → Data. Your current choices are kept.')),
    el('p', { class: 'film-fine' }, 'Data tools live under You → Data. Nothing is uploaded unless you sign in and turn sync on.'),
  ];
}

function finaleScene() {
  const d = state.setup;
  const checkItems = [
    lookName(d.look) + ' look · ' + capWord(d.accent) + ' accent · ' + themeName(d.theme) + ' canvas',
    'Daily target ' + fmtMin(state.hours * 60)
      + (d.weekends ? ' · weekends ' + fmtMin(weekendTargetFor(state.hours * 60)) : ' · same every day'),
    'Study only YouTube ' + (d.study.youtube ? 'on' : 'off') + ' · floor ' + d.study.floorMin + 'm',
    'Pomodoro ' + d.pomo.focus + 'm focus / ' + d.pomo.break + 'm break × ' + d.pomo.cycles,
    'Plan alerts ' + (d.scheduleAlarms ? 'on · ' + capWord(d.alarmTone) + ' tone' : 'off')
      + ' · reminder ' + (d.remindDefault ? d.remindDefault + ' min before' : 'off'),
    'Bedtime nudge ' + (d.planNudge ? 'at ' + nudgeAtHM(d.planNudgeAt) : 'off')
      + ' · minimums ' + (d.minimums.on ? fmtMin(d.minimums.sleep) + ' sleep / ' + fmtMin(d.minimums.study) + ' study' : 'off'),
    isNative
      ? 'App blocking ' + (state.picks.length ? state.picks.length + ' app' + (state.picks.length === 1 ? '' : 's') + ' picked' : 'ready') + ' · permissions asked'
      : 'Notifications ' + (d.notifs ? 'on' : 'off') + ' · browser ready',
  ];
  const orb = el('div', { class: 'film-finale-orb', 'aria-hidden': 'true', innerHTML:
    '<svg viewBox="0 0 96 96" class="film-finale-svg">'
    + '<circle cx="48" cy="48" r="42" class="film-finale-ring"/>'
    + '<circle cx="48" cy="48" r="42" class="film-finale-arc"/>'
    + '<path d="M29 49l13 13 25-27" class="film-finale-check"/>'
    + '</svg>' });

  return [
    kicker('Locked in'),
    title('You are ', el('em', {}, 'set.')),
    lede('Recommended choices are already applied. Everything below is live — and every line can be changed later in You → Settings.'),
    orb,
    el('div', { class: 'film-card film-finale-list' },
      ...checkItems.map((line) => el('div', { class: 'film-check-item' },
        el('span', { class: 'film-check-mark', 'aria-hidden': 'true', innerHTML: svg('check', 14) }),
        el('span', {}, line)))),
    el('p', { class: 'film-fine' }, 'Your plan is written and your study block is waiting on the Plan page.'),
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
  appearance: lookScene,
  focus: focusScene,
  rhythm: rhythmScene,
  alerts: alertsScene,
  bounds: boundsScene,
  handset: handsetScene,
  account: accountScene,
  record: recordScene,
  finale: finaleScene,
};

function buildScenes(replay) {
  const hasProfile = !!(state.name && state.exam && state.examDate);
  const base = replay && hasProfile ? ['intro'] : ['intro', 'exam', 'hours'];
  base.push('plan');
  /* App blocking is Android-only: on the web the picker scene would be a dead
     step that says "not here", so it is not part of that tour. */
  if (isNative) base.push('apps');
  base.push('permissions');
  base.push('appearance', 'focus', 'rhythm', 'alerts', 'bounds', 'handset', 'account', 'record', 'finale');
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
  /* Exam and hours keep their own Continue inside the scene body. */
  if (kind === 'exam' || kind === 'hours') return [];
  if (kind === 'finale') {
    return [
      primary('Open my plan', () => { finishPlan(); }),
      ghost('Back', () => go(idx - 1)),
    ];
  }
  return [
    primary('Continue', () => {
      if (state.setup) commitDraft();
      go(idx + 1);
    }),
    ghost('Back', () => go(idx - 1)),
  ];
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
        idx > 0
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
  isReplay = replay;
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
    if (saved.setup && typeof saved.setup === 'object' && state.setup) {
      state.setup = mergeDraft(state.setup, saved.setup);
      state.study = state.setup.study.youtube === true;
    }
    if (saved.plan && typeof saved.plan === 'object') {
      const old = saved.plan;
      const legacyTimes = old.same ? old.sameTimes
        : (Array.isArray(old.per) && old.per[(old.day ?? 1)] ? old.per[old.day ?? 1] : old.sameTimes);
      const legacy = legacyTimes && typeof legacyTimes === 'object';
      state.plan = {
        ...state.plan,
        days: Array.isArray(old.days) && old.days.length
          ? old.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          : state.plan.days,
        study: typeof old.study === 'string' ? old.study
          : (legacy && typeof legacyTimes.study === 'string' ? legacyTimes.study : state.plan.study),
        min: Number.isFinite(Number(old.min)) && Number(old.min) > 0 ? Number(old.min)
          : (legacy && Number.isFinite(Number(legacyTimes.min)) && Number(legacyTimes.min) > 0 ? Number(legacyTimes.min) : state.plan.min),
        aiOn: old.aiOn === true,
      };
      if (!state.plan.days.length) state.plan.days = [0, 1, 2, 3, 4, 5, 6];
    }
  }

  /* Recommended choices are live from the moment the film opens, so leaving
     early still keeps them. A replay already matches the stored settings. */
  if (state.setup) {
    applySettingsDraft();
    applyWeekends();
  }

  render();
}

function unmount() {
  if (sceneCleanup) { sceneCleanup(); sceneCleanup = null; }
  document.body.dataset.mode = '';
}
