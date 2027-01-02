/* Lockin — You: profile, appearance, focus, plan, Android, account, data, about. */

import { Store, uid } from '../store.js';
import { Router } from '../router.js';
import { el, fmtMin, nudgeAtHM, todayKey, parseKey, prettyDate, daysUntil, startOfWeek, dateKey } from '../util.js';
import { svg } from '../icons.js';
import { openSheet, hint, accountAvatar } from '../ui.js';
import { tryInstall } from '../install.js';
import { examByName } from '../exams.js';
import { setrow, toggle, stepper, timeField } from '../controls.js';
import { previewTone } from '../sound.js';
import { slideThumb } from '../motion.js';
import { ensureNotifyPermission } from '../nudge.js';
import {
  isNative, nativeStatus, requestNotifications, openNotificationSettings,
  openExactAlarmSettings, openFullScreenIntentSettings, openUsageAccessSettings,
  openAccessibilitySettings, requestWidgetPin, openStudyYouTube,
  syncStudy, strictStatus, setKeepInstalled, scheduledAlarms, testAlarm,
  shareFile, nfcSupport, writeNfcTag,
} from '../native.js';
import { pdfModel } from '../../../shared/core/pdf/model.js';
import { icsFromModel } from '../../../shared/core/ics.js';
import { bytesToBase64 } from '../../../shared/core/pdf/base64.js';
import { buildPlanLink } from '../../../shared/core/plan-link.js';
import { accountState, signIn, signOut, deleteCloudData, resolveOwnership } from '../account.js';
import { syncNow } from '../sync.js';
import { ensurePairCode, rotatePairCode } from '../summary.js';
import { ensureExtKey } from '../pairing.js';
import { spaceStatus, revokeDevice } from '../space.js';
import { isTrial, resetTrial } from '../trial.js';
import { RUNNING, checkForUpdate, lastCheck, showUpdateSheet } from '../update.js';
import { feedbackSection, feedTeaser } from '../feedback-ui.js';
import {
  STUDY_CHANNELS, STUDY_FLOOR_MIN, STUDY_FLOOR_MAX, addStudyChannel, removeStudyChannel,
  normalizeStudy, studySummary,
} from '../../../shared/core/study.js';

export function initSettings(Router) {
  Router.register('/settings', { mount, unmount });
  /* Old #/stats bookmarks and links land on the Progress screen. */
  Router.register('/stats', {
    mount: () => { Router.replace('/progress'); },
    unmount: null,
  });
}

/* Cards attach document listeners while the screen is alive; this list lets
   the router remove every one of them on unmount instead of relying on a
   later event to notice the card is gone. */
let cleanups = [];

function onCleanup(fn) {
  if (typeof fn === 'function') cleanups.push(fn);
}

/* The hub is grouped the way it is used: how the app looks, what a session
   does, what the phone does, the record, who owns the data. Each row opens one
   deep screen. */
const SECTIONS = [
  { id: 'appearance', label: 'Appearance', icon: 'moon' },
  { id: 'focus', label: 'Focus', icon: 'book' },
  { id: 'plan', label: 'Plan', icon: 'calendar' },
  { id: 'android', label: 'Android', icon: 'phone' },
  { id: 'account', label: 'Account', icon: 'cloud' },
  { id: 'feedback', label: 'Feedback', icon: 'message' },
  { id: 'data', label: 'Data', icon: 'copy' },
  { id: 'beta', label: 'Beta features', icon: 'flask' },
  { id: 'about', label: 'About', icon: 'refresh' },
];

/* Monday first, the order the rows read in. */
const TARGET_DAY_LABELS = [
  ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'],
  ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday'],
];

/* A short ladder of sensible targets. Anything outside it is still reachable
   with the everyday stepper, which is the number most days use. */
const TARGET_CHOICES = [30, 45, 60, 90, 120, 150, 180, 240, 300];

function pickDayTarget(key, label, done) {
  const rule = Store.goalRule();
  const current = rule?.days?.[key] || 0;
  openSheet(`${label} target`, (close) => [
    el('div', { class: 'target-opts' },
      el('button', {
        class: `target-opt${current ? '' : ' is-on'}`, type: 'button',
        onclick: () => { Store.setGoalWeek(key, 0); close(); done(); },
      }, 'Same as every day'),
      TARGET_CHOICES.map((min) => el('button', {
        class: `target-opt${current === min ? ' is-on' : ''}`, type: 'button',
        onclick: () => { Store.setGoalWeek(key, min); close(); done(); },
      }, fmtMin(min))),
    ),
  ]);
}

function targetCard() {
  const rows = [];
  const list = el('div', { class: 'tgt-days', hidden: true });
  const summary = el('span', { class: 'tgt-sum' });
  const caret = el('span', { class: 'tgt-go', innerHTML: svg('caret', 14) });

  const paint = () => {
    const rule = Store.goalRule();
    let differ = 0;
    for (const row of rows) {
      const min = rule?.days?.[row.key] || 0;
      if (min) differ += 1;
      row.value.textContent = min ? fmtMin(min) : 'Same';
      row.value.classList.toggle('is-same', !min);
    }
    summary.textContent = differ
      ? `${differ} day${differ === 1 ? '' : 's'} set`
      : 'Same every day';
  };

  for (const [key, label] of TARGET_DAY_LABELS) {
    const value = el('span', { class: 'tgt-val' });
    rows.push({ key, value });
    list.append(el('button', {
      class: 'tgt-row', type: 'button',
      onclick: () => pickDayTarget(key, label, paint),
    }, el('span', { class: 'tgt-day' }, label), value, el('span', { class: 'tgt-go', innerHTML: svg('chevR', 14) })));
  }

  const toggle = el('button', {
    class: 'tgt-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'tgt-days',
    onclick: () => {
      list.hidden = !list.hidden;
      toggle.setAttribute('aria-expanded', String(!list.hidden));
      caret.classList.toggle('is-open', !list.hidden);
    },
  }, el('span', { class: 'tgt-toggle-label' }, 'Vary by day'), summary, caret);
  list.id = 'tgt-days';

  paint();

  return el('div', { class: 'card' },
    el('h2', {}, 'Daily target'),
    setrow('Focus target',
      null,
      stepper(
        () => Store.state.settings.goalMin,
        (v) => { Store.setGoal(v); paint(); },
        { lo: 15, hi: 600, step: 15, fmt: fmtMin })),
    toggle,
    list,
  );
}

/* ---------- manual focus time ---------- */

/**
 * Add minutes you focused away from the phone. It writes a normal focus
 * session, so the target, streak, Progress, sync and the widgets all see it
 * exactly like a session the clock ran.
 */
function addFocusCard() {
  return el('div', { class: 'card' },
    el('h2', {}, 'Add focus time'),
    el('p', { class: 'tiny', style: 'margin:0 0 12px' },
      'Studied away from the phone? Add the minutes.'),
    el('button', {
      class: 'btn btn-subtle btn-block', type: 'button',
      onclick: () => openAddFocusSheet(),
    }, svg('plus', 16), 'Add minutes'),
  );
}

function openAddFocusSheet() {
  const today = todayKey();
  const mins = el('input', {
    class: 'inp', type: 'number', inputmode: 'numeric',
    min: '1', max: '720', step: '5', value: '30',
    'aria-label': 'Minutes focused',
  });
  const day = el('input', {
    class: 'inp', type: 'date', value: today, max: today,
    'aria-label': 'Day to add the minutes to',
  });
  const error = el('p', { class: 'tiny', style: 'margin:8px 0 0;color:var(--warn)' });

  openSheet('Add focus time', (close) => {
    const submit = () => {
      const value = Math.round(Number(mins.value));
      if (!Number.isFinite(value) || value < 1 || value > 720) {
        error.textContent = 'Add between 1 and 720 minutes.';
        mins.focus();
        return;
      }
      const when = /^\d{4}-\d{2}-\d{2}$/.test(day.value) && day.value <= today
        ? day.value
        : today;
      const start = parseKey(when).getTime() + 12 * 3600000;
      Store.set((s) => s.sessions.push({
        id: uid('ss'),
        day: when,
        taskIds: [],
        start,
        end: start + value * 60000,
        secs: value * 60,
        kind: 'focus',
        completed: true,
        manual: true,
      }));
      close();
      hint(`${fmtMin(value)} added to ${prettyDate(when)}`);
    };
    return [
      el('label', { class: 'field' },
        el('span', {}, 'Minutes'), mins),
      el('label', { class: 'field' },
        el('span', {}, 'Day'), day),
      error,
      el('button', {
        class: 'btn btn-primary btn-block', type: 'button', style: 'margin-top:12px',
        onclick: submit,
      }, 'Add minutes'),
    ];
  });
}

