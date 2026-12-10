/* Lockin — the opening film.
   First run is five ideas and one permission screen: the promise and the name,
   the exam, the daily bar, the apps that steal the evening, then a recap that
   starts a real session. The last screen asks for the permissions those choices
   need, and every one of them can be skipped.

   Rerunnable from You. Personalisation is skipped when the profile is
   already known, but the app picks and the recap stay. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import { el, daysUntil } from '../util.js';
import { svg } from '../icons.js';
import { hint, openSheet } from '../ui.js';
import {
  isNative, nativeStatus, blockingStatus, requestNotifications,
  openNotificationSettings, openAccessibilitySettings,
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
  picks: [], hold: 'gentle', length: 25, study: true,
  /* `picksLoaded` is true only once the phone's existing blocklist has been
     read. Saving before that would write an empty draft over a real list. */
  picksLoaded: false, serviceOn: false, apps: [], appsLoaded: false, icons: {},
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
  state.hold = Store.state.settings?.strictMode ? 'room' : 'gentle';
  state.study = normalizeStudy(Store.state.settings?.study).youtube === true;
  const goalHours = Math.round((Store.state.settings.goalMin || 120) / 60);
  state.hours = Math.max(1, Math.min(8, goalHours || 2));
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

/** Keep the tour resumable: scene id, picks and the two choices. */
function remember() {
  Store.set((s) => {
    s.flags.onboard = {
      step: scenes[idx] || 'intro',
      picks: [...state.picks],
      hold: state.hold,
      length: state.length,
      study: state.study === true,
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
    s.settings.strictMode = state.hold === 'room';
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
  await syncStudy();
}

async function startSession() {
  await applySetup();
  Router.go(`/focus?min=${state.length}`);
}

async function finishHome() {
  await applySetup();
  Router.go('/home');
  hint(state.name
    ? `Locked in, ${state.name}. Add a task, then start the clock.`
    : 'Locked in. Add a task, then start the clock.');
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

/* ---------- recap ---------- */

function recapScene() {
  const appsValue = el('span', { class: 'film-recap-value' });
  const studyValue = el('span', { class: 'film-recap-value' });
  const studyBtn = el('button', {
    class: 'film-recap-edit', type: 'button',
    onclick: () => { state.study = state.study !== true; remember(); paint(); },
  });
  const holdRow = el('div', { class: 'film-hold-grid' });
  const lengthRow = el('div', { class: 'hour-grid film-length' });
  const lengthRead = readout('', '');

  function paint() {
    const n = state.picks.length;
    appsValue.textContent = n ? `${n} app${n === 1 ? '' : 's'}` : 'None yet';
    studyValue.textContent = state.study === true ? 'Study library' : 'Off';
    studyBtn.textContent = state.study === true ? 'Turn off' : 'Turn on';
    [...holdRow.children].forEach((btn) => {
      const on = btn.dataset.hold === state.hold;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    [...lengthRow.children].forEach((btn) => {
      const on = Number(btn.dataset.min) === state.length;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    lengthRead.textContent = '';
    lengthRead.append(
      el('span', { class: 'readout-main' }, `${state.length} min`),
      el('span', { class: 'readout-sub' }, state.hold === 'room' ? 'a room, not a timer' : 'you can leave any time'),
    );
  }

  for (const [id, name, line] of [
    ['gentle', 'Gentle', 'Covers the apps while a session runs. Leaving is always allowed.'],
    ['room', 'Room', 'Timed sessions pin the phone and void on an early exit.'],
  ]) {
    holdRow.append(el('button', {
      class: 'film-hold', type: 'button', 'aria-pressed': 'false', dataset: { hold: id },
      onclick: () => { state.hold = id; remember(); paint(); },
    }, el('b', {}, name), el('span', {}, line)));
  }

  for (const min of [10, 25, 45]) {
    lengthRow.append(el('button', {
      class: 'hour', type: 'button', 'aria-pressed': 'false', dataset: { min: String(min) },
      onclick: () => { state.length = min; remember(); paint(); },
    }, el('b', {}, String(min)), el('span', {}, 'm')));
  }

  paint();

  /* The app picker is Android-only, so the web tour has no "Apps covered"
     row and nothing to link back to. */
  const appsRow = scenes.includes('apps')
    ? el('div', { class: 'film-recap-row' },
      el('span', {}, 'Apps covered'), appsValue,
      el('button', {
        class: 'film-recap-edit', type: 'button',
        onclick: () => go(scenes.indexOf('apps')),
      }, 'Change'))
    : null;

  return [
    kicker('Your setup'),
    title('Here is what ', el('em', {}, 'you chose.')),
    el('div', { class: 'film-recap' },
      appsRow,
      el('div', { class: 'film-recap-row' },
        el('span', {}, 'YouTube'), studyValue, studyBtn)),
    el('div', { class: 'film-sublabel' }, 'How hard should it hold?'),
    holdRow,
    el('div', { class: 'film-sublabel' }, 'First session'),
    lengthRow,
    lengthRead,
  ];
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
  const notif = permissionRow('bell', 'Notifications', 'Round ends and the daily reminder, while the app is open or closed.');
  const access = permissionRow('shield', 'App blocking', 'See which app is in front, so the picks above are covered.');
  const list = el('div', { class: 'film-perms' },
    notif.row,
    native ? access.row : null,
  );

  let notifDenied = false;

  function paintWeb() {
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
    paintNative();
  }

  async function paintNative() {
    const status = await nativeStatus();
    if (!status) {
      for (const [item, open] of [
        [notif, openNotificationSettings],
        [access, openAccessibilitySettings],
      ]) {
        paintPerm(item, {
          blocked: true, blockedLabel: 'Unavailable', action: 'Settings',
          onClick: () => open(),
        });
      }
      return;
    }
    if (status.notifications) {
      paintPerm(notif, { on: true });
    } else if (notifDenied) {
      paintPerm(notif, {
        blocked: true, action: 'Settings',
        onClick: () => openNotificationSettings(),
      });
    } else {
      paintPerm(notif, { label: 'Allow', onClick: askNativeNotifications });
    }
    if (status.accessibility) paintPerm(access, { on: true });
    else paintPerm(access, { label: 'Enable', onClick: () => openAccessibilitySettings() });
    state.serviceOn = Boolean(status.accessibility);
  }

  const refresh = async () => {
    if (!document.contains(list)) {
      if (sceneCleanup) { sceneCleanup(); sceneCleanup = null; }
      return;
    }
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
      ? 'Optional. The clock still runs without them; app blocking stays off. You can change any of this later in You → Android.'
      : 'Optional. Notifications arrive while Lockin is open.'),
    list,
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
  recap: recapScene,
  permissions: permissionsScene,
};

function buildScenes(replay) {
  const hasProfile = !!(state.name && state.exam && state.examDate);
  const base = replay && hasProfile ? ['intro'] : ['intro', 'exam', 'hours'];
  /* App blocking is Android-only: on the web the picker scene would be a dead
     step that says "not here", so it is not part of that tour. */
  if (isNative) base.push('apps');
  base.push('recap', 'permissions');
  return base;
}

function sceneFooter(kind) {
  if (kind === 'intro') {
    return [
      primary('Begin', () => { syncProfile(); go(idx + 1); }),
      ghost('Skip the tour', () => { finishHome(); }),
    ];
  }
  if (kind === 'apps' || kind === 'recap') {
    return [
      primary('Continue', () => go(idx + 1)),
      ghost('Back', () => go(idx - 1)),
    ];
  }
  if (kind === 'permissions') {
    return [
      primary(`Start ${state.length} min`, () => { startSession(); }),
      ghost('Skip for now', () => { finishHome(); }),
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
        idx > 0 && (kind === 'exam' || kind === 'hours' || kind === 'apps')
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
    if (saved.hold === 'room' || saved.hold === 'gentle') state.hold = saved.hold;
    if ([10, 25, 45].includes(saved.length)) state.length = saved.length;
    if (typeof saved.study === 'boolean') state.study = saved.study;
  }

  render();
}

function unmount() {
  if (sceneCleanup) { sceneCleanup(); sceneCleanup = null; }
  document.body.dataset.mode = '';
}