function pomoCard() {
  return el('div', { class: 'card' },
    el('h2', {}, 'Pomodoro'),
    setrow('Focus round length', null, stepper(
      () => Store.state.settings.pomo.focus,
      (v) => Store.set((st) => { st.settings.pomo.focus = v; }),
      { lo: 5, hi: 180, step: 5, suffix: 'm' })),
    setrow('Break', null, stepper(
      () => Store.state.settings.pomo.break,
      (v) => Store.set((st) => { st.settings.pomo.break = v; }),
      { lo: 1, hi: 60, step: 1, suffix: 'm' })),
    setrow('Rounds', null, stepper(
      () => Store.state.settings.pomo.cycles,
      (v) => Store.set((st) => { st.settings.pomo.cycles = v; }),
      { lo: 1, hi: 9, step: 1 })),
  );
}

function deviceBasicsCard() {
  const s = Store.state.settings;
  return el('div', { class: 'card' },
    setrow('Keep screen awake',
      null,
      toggle(() => s.wakelock, () => Store.set((st) => { st.settings.wakelock = !st.settings.wakelock; }))),
    setrow('Session notifications',
      null,
      toggle(() => s.notifs, () => {
        Store.set((st) => { st.settings.notifs = !st.settings.notifs; });
        if (Store.state.settings.notifs && 'Notification' in window && Notification.permission === 'default') {
          Notification.requestPermission();
        }
      })),
    setrow('Daily reminder',
      null,
      toggle(() => s.nudge, () => {
        Store.set((st) => { st.settings.nudge = !st.settings.nudge; });
        if (Store.state.settings.nudge) ensureNotifyPermission();
      })),
    setrow('Reminder time',
      null,
      stepper(
        () => Store.state.settings.nudgeAt,
        (v) => Store.set((st) => { st.settings.nudgeAt = v; }),
        { lo: 0, hi: 23 * 60 + 30, step: 30, fmt: (v) => nudgeAtHM(v) })),
  );
}

function studyOnlyCard() {
  /* Normalised on read: a settings object restored from an older cloud copy
     may predate the key entirely, and a blank screen is a worse answer than
     the shipped defaults. */
  const study = () => normalizeStudy(Store.state.settings.study);
  const channels = el('span', { class: 'tiny' });
  const autoNote = isNative
    ? el('p', { class: 'tiny', style: 'margin:8px 0 0' },
      'With blocking on, the YouTube app opens this instead.')
    : null;
  const open = isNative
    ? el('button', {
      class: 'btn btn-primary btn-block', type: 'button', style: 'margin-top:10px',
      onclick: () => openStudyYouTube(),
    }, svg('play', 16), 'Open study YouTube')
    : null;
  const paint = () => {
    const s = study();
    const n = s.channels.length;
    channels.textContent = `${n} channel${n === 1 ? '' : 's'}`;
    if (open) open.hidden = s.youtube !== true;
    if (autoNote) autoNote.hidden = s.youtube !== true;
    /* The accessibility service reads the phone's copy, not the store, so every
       change lands there before the card repaints. */
    syncStudy();
  };

  const card = el('div', { class: 'card' },
    el('h2', {}, 'Study only'),
    el('p', { class: 'tiny', style: 'margin:0 0 12px' },
      'YouTube without Shorts, the feed or comments. Only listed channels and Education videos.'),
    setrow('Study-only YouTube',
      null,
      toggle(() => study().youtube === true, () => {
        Store.set((st) => {
          st.settings.study = normalizeStudy({ ...st.settings.study, youtube: study().youtube !== true });
        });
        paint();
      })),
    autoNote,
    setrow('Minimum length',
      null,
      stepper(
        () => study().floorMin,
        (v) => {
          Store.set((st) => {
            st.settings.study = normalizeStudy({ ...st.settings.study, floorMin: v });
          });
          paint();
        },
        { lo: STUDY_FLOOR_MIN, hi: STUDY_FLOOR_MAX, step: 1, suffix: 'm' })),
    el('button', {
      class: 'btn btn-subtle btn-block', type: 'button', style: 'margin-top:10px',
      onclick: () => openStudyListSheet(paint),
    }, svg('book', 16), channels),
  );
  paint();
  if (open) card.append(open);
  return card;
}

function openStudyListSheet(paintCard) {
  const input = el('input', {
    class: 'inp', type: 'text', placeholder: '@channel or a channel link',
    autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Channel to allow',
  });
  const list = el('div', { class: 'study-sheet-list' });
  const count = el('p', { class: 'tiny', style: 'margin:12px 0 4px' });

  const paint = () => {
    const study = normalizeStudy(Store.state.settings.study);
    count.textContent = studySummary(study);
    list.replaceChildren(...study.channels.map((key) => el('div', { class: 'study-sheet-row' },
      el('span', {}, key),
      el('button', {
        class: 'iconbtn', type: 'button', 'aria-label': `Remove ${key}`,
        onclick: () => {
          Store.set((st) => {
            st.settings.study = normalizeStudy({
              ...st.settings.study,
              channels: removeStudyChannel(normalizeStudy(st.settings.study).channels, key),
            });
          });
          paint();
          paintCard();
        },
      }, el('span', { class: 'btn-ico', innerHTML: svg('x', 14) })),
    )));
  };

  const add = () => {
    const current = normalizeStudy(Store.state.settings.study).channels;
    const next = addStudyChannel(current, input.value);
    if (next.length === current.length) {
      hint('That channel is already on the list, or is not a channel link.');
      input.focus();
      return;
    }
    Store.set((st) => {
      st.settings.study = normalizeStudy({ ...st.settings.study, channels: next });
    });
    input.value = '';
    paint();
    paintCard();
  };

  paint();
  openSheet('Study list', (close) => [
    el('p', { class: 'sheet-lede' },
      'A video is study when its channel is on this list or YouTube labels it Education. Search still works.'),
    el('div', { class: 'study-sheet-add' }, input, el('button', {
      class: 'btn btn-quiet', type: 'button', onclick: add,
    }, 'Add')),
    count,
    list,
    el('button', {
      class: 'btn btn-subtle btn-block', type: 'button', style: 'margin-top:12px',
      onclick: () => {
        Store.set((st) => {
          st.settings.study = normalizeStudy({ ...st.settings.study, channels: STUDY_CHANNELS });
        });
        paint();
        paintCard();
      },
    }, 'Restore the shipped list'),
    el('button', {
      class: 'btn btn-primary btn-block', type: 'button', style: 'margin-top:8px',
      onclick: close,
    }, 'Done'),
  ]);
}

/* Plan: the switches that outlive a day. The Plan page owns the day itself;
   this screen holds alerts, the bedtime nudge and the optional floors. */
const TONE_CHOICES = [
  ['bell', 'Bell'],
  ['soft', 'Soft'],
  ['pulse', 'Pulse'],
];

function planCard(opts = {}) {
  const s = () => Store.state.settings;

  /* The web can only ring while a page is alive; Android owns exact alarms
     when the app is closed. Show the phone's state only where it exists. */
  const exactPill = isNative ? pill(false, 'Exact', 'Inexact') : null;
  const fullPill = isNative ? pill(false, 'On', 'Heads-up') : null;
  const notifPill = isNative ? pill(false) : null;
  const armedPill = isNative ? pill(false, 'Armed', 'None') : null;
  const armedBtn = isNative
    ? el('button', {
      class: 'btn btn-subtle btn-sm', type: 'button', 'aria-label': 'Send a test alert',
      onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        const ok = await testAlarm();
        ev.currentTarget.disabled = false;
        hint(ok
          ? 'In about 15 seconds you should get a notification. Close the app to prove it.'
          : 'Could not arm a test alert. Check that notifications are allowed.');
      },
    }, 'Test')
    : null;
  const exactBtn = isNative
    ? el('button', { class: 'btn btn-subtle btn-sm', onclick: () => openExactAlarmSettings() }, 'Fix')
    : null;
  const fullBtn = isNative
    ? el('button', { class: 'btn btn-subtle btn-sm', onclick: () => openFullScreenIntentSettings() }, 'Fix')
    : null;
  const notifBtn = isNative ? el('button', { class: 'btn btn-subtle btn-sm' }, 'Allow') : null;

  const refreshNative = async () => {
    if (!isNative || !document.contains(exactPill)) {
      removeEventListener('visibilitychange', onVisible);
      return;
    }
    const st = await nativeStatus();
    if (!st) return;
    exactPill.textContent = st.exact ? 'Exact' : 'Inexact';
    exactPill.classList.toggle('on', st.exact);
    fullPill.textContent = st.fullScreen ? 'On' : 'Heads-up';
    fullPill.classList.toggle('on', st.fullScreen);
    fullBtn.textContent = st.fullScreen ? 'Settings' : 'Fix';
    notifPill.textContent = st.notifications ? 'On' : 'Off';
    notifPill.classList.toggle('on', st.notifications);
    notifBtn.textContent = st.notifications ? 'Settings' : 'Allow';
    notifBtn.onclick = st.notifications
      ? () => openNotificationSettings()
      : async () => { await requestNotifications(); refreshNative(); };

    /* The queue the shell actually holds. "Off", "denied" and "armed but
       broken" must not look the same from here. */
    const armed = await scheduledAlarms();
    const next = armed.reduce((a, b) => (!a || b.at < a.at ? b : a), null);
    if (next) {
      const d = new Date(next.at);
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      armedPill.textContent = `${armed.length} · ${hhmm}`;
    } else {
      armedPill.textContent = 'None';
    }
    armedPill.classList.toggle('on', armed.length > 0);
  };

  const onVisible = () => { if (!document.hidden) refreshNative(); };
  if (isNative) {
    addEventListener('visibilitychange', onVisible);
    onCleanup(() => removeEventListener('visibilitychange', onVisible));
    setTimeout(refreshNative, 0);
  }

  const soundRows = el('div', {});
  const paintSound = () => {
    soundRows.hidden = !s().scheduleAlarms;
  };

  const toneSeg = el('div', { class: 'segmented plan-tones', role: 'group', 'aria-label': 'Alarm tone' },
    TONE_CHOICES.map(([id, label]) => el('button', {
      class: 'seg-btn', type: 'button', 'data-tone': id,
      'aria-pressed': String((s().alarmTone || 'bell') === id),
      onclick: (ev) => {
        Store.set((st) => { st.settings.alarmTone = id; });
        toneSeg.querySelectorAll('.seg-btn').forEach((b) => {
          b.setAttribute('aria-pressed', String(b.dataset.tone === id));
        });
        previewTone(id);
        ev.currentTarget.blur();
      },
    }, label)));

  const alertsBody = el('div', {},
    setrow('Plan alerts',
      'Start and end alerts for your blocks.',
      toggle(() => s().scheduleAlarms, () => {
        Store.set((st) => { st.settings.scheduleAlarms = !st.settings.scheduleAlarms; });
        if (s().scheduleAlarms) ensureNotifyPermission();
        paintSound();
      })),
    soundRows,
  );

  soundRows.append(
    setrow('End alerts',
      'A quiet notification when a block ends.',
      toggle(() => s().endAlerts, () => Store.set((st) => { st.settings.endAlerts = !st.settings.endAlerts; }))),
    setrow('Sound',
      null,
      toggle(() => s().alarmSound, () => Store.set((st) => { st.settings.alarmSound = !st.settings.alarmSound; }))),
    setrow('Vibrate',
      null,
      toggle(() => s().alarmVibrate, () => Store.set((st) => { st.settings.alarmVibrate = !st.settings.alarmVibrate; }))),
    setrow('Tactile taps', 'A soft, short tick under buttons and controls.',
      toggle(() => s().tactile, () => Store.set((st) => { st.settings.tactile = !st.settings.tactile; }))),
    isNative ? setrow('Lock-screen pop-up',
      'Take over the screen when a block starts. Off keeps the notification and sound.',
      toggle(() => s().alarmFullScreen, () => Store.set((st) => { st.settings.alarmFullScreen = !st.settings.alarmFullScreen; }))) : null,
    setrow('Tone', null, toneSeg),
    setrow('Default reminder',
      null,
      stepper(() => s().remindDefault,
        (v) => Store.set((st) => { st.settings.remindDefault = v; }),
        { lo: 0, hi: 30, step: 5, fmt: (v) => (v === 0 ? 'Off' : `${v} min before`) })),
    isNative ? setrow('Armed',
      'What Android is holding right now.',
      el('div', { class: 'native-ctrl' }, armedPill, armedBtn)) : null,
    isNative ? setrow('Exact alarms',
      'Rings on time even when Lockin is closed.',
      el('div', { class: 'native-ctrl' }, exactPill, exactBtn)) : null,
    isNative ? setrow('Full-screen permission',
      'Android allows the lock-screen takeover.',
      el('div', { class: 'native-ctrl' }, fullPill, fullBtn)) : null,
    isNative ? setrow('Notifications',
      null,
      el('div', { class: 'native-ctrl' }, notifPill, notifBtn)) : null,
    el('p', { class: 'tiny', style: 'margin:12px 0 0' },
      isNative
        ? 'Rings when Lockin is closed. Blocked apps use the accessibility service.'
        : 'Rings while Lockin is open. The Android app rings when closed.'),
  );
  paintSound();

  const atInp = timeField('Bedtime nudge time', nudgeAtHM(s().planNudgeAt));
  atInp.classList.add('plan-at-time');
  const saveAt = () => {
    const raw = atInp.value.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) return;
    const [h, m] = raw.split(':').map(Number);
    const mins = h * 60 + m;
    if (mins === s().planNudgeAt) return;
    Store.set((st) => { st.settings.planNudgeAt = mins; });
  };
  atInp.addEventListener('input', saveAt);
  atInp.addEventListener('change', saveAt);

  const bedtimeBody = el('div', {},
    setrow('Bedtime nudge',
      'Only when tomorrow has no blocks.',
      toggle(() => s().planNudge, () => {
        Store.set((st) => { st.settings.planNudge = !st.settings.planNudge; });
        paintBedtime();
      })),
    setrow('At', null, atInp),
  );
  const paintBedtime = () => { atInp.disabled = !s().planNudge; };
  paintBedtime();

  const floorsBody = el('div', {},
    setrow('Sleep',
      null,
      stepper(() => s().minimums.sleep,
        (v) => Store.set((st) => { st.settings.minimums.sleep = v; }),
        { lo: 6 * 60, hi: 10 * 60, step: 30, fmt: fmtMin })),
    setrow('Study',
      null,
      stepper(() => s().minimums.study,
        (v) => Store.set((st) => { st.settings.minimums.study = v; }),
        { lo: 60, hi: 10 * 60, step: 30, fmt: fmtMin })),
    el('p', { class: 'tiny', style: 'margin:12px 0 0' },
      'Counts the blocks you tag as Sleep or Study. A floor, not a target.'),
    el('p', { class: 'tiny plan-tag-note' }, 'Tag blocks in the editor.'),
  );
  const paintFloors = () => { floorsBody.hidden = !s().minimums?.on; };
  paintFloors();

  return el('div', {},
    opts.head !== false ? el('header', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h2', {}, 'Plan')),
    ) : null,
    el('div', { class: 'card' },
      el('h2', {}, 'Alerts'),
      alertsBody),
    el('div', { class: 'card' },
      el('h2', {}, 'Bedtime'),
      bedtimeBody),
    el('div', { class: 'card' },
      el('h2', {}, 'Minimums'),
      setrow('Daily minimums',
        'An optional floor under the day.',
        toggle(() => s().minimums?.on === true, () => {
          Store.set((st) => {
            st.settings.minimums = { ...st.settings.minimums, on: !st.settings.minimums?.on };
          });
          paintFloors();
        })),
      floorsBody),
  );
}

/* Beta features: real, working code that is not part of the product yet.
   Plan alarms left beta in 3.0; the route stays for old links. */
function betaCard(opts = {}) {
  return el('div', { class: 'card' },
    opts.head !== false ? el('h2', {}, 'Beta features') : null,
    el('p', { class: 'tiny', style: 'margin:0' }, 'Nothing in beta right now.'),
  );
}

/* ---------- Android shell (only rendered inside the APK) ---------- */

function pill(on, onText = 'On', offText = 'Off') {
  return el('span', { class: `native-pill${on ? ' on' : ''}` }, on ? onText : offText);
}

function nativeCard(opts = {}) {
  if (!isNative) return null;

  const notifPill = pill(false);
  const usagePill = pill(false);
  const accessPill = pill(false);
  const usageBtn = el('button', { class: 'btn btn-subtle btn-sm', onclick: () => openUsageAccessSettings() }, 'Open');
  const accessBtn = el('button', { class: 'btn btn-subtle btn-sm', onclick: () => openAccessibilitySettings() }, 'Enable');
  const notifBtn = el('button', { class: 'btn btn-subtle btn-sm' }, 'Allow');

  const refresh = async () => {
    if (!document.contains(notifPill)) {
      removeEventListener('visibilitychange', onVisible);
      return;
    }
    const st = await nativeStatus();
    if (!st) return;
    notifPill.textContent = st.notifications ? 'On' : 'Off';
    notifPill.classList.toggle('on', st.notifications);
    usagePill.textContent = st.usage ? 'On' : 'Off';
    usagePill.classList.toggle('on', st.usage);
    accessPill.textContent = st.accessibility ? 'On' : 'Off';
    accessPill.classList.toggle('on', st.accessibility);
    notifBtn.textContent = st.notifications ? 'Settings' : 'Allow';
    notifBtn.onclick = st.notifications
      ? () => openNotificationSettings()
      : async () => { await requestNotifications(); refresh(); };
    accessBtn.textContent = st.accessibility ? 'Settings' : 'Enable';
  };

  const onVisible = () => { if (!document.hidden) refresh(); };
  addEventListener('visibilitychange', onVisible);
  onCleanup(() => removeEventListener('visibilitychange', onVisible));
  setTimeout(refresh, 0); // the card is appended right after this returns

  const widgetBtn = el('button', {
    class: 'btn btn-subtle btn-sm',
    onclick: () => openWidgetGallery(),
  }, 'Browse');

  return el('div', { class: 'card' },
    opts.head !== false ? el('h2', {}, 'Android') : null,
    setrow('Notifications',
      null,
      el('div', { class: 'native-ctrl' }, notifPill, notifBtn)),
    setrow('Accessibility service',
      'Sees which app is in front so blocking works. Never reads content, text or keystrokes.',
      el('div', { class: 'native-ctrl' }, accessPill, accessBtn)),
    setrow('Usage access',
      'Reads per-app foreground time for screen time.',
      el('div', { class: 'native-ctrl' }, usagePill, usageBtn)),
    setrow('Home screen widgets',
      'Nine live widgets — preview each one and add it straight to your home screen.',
      el('div', { class: 'native-ctrl' }, widgetBtn)),
  );
}

/* ---------- home-screen widget gallery ---------- */

/* Miniature HTML previews of the real Android widgets, drawn from the same
   palette and sample values as the launcher previews. Every Add button asks
   the native side to pin the matching provider. */
function wgHead(left, right) {
  return el('div', { class: 'wg-ph' },
    el('span', { class: 'wg-pt' }, left),
    right ? el('span', { class: 'wg-pbadge' }, right) : null);
}

function wgBar(percent) {
  return el('div', { class: 'wg-pbar' }, el('i', { style: `width:${percent}%` }));
}

function wgKick(text) {
  return el('div', { class: 'wg-pk' }, text);
}

function wgPrev(shape, ...kids) {
  return el('div', { class: `wg-prev ${shape}` }, ...kids);
}

function wgWeekBars() {
  const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const values = [100, 62, 100, 48, 100, 80, 70];
  return el('div', { class: 'wg-week' }, labels.map((label, i) => el('div', {
    class: `wg-wd${i === labels.length - 1 ? ' now' : ''}`,
  }, el('span', {}, label), el('div', { class: 'wg-wbar' }, el('i', { style: `width:${values[i]}%` })))));
}

function wgTaskRow(open, title) {
  return el('div', { class: `wg-task${open ? '' : ' done'}` },
    el('b', {}, open ? '○' : '✓'), el('span', {}, title));
}

function wgLine(time, name) {
  return el('div', { class: 'wg-line' }, el('span', { class: 'wg-ltime' }, time), el('span', {}, name));
}

const WIDGET_GROUPS = [
  {
    title: 'Daily',
    items: [
      {
        kind: 'today', name: 'Today', shape: 'wide', desc: 'Focus time against your target, plus the next block and streak.',
        render: () => wgPrev('wide', wgHead('Lockin', '12-day streak'),
          el('div', { class: 'wg-pb' }, '2h 15m / 3h'), wgBar(75), wgKick('Next · Deep work · 14:00')),
      },
      {
        kind: 'focus', name: 'Focus now', shape: 'square', desc: 'A live timer or stopwatch that keeps ticking on the home screen.',
        render: () => wgPrev('square', wgHead('Focus now', 'Focusing'),
          el('div', { class: 'wg-pb' }, '24:18'), wgBar(64), wgKick('Round 2 of 4')),
      },
      {
        kind: 'week', name: 'Streak & week', shape: 'wide', desc: 'Your streak and the last seven days, one bar per day.',
        render: () => wgPrev('wide', wgHead('Streak & week', '5 of 7 on target'),
          el('div', { class: 'wg-streak' }, el('b', {}, '12'), el('span', {}, 'day streak')),
          wgWeekBars()),
      },
      {
        kind: 'tasks', name: 'Today’s tasks', shape: 'wide', desc: 'What is left today, with a one-tap door to add a task.',
        render: () => wgPrev('wide', wgHead('Tasks', '2 left'),
          wgTaskRow(true, 'Physics revision notes'), wgTaskRow(true, 'Maths past paper'),
          el('div', { class: 'wg-tadd' }, '+ Add task')),
      },
    ],
  },
  {
    title: 'Plan & study',
    items: [
      {
        kind: 'timetable', name: 'Plan', shape: 'square', desc: 'Today’s schedule, the current block lit, what comes next.',
        render: () => wgPrev('square', wgHead('Plan', 'Today'),
          el('div', { class: 'wg-pb' }, '14:00'), wgKick('Deep work'), wgBar(60),
          wgLine('15:30', 'Maths paper')),
      },
      {
        kind: 'next', name: 'Next block', shape: 'wide', desc: 'The next thing on your schedule and when it ends.',
        render: () => wgPrev('wide', wgHead('Next block', 'to 15:30'),
          el('div', { class: 'wg-pb' }, '14:00'), wgKick('Deep work')),
      },
      {
        kind: 'exam', name: 'Exam countdown', shape: 'square', desc: 'Days left until the exam you set in Lockin.',
        render: () => wgPrev('square', wgHead('Exam', '12 Mar'),
          el('div', { class: 'wg-pb' }, '24'), wgKick('Physics finals')),
      },
    ],
  },
  {
    title: 'Glance & shortcuts',
    items: [
      {
        kind: 'screen', name: 'Screen time', shape: 'square', desc: 'Today’s screen time and the apps behind it.',
        render: () => wgPrev('square', wgHead('Screen time', 'today'),
          el('div', { class: 'wg-pb' }, '3h 42m'), wgKick('4 apps today'),
          wgLine('YouTube', '1h 20m'), wgLine('Chrome', '48m')),
      },
      {
        kind: 'actions', name: 'Quick actions', shape: 'square', desc: 'Four one-tap doors: Focus, Plan, Progress and Screen time.',
        render: () => wgPrev('square', el('div', { class: 'wg-qa' },
          [['play', 'Focus'], ['calendar', 'Plan'], ['chart', 'Progress'], ['phone', 'Screen']]
            .map(([icon, label]) => el('div', { class: 'wg-qtile' },
              svg(icon, 10), el('span', {}, label))))),
      },
    ],
  },
];

function widgetTile(def, close) {
  const add = el('button', { class: 'btn btn-subtle btn-sm wg-add', type: 'button' },
    svg('plus', 13), 'Add');
  add.addEventListener('click', async () => {
    if (add.disabled) return;
    add.disabled = true;
    const res = await requestWidgetPin(def.kind);
    if (res.requested) {
      close();
      hint('Place the widget wherever you like on your home screen.');
      return;
    }
    add.disabled = false;
    hint(res.supported
      ? 'No room on this page — try another home screen page.'
      : 'Long-press the home screen → Widgets → Lockin');
  });
  return el('article', { class: 'wg-tile' },
    el('div', { class: `wg-stage ${def.shape}` }, def.render()),
    el('h4', { class: 'wg-name' }, def.name),
    el('p', { class: 'wg-desc' }, def.desc),
    add);
}

function openWidgetGallery() {
  openSheet('Home-screen widgets', (close) => [
    el('p', { class: 'sheet-lede wg-lede' },
      'Live cards that update without opening Lockin. Pick a preview to add it to your home screen.'),
    ...WIDGET_GROUPS.map((group) => [
      el('p', { class: 'wg-sec' }, group.title),
      el('div', { class: 'wg-grid' }, group.items.map((def) => widgetTile(def, close))),
    ]),
    el('p', { class: 'wg-foot' },
      'Widgets follow your app look, accent and dim setting, and on Android 12+ match your wallpaper colors. You can also long-press the home screen → Widgets → Lockin.'),
  ]);
}

/* The browser build has no usage or accessibility access; say that plainly
   instead of showing empty Android controls. */
function webDeviceCard() {
  return el('div', { class: 'card ctl-pointer' },
    el('h2', { class: 'blocking-head' }, svg('phone', 14), el('span', {}, 'Only available on the Android app')),
    el('p', { class: 'muted ctl-lede' },
      'Screen time, blocking and kiosk need Android. Focus, plan and progress work here.'),
    el('div', { class: 'btn-stack' },
      el('a', {
        class: 'btn btn-primary btn-block',
        href: '/downloads/lockin.apk', download: '',
      }, svg('phone', 16), 'Download for Android'),
    ),
  );
}

/* The only honest anti-uninstall Android offers an ordinary app: a device
   owner can block its own removal. Without that role, nothing is blocked and
   the card says so instead of pretending. */
function keepInstalledCard() {
  if (!isNative) return null;

  let on = false;
  let owner = false;
  const sw = el('button', {
    class: 'switch', type: 'button', role: 'switch',
    'aria-checked': 'false', 'aria-disabled': 'true', 'aria-label': 'Keep installed',
  });
  const note = el('p', { class: 'tiny', style: 'margin:8px 0 0' });
  const setupBtn = el('button', {
    class: 'btn btn-subtle btn-block', type: 'button', style: 'margin-top:10px',
    onclick: () => Router.go('/control'),
  }, svg('shield', 16), 'Set up device owner');

  const paint = () => {
    sw.setAttribute('aria-checked', String(on));
    sw.setAttribute('aria-disabled', String(!owner));
    setupBtn.hidden = owner;
    note.textContent = owner
      ? 'Removing Lockin stays blocked until you turn this off.'
      : 'Android only lets a device owner block uninstall.';
  };

  const refresh = async () => {
    const st = await strictStatus();
    if (!st) return;
    owner = Boolean(st.deviceOwner);
    on = Boolean(st.keepInstalled);
    paint();
  };

  sw.onclick = async () => {
    const st = await strictStatus();
    owner = Boolean(st?.deviceOwner);
    if (!owner) {
      hint('Android only lets a device owner block uninstall.');
      paint();
      return;
    }
    const res = await setKeepInstalled(!on);
    if (!res || res.refused) {
      on = false;
      hint('Android refused the change. Nothing was blocked.');
    } else {
      on = Boolean(res.keepInstalled);
    }
    paint();
  };

  setTimeout(refresh, 0);

  return el('div', { class: 'card' },
    el('h2', {}, 'Keep installed'),
    setrow('Keep installed',
      'Stops the uninstall button while Lockin is on this phone.',
      sw),
    note,
    setupBtn,
  );
}

const LOOKS = [
  { id: 'study', name: 'Study', desc: 'Fraunces, black glass. The default.' },
  { id: 'warm', name: 'Warm', desc: 'Brass light, warm charcoal.' },
  { id: 'nocturne', name: 'Nocturne', desc: 'Inter and mono, tighter radii.' },
  { id: 'momentum', name: 'Momentum', desc: 'A big ring, pill controls, more glow.' },
];
const ACCENTS = ['lime', 'brass', 'violet', 'amber', 'cyan', 'rose'];

const checkIcon = () => el('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' },
  el('path', { d: 'M2.5 6.2 5 8.7l4.5-5' }));

function lookCard(opts = {}) {
  const s = Store.state.settings;
  const theme = s.theme || 'dark';
  const currentLook = LOOKS.some((l) => l.id === s.look) ? s.look : 'study';
  const currentAccent = ACCENTS.includes(s.accent) ? s.accent : 'lime';

  const lookGrid = el('div', { class: 'look-grid', role: 'group', 'aria-label': 'Look' },
    LOOKS.map((look) => el('button', {
      class: 'look-opt', type: 'button',
      dataset: { lookPick: look.id },
      'aria-pressed': String(currentLook === look.id),
      onclick: () => {
        Store.set((st) => { st.settings.look = look.id; });
        syncLooks();
      },
    },
      el('span', { class: 'look-thumb', dataset: { preview: look.id }, 'aria-hidden': 'true' }),
      el('span', { class: 'look-copy' },
        el('b', {}, look.name),
        el('span', {}, look.desc),
      ),
      look.id === 'study' ? el('span', { class: 'look-tag' }, 'Default') : null,
    )),
  );

  const accentRow = el('div', { class: 'accent-row', role: 'group', 'aria-label': 'Accent' },
    ACCENTS.map((accent) => el('button', {
      class: 'accent-dot', type: 'button',
      dataset: { pick: accent, accentPick: accent },
      'aria-label': accent.charAt(0).toUpperCase() + accent.slice(1),
      'aria-pressed': String(currentAccent === accent),
      onclick: () => {
        Store.set((st) => { st.settings.accent = accent; });
        syncLooks();
      },
    }, checkIcon())),
  );

  const seg = el('div', { class: 'segmented' },
    ['system', 'dark', 'dim'].map((t) => el('button', {
      class: 'seg-btn', dataset: { theme: t },
      'aria-pressed': String(theme === t),
      onclick: () => { Store.set((st) => { st.settings.theme = t; }); syncLooks(); },
    }, t.charAt(0).toUpperCase() + t.slice(1))));

  function syncLooks() {
    const now = Store.state.settings;
    const look = LOOKS.some((l) => l.id === now.look) ? now.look : 'study';
    const accent = ACCENTS.includes(now.accent) ? now.accent : 'lime';
    const th = now.theme || 'dark';
    lookGrid.querySelectorAll('[data-look-pick]').forEach((c) => {
      c.setAttribute('aria-pressed', String(c.dataset.lookPick === look));
    });
    accentRow.querySelectorAll('[data-accent-pick]').forEach((c) => {
      c.setAttribute('aria-pressed', String(c.dataset.accentPick === accent));
    });
    seg.querySelectorAll('[data-theme]').forEach((c) => {
      c.setAttribute('aria-pressed', String(c.dataset.theme === th));
    });
    slideThumb(seg);
  }

  slideThumb(seg);

  return el('div', { class: 'card appearance-card' },
    opts.head !== false ? el('h2', {}, 'Appearance') : null,
    lookGrid,
    el('div', { class: 'appear-preview' },
      el('p', { class: 'accent-label' }, 'Accent'),
      accentRow,
      el('p', { class: 'accent-note' }, 'Six accents. On Android 12+ widgets take your wallpaper?s Material You colors; older phones follow this look and accent.'),
      setrow('Canvas', null, seg),
    ),
  );
}

/* ---------- profile (name, exam and date from the opening film) ---------- */

/* The hub shows who you are as one row; the fields live in a sheet, because
   they are edited twice a year, not every visit. */
function openProfile(paint) {
  const p = Store.state.profile || { name: '', exam: '', examDate: '' };
  const nameInp = el('input', { class: 'inp', maxlength: 24, value: p.name, autocomplete: 'off', spellcheck: 'false' });
  const examInp = el('input', { class: 'inp', maxlength: 28, value: p.exam, autocomplete: 'off', spellcheck: 'false' });
  const dateInp = el('input', { class: 'inp', type: 'date', value: p.examDate || '' });

  openSheet('Profile', (close) => [
    el('label', { class: 'field' }, el('span', {}, 'Name'), nameInp),
    el('label', { class: 'field' }, el('span', {}, 'Target exam'), examInp),
    el('label', { class: 'field' }, el('span', {}, 'Approx. exam date'), dateInp),
    el('button', {
      class: 'btn btn-primary btn-block', type: 'button', style: 'margin-top:14px',
      onclick: () => {
        const exam = examInp.value.trim();
        const cat = examByName(exam);
        Store.setProfile(nameInp.value, exam, dateInp.value, cat ? cat.id : (exam ? 'custom' : ''));
        paint();
        close();
        hint('Profile saved.');
      },
    }, 'Save profile'),
  ]);
}

function profileMeta(p) {
  if (!p.exam) return 'Name, exam and date';
  const days = p.examDate ? daysUntil(p.examDate) : null;
  return `${p.exam}${days != null && days >= 0 ? ` · ${days} days` : ''}`;
}

function initialsOf(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  return text.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

function profileRow() {
  const ava = el('span', { class: 'you-ava' });
  const name = el('b', {});
  const meta = el('span', {});

  const paint = () => {
    const p = Store.state.profile || {};
    ava.textContent = initialsOf(p.name);
    name.textContent = p.name || 'Your profile';
    meta.textContent = profileMeta(p);
  };
  paint();

  return el('button', {
    class: 'menu-row you-row', type: 'button',
    onclick: () => openProfile(paint),
  },
    ava,
    el('span', { class: 'menu-txt' }, name, meta),
    el('span', { class: 'tgt-go', innerHTML: svg('chevR', 14) }),
  );
}

async function saveFile(name, text, mime) {
  const bytes = new TextEncoder().encode(String(text));
  if (isNative) {
    const ok = await shareFile({ name, mime, base64: bytesToBase64(bytes) });
    if (!ok) hint("Couldn't share the file.");
    return;
  }
  try {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name, style: 'display:none' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (_) {
    hint("Couldn't save the file.");
  }
}

function plainData() {
  const s = Store.state;
  const settings = { ...s.settings };
  delete settings.extKey;
  delete settings.pairCode;
  delete settings.ownerUid;
  return JSON.stringify({
    app: 'Lockin',
    exportedAt: new Date().toISOString(),
    profile: s.profile,
    settings,
    activities: s.activities,
    schedules: s.schedules,
    tasks: s.tasks,
    sessions: s.sessions,
    plans: s.plans,
    debriefs: s.debriefs || {},
    days: s.days,
    screenTime: s.screenTime,
  }, null, 2);
}

function planIcsText() {
  const weekStart = startOfWeek(parseKey(todayKey()));
  const model = pdfModel({
    schedules: Store.schedules(),
    weekStart,
    scope: 'week',
    isSkipped: (occ) => Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start)),
  });
  return icsFromModel(model, { calendarName: 'Lockin plan' });
}

const NFC_ACTION_BASE = 'https://lockin.surge.sh/actions/';

/* Ready-made jobs for a tag. Deep links come first because they do the thing
   on tap; links are for phones that just need a page. */
function nfcPresets() {
  const planLink = buildPlanLink(Store.schedules());
  return [
    {
      id: 'actions',
      title: 'Do something',
      badge: 'Deep link',
      note: 'The tag opens Lockin and runs the action. On a phone without Lockin, it shows a page with the install link.',
      items: [
        { id: 'focus25', label: 'Focus 25', desc: '25-minute session', icon: 'clock', url: `${NFC_ACTION_BASE}focus?min=25` },
        { id: 'focus50', label: 'Focus 50', desc: '50-minute session', icon: 'clock', url: `${NFC_ACTION_BASE}focus?min=50` },
        { id: 'focus90', label: 'Focus 90', desc: '90-minute deep block', icon: 'clock', url: `${NFC_ACTION_BASE}focus?min=90` },
        { id: 'pomodoro', label: 'Pomodoro', desc: 'Focus rounds and breaks', icon: 'repeat', url: `${NFC_ACTION_BASE}pomodoro` },
        { id: 'stopwatch', label: 'Stopwatch', desc: 'Starts and keeps running', icon: 'play', url: `${NFC_ACTION_BASE}stopwatch` },
        { id: 'open-home', label: 'Open Today', desc: 'Target and next block', icon: 'target', url: `${NFC_ACTION_BASE}open?to=home` },
        { id: 'open-schedule', label: 'Open Plan', desc: 'The week’s blocks', icon: 'calendar', url: `${NFC_ACTION_BASE}open?to=schedule` },
        { id: 'open-focus', label: 'Open Focus', desc: 'The session screen', icon: 'clock', url: `${NFC_ACTION_BASE}open?to=focus` },
        { id: 'open-settings', label: 'Open You', desc: 'Everything you can change', icon: 'user', url: `${NFC_ACTION_BASE}open?to=settings` },
      ],
    },
    {
      id: 'links',
      title: 'Open a link',
      note: 'Plain URLs that work on any phone with a browser.',
      items: [
        planLink ? { id: 'plan', label: 'My plan link', desc: 'Your timetable as a page', icon: 'calendar', url: planLink } : null,
        { id: 'site', label: 'Lockin website', desc: 'Downloads and actions', icon: 'spark', url: 'https://lockin.surge.sh/' },
      ].filter(Boolean),
    },
  ];
}

function nfcCard() {
  const groups = nfcPresets();
  const options = new Map();
  let selected = groups[0].items[0];
  let ready = false;
  let writing = false;

  const status = el('p', { class: 'nfc-status', role: 'status' }, 'Checking NFC…');
  const preview = el('p', { class: 'nfc-preview' });
  const writeBtn = el('button', { class: 'btn btn-primary btn-block nfc-write', type: 'button', disabled: true });

  function setStatus(text, tone) {
    status.textContent = text;
    status.classList.toggle('is-ok', tone === 'ok');
    status.classList.toggle('is-warn', tone === 'warn');
  }

  function paint() {
    for (const [id, btn] of options) {
      const on = selected.id === id;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    writeBtn.replaceChildren(
      el('span', { class: 'nfc-write-ico', 'aria-hidden': 'true', innerHTML: svg('phone', 16) }),
      el('span', {}, writing ? 'Waiting for a tag…' : `Write “${selected.label}” to a tag`));
    writeBtn.disabled = !ready || writing;
    preview.textContent = selected.url;
  }

  const blocks = groups.map((group) => {
    const grid = el('div', { class: 'nfc-grid', role: 'group', 'aria-label': group.title },
      group.items.map((it) => {
        const btn = el('button', {
          class: 'nfc-opt', type: 'button', 'aria-pressed': 'false',
          onclick: () => {
            if (writing) return;
            selected = it;
            paint();
            if (ready) setStatus(`${it.label} selected. Tap write and hold a tag near your phone.`, '');
          },
        },
          el('span', { class: 'nfc-opt-icon', 'aria-hidden': 'true', innerHTML: svg(it.icon, 17) }),
          el('span', { class: 'nfc-opt-txt' }, el('b', {}, it.label), el('span', {}, it.desc)));
        options.set(it.id, btn);
        return btn;
      }));
    return el('div', { class: 'nfc-group' },
      el('div', { class: 'nfc-group-head' },
        el('span', { class: 'nfc-group-title' }, group.title),
        group.badge ? el('span', { class: 'nfc-badge' }, group.badge) : null),
      grid,
      el('p', { class: 'nfc-note' }, group.note));
  });

  nfcSupport().then((sup) => {
    if (!sup.available) {
      ready = false;
      setStatus('This phone has no NFC reader. Tags work on NFC-capable Android phones.', 'warn');
    } else if (!sup.enabled) {
      ready = false;
      setStatus('NFC is off. Turn it on in Android settings, then come back.', 'warn');
    } else {
      ready = true;
      setStatus('Pick what the tag should do, then write it. Hold a blank or rewritable tag near the back of your phone.', '');
    }
    paint();
  }).catch(() => {
    ready = false;
    setStatus('NFC is not available on this device.', 'warn');
    paint();
  });

  writeBtn.addEventListener('click', async () => {
    if (!ready || writing) return;
    const choice = selected;
    writing = true;
    paint();
    setStatus(`Hold a tag near the back of your phone to write “${choice.label}”…`, '');
    try {
      const res = await writeNfcTag(choice.url);
      writing = false;
      if (res.ok) {
        setStatus(`Tag written for “${choice.label}”. Tap it with any phone to run it.`, 'ok');
        hint('NFC tag written');
      } else {
        setStatus(res.error || 'That tag could not be written.', 'warn');
      }
    } catch (_) {
      writing = false;
      setStatus('That tag could not be written.', 'warn');
    }
    paint();
  });

  paint();

  return el('div', { class: 'card nfc-card' },
    el('h2', {}, 'NFC tags'),
    el('p', { class: 'muted nfc-lede' },
      'Stick a tag on your desk or by the door, then tap to start. Pick a ready-made action — there is nothing to type.'),
    ...blocks,
    el('div', { class: 'nfc-writewrap' }, writeBtn, preview),
    status,
  );
}

function dataCard() {
  const input = el('input', {
    type: 'file', accept: 'application/json,.json',
    style: 'display:none',
    onchange: (ev) => {
      const file = ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      file.text().then((txt) => {
        openSheet('Restore this backup?', (close) => [
          el('p', { class: 'muted' },
            'It replaces everything on this device, and the restored copy becomes your newest data everywhere you are signed in.'),
          el('div', { class: 'actions' },
            el('button', {
              class: 'btn btn-primary',
              onclick: () => {
                close();
                Promise.resolve()
                  .then(() => Store.importJSON(txt))
                  .then(() => hint('Backup restored.'))
                  .catch(() => hint('That file is not a Lockin backup.'));
              },
            }, 'Restore'),
            el('button', { class: 'btn btn-subtle', onclick: () => close() }, 'Cancel'),
          ),
        ]);
      });
    },
  });

  const exportBtn = el('button', {
    class: 'btn btn-subtle btn-block',
    onclick: () => saveFile(
      `lockin-backup-${todayKey()}.json`,
      Store.exportJSON(),
      'application/json',
    ).then(() => hint('Backup saved.')),
  }, svg('copy', 16), 'Export backup (JSON)');

  const plainBtn = el('button', {
    class: 'btn btn-subtle btn-block',
    onclick: () => saveFile(
      `lockin-data-${todayKey()}.json`,
      plainData(),
      'application/json',
    ).then(() => hint('Readable JSON saved.')),
  }, svg('copy', 16), 'Export plain JSON');

  const icsBtn = el('button', {
    class: 'btn btn-subtle btn-block',
    onclick: () => {
      if (!Store.schedules().length) { hint('Paint a plan first.'); return; }
      const ics = planIcsText();
      saveFile(ics.name, ics.text, 'text/calendar').then(() => hint('Calendar saved.'));
    },
  }, svg('calendar', 16), 'Export plan (.ics)');

  const importBtn = el('button', { class: 'btn btn-subtle btn-block', onclick: () => input.click() }, svg('book', 16), 'Restore backup');
  const replayBtn = isTrial ? null : el('button', {
    class: 'btn btn-subtle btn-block',
    onclick: () => { Router.go('/start?replay=1'); },
  }, svg('play', 16), 'Rerun the opening walkthrough');

  const wipeBtn = el('button', {
    class: 'btn btn-danger btn-block',
    onclick: () => openSheet(isTrial ? 'Reset the demo?' : 'Delete everything?', (close) => [
      el('p', { class: 'muted' }, isTrial
        ? 'The seeded week comes back exactly as it started. Nothing outside this trial store is touched.'
        : 'Tasks, sessions, streaks — gone for good. Export a backup first if any of it matters.'),
      el('div', { class: 'actions' },
        el('button', {
          class: 'btn btn-primary',
          onclick: () => {
            close();
            if (isTrial) { resetTrial(); return; }
            try { localStorage.removeItem('lockin.ai.v1'); } catch (_) { /* nothing stored */ }
            Store.reset(); Router.go('/start'); hint('Cleared.');
          },
        }, isTrial ? 'Reset it' : 'Wipe it'),
        el('button', { class: 'btn btn-subtle', onclick: () => close() }, 'Keep'),
      ),
    ]),
  }, svg('trash', 16), isTrial ? 'Reset the demo week' : 'Erase all data');

  const installBtn = isTrial ? null : el('button', {
    class: 'btn btn-subtle btn-block', style: 'display:none',
    id: 'install-btn',
    onclick: () => { tryInstall(); },
  }, svg('copy', 16), 'Install Lockin');
  if (installBtn) {
    document.addEventListener('lockin:installable', () => { installBtn.style.display = ''; }, { once: true });
    if (window.matchMedia('(display-mode: standalone)').matches) installBtn.style.display = 'none';
  }

  return el('div', { class: 'card' },
    el('h2', {}, 'Data & privacy'),
    el('p', { class: 'muted', style: 'margin:0 0 4px' },
      isTrial
        ? 'This trial keeps its own copy in this browser. Your real Lockin data is not touched.'
        : 'Everything lives in this browser. Sign in above to sync a private copy.'),
    el('div', { class: 'btn-stack' }, exportBtn, plainBtn, icsBtn, installBtn, replayBtn),
    el('div', { class: 'btn-stack' }, importBtn, wipeBtn),
    input,
  );
}

function agoLabel(ts) {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return `${Math.round(hrs / 24)} d ago`;
}

function pairingBlock() {
  const codeEl = el('code', {}, ensurePairCode());
  const keyEl = el('code', {}, ensureExtKey());
  const devicesEl = el('div', { class: 'pairing-devices', 'aria-live': 'polite' });
  const stateEl = el('p', { class: 'muted pairing-state' });

  const copy = async (node, label) => {
    try {
      await navigator.clipboard.writeText(node.textContent);
      hint(`${label} copied`);
    } catch (_) {
      hint('Select the text and copy it');
    }
  };

  const revoke = (device) => openSheet('Remove this device?', (close) => [
    el('p', { class: 'muted' },
      `${device.name} disappears from this list. A device that is still signed in comes back on its next sync — to cut a browser's access for good, replace the code and key below.`),
    el('div', { class: 'actions' },
      el('button', {
        class: 'btn btn-primary',
        onclick: async () => {
          close();
          await revokeDevice(device.id);
          paint();
          hint('Device removed');
        },
      }, 'Remove'),
      el('button', { class: 'btn btn-subtle', onclick: () => close() }, 'Keep it'),
    ),
  ]);

  function paint() {
    const state = spaceStatus();
    const mine = state.deviceId;
    devicesEl.textContent = '';
    if (!state.spaceId) {
      stateEl.textContent = 'Sign in to share this space with the browser.';
    } else if (state.status === 'live') {
      stateEl.textContent = 'Shared space live.';
    } else if (state.status === 'denied') {
      stateEl.textContent = 'Space writes are blocked — publish the Firestore rules.';
    } else if (state.status === 'loading') {
      stateEl.textContent = 'Joining the space…';
    } else {
      stateEl.textContent = 'Space offline — changes stay on this device.';
    }
    if (!state.devices.length) {
      devicesEl.append(el('p', { class: 'muted pairing-empty' }, 'No surface has joined yet.'));
      return;
    }
    for (const device of state.devices) {
      const isMine = device.id === mine;
      devicesEl.append(el('div', { class: 'pairing-device' },
        el('span', { class: 'pairing-device-name' },
          device.name,
          isMine ? el('span', { class: 'pairing-device-tag' }, ' this device') : null),
        el('span', { class: 'pairing-device-when' }, isMine ? 'now' : agoLabel(device.lastSeen)),
        isMine ? null : el('button', {
          class: 'iconbtn', type: 'button', 'aria-label': `Remove ${device.name}`,
          onclick: () => revoke(device),
        }, svg('x', 15)),
      ));
    }
  }

  const repaint = () => { paint(); };
  document.addEventListener('lockin:space', repaint);
  onCleanup(() => document.removeEventListener('lockin:space', repaint));

  const node = el('div', { class: 'pairing' },
    el('div', { class: 'pairing-head' }, svg('cloud', 14), el('span', {}, 'Shared space')),
    el('p', { class: 'muted', style: 'margin:0 0 8px' },
      'The code lets the Lockin extension read today. The key lets it write limits and blocks. Paste both in the extension once.'),
    el('div', { class: 'pairing-code' },
      codeEl,
      el('button', {
        class: 'iconbtn', type: 'button', 'aria-label': 'Copy pairing code',
        onclick: () => copy(codeEl, 'Pairing code'),
      }, svg('copy', 15)),
    ),
    el('div', { class: 'pairing-code' },
      keyEl,
      el('button', {
        class: 'iconbtn', type: 'button', 'aria-label': 'Copy extension key',
        onclick: () => copy(keyEl, 'Extension key'),
      }, svg('copy', 15)),
    ),
    stateEl,
    devicesEl,
    el('button', {
      class: 'btn btn-subtle btn-block', style: 'margin-top:8px',
      onclick: async () => {
        await rotatePairCode();
        codeEl.textContent = Store.state.settings.pairCode;
        keyEl.textContent = ensureExtKey();
        hint('New code and key — paste them in the extension');
      },
    }, svg('repeat', 15), 'Replace the code'),
  );
  paint();
  return node;
}

function accountCard(opts = {}) {
  const card = el('div', { class: 'card' });

  function paint() {
    const st = accountState();
    const syncing = st.status === 'syncing';
    card.textContent = '';
    if (opts.head !== false) {
      card.append(el('h2', { class: 'acct-head' }, svg('cloud', 14), el('span', {}, 'Account')));
    }

    /* The trial account is local by design: no Firebase, no sign-out. */
    if (st.trial) {
      card.append(
        el('div', { class: 'acct-id' },
          el('div', { class: 'acct-avatar-wrap' },
            el('span', { class: 'acct-avatar acct-fallback' }, 'T'),
          ),
          el('div', { class: 'acct-who' },
            el('b', {}, st.user.name),
            el('span', {}, st.user.email),
          ),
        ),
        el('div', { class: 'acct-status is-idle' },
          el('i', { class: 'acct-dot' }),
          'Demo account — local only',
        ),
        el('p', { class: 'muted', style: 'margin:10px 0 0' },
          'A local demo profile with a seeded week. It never contacts Google, and your real data is untouched.'),
        el('div', { class: 'btn-stack' },
          el('button', {
            class: 'btn btn-subtle btn-block',
            onclick: () => resetTrial(),
          }, svg('repeat', 16), 'Reset the demo week'),
        ),
      );
      return;
    }

    if (!st.user) {
      card.append(
        el('p', { class: 'muted', style: 'margin:0 0 10px' },
          'Optional. Sign in to keep a private copy in sync across your devices.'),
        el('div', { class: 'btn-stack' },
          el('button', {
            class: `btn btn-primary btn-block${st.signingIn ? ' is-busy' : ''}`,
            disabled: st.signingIn,
            onclick: () => signIn(),
          }, svg('google', 16), st.signingIn ? 'Signing in…' : 'Sign in with Google'),
        ),
        st.error ? el('p', { class: 'acct-error' }, st.error) : null,
      );
      return;
    }

    const statusText = st.pending ? '⚠️ Choose what happens to this device'
      : syncing ? '🔄 Syncing…'
      : st.status === 'offline' ? '📴 Offline — will retry'
        : st.status === 'error' ? `⚠️ Sync error — ${st.error || 'will retry'}`
          : st.lastSyncAt ? `☁️ Synced ${agoLabel(st.lastSyncAt)}` : '✨ Signed in';

    card.append(
      el('div', { class: 'acct-id' },
        el('div', { class: `acct-avatar-wrap${syncing ? ' is-syncing' : ''}` },
          accountAvatar(st.user),
          st.status === 'idle' && st.lastSyncAt ? el('span', { class: 'acct-badge' }, svg('check', 10)) : null,
        ),
        el('div', { class: 'acct-who' },
          el('b', {}, st.user.name || 'Google account'),
          el('span', {}, st.user.email),
        ),
      ),
      el('div', { class: `acct-status is-${st.status}` },
        el('i', { class: 'acct-dot' }),
        statusText,
      ),
      el('div', { class: 'btn-stack' },
        st.pending
          ? el('button', {
            class: 'btn btn-primary btn-block',
            onclick: () => resolveOwnership(),
          }, 'Finish setup')
          : el('button', {
            class: `btn btn-subtle btn-block${syncing ? ' is-spinning' : ''}`,
            onclick: () => syncNow('manual'),
          }, svg('repeat', 16), 'Sync now'),
        el('button', {
          class: 'btn btn-subtle btn-block',
          onclick: () => signOut().then(() => hint('Signed out — your data stays here.')),
        }, svg('x', 16), 'Sign out'),
        el('button', {
          class: 'btn btn-danger btn-block',
          onclick: () => openSheet('Delete cloud data?', (close) => [
            el('p', { class: 'muted' }, 'Every trace of your data leaves the cloud — tasks, sessions, everything. This device keeps its copy; sign back in and it uploads again.'),
            el('div', { class: 'actions' },
              el('button', {
                class: 'btn btn-primary',
                onclick: () => { close(); deleteCloudData().then(() => hint('Cloud copy deleted.')); },
              }, 'Delete it'),
              el('button', { class: 'btn btn-subtle', onclick: () => close() }, 'Keep'),
            ),
          ]),
        }, svg('trash', 16), 'Delete cloud data'),
      ),
      pairingBlock(),
    );
  }

  /* Sync and account events repaint the card while it is alive. The router
     removes these listeners on unmount, so nothing lingers between visits. */
  const repaint = () => { if (document.contains(card)) paint(); };
  document.addEventListener('lockin:account', repaint);
  document.addEventListener('lockin:sync', repaint);
  onCleanup(() => {
    document.removeEventListener('lockin:account', repaint);
    document.removeEventListener('lockin:sync', repaint);
  });
  paint();
  return card;
}

/**
 * The update row. The app checks on its own at every launch, so this card
 * usually already knows the answer: it shows the newer version the moment you
 * arrive. The button only does a manual check when nothing is known yet.
 */
function updatesCard() {
  const status = el('p', { class: 'tiny', style: 'margin:10px 0 0' });
  const button = el('button', { class: 'btn btn-block', type: 'button' });

  const paint = () => {
    const known = lastCheck();
    const ready = known?.status === 'available' ? known : null;
    if (ready) {
      status.textContent = `${RUNNING || 'This build'} → ${ready.manifest.version}`;
      button.className = 'btn btn-primary btn-block';
      button.replaceChildren(
        el('span', { class: 'btn-ico', innerHTML: svg('download', 16) }),
        el('span', {}, 'See what’s new'),
      );
    } else {
      status.textContent = RUNNING ? `Version ${RUNNING}` : 'Version unknown';
      button.className = 'btn btn-subtle btn-block';
      button.replaceChildren(
        el('span', { class: 'btn-ico', innerHTML: svg('refresh', 16) }),
        el('span', {}, 'Check for updates'),
      );
    }
  };

  button.onclick = async () => {
    const ready = lastCheck();
    if (ready?.status === 'available') {
      showUpdateSheet(ready);
      return;
    }
    button.disabled = true;
    status.textContent = 'Checking…';
    const result = await checkForUpdate({ manual: true });
    button.disabled = false;
    paint();
    if (result.status === 'available') {
      showUpdateSheet(result);
    } else if (result.status === 'latest') {
      hint('You are on the newest build');
    } else {
      hint('Could not reach the update server — you may be offline');
    }
  };

  /* A check that lands while this card is open updates the row in place. */
  const repaint = () => { if (document.contains(status)) paint(); };
  document.addEventListener('lockin:update', repaint);
  onCleanup(() => document.removeEventListener('lockin:update', repaint));
  paint();

  return el('div', { class: 'card' },
    el('h2', {}, 'Updates'),
    el('p', { class: 'muted', style: 'margin:0 0 12px' }, isNative
      ? 'Installs over this build.'
      : 'Updates when the page reloads.'),
    button,
    status,
    feedTeaser(),
  );
}

function aboutCard() {
  return el('div', { class: 'card aboutcard' },
    el('div', { class: 'about-mark' }, el('i', { class: 'brand-dot' })),
    el('div', { class: 'about-name' }, 'Lockin'),
    el('div', { class: 'tiny' }, 'Focus, strictly.'),
    el('div', { class: 'tiny', style: 'margin-top:4px' },
      el('a', { href: 'https://lockin.surge.sh', style: 'color:var(--tx-2)' }, 'lockin.surge.sh')),
    el('div', { class: 'about-credit' },
      el('span', {}, 'Made by '),
      el('a', {
        class: 'about-author',
        href: 'https://github.com/rudra-th',
        target: '_blank',
        rel: 'noopener noreferrer',
        'aria-label': 'Made by Rudra — open GitHub profile',
      }, svg('github', 16), el('span', {}, 'Rudra')),
    ),
  );
}

function menuRow(meta, target) {
  return el('button', {
    class: 'menu-row', type: 'button',
    onclick: () => Router.go(target),
  },
    el('span', { class: 'menu-icon' }, svg(meta.icon, 18)),
    el('span', { class: 'menu-txt' }, el('b', {}, meta.label)),
    el('span', { class: 'menu-go', innerHTML: svg('chevR', 16) }),
  );
}

function hub() {
  const pick = (id) => SECTIONS.find((meta) => meta.id === id);
  /* Three groups, not seven identical cards: the room, the handset, the
     record. Each row still routes to the same section screen. */
  const groups = [
    { label: 'This room', ids: ['appearance', 'focus', 'plan'] },
    { label: 'The handset', ids: ['android'] },
    { label: 'Talk to us', ids: ['feedback'] },
    { label: 'The record', ids: ['account', 'data', 'beta', 'about'] },
  ].map((group) => el('section', { class: 'you-group' },
    el('h2', { class: 'you-label' }, group.label),
    el('div', { class: 'menu menu-group' },
      group.ids.map((id) => menuRow(pick(id), `/settings?section=${id}`))),
  ));

  return el('section', { class: 'view-anim' },
    el('header', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h1', {}, 'You')),
    ),
    profileRow(),
    groups,
  );
}

function sectionScreen(meta) {
  const cards = {
    appearance: [lookCard({ head: false })],
    focus: [targetCard(), addFocusCard(), studyOnlyCard(), pomoCard(), deviceBasicsCard()],
    plan: [planCard({ head: false })],
    android: isNative ? [nativeCard({ head: false }), nfcCard(), keepInstalledCard()] : [webDeviceCard()],
    account: [accountCard({ head: false })],
    feedback: feedbackSection(onCleanup),
    data: [dataCard()],
    beta: [betaCard({ head: false })],
    about: [updatesCard(), aboutCard()],
  }[meta.id] || [];

  return el('section', { class: 'view-anim' },
    el('button', {
      class: 'backrow', type: 'button', onclick: () => Router.back('/settings'),
    }, svg('chevL', 16), 'You'),
    el('header', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h1', {}, meta.label)),
    ),
    cards.filter(Boolean),
  );
}

function render(host, params = {}) {
  if (params.section === 'progress') { Router.replace('/progress'); return; }
  /* The two renamed sections keep their old deep links working. */
  if (params.section === 'study') { Router.replace('/settings?section=focus'); return; }
  if (params.section === 'device') { Router.replace('/settings?section=android'); return; }
  const meta = SECTIONS.find((s) => s.id === params.section);
  host.append(meta ? sectionScreen(meta) : hub());
}

function mount(host, params) {
  cleanups = [];
  render(host, params);

  /* The home exam line opens the profile sheet directly. The flag is stripped
     from the URL before the sheet paints, so a repaint or a back-and-forward
     never reopens it over an edit in progress. */
  if (params.profile) {
    history.replaceState(null, '', '#/settings');
    /* One task later, so the router's own heading focus has landed first and
       the sheet owns focus rather than the screen behind it. */
    setTimeout(() => {
      if (Router.parse().path !== '/settings') return;
      openProfile(() => {
        host.textContent = '';
        render(host, {});
      });
    }, 0);
  }
}

function unmount() {
  const fns = cleanups;
  cleanups = [];
  fns.forEach((fn) => {
    try { fn(); } catch (_) { /* one bad cleanup must not block the rest */ }
  });
}
