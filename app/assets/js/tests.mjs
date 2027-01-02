/* Lockin — the shared self-check suite.
   Pure-logic asserts for tasks, sessions, daily-target streaks, target maths,
   the session rules and schedule alarms, written once and run twice:

   - `tools/run-tests.mjs` executes the logic groups under Node (CI, `npm test`)
     against stubbed browser globals;
   - `app/tests.html` renders the same groups in the browser and adds the
     DOM-factory group, which needs a real document.

   Nothing here writes real localStorage: in the browser every `lockin.*` key
   is shadowed by an in-memory sandbox, and under Node the runner already
   provides an isolated storage. */

import { Store, SETTINGS_DEFAULTS, migrate } from './store.js';
import {
  slotsToT, tToSlots, fmtClock, fmtWatch, fmtMin, clockLabel, todayKey, dateKey, addDays, daysUntil,
  sessionDay,
  freeExit, blockSessionMin, completedRoundMinutes, sessionEnd, resumeWindow, remainingSec, parseHM, toHM, spanMin,
  afterRound, chainMinutes, pomoConfig, pruneSessions,
  occursOn, occurrenceOn, occurrencesBetween, nextOccurrence, eventsBetween, daysLabel,
  normalizeSchedule, el, pickDueEvents, sameOccurrence,
  startOfWeek, weekDates, dayBlocks, plannedMinutes, kindMinutes, tomorrowUnplanned, inferKind,
  copyDayBlocks, repeatDayBlocks, EVERY_DAY, scopedScheduleFields, repeatDayEveryDay,
  findScheduleOverlap,
  paintDraft, moveDraft, resizeDraft, planDayCommit,
  blockSpan, crossesMidnight, todayPart, carryPart, minToHM, DAY_MIN, SLOTS, COL_SLOTS,
  normalizeGoalHistory, goalFor, setGoalOn, dayGoalMet, minutesLeft, goalStreak, targetDays,
  weekdayKey, normalizeGoalRule, goalForDay, freezeGoalRule,
  parseNudgeAt, nudgeAtHM, nudgeDue, nudgeBody, reminderBody, weekSummary,
} from './util.js';
import {
  paletteBrushes, validateActivityName, activityKey, isPaletteActivity,
} from '../../shared/core/palette.js';
import { latestOnly } from '../../shared/core/async.js';
import {
  AI_PROVIDERS, aiProvider, isAllowedAiUrl, needsAiKey, aiConfigProblem,
  buildAiRequest, extractAiText, parsePlanReply, fitBlocksToGaps, blocksToDrafts,
  blocksForPrompt, aiErrorText, buildPlanPrompt, modelsRequest, parseModelsReply,
  preferModel, AI_SYSTEM_PROMPT,
} from '../../shared/core/plan-ai.js';
import { examById, examDateFor, expectedYear } from './exams.js';
import { svg } from './icons.js';
import {
  stableStringify, diffCollection, diffScalar, mergeDocs, mergeScalar, nextCursor, pendingIds,
  mergePulled, mergePulledScalar, stampRestored, chunks,
  SETTINGS_KEYS, SETTINGS_SLICES, sliceOf, applySlice, mergeSettings, dirtySlices,
} from '../../shared/core/sync.js';
import {
  MAX_LIMIT_MIN, MAX_COMMIT_SEC, limitMinutes, usedSeconds, isSpent, spentSites, msUntilReset,
  matchSite, normalizeHost, creditedSeconds,
} from '../../shared/core/limits.js';
import {
  SHORTS_SURFACES, shortSurface, isShortsUrl, surfaceForDomain, shortsFilters,
} from '../../shared/core/shorts.js';
import {
  QUIET_FAMILIES, quietDefaults, normalizeQuiet, quietScripts, quietCss, quietFiles, safeSelector,
} from '../../shared/core/cosmetics.js';
import {
  CEREMONY_DEFAULTS, HOLD_STEPS, DELAY_STEPS, normalizeCeremony, cleanReason, addReason, ceremonySteps,
} from '../../shared/core/ceremony.js';
import {
  STUDY_CHANNELS, STUDY_FLOOR_MIN, STUDY_LIST_VERSION, channelKey, normalizeChannels,
  normalizeStudy, isStudyChannel, addStudyChannel, removeStudyChannel, studyVerdict,
  studyCss, studySummary,
} from '../../shared/core/study.js';
import {
  SETUP_RECOMMENDATION, recommendedSetup, studyFloorForGoal, weekendTargetFor,
} from '../../shared/core/setup.js';
import { parseOmnibox, omniboxHint } from '../../shared/core/omnibox.js';
import { authErrorMessage, errorCodeOf, isCancel } from '../../shared/core/auth-errors.js';
import { storeProblem, quarantineKey } from '../../shared/core/store-guard.js';
import { ownership } from '../../shared/core/owner.js';
import { buildSummary } from './summary.js';
import { sessionSound } from './sound.js';
import { soundscapeChoice, soundscapeKind, playSoundscape, stopSoundscape } from './soundscape.js';
import { posterMeta, formatDuration as posterDuration } from '../../shared/core/day-poster.js';
import {
  PRODUCTIVE_LABEL, recallEligible, noteEligible, noteEntry, filterNoteEntries,
} from '../../shared/core/session-notes.js';
import {
  sessionMins, focusSessions, goldenHours, goldenSummary, hourLabel, adherenceRow,
  adherenceRows, adherenceSummary, monthKeyOf, monthRange, shiftMonth, monthLabel,
  monthWrapped, daySummary,
} from '../../shared/core/insights.js';
import {
  icsEscape, icsStamp, icsFold, buildIcs, eventsFromModel, icsFromModel, icsFileName,
} from '../../shared/core/ics.js';
import {
  b64urlEncode, b64urlDecode, encodePlan, decodePlan, parsePlanToken, buildPlanLink, planFromParams,
} from '../../shared/core/plan-link.js';
import { goalWeek, days7, blockFacts, glanceFacts, focusFacts, cleanTasks } from '../../shared/core/glance.js';
import { resolveAppearance } from './appearance.js';
import { utf8Bytes, utf8Text, bytesToBase64, base64ToBytes } from '../../shared/core/pdf/base64.js';
import { pdfModel } from '../../shared/core/pdf/model.js';
import { timetablePayload, payloadLine, readPayload } from '../../shared/core/pdf/payload.js';
import { writePdf } from '../../shared/core/pdf/write.js';
import { extractPdf } from '../../shared/core/pdf/read.js';
import { parseTimetable } from '../../shared/core/pdf/parse.js';
import { mapImport } from '../../shared/core/pdf/import.js';
import {
  parseVersion, compareVersions, isNewer, normalizeManifest, normalizeSha256, fileSize,
} from '../../shared/core/update.js';
import {
  FEED_ROUTES, normalizeFeed, normalizeFeedItem, cleanAction, parseAction, feedFor,
  cleanAnswer, cleanName, tallyVotes, votePercent,
} from '../../shared/core/feed.js';
import {
  buildRequest, requestPlatform, requestTime, sortRequests,
  MAX_EMAIL, MAX_VERSION, MAX_PLATFORM, MAX_ITEM_ID,
} from '../../shared/core/requests.js';
import { versionCodeOf } from '../../../tools/version-code.mjs';
import {
  SPACE_VERSION, blankSpace, blankPolicy, migrateSpace, spaceIdFor, normalizePolicy,
  policySites,
} from '../../shared/core/space.js';
import {
  newer, mergePolicy, mergeSession, mergeDay, mergeDays, mergeSpace,
} from '../../shared/core/merge.js';
import { shouldBlock, ongoingSchedule, reasonLabel, BLOCK } from '../../shared/core/enforce.js';
import {
  compileRules, dnrRule, blockedPath, RULE_BUDGET, RULE_PRIORITY,
} from '../../shared/core/rules.js';
import {
  blankDay, normalizeDay, dayAt, addFocus, addPhone, addWeb, addWatched,
  screenSplit, pruneDays, dayKeyOf,
} from '../../shared/core/day.js';
import {
  toMillis, fromFirestore, diffSpace, stampSpace, statePatch, adoptFirst, adoptSpace, maxUpdatedAt,
} from '../../shared/core/space-sync.js';
import { sha256Hex } from './pairing.js';
import { normalizeAppText, searchApps } from './appsearch.js';
import { brandIcon, BRAND_KEYS } from './app-icons.js';
import {
  mins, secs, countdown, left, ago, truncateHost, plural, daySplit, percent,
} from '../../../extension/ui/format.js';

/**
 * Build a runner. `test()` only records a case; `run()` awaits each one in
 * order, so a rejected promise reaches the reporter as a failure instead of
 * settling after `process.exit()` and vanishing. Exported so the suite can
 * test the harness itself.
 *
 * Cases run after the enclosing body finishes walking, which is safe because
 * every declaration between cases is a constant or a closure over one.
 */
export function createRunner(reporter) {
  const { group: reportGroup, ok, bad } = reporter;
  const groups = [];
  let current = null;

  const group = (name) => {
    current = { name, tests: [] };
    groups.push(current);
  };
  const test = (name, fn) => {
    if (!current) group('');
    current.tests.push({ name, fn });
  };
  const eq = (a, b, msg = 'eq') => {
    const sa = JSON.stringify(a), sb = JSON.stringify(b);
    if (sa !== sb) throw new Error(`${msg}: expected ${sb}, got ${sa}`);
  };
  const run = async () => {
    for (const g of groups) {
      if (g.name) reportGroup(g.name);
      for (const t of g.tests) {
        try {
          await t.fn();
          ok(t.name);
        } catch (e) {
          bad(t.name, e);
        }
      }
    }
  };

  return { group, test, eq, run };
}

/**
 * Run the suite against a reporter: { group(name), ok(name), bad(name, err) }.
 * `dom: true` adds the DOM-factory group (browser only).
 */
export async function runSelfCheck(reporter, { dom = false } = {}) {
  const { group, test, eq, run } = createRunner(reporter);

  /* The target-day tests rewrite sessions and settings directly, so they run
     against an in-memory copy of the visitor's lockin.* keys. Nothing here
     ever writes real localStorage: no test fixture can leak into the real
     planner, and an open app tab in another tab never hears a storage
     event, so it cannot adopt (and re-persist) test data either.
     Under Node there is no Storage to patch — the runner's stub is already
     isolated. */
  if (typeof Storage !== 'undefined') {
    const sandbox = new Map();
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('lockin.')) sandbox.set(k, localStorage.getItem(k));
    }
    const realGet = Storage.prototype.getItem;
    const realSet = Storage.prototype.setItem;
    const realDel = Storage.prototype.removeItem;
    const mine = (k) => typeof k === 'string' && k.startsWith('lockin.');
    Storage.prototype.getItem = function (k) {
      if (mine(k)) return sandbox.has(k) ? sandbox.get(k) : null;
      return realGet.call(this, k);
    };
    Storage.prototype.setItem = function (k, v) {
      if (mine(k)) { sandbox.set(k, String(v)); return; }
      return realSet.call(this, k, v);
    };
    Storage.prototype.removeItem = function (k) {
      if (mine(k)) { sandbox.delete(k); return; }
      return realDel.call(this, k);
    };
  }

  Store.load();

  /* The harness itself is the first thing under test: a suite that reports
     green while an async case rejects is worse than no suite. */
  group('Test harness');
  test('awaits async cases and reports a rejection', async () => {
    const log = [];
    const runner = createRunner({
      group: (name) => log.push(`group:${name}`),
      ok: (name) => log.push(`ok:${name}`),
      bad: (name) => log.push(`bad:${name}`),
    });
    runner.group('G');
    runner.test('passes', async () => { await null; });
    runner.test('rejects', async () => { throw new Error('boom'); });
    runner.group('H');
    runner.test('after', () => {});
    await runner.run();
    eq(log, ['group:G', 'ok:passes', 'bad:rejects', 'group:H', 'ok:after']);
  });

  group('Slot and time math');
  test('slotsToT anchors', () => {
    eq(slotsToT(0), '00:00');
    eq(slotsToT(1), '00:30');
    eq(slotsToT(16), '08:00');
    eq(slotsToT(47), '23:30');
    eq(slotsToT(48), '00:00'); // 24:00 wraps to midnight label
  });
  test('tToSlots roundtrip', () => {
    eq(tToSlots('08:00'), 16);
    eq(tToSlots('25:30'), 48);   // clamped
    eq(tToSlots('-4:00'), 0);    // clamped
    eq(slotsToT(tToSlots('14:30')), '14:30');
  });
  test('fmt helpers', () => {
    eq(fmtClock(125), '02:05');
    eq(fmtClock(3725), '1:02:05');
    eq(fmtMin(85), '1h 25m');
    eq(fmtMin(60), '1h');
    eq(fmtMin(7), '7m');
    eq(clockLabel(new Date(2026, 10, 3, 23, 5)), '23:05');
    eq(clockLabel(new Date(2026, 10, 3, 7, 0)), '07:00');
  });
  test('fmtWatch floors (stopwatch up-count)', () => {
    eq(fmtWatch(0), '00:00');
    eq(fmtWatch(62), '01:02');
    eq(fmtWatch(3721), '1:02:01'); // 3721s = 1h 2m 1s — ceil would be wrong here
  });
  test('addDays month/year rollover', () => {
    eq(addDays('2026-11-30', 1), '2026-12-01');
    eq(addDays('2024-02-28', 1), '2024-02-29'); // leap year
    eq(addDays('2026-03-01', -1), '2026-02-28');
  });

  group('Exam date math');
  test('daysUntil counts whole local days', () => {
    eq(daysUntil('2026-11-03', new Date(2026, 10, 3, 0, 1)), 0);
    eq(daysUntil('2026-11-04', new Date(2026, 10, 3, 23, 59)), 1);
    eq(daysUntil('2026-11-02', new Date(2026, 10, 3, 12, 0)), -1);
    eq(daysUntil('2027-05-04', new Date(2026, 10, 3)), 182);
  });
  test('examDateFor keeps the usual day, uses the 1st elsewhere', () => {
    eq(examDateFor(examById('neet'), 4, 2027), '2027-05-04');
    eq(examDateFor(examById('neet'), 5, 2027), '2027-06-01');
    eq(examDateFor(null, 4, 2027), '2027-05-01');
  });
  test('examDateFor clamps impossible days', () => {
    eq(examDateFor({ month: 1, day: 30 }, 1, 2027), '2027-02-28');
    eq(examDateFor({ month: 1, day: 30 }, 1, 2028), '2028-02-29');
  });
  test('expectedYear rolls an exam month forward, not backward', () => {
    const nov = new Date(2026, 10, 3); // Nov 3 2026
    eq(expectedYear(4, 4, nov), 2027);  // May already gone
    eq(expectedYear(11, 1, nov), 2026); // December still ahead
  });

  group('Tasks');
  const TD = todayKey();
  test('tasks are per-day, openable and removable', () => {
    Store.set((s) => { s.tasks = []; });
    Store.set((s) => s.tasks.push({
      id: 'tk1', date: TD, title: 'Read one chapter', stages: [], doneAt: null,
    }));
    eq(Store.tasksOn(TD).length, 1);
    eq(Store.openTasks(TD).length, 1);
    Store.set((s) => { s.tasks[0].doneAt = Date.now(); });
    eq(Store.openTasks(TD).length, 0);
    Store.set((s) => { s.tasks = s.tasks.filter((t) => t.id !== 'tk1'); });
    eq(Store.tasksOn(TD).length, 0);
  });

  group('Planner grid operations');
  test('paint fills empty range', () => {
    const list = Store.paint([], 'a', 4, 8);
    eq(list.length, 1);
    eq([list[0].s, list[0].e, list[0].actId], [4, 8, 'a']);
  });
  test('paint merges same-activity neighbours', () => {
    const list = Store.paint([{ id: 'x', actId: 'a', s: 4, e: 8 }], 'a', 8, 10);
    eq(list.length, 1);
    eq([list[0].s, list[0].e, list[0].actId], [4, 10, 'a']);
  });
  test('paint splits a different activity', () => {
    const list = Store.paint([{ id: 'x', actId: 'b', s: 0, e: 12 }], 'a', 4, 8);
    eq(list.map((b) => [b.actId, b.s, b.e]), [['b', 0, 4], ['a', 4, 8], ['b', 8, 12]]);
  });
  test('erode removes a middle span', () => {
    const list = Store.erode([{ id: 'x', actId: 'b', s: 0, e: 12 }], 4, 8);
    eq(list.map((b) => [b.s, b.e]), [[0, 4], [8, 12]]);
  });
  test('erode swallows whole blocks', () => {
    eq(Store.erode([{ id: 'x', actId: 'b', s: 2, e: 6 }], 0, 12), []);
  });

  group('Daily target & streak');
  const T = todayKey();
  const Y = addDays(T, -1), Y2 = addDays(T, -2);
  const mkSession = (day, mins, { completed = true } = {}) => ({
    id: `t_${day}_${mins}`, day, start: Date.now() - mins * 60000, end: Date.now(),
    kind: 'focus', completed, taskIds: [],
  });
  const seedGoal = (min = 120) => Store.set((s) => {
    s.settings.goalMin = min;
    s.settings.goalHistory = [{ day: '1970-01-01', min }];
    s.settings.goalRule = null;
  });

  test('no focus → target not met', () => {
    seedGoal(120);
    Store.set((s) => { s.sessions = []; });
    eq(Store.dayGoalMet(T), false);
    eq(Store.goalLeft(T), 120);
  });
  test('reaching the target marks the day', () => {
    seedGoal(120);
    Store.set((s) => { s.sessions = [mkSession(T, 120)]; });
    eq(Store.dayGoalMet(T), true);
    eq(Store.goalLeft(T), 0);
  });
  test('partial focus leaves the real minutes left', () => {
    seedGoal(120);
    Store.set((s) => { s.sessions = [mkSession(T, 30)]; });
    eq(Store.goalLeft(T), 90);
    eq(Store.dayGoalMet(T), false);
  });
  test('streak counts yesterday and the day before', () => {
    seedGoal(120);
    Store.set((s) => { s.sessions = [mkSession(Y, 130), mkSession(Y2, 125)]; });
    eq(Store.dayGoalMet(Y), true);
    eq(Store.goalStreak(T), 2); // today is still in progress
  });
  test('streak stops at the first short day', () => {
    seedGoal(120);
    Store.set((s) => { s.sessions = [mkSession(Y, 130), mkSession(Y2, 40)]; });
    eq(Store.goalStreak(T), 1);
  });
  test('a day is measured against the target in force that day', () => {
    Store.set((s) => {
      s.settings.goalMin = 120;
      s.settings.goalHistory = [{ day: '1970-01-01', min: 60 }, { day: Y, min: 120 }];
      s.sessions = [mkSession(Y2, 90)];
    });
    eq(Store.goalFor(Y2), 60);
    eq(Store.dayGoalMet(Y2), true); // 90 ≥ 60
    eq(Store.goalFor(Y), 120);
  });
  test('changing today’s target leaves past days alone', () => {
    Store.set((s) => {
      s.settings.goalMin = 60;
      s.settings.goalHistory = [{ day: '1970-01-01', min: 60 }];
      s.sessions = [];
    });
    Store.setGoal(150);
    eq(Store.goalFor(Y), 60);
    eq(Store.goalToday(), 150);
    eq(Store.state.settings.goalHistory.at(-1).day, T);
  });
  test('zero focus never counts, even with the smallest target', () => {
    Store.set((s) => {
      s.settings.goalMin = 15;
      s.settings.goalHistory = [{ day: '1970-01-01', min: 15 }];
      s.sessions = [];
    });
    eq(Store.dayGoalMet(T), false);
  });
  test('sessionMins prefers exact stopwatch seconds', () => {
    eq(Store.sessionMins({ secs: 1500, start: 0, end: 0 }), 25);
    eq(Store.sessionMins({ start: 0, end: 25 * 60000 }), 25);
    eq(Store.sessionMins(null), 0);
  });
  test('sessionMins never goes negative', () => {
    eq(Store.sessionMins({ secs: -30, start: 0, end: 0 }), 0);
    eq(Store.sessionMins({ start: 1000, end: 0 }), 0); // end before start
  });

  group('Goal history');
  test('normalizeGoalHistory sorts, dedupes and seeds an empty history', () => {
    const clean = normalizeGoalHistory(
      [{ day: '2026-11-02', min: 90 }, { day: '2026-11-01', min: 60 }, { day: '2026-11-02', min: 120 }],
      '2026-11-01',
    );
    eq(clean, [{ day: '2026-11-01', min: 60 }, { day: '2026-11-02', min: 120 }]);
    eq(normalizeGoalHistory([], '2026-11-01', 45), [{ day: '2026-11-01', min: 45 }]);
  });
  test('goalFor picks the latest entry on or before the day', () => {
    const history = [
      { day: '2026-01-01', min: 60 },
      { day: '2026-06-01', min: 120 },
    ];
    eq(goalFor(history, '2026-05-31'), 60);
    eq(goalFor(history, '2026-06-01'), 120);
    eq(goalFor(history, '2027-01-01'), 120);
  });
  test('setGoalOn appends without rewriting history', () => {
    const history = [{ day: '2026-01-01', min: 60 }];
    const next = setGoalOn(history, '2026-11-03', 150);
    eq(next, [{ day: '2026-01-01', min: 60 }, { day: '2026-11-03', min: 150 }]);
    eq(history.length, 1); // pure
  });
  test('minutesLeft and dayGoalMet handle zero and overshoot', () => {
    eq(minutesLeft(0, 120), 120);
    eq(minutesLeft(30, 120), 90);
    eq(minutesLeft(150, 120), 0);
    eq(dayGoalMet(0, 120), false);
    eq(dayGoalMet(120, 0), false);
    eq(dayGoalMet(120, 120), true);
    eq(dayGoalMet(121, 120), true);
  });
  test('goalStreak looks back from yesterday when today is short', () => {
    const history = [{ day: '1970-01-01', min: 60 }];
    const mins = { '2026-11-02': 60, '2026-11-03': 60, '2026-11-04': 0 };
    eq(goalStreak('2026-11-04', (d) => mins[d] || 0, history), 2);
  });
  test('targetDays counts only days that reached their own bar', () => {
    const history = [
      { day: '2026-01-01', min: 60 },
      { day: '2026-06-01', min: 120 },
    ];
    const mins = { '2026-05-31': 90, '2026-06-01': 90, '2026-06-02': 120 };
    eq(targetDays(Object.keys(mins), (d) => mins[d], history), 2);
  });

  group('Targets by weekday');
  test('weekdayKey is Monday-first', () => {
    eq(weekdayKey('2026-11-16'), 'mon');
    eq(weekdayKey('2026-11-18'), 'wed');
    eq(weekdayKey('2026-11-22'), 'sun');
    eq(weekdayKey('nope'), 'mon');
  });
  test('normalizeGoalRule drops a rule with no weekday set', () => {
    eq(normalizeGoalRule(null), null);
    eq(normalizeGoalRule({ from: '2026-11-01', days: {} }), null);
    eq(normalizeGoalRule({ from: '2026-11-01', days: { sat: 0 } }), null);
  });
  test('normalizeGoalRule clamps and fills every weekday', () => {
    const rule = normalizeGoalRule({ from: '2026-11-01', days: { sat: 240, sun: -5 } });
    eq(rule.from, '2026-11-01');
    eq(rule.days.sat, 240);
    eq(rule.days.sun, 0);
    eq(Object.keys(rule.days).length, 7);
  });
  test('goalForDay prefers an exact day, then the weekday, then the history', () => {
    const history = [{ day: '2026-01-01', min: 120 }];
    const rule = { from: '2026-11-16', days: { sat: 240, sun: 60 } };
    eq(goalForDay('2026-11-14', rule, history), 120); // before the rule
    eq(goalForDay('2026-11-21', rule, history), 240); // Saturday
    eq(goalForDay('2026-11-22', rule, history), 60); // Sunday
    eq(goalForDay('2026-11-18', rule, history), 120); // Wednesday: no rule
    const pinned = [...history, { day: '2026-11-21', min: 90 }];
    eq(goalForDay('2026-11-21', rule, pinned), 90); // an exact day wins
  });
  test('freezeGoalRule writes the covered days into the history', () => {
    const rule = { from: '2026-11-16', days: { mon: 60, tue: 60, wed: 60 } };
    const frozen = freezeGoalRule([{ day: '2026-01-01', min: 120 }], rule, '2026-11-19');
    eq(frozen.at(-1), { day: '2026-11-18', min: 60 });
    eq(frozen.find((e) => e.day === '2026-11-16'), { day: '2026-11-16', min: 60 });
    eq(frozen.find((e) => e.day === '2026-11-19'), undefined);
  });
  test('changing a weekday only applies from today onward', () => {
    seedGoal(120);
    Store.set((s) => { s.settings.goalHistory = [{ day: '1970-01-01', min: 120 }]; });
    const key = weekdayKey(T);
    Store.setGoalWeek(key, 240);
    eq(Store.goalFor(T), 240);
    eq(Store.goalFor(Y), 120); // the day before the rule is untouched
    Store.setGoalWeek(key, 0);
    eq(Store.goalRule(), null);
    eq(Store.goalFor(T), 120);
  });

  group('Glance facts');
  test('goalWeek maps the coming week onto Sunday..Saturday', () => {
    const now = new Date(2026, 10, 18, 12, 0); // Wednesday
    const week = goalWeek(now, (day) => (day.endsWith('-22') ? 60 : 120));
    eq(week.length, 7);
    eq(week[3], 120); // Wed
    eq(week[0], 60);  // Sun 11-22
    eq(week[1], 120); // Mon
  });
  test('days7 is oldest first and keeps each day its own bar', () => {
    const now = new Date(2026, 10, 18, 12, 0);
    const rows = days7(now, (day) => (day === '2026-11-18' ? 95 : 0), () => 120);
    eq(rows[0].day, '2026-11-12');
    eq(rows[6], { day: '2026-11-18', min: 95, goal: 120 });
  });
  test('blockFacts keeps future occurrences and drops skipped ones', () => {
    const now = new Date(2026, 10, 18, 12, 0);
    const schedules = [{
      id: 'a', name: 'Morning', start: '06:30', end: '08:00', days: [3], enabled: true, remind: 5,
    }];
    const blocks = blockFacts(schedules, now);
    eq(blocks.length, 1); // today's has already ended
    eq(new Date(blocks[0].start).getDate(), 25);
    eq(blockFacts(schedules, now, { isSkipped: () => true }), []);
  });
  test('block facts carry the kind', () => {
    const s = normalizeSchedule({ id: 'a', name: 'Math', start: '09:00', end: '10:00', days: [1], kind: 'study' });
    const facts = blockFacts([s], new Date(2026, 11, 14, 8, 0));
    eq(facts[0].kind, 'study');
    const odd = blockFacts([{ ...s, kind: 'nonsense' }], new Date(2026, 11, 14, 8, 0));
    eq(odd[0].kind, 'other');
  });
  test('glanceFacts stores facts, not answers', () => {
    const now = new Date(2026, 10, 18, 12, 0);
    const facts = glanceFacts({
      now,
      schedules: [{
        id: 'a', name: 'Morning', start: '06:30', end: '08:00', days: [3], enabled: true, remind: 5,
      }],
      minutesOn: (day) => (day === '2026-11-18' ? 95 : 30),
      goalForDay: () => 120,
      streak: 3,
      profile: { exam: 'JEE', examDate: '2026-12-18' },
    });
    eq(facts.day, '2026-11-18');
    eq(facts.minutes, 95);
    eq(facts.goal, 120);
    eq(facts.days7.length, 7);
    eq(facts.blocks.length, 1);
    eq(facts.examDate, '2026-12-18');
    eq(facts.examDays, 30);           // legacy field
    eq(facts.next, 'Morning · 06:30'); // legacy field
    eq(facts.session, false);
    eq(facts.tasks, []);
    eq(facts.screenMinutes, 0);
  });
  test('glanceFacts carries screen time, tasks and focus facts', () => {
    const now = new Date(2026, 10, 18, 12, 0);
    const startedAt = now.getTime() - 5 * 60000;
    const facts = glanceFacts({
      now,
      goalForDay: () => 120,
      screenMinutes: 2000,
      tasks: [{ title: '  Read chapter 3  ', done: false }, { title: 'Submit form', doneAt: 7 }, { title: '   ' }],
      focus: {
        phase: 'running', cfg: { mode: 'timer', rounds: 4 }, plannedEnd: now.getTime() + 10 * 60000,
        startedAt, roundIdx: 2, breakKind: null, pausedAt: 0, savedMs: 0,
      },
    });
    eq(facts.screenDay, '2026-11-18');
    eq(facts.screenMinutes, 1440);
    eq(facts.tasks, [{ title: 'Read chapter 3', done: false }, { title: 'Submit form', done: true }]);
    eq(facts.session, true);
    eq(facts.sessionPhase, 'running');
    eq(facts.sessionMode, 'timer');
    eq(facts.until, now.getTime() + 10 * 60000);
    eq(facts.sessionElapsedMs, 5 * 60000);
    eq(facts.sessionRound, 2);
    eq(facts.sessionRounds, 4);
  });
  test('focusFacts keeps a paused or stopwatch session live and drops an expired timer', () => {
    const now = new Date(2026, 10, 18, 12, 0);
    const at = now.getTime();
    const running = focusFacts({
      phase: 'running', cfg: { mode: 'timer', rounds: 2 }, plannedEnd: at + 60000, startedAt: at - 60000,
    }, now);
    eq(running.live, true);
    eq(running.until, at + 60000);
    const expired = focusFacts({
      phase: 'running', cfg: { mode: 'timer', rounds: 2 }, plannedEnd: at - 1, startedAt: at - 60000,
    }, now);
    eq(expired.live, false);
    eq(expired.phase, '');
    const paused = focusFacts({
      phase: 'paused', cfg: { mode: 'timer' }, plannedEnd: at - 1000, pausedAt: at - 30000, startedAt: at - 90000,
    }, now);
    eq(paused.live, true);
    eq(paused.phase, 'paused');
    eq(paused.elapsedMs, 60000);
    const stop = focusFacts({
      phase: 'running', cfg: { mode: 'stop' }, plannedEnd: Infinity, startedAt: at - 20000, watchStart: at - 60000, savedMs: 40000,
    }, now);
    eq(stop.live, true);
    eq(stop.until, 0);
    eq(stop.elapsedMs, 60000);
    const breakFact = focusFacts({
      phase: 'break', cfg: { mode: 'timer', rounds: 3 }, plannedEnd: at + 240000, breakKind: 5, startedAt: at - 600000,
      roundIdx: 1,
    }, now);
    eq(breakFact.live, true);
    eq(breakFact.elapsedMs, 60000); // one minute into a five-minute break
    eq(focusFacts({ phase: 'armed' }, now).live, false);
    eq(focusFacts(null, now).live, false);
  });
  test('cleanTasks trims, drops blanks and caps the list', () => {
    const tasks = Array.from({ length: 20 }, (_, i) => ({ title: `Task ${i}`, done: i % 2 === 0 }));
    const cleaned = cleanTasks(tasks);
    eq(cleaned.length, 12);
    eq(cleaned[0], { title: 'Task 0', done: true });
    eq(cleanTasks([{ title: '   ' }, null, {}]), []);
    eq(cleanTasks('nope'), []);
  });

  group('Appearance');
  test('resolveAppearance falls back to Study, Lime and the dark canvas', () => {
    eq(resolveAppearance({}, true), { look: 'study', accent: 'lime', dim: false, canvas: 'dark', color: '#08090b' });
    eq(resolveAppearance({ look: 'nope', accent: 'nope' }, true).look, 'study');
    eq(resolveAppearance({ look: 'nope', accent: 'nope' }, true).accent, 'lime');
  });
  test('resolveAppearance keeps valid look and accent and resolves canvas', () => {
    const warm = resolveAppearance({ look: 'warm', accent: 'brass', theme: 'dark' }, true);
    eq(warm.look, 'warm');
    eq(warm.accent, 'brass');
    eq(warm.dim, false);
    eq(warm.color, '#121311');
    const dim = resolveAppearance({ look: 'momentum', accent: 'rose', theme: 'dim' }, true);
    eq(dim.dim, true);
    eq(dim.canvas, 'dim');
    eq(dim.color, '#121311');
    const systemLight = resolveAppearance({ look: 'study', accent: 'cyan', theme: 'system' }, false);
    eq(systemLight.dim, true);
    const systemDark = resolveAppearance({ look: 'study', accent: 'cyan', theme: 'system' }, true);
    eq(systemDark.dim, false);
    eq(resolveAppearance({ look: 'nocturne', accent: 'violet' }, true).color, '#08090b');
    eq(resolveAppearance({ look: 'momentum', accent: 'amber' }, true).color, '#060907');
  });

  group('Update check');
  test('parseVersion only accepts a plain release', () => {
    eq(parseVersion('1.22.0'), [1, 22, 0]);
    eq(parseVersion(' 1.2.3 '), [1, 2, 3]);
    eq(parseVersion('1.22'), null);
    eq(parseVersion('v1.22.0'), null);
    eq(parseVersion(''), null);
  });
  test('compareVersions orders releases numerically', () => {
    eq(compareVersions('1.22.0', '1.9.1'), 1);
    eq(compareVersions('1.9.1', '1.22.0'), -1);
    eq(compareVersions('1.22.0', '1.22.0'), 0);
    eq(compareVersions('2.0.0', '1.99.9'), 1);
    eq(compareVersions('', '1.0.0'), null);
  });
  test('isNewer only when the remote build is strictly ahead', () => {
    eq(isNewer('1.23.0', '1.22.0'), true);
    eq(isNewer('1.22.0', '1.22.0'), false);
    eq(isNewer('1.21.0', '1.22.0'), false);
    eq(isNewer('1.23', '1.22.0'), false); // not a release string
  });
  test('normalizeManifest rejects a payload without a version', () => {
    eq(normalizeManifest(null), null);
    eq(normalizeManifest({ version: 'latest' }), null);
    eq(normalizeManifest({ version: '1.23.0', notes: 'nope' }).notes, []);
  });
  test('release notes arrive as plain text', () => {
    const manifest = normalizeManifest({
      version: '1.23.0',
      title: 'Per-day **targets**',
      notes: ['- **A** `rule`', '   ', 'B'],
      apkBytes: 2643932,
    });
    eq(manifest.title, 'Per-day targets');
    eq(manifest.notes, ['A rule', 'B']);
    eq(fileSize(manifest.apkBytes), '2.52 MB');
  });
  test('a manifest checksum is lowercase hex or nothing', () => {
    const digest = 'a'.repeat(64);
    eq(normalizeSha256(digest.toUpperCase()), digest);
    eq(normalizeSha256(` ${digest} `), digest);
    eq(normalizeSha256(''), '');
    eq(normalizeSha256('not-a-digest'), '');
    eq(normalizeSha256('a'.repeat(63)), '');
    eq(normalizeManifest({ version: '1.23.0', apkSha256: digest }).apkSha256, digest);
    eq(normalizeManifest({ version: '1.23.0' }).apkSha256, '');
  });

  group('Live feed');
  test('normalizeFeed rejects a payload that is not a feed', () => {
    eq(normalizeFeed(null), null);
    eq(normalizeFeed([]), null);
    eq(normalizeFeed({}), null);
    eq(normalizeFeed({ version: 1, items: 'nope' }), null);
    eq(normalizeFeed({ version: 1, items: [] }), { version: 1, items: [] });
  });
  test('normalizeFeed drops malformed items and keeps good ones', () => {
    const feed = normalizeFeed({
      version: 1,
      items: [
        { id: 'q1', type: 'question', title: '**Hello**  world', body: 'line `x`\nnext' },
        { id: 'Bad ID', type: 'notice', title: 'no' },
        { id: 'p1', type: 'promo', title: 'unknown type' },
        { id: 'n1', type: 'notice', title: '   ' },
        { id: 'q1', type: 'question', title: 'duplicate id' },
        { id: 'n2', type: 'notice', title: 'Ship day', cta: { label: 'Tell us', action: 'open:feedback' } },
        { id: 'n3', type: 'notice', title: 'Bad link', cta: { label: 'Go', action: 'javascript:alert(1)' } },
        { id: 'n4', type: 'notice', title: 'Web', cta: { label: 'Read', action: 'https://example.com/notes' } },
      ],
    });
    eq(feed.items.map((item) => item.id), ['q1', 'n2', 'n3', 'n4']);
    eq(feed.items[0].title, 'Hello world');
    eq(feed.items[0].body, 'line x next');
    eq(feed.items[0].options, []);
    eq(feed.items[0].cta, null);
    eq(feed.items[1].cta, { label: 'Tell us', action: 'open:feedback' });
    eq(feed.items[2].cta, null);
    eq(feed.items[3].cta, { label: 'Read', action: 'https://example.com/notes' });
  });
  test('a poll needs at least two distinct options', () => {
    const poll = (options) => normalizeFeedItem({ id: 'p1', type: 'poll', title: 'Next?', options });
    eq(poll(['Widgets']), null);
    eq(poll(['Widgets', ' widgets ', '', 'Widgets']), null);
    eq(poll(['Widgets', 'Themes', 'Themes', 'A', 'B', 'C', 'D']).options,
      ['Widgets', 'Themes', 'A', 'B', 'C', 'D']);
    eq(normalizeFeedItem({ id: 'p1', type: 'poll', title: 'Next?', options: ['A', 'B'] }).cta, null);
  });
  test('CTAs only point at known routes or https pages', () => {
    eq(cleanAction('open:feedback'), 'open:feedback');
    eq(cleanAction('open:settings'), 'open:settings');
    eq(cleanAction('open:nowhere'), '');
    eq(cleanAction('http://example.com'), '');
    eq(cleanAction('javascript:alert(1)'), '');
    eq(cleanAction('https://example.com/a'), 'https://example.com/a');
    eq(parseAction('open:feedback'), {
      kind: 'route', route: 'feedback', href: FEED_ROUTES.feedback,
    });
    eq(parseAction('https://example.com/a'), { kind: 'url', href: 'https://example.com/a' });
    eq(parseAction('open:nowhere'), null);
    eq(normalizeFeedItem({
      id: 'n1', type: 'notice', title: 'x', cta: { label: 'x', action: 'open:nowhere' },
    }).cta, null);
  });
  test('feedFor respects version bounds', () => {
    const feed = normalizeFeed({
      items: [
        { id: 'all', type: 'notice', title: 'All' },
        { id: 'new', type: 'notice', title: 'New', minVersion: '4.1.0' },
        { id: 'old', type: 'notice', title: 'Old', maxVersion: '4.0.0' },
        { id: 'window', type: 'notice', title: 'Window', minVersion: '4.0.0', maxVersion: '4.1.0' },
        { id: 'bad', type: 'notice', title: 'Bad', minVersion: 'latest' },
        { id: 'gone', type: 'notice', title: 'Gone', maxVersion: '3.9.0' },
      ],
    });
    const ids = (running) => feedFor(feed, { running, now: 0 }).map((item) => item.id);
    eq(ids('4.0.0'), ['all', 'old', 'window', 'bad']);
    eq(ids('4.1.0'), ['all', 'new', 'window', 'bad']);
    eq(ids('4.0.1'), ['all', 'window', 'bad']);
    eq(ids(''), ['all', 'bad']);
  });
  test('feedFor respects the time window', () => {
    const feed = normalizeFeed({
      items: [
        { id: 'open', type: 'notice', title: 'Open' },
        { id: 'timed', type: 'notice', title: 'Timed', startsAt: '2027-01-01T00:00:00Z', endsAt: '2027-01-10T00:00:00Z' },
        { id: 'broken', type: 'notice', title: 'Broken', startsAt: 'soon', endsAt: 42 },
      ],
    });
    const at = (iso) => feedFor(feed, { running: '4.1.0', now: Date.parse(iso) }).map((item) => item.id);
    eq(at('2026-12-31T23:59:59Z'), ['open', 'broken']);
    eq(at('2027-01-01T00:00:00Z'), ['open', 'timed', 'broken']);
    eq(at('2027-01-09T23:59:59Z'), ['open', 'timed', 'broken']);
    eq(at('2027-01-10T00:00:00Z'), ['open', 'broken']);
  });
  test('answers and shared names are cleaned and bounded', () => {
    eq(cleanAnswer('  hi\r\nthere  \n\n\n\nmore  '), 'hi\nthere\n\nmore');
    eq(cleanAnswer('abcdef', 4), 'abcd');
    eq(cleanAnswer('   ', 10), '');
    eq(cleanAnswer(null), '');
    eq(cleanName('  Rudra   Thorat \n'), 'Rudra Thorat');
    eq(cleanName('abcdefgh', 5), 'abcde');
    eq(cleanName(42), '42');
    eq(cleanName('   '), '');
  });
  test('vote tallies count valid picks only', () => {
    eq(tallyVotes(3, [0, 2, 2, 9, -1, '1', 1.5]), [1, 0, 2]);
    eq(tallyVotes(2, null), [0, 0]);
    eq(tallyVotes(0, [0]), []);
    eq(tallyVotes(9, []), [0, 0, 0, 0, 0, 0]);
    eq(votePercent(1, 3), 33);
    eq(votePercent(3, 3), 100);
    eq(votePercent(0, 0), 0);
  });

  group('Feedback requests');
  test('buildRequest keeps the account and cleans the shared name', () => {
    const req = buildRequest({
      uid: 'u1', name: '  Rudra   Thorat ', email: ' a@b.co ', text: '  Add widgets!\r\n please ',
      version: '4.0.0', platform: 'android', source: 'feed', itemId: 'what-next-2027',
    });
    eq(req, {
      uid: 'u1', name: 'Rudra Thorat', email: 'a@b.co', text: 'Add widgets!\nplease',
      version: '4.0.0', platform: 'android', source: 'feed', itemId: 'what-next-2027',
    });
  });
  test('unticking share my name sends it anonymously but keeps the uid', () => {
    const req = buildRequest({ uid: 'u1', name: 'Rudra', shareName: false, text: 'Hello' });
    eq(req.name, '');
    eq(req.uid, 'u1');
    eq(req.source, 'app');
    eq(req.itemId, '');
    eq(req.version, '');
  });
  test('buildRequest refuses what cannot be sent', () => {
    eq(buildRequest({ text: 'no uid' }), null);
    eq(buildRequest({ uid: 'u1', text: '   ' }), null);
    eq(buildRequest({ uid: 'u1', text: ' x ' }), null);
    eq(buildRequest({ uid: 'u1', text: 'ok', source: 'evil' }).source, 'app');
  });
  test('buildRequest bounds every field', () => {
    const req = buildRequest({
      uid: 'u'.repeat(300), name: 'n'.repeat(80), email: 'e'.repeat(300),
      text: 't'.repeat(900), version: 'v'.repeat(40), platform: 'p'.repeat(40),
      itemId: 'i'.repeat(80), shareName: true,
    });
    eq(req.uid.length, 128);
    eq(req.name.length, 40);
    eq(req.email.length, MAX_EMAIL);
    eq(req.text.length, 600);
    eq(req.version.length, MAX_VERSION);
    eq(req.platform.length, MAX_PLATFORM);
    eq(req.itemId.length, MAX_ITEM_ID);
    eq(buildRequest({ uid: 'u1', text: 'ok' }).name, '');
  });
  test('requestPlatform names the shell that sent it', () => {
    eq(requestPlatform({ native: true, ua: 'Mozilla/5.0 Android' }), 'android');
    eq(requestPlatform({ native: false, ua: 'Mozilla/5.0 (Linux; Android 14)' }), 'android');
    eq(requestPlatform({ native: false, ua: 'Mozilla/5.0 LockinDesktop/4.0.0' }), 'desktop');
    eq(requestPlatform({ native: false, ua: 'Mozilla/5.0 (Windows NT 10.0)' }), 'web');
    eq(requestPlatform(), 'web');
  });
  test('sortRequests is newest first and tolerates every createdAt shape', () => {
    const list = [
      { id: 'old', createdAt: { seconds: 1, nanoseconds: 0 } },
      { id: 'new', createdAt: { toMillis: () => 5000 } },
      { id: 'mid', createdAt: 2000 },
      { id: 'none' },
    ];
    eq(sortRequests(list).map((r) => r.id), ['new', 'mid', 'old', 'none']);
    eq(list.map((r) => r.id), ['old', 'new', 'mid', 'none']);
    eq(requestTime({ createdAt: { seconds: 3 } }), 3000);
    eq(requestTime(null), 0);
    eq(sortRequests(null), []);
  });

  group('Session rules');
  test('under 20 seconds is a free stop', () => {
    eq(freeExit(0, 20), true);
    eq(freeExit(19.9, 20), true);
    eq(freeExit(20, 20), false);
  });
  test('a block session uses the rest of its occurrence', () => {
    const start = new Date(2026, 10, 3, 6, 30).getTime();
    const end = start + 90 * 60000;
    eq(blockSessionMin(start, start, end), 90);
    eq(blockSessionMin(start + 30 * 60000, start, end), 60);
  });
  test('blockSessionMin clamps to a finishable range', () => {
    const start = new Date(2026, 10, 3, 6, 30).getTime();
    eq(blockSessionMin(start + 2 * 3600000, start, start + 90 * 60000), 5);
    eq(blockSessionMin(start - 5 * 3600000, start, start + 90 * 60000), 90);
    eq(blockSessionMin(start, start, start + 10 * 3600000), 180);
  });
  test('completedRoundMinutes counts only rounds already finished', () => {
    eq(completedRoundMinutes(25, 1), 0); // the first round is the one running
    eq(completedRoundMinutes(25, 3), 50);
    eq(completedRoundMinutes(0, 4), 0);
    eq(completedRoundMinutes(25, 0), 0);
    eq(completedRoundMinutes(-25, 2), 0);
  });
  test('a stopwatch end banks its seconds even in strict mode', () => {
    const out = sessionEnd({ mode: 'stop', seconds: 3240, forfeit: true });
    eq(out.writeRecord, true);
    eq(out.discarded, false);
    eq(out.forfeited, false);
    eq(out.minutes, 54);
    eq(out.secs, 3240);
  });
  test('a stopwatch end inside the accident window writes nothing', () => {
    const out = sessionEnd({ mode: 'stop', seconds: 9, discard: true });
    eq(out.writeRecord, false);
    eq(out.discarded, true);
    eq(out.minutes, 0);
  });
  test('strict forfeits only the round in progress', () => {
    const out = sessionEnd({ mode: 'timer', forfeit: true, minPerRound: 25, roundIdx: 2 });
    eq(out.forfeited, true);
    eq(out.discarded, false);
    eq(out.writeRecord, false);
    eq(out.minutes, 25); // round 1 already banked
  });
  test('a paused timed session holds its remaining time', () => {
    const start = 1_000_000;
    const end = start + 25 * 60000;
    const pausedAt = start + 10 * 60000;
    /* The clock is frozen at the pause instant, not the wall clock. */
    eq(remainingSec(end, pausedAt, pausedAt + 9 * 60000), 900);
    eq(remainingSec(end, 0, start + 5 * 60000), 1200);
  });
  test('resuming shifts the window by the pause, never the count', () => {
    const start = 1_000_000;
    const end = start + 25 * 60000;
    const pausedAt = start + 10 * 60000;
    const now = pausedAt + 4 * 60000; // a four-minute pause
    const out = resumeWindow({ startedAt: start, plannedEnd: end, pausedAt, now });
    eq(out.pausedAt, 0);
    eq(out.startedAt, start + 4 * 60000);
    eq(out.plannedEnd, end + 4 * 60000);
    /* Remaining is unchanged: the pause neither earned nor spent time. */
    eq(remainingSec(end, pausedAt, now), remainingSec(out.plannedEnd, 0, now));
  });
  test('resumeWindow tolerates a missing or backwards pause', () => {
    const start = 1_000_000;
    const end = start + 25 * 60000;
    const straight = resumeWindow({ startedAt: start, plannedEnd: end, pausedAt: 0, now: start + 60000 });
    eq(straight.startedAt, start);
    eq(straight.plannedEnd, end);
    eq(straight.pausedAt, 0);
    /* A clock set back mid-pause never shortens the session. */
    const skew = resumeWindow({ startedAt: start, plannedEnd: end, pausedAt: start + 60000, now: start });
    eq(skew.startedAt, start);
    eq(skew.plannedEnd, end);
  });
  test('a round opens a break unless it was the last one', () => {
    eq(afterRound({ rounds: 3, roundIdx: 1, breakMin: 5 }), { done: false, round: 2, breakMin: 5 });
    eq(afterRound({ rounds: 3, roundIdx: 2, breakMin: 5 }), { done: false, round: 3, breakMin: 5 });
    eq(afterRound({ rounds: 3, roundIdx: 3, breakMin: 5 }), { done: true, round: 3, breakMin: 0 });
    eq(afterRound({ rounds: 1, roundIdx: 1, breakMin: 0 }), { done: true, round: 1, breakMin: 0 });
  });
  test('chainMinutes counts breaks between rounds, not after the last', () => {
    eq(chainMinutes({ min: 25, breakMin: 5, rounds: 3 }), 85);
    eq(chainMinutes({ min: 50, breakMin: 10, rounds: 3 }), 170);
    eq(chainMinutes({ min: 25, breakMin: 5, rounds: 1 }), 25);
    eq(chainMinutes({ min: 0, breakMin: 0, rounds: 1 }), 0);
  });
  test('pomoConfig keeps its numbers and migrates the short/long pair', () => {
    eq(pomoConfig({ focus: 50, break: 10, cycles: 4 }), { focus: 50, break: 10, cycles: 4 });
    eq(pomoConfig({ focus: 25, short: 5, long: 15 }), { focus: 25, break: 5, cycles: 3 });
    eq(pomoConfig({ focus: 0, short: 0, cycles: 99 }), { focus: 25, break: 5, cycles: 9 });
    eq(pomoConfig(null), { focus: 25, break: 5, cycles: 3 });
  });
  test('session voices play two notes and the mute plays none', () => {
    const realWindow = globalThis.window;
    const realCtx = globalThis.AudioContext;
    const realWebkit = globalThis.webkitAudioContext;
    const realSound = Store.state.settings.alarmSound;
    let started = 0;
    class FakeOsc {
      constructor() { this.frequency = {}; }
      connect(n) { return n; }
      start() { started += 1; }
      stop() {}
    }
    class FakeGain {
      constructor() {
        this.gain = { setValueAtTime() {}, exponentialRampToValueAtTime() {} };
      }
      connect(n) { return n; }
    }
    class FakeCtx {
      constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
      createOscillator() { return new FakeOsc(); }
      createGain() { return new FakeGain(); }
      resume() { return Promise.resolve(); }
    }
    try {
      globalThis.window = globalThis;
      globalThis.AudioContext = FakeCtx;
      Store.state.settings.alarmSound = true;
      started = 0;
      sessionSound.start();
      eq(started, 2);
      started = 0;
      sessionSound.end();
      eq(started, 3);
      started = 0;
      Store.state.settings.alarmSound = false;
      sessionSound.round();
      eq(started, 0);
    } finally {
      Store.state.settings.alarmSound = realSound;
      if (realWindow === undefined) delete globalThis.window;
      else globalThis.window = realWindow;
      if (realCtx === undefined) delete globalThis.AudioContext;
      else globalThis.AudioContext = realCtx;
      if (realWebkit === undefined) delete globalThis.webkitAudioContext;
      else globalThis.webkitAudioContext = realWebkit;
    }
  });

  group('Session history');
  test('a session that crosses midnight belongs to the day it started', () => {
    const start = new Date(2026, 10, 20, 23, 50).getTime();
    const end = new Date(2026, 10, 21, 0, 10).getTime();
    eq(sessionDay(start), '2026-11-20');
    eq(sessionDay(end), '2026-11-21');
  });
  test('sessions older than 24 months fall out, newer ones stay', () => {
    const now = Date.parse('2026-11-21T12:00:00Z');
    const monthsAgo = (n) => {
      const d = new Date(now);
      d.setMonth(d.getMonth() - n);
      return d.getTime();
    };
    const old = { id: 'old', start: monthsAgo(25) };
    const edge = { id: 'edge', start: monthsAgo(23) };
    const { keep, removed } = pruneSessions([old, edge], now);
    eq(removed.map((s) => s.id), ['old']);
    eq(keep.map((s) => s.id), ['edge']);
  });
  test('a session with no usable start is kept rather than guessed at', () => {
    const { keep, removed } = pruneSessions([{ id: 'x' }, null], Date.now());
    eq(removed, []);
    eq(keep.length, 2);
  });

  group('Latest request wins');
  test('latestOnly accepts only the newest token', () => {
    const gate = latestOnly();
    const first = gate.next();
    const second = gate.next();
    eq(gate.isCurrent(first), false);
    eq(gate.isCurrent(second), true);
  });
  test('a slow older build cannot paint over a newer one', () => {
    const gate = latestOnly();
    const painted = [];
    const finish = (token, name) => {
      if (gate.isCurrent(token)) painted.push(name);
    };
    const slow = gate.next();
    const fast = gate.next();
    finish(fast, 'new'); // the newer toggle resolves first
    finish(slow, 'old'); // the older one resolves late and is dropped
    eq(painted, ['new']);
  });

  group('Daily target notifications');
  test('nudge times parse and format as HH:MM', () => {
    eq(parseNudgeAt('20:00'), 20 * 60);
    eq(parseNudgeAt('7:05'), 20 * 60); // bad input falls back to 20:00
    eq(parseNudgeAt('09:30'), 9 * 60 + 30);
    eq(nudgeAtHM(20 * 60), '20:00');
    eq(nudgeAtHM(9 * 60 + 30), '09:30');
  });
  test('nudge is due only after its time while the target remains', () => {
    eq(nudgeDue({ nowMin: 19 * 60, atMin: 20 * 60, focusMin: 0, goalMin: 120, today: '2026-11-03' }), false);
    eq(nudgeDue({ nowMin: 20 * 60, atMin: 20 * 60, focusMin: 30, goalMin: 120, today: '2026-11-03' }), true);
    eq(nudgeDue({ nowMin: 21 * 60, atMin: 20 * 60, focusMin: 120, goalMin: 120, today: '2026-11-03' }), false);
  });
  test('nudge fires once a day and never without a target', () => {
    eq(nudgeDue({ nowMin: 21 * 60, atMin: 20 * 60, focusMin: 0, goalMin: 120, lastNudgedDay: '2026-11-03', today: '2026-11-03' }), false);
    eq(nudgeDue({ nowMin: 21 * 60, atMin: 20 * 60, focusMin: 0, goalMin: 0, today: '2026-11-03' }), false);
  });
  test('nudge body reports the gap, then the win', () => {
    eq(nudgeBody(0, 120), '2h left of your 2h target. One session is enough to start.');
    eq(nudgeBody(30, 120), '30m banked · 1h 30m left of your 2h target.');
    eq(nudgeBody(120, 120), 'Target met — 2h banked today.');
  });
  test('reminder body carries the target left', () => {
    eq(reminderBody({ focusMin: 30, goalMin: 120, mins: 5 }), 'Starts in 5 min · 1h 30m left to hit today’s target.');
    eq(reminderBody({ focusMin: 120, goalMin: 120, mins: 5 }), 'Starts in 5 min · today’s target is already met.');
    eq(reminderBody({ mins: 0 }), 'Starts now.');
  });

  group('Weekly summary');
  test('weekSummary totals seven days and flags target days', () => {
    const mins = { '2026-10-28': 60, '2026-10-29': 120, '2026-10-30': 30, '2026-10-31': 0, '2026-11-01': 90, '2026-11-02': 120, '2026-11-03': 140 };
    const summary = weekSummary('2026-11-03', {
      minutesOn: (d) => mins[d] || 0,
      goalOn: () => 120,
      streak: 3,
      topTask: 'Read one chapter',
    });
    eq(summary.days.length, 7);
    eq(summary.total, 560);
    eq(summary.targetDays, 3);
    eq(summary.best.day, '2026-11-03');
    eq(summary.best.mins, 140);
    eq(summary.average, 80);
    eq(summary.streak, 3);
    eq(summary.topTask, 'Read one chapter');
  });
  test('weekSummary uses each day’s own target', () => {
    const summary = weekSummary('2026-11-03', {
      minutesOn: (d) => (d === '2026-11-02' ? 90 : 0),
      goalOn: (d) => (d === '2026-11-02' ? 60 : 120),
    });
    eq(summary.targetDays, 1);
    eq(summary.days.find((row) => row.day === '2026-11-02').met, true);
  });

  group('Screen time');
  test('records daily totals and today’s top apps', () => {
    Store.set((s) => { s.screenTime = []; });
    const day = todayKey();
    const wrote = Store.recordScreenTime(
      [{ day, ms: 90 * 60000 }, { day: addDays(day, -1), ms: 30 * 60000 }],
      [
        { package: 'com.google.android.youtube', label: 'YouTube', ms: 60 * 60000 },
        { package: 'com.android.chrome', label: 'Chrome', ms: 15 * 60000 },
      ],
    );
    eq(wrote, true);
    eq(Store.screenDay(day).mins, 90);
    eq(Store.screenDay(addDays(day, -1)).mins, 30);
    eq(Store.screenDay(day).apps.map((a) => a.label), ['YouTube', 'Chrome']);
  });
  test('an unchanged snapshot writes nothing', () => {
    const before = Store.state.screenTime;
    const day = todayKey();
    const wrote = Store.recordScreenTime(
      [{ day, ms: 90 * 60000 }],
      [
        { package: 'com.google.android.youtube', label: 'YouTube', ms: 60 * 60000 },
        { package: 'com.android.chrome', label: 'Chrome', ms: 15 * 60000 },
      ],
    );
    eq(wrote, false);
    eq(Store.state.screenTime, before); // identity: no Store.set, no sync trigger
  });
  test('Lockin never counts its own screen time', () => {
    Store.set((s) => { s.screenTime = []; });
    const day = todayKey();
    Store.recordScreenTime(
      [{ day, ms: 20 * 60000 }],
      [
        { package: 'com.lockin.app', label: 'Lockin', ms: 20 * 60000 },
        { package: 'com.android.chrome', label: 'Chrome', ms: 15 * 60000 },
      ],
    );
    eq(Store.screenDay(day).apps.map((a) => a.package), ['com.android.chrome']);
  });
  test('a per-day app breakdown is stored with its day', () => {
    Store.set((s) => { s.screenTime = []; });
    const day = todayKey();
    const past = addDays(day, -2);
    Store.recordScreenTime([
      {
        day: past,
        ms: 60 * 60000,
        apps: [
          { package: 'com.android.chrome', label: 'Chrome', ms: 45 * 60000 },
          { package: 'com.google.android.youtube', label: 'YouTube', ms: 10 * 60000 },
        ],
      },
      {
        day,
        ms: 30 * 60000,
        apps: [{ package: 'com.google.android.youtube', label: 'YouTube', ms: 20 * 60000 }],
      },
    ], [{ package: 'com.android.chrome', label: 'Chrome', ms: 30 * 60000 }]);

    eq(Store.screenDay(past).apps.map((a) => a.label), ['Chrome', 'YouTube']);
    eq(Store.screenDay(past).apps.map((a) => a.mins), [45, 10]);
    /* Today's own breakdown wins over the older single-day fallback. */
    eq(Store.screenDay(day).apps.map((a) => a.label), ['YouTube']);
  });
  test('per-day apps are sorted, trimmed and never include Lockin', () => {
    Store.set((s) => { s.screenTime = []; });
    const day = addDays(todayKey(), -1);
    Store.recordScreenTime([{
      day,
      ms: 120 * 60000,
      apps: [
        { package: 'com.lockin.app', label: 'Lockin', ms: 30 * 60000 },
        ...Array.from({ length: 8 }, (_, i) => ({
          package: `app.${i}`, label: `App ${i}`, ms: (i + 1) * 60000,
        })),
      ],
    }], []);

    const apps = Store.screenDay(day).apps;
    eq(apps.length, 6);
    eq(apps.map((a) => a.label), ['App 7', 'App 6', 'App 5', 'App 4', 'App 3', 'App 2']);
  });
  test('screen-time rows older than 31 days are dropped', () => {
    Store.set((s) => { s.screenTime = []; });
    const day = todayKey();
    const old = addDays(day, -40);
    const edge = addDays(day, -31);
    Store.recordScreenTime([
      { day: old, ms: 5 * 60000 },
      { day: edge, ms: 6 * 60000 },
    ], []);
    eq(Store.screenDay(old), null);
    eq(Store.screenDay(edge).mins, 6);
  });

  group('Schedule math');
  const TUE = new Date(2026, 10, 3, 5, 0); // Tue 3 Nov 2026, 05:00 local
  const DEEP = { id: 's1', name: 'Deep work', start: '06:30', end: '08:00', days: [2], enabled: true, alarm: true, remind: 5 };
  test('clock parsing and formatting', () => {
    eq(parseHM('06:30'), 390);
    eq(parseHM('6:30'), null);
    eq(parseHM('24:00'), null);
    eq(toHM(390), '06:30');
    eq(toHM(1439), '23:59');
  });
  test('span handles overnight and rejects zero-length', () => {
    eq(spanMin(DEEP), 90);
    eq(spanMin({ start: '23:00', end: '01:30' }), 150);
    eq(spanMin({ start: '09:00', end: '09:00' }), 0);
  });
  test('a schedule only occurs on its days and when enabled', () => {
    eq(occursOn(DEEP, TUE), true);
    eq(occursOn(DEEP, new Date(2026, 10, 4)), false);
    eq(occursOn({ ...DEEP, enabled: false }, TUE), false);
  });
  test('occurrenceOn builds local start and end dates', () => {
    const occ = occurrenceOn(DEEP, TUE);
    eq([occ.start.getHours(), occ.start.getMinutes()], [6, 30]);
    eq([occ.end.getHours(), occ.end.getMinutes()], [8, 0]);
    eq(occ.end - occ.start, 90 * 60000);
  });
  test('nextOccurrence finds the upcoming block, then the ongoing one', () => {
    const before = nextOccurrence([DEEP], TUE);
    eq([before.start.getHours(), before.start.getMinutes(), before.ongoing], [6, 30, false]);
    const during = nextOccurrence([DEEP], new Date(2026, 10, 3, 7, 0));
    eq(during.ongoing, true);
    eq(during.schedule.id, 's1');
    const after = nextOccurrence([DEEP], new Date(2026, 10, 3, 9, 0));
    eq(after.start > new Date(2026, 10, 3, 9, 0), true);
    eq(after.start.getDay(), 2); // next Tuesday
  });
  test('nextOccurrence can hide a skipped occurrence', () => {
    const skipped = nextOccurrence([DEEP], TUE, (occ) => occ.start.getDate() === 3);
    eq(skipped.ongoing, false);
    eq(skipped.start.getDate(), 10); // next Tuesday, not today's skipped one
  });
  test('eventsBetween emits the reminder and the start', () => {
    const evs = eventsBetween([DEEP], new Date(2026, 10, 3, 6, 24), new Date(2026, 10, 3, 6, 31));
    eq(evs.map((e) => e.kind), ['remind', 'start']);
    eq([evs[0].at.getHours(), evs[0].at.getMinutes()], [6, 25]);
    eq([evs[1].at.getHours(), evs[1].at.getMinutes()], [6, 30]);
  });
  test('a start owns its whole occurrence once the alarm rings', () => {
    const evs = eventsBetween([DEEP], new Date(2026, 10, 3, 6, 24), new Date(2026, 10, 3, 6, 31));
    const fired = new Set();
    const first = pickDueEvents(evs, (ev) => fired.has(ev.kind));
    eq(first.start.kind, 'start');
    /* Mark every event of that occurrence, exactly as the engine does. */
    for (const ev of sameOccurrence(evs, first.start)) fired.add(ev.kind);
    const again = pickDueEvents(evs, (ev) => fired.has(ev.kind));
    eq(again.start, null);
    eq(again.remind, null);
  });
  test('pickDueEvents keeps the newest unfired reminder and start', () => {
    const evs = eventsBetween([DEEP, { ...DEEP, id: 's2', start: '06:45', end: '08:00' }],
      new Date(2026, 10, 3, 6, 20), new Date(2026, 10, 3, 6, 50));
    const due = pickDueEvents(evs, () => false);
    eq(due.start.occ.schedule.id, 's2'); // 06:45 beats 06:30
    eq(due.remind.occ.schedule.id, 's2'); // 06:40 beats 06:25
    const onlyFirst = pickDueEvents(evs, (ev) => ev.occ.schedule.id === 's2');
    eq(onlyFirst.start.occ.schedule.id, 's1');
    eq(onlyFirst.remind.occ.schedule.id, 's1');
  });
  test('a reminder of zero emits only the start', () => {
    const evs = eventsBetween([{ ...DEEP, remind: 0 }], new Date(2026, 10, 3, 6, 0), new Date(2026, 10, 3, 6, 31));
    eq(evs.map((e) => e.kind), ['start']);
  });
  test('occurrencesBetween keeps an overnight block after midnight', () => {
    const night = { id: 'n1', name: 'Night', start: '23:00', end: '01:30', days: [1], enabled: true };
    const from = new Date(2026, 10, 3, 0, 30); // Tuesday 00:30 — Monday's block still runs
    const to = new Date(2026, 10, 3, 2, 0);
    const occs = occurrencesBetween([night], from, to);
    eq(occs.length, 1);
    eq([occs[0].end.getHours(), occs[0].end.getMinutes()], [1, 30]);
  });
  test('occurrencesBetween excludes blocks already over and blocks beyond the horizon', () => {
    eq(occurrencesBetween([DEEP], new Date(2026, 10, 3, 9, 0), new Date(2026, 10, 3, 12, 0)).length, 0);
    const week = occurrencesBetween([DEEP], new Date(2026, 10, 3, 5, 0), new Date(2026, 10, 10, 5, 0));
    eq(week.length, 1);
    eq(week[0].start.getDay(), 2);
  });
  test('day labels read like a person wrote them', () => {
    eq(daysLabel([0, 1, 2, 3, 4, 5, 6]), 'Every day');
    eq(daysLabel([1, 2, 3, 4, 5]), 'Weekdays');
    eq(daysLabel([0, 6]), 'Weekends');
    eq(daysLabel([1, 3, 5]), 'Mon · Wed · Fri');
    eq(daysLabel([1, 2, 3, 4, 5, 6]), 'Mon–Sat');
    eq(daysLabel([0, 1, 3, 4]), 'Sun–Mon · Wed–Thu');
    eq(daysLabel([2]), 'Tue');
  });
  test('normalizeSchedule cleans untrusted input', () => {
    eq(normalizeSchedule({ start: '9:00', end: '10:00', days: [1] }), null);
    eq(normalizeSchedule({ start: '09:00', end: '09:00', days: [1] }), null);
    eq(normalizeSchedule({ start: '09:00', end: '10:00', days: [] }), null);
    const clean = normalizeSchedule({ start: '09:00', end: '10:00', days: [5, 1, 1], remind: 99 });
    eq(clean.days, [1, 5]);
    eq(clean.remind, 60);
    eq(clean.name, 'Untitled block');
    eq(normalizeSchedule({ start: '09:00', end: '10:00', days: [1] }).remind, 5);
  });

  group('Overnight blocks');
  const NIGHT = { id: 's2', name: 'Night', start: '23:00', end: '01:30', days: [1], enabled: true, alarm: true, remind: 0 };
  test('an overnight occurrence ends on the next calendar day', () => {
    const occ = occurrenceOn(NIGHT, new Date(2026, 10, 2)); // Mon 2 Nov 2026
    eq(occ.end.getDate(), 3); // ends Tuesday
    eq(occ.end - occ.start, 150 * 60000);
  });
  test('an overnight start emits its alarm inside the evening window', () => {
    const evs = eventsBetween([NIGHT], new Date(2026, 10, 2, 22, 50), new Date(2026, 10, 2, 23, 5));
    eq(evs.map((e) => e.kind), ['start']);
    eq([evs[0].at.getHours(), evs[0].at.getMinutes()], [23, 0]);
  });
  test('crossing midnight after an overnight start emits nothing twice', () => {
    const evs = eventsBetween([NIGHT], new Date(2026, 10, 2, 23, 55), new Date(2026, 10, 3, 0, 15));
    eq(evs.length, 0);
  });
  test('an overnight block is still ongoing just after midnight', () => {
    const during = nextOccurrence([NIGHT], new Date(2026, 10, 3, 0, 10)); // Tue 00:10
    eq(during.ongoing, true);
    eq(during.schedule.id, 's2');
  });
  test('normalizeSchedule keeps an overnight end as written', () => {
    eq(normalizeSchedule({ start: '23:00', end: '01:30', days: [1] }).end, '01:30');
  });

  group('Plan day flow');
  test('the plan week starts on Monday', () => {
    const monday = startOfWeek(new Date(2026, 10, 5, 14, 30)); // Thu 5 Nov
    eq([monday.getDay(), monday.getDate(), monday.getHours()], [1, 2, 0]);
    const week = weekDates(monday);
    eq(week.length, 7);
    eq([week[0].getDate(), week[6].getDate(), week[6].getDay()], [2, 8, 0]);
  });
  test('a one-date block lives on its date only', () => {
    const once = normalizeSchedule({ name: 'Chemistry', start: '09:00', end: '10:30', date: '2026-11-05' });
    eq(once.date, '2026-11-05');
    eq(once.days, [4]); // Thursday, derived from the date
    eq(occursOn(once, new Date(2026, 10, 5)), true);
    eq(occursOn(once, new Date(2026, 10, 12)), false);
    /* A malformed date falls back to the weekly days instead of losing the block. */
    const fallback = normalizeSchedule({ start: '09:00', end: '10:00', days: [2], date: '2026-02-31' });
    eq([fallback.date, fallback.days], [null, [2]]);
  });
  test('normalizeSchedule keeps the plan fields and refuses a bad lock', () => {
    const full = normalizeSchedule({
      name: 'Maths', start: '09:00', end: '10:00', days: [4],
      kind: 'sleep', lock: 'phone', endAlert: false, replaces: 's1',
    });
    eq([full.kind, full.lock, full.endAlert, full.replaces], ['sleep', 'phone', false, 's1']);
    eq(normalizeSchedule({ start: '09:00', end: '10:00', days: [4], lock: 'everything' }).lock, null);
    /* No lock field at all is a legacy block, not a new one. */
    eq(normalizeSchedule({ start: '09:00', end: '10:00', days: [4] }).lock, null);
  });
  test('a kind is inferred from the name once, then kept', () => {
    eq(inferKind('Sleep'), 'sleep');
    eq(inferKind('Deep work'), 'study');
    eq(inferKind('Lunch'), 'other');
    eq(normalizeSchedule({ name: 'Revision', start: '09:00', end: '10:00', days: [1] }).kind, 'study');
  });
  test('dayBlocks mixes weekly and one-date blocks, and skips', () => {
    const once = normalizeSchedule({ id: 'o1', name: 'Chemistry', start: '09:00', end: '10:00', date: '2026-11-05' });
    eq(dayBlocks([DEEP, once], new Date(2026, 10, 5)).map((o) => o.schedule.id), ['o1']);
    eq(dayBlocks([DEEP, once], new Date(2026, 10, 3)).map((o) => o.schedule.id), ['s1']);
    eq(dayBlocks([DEEP], new Date(2026, 10, 3), (occ) => occ.start.getDate() === 3).length, 0);
  });
  test('copying a day writes one-date blocks and skips where the week already reaches', () => {
    const once = normalizeSchedule({ id: 'o1', name: 'Chemistry', start: '09:00', end: '10:00', date: '2026-11-03' });
    const drafts = copyDayBlocks([DEEP, once], new Date(2026, 10, 3),
      [new Date(2026, 10, 4), new Date(2026, 10, 10)]);
    eq(drafts.length, 3); // Wed: both; next Tue: only the one-date block
    eq(drafts.map((d) => d.date), ['2026-11-04', '2026-11-04', '2026-11-10']);
    eq(drafts.map((d) => d.days), [[3], [3], [2]]);
    eq(drafts.map((d) => d.replaces), [null, null, null]);
    eq(drafts.map((d) => d.id), [undefined, undefined, undefined]);
    /* The copied block does not mutate the source. */
    eq(once.date, '2026-11-03');
  });
  test('copying twice to the same empty date is not doubled by the next save', () => {
    const once = normalizeSchedule({ id: 'o1', name: 'Chemistry', start: '09:00', end: '10:00', date: '2026-11-03' });
    const dest = new Date(2026, 10, 4);
    eq(copyDayBlocks([DEEP, once], new Date(2026, 10, 3), [dest]).length, 2);
    /* A copy already on the destination has the same name, times and kind. */
    const already = { ...copyDayBlocks([DEEP, once], new Date(2026, 10, 3), [dest])[1], id: 'c1' };
    eq(copyDayBlocks([DEEP, once, already], new Date(2026, 10, 3), [dest]).length, 1); // only DEEP
  });
  test('repeating a day rewrites the weekday template and clears its day blocks', () => {
    const once = normalizeSchedule({ id: 'o1', name: 'Chemistry', start: '09:00', end: '10:00', date: '2026-11-03' });
    const monTue = { ...DEEP, id: 's2', name: 'Reading', days: [1, 2], alarm: true, remind: 5 };
    const plan = repeatDayBlocks([DEEP, once, monTue], new Date(2026, 10, 3));
    eq(plan.weekday, 2);
    eq(plan.deletes, ['s1']); // Deep work had only Tuesday
    eq(plan.updates, [{ id: 's2', days: [1] }]);
    eq(plan.dayBlockIds, ['o1']);
    eq(plan.creates.map((c) => [c.name, c.days, c.date, c.replaces]),
      [['Deep work', [2], null, null], ['Reading', [2], null, null], ['Chemistry', [2], null, null]]);
  });
  test('planned minutes count an overlap once', () => {
    const a = { ...DEEP, id: 'a', start: '09:00', end: '11:00', kind: 'study' };
    const b = { ...DEEP, id: 'b', start: '10:00', end: '12:00', kind: 'study' };
    const day = new Date(2026, 10, 3);
    const occs = [occurrenceOn(a, day), occurrenceOn(b, day)];
    eq(plannedMinutes(occs), 180); // 09:00–12:00, not 240
    eq(kindMinutes(occs, 'study'), 180);
    eq(kindMinutes(occs, 'sleep'), 0);
  });
  test('tomorrowUnplanned only counts a real, unskipped block', () => {
    eq(tomorrowUnplanned([DEEP], new Date(2026, 10, 2)), false); // Monday -> Tuesday planned
    eq(tomorrowUnplanned([DEEP], new Date(2026, 10, 3)), true); // Tuesday -> Wednesday open
    eq(tomorrowUnplanned([{ ...DEEP, enabled: false }], new Date(2026, 10, 2)), true);
    eq(tomorrowUnplanned([DEEP], new Date(2026, 10, 2), (occ) => occ.start.getDate() === 3), true);
    const onceTue = normalizeSchedule({ start: '09:00', end: '10:00', date: '2026-11-03' });
    eq(tomorrowUnplanned([onceTue], new Date(2026, 10, 2)), false);
  });
  test('eventsBetween emits a quiet end after the start', () => {
    const evs = eventsBetween([DEEP], new Date(2026, 10, 3, 6, 24), new Date(2026, 10, 3, 8, 1));
    eq(evs.map((e) => e.kind), ['remind', 'start', 'end']);
    eq([evs[2].at.getHours(), evs[2].at.getMinutes()], [8, 0]);
    eq(eventsBetween([{ ...DEEP, endAlert: false }],
      new Date(2026, 10, 3, 7, 59), new Date(2026, 10, 3, 8, 1)).length, 0);
  });
  test('a skipped occurrence rings nothing at all', () => {
    const evs = eventsBetween([DEEP], new Date(2026, 10, 3, 6, 24), new Date(2026, 10, 3, 8, 1),
      (occ) => occ.start.getDate() === 3);
    eq(evs.length, 0);
  });
  test('a start owns its reminder but not its end', () => {
    const all = eventsBetween([DEEP], new Date(2026, 10, 3, 6, 24), new Date(2026, 10, 3, 8, 1));
    const startEv = all.find((e) => e.kind === 'start');
    eq(sameOccurrence(all, startEv).map((e) => e.kind), ['remind', 'start']);
    const due = pickDueEvents(all, () => false);
    eq([due.start.kind, due.end.kind, due.remind.kind], ['start', 'end', 'remind']);
  });

  group('Plan paint grid');
  const WEEK_BLOCK = {
    key: 'w1', origin: 'weekly', scheduleId: 'w1', name: 'Deep work', kind: 'study',
    start: 360, end: 480, alarm: true, endAlert: true, remind: 5, lock: 'off', replaces: null,
  };
  const STUDY_BRUSH = { name: 'Study', kind: 'study', alarm: true, endAlert: true, remind: 5, lock: 'off' };

  test('painting a range cuts through weekly pieces from the base', () => {
    eq([SLOTS, COL_SLOTS], [96, 48]);
    /* 06:30–07:30 over 06:00–08:00 leaves the two ends and one new block. */
    const next = paintDraft([WEEK_BLOCK], STUDY_BRUSH, 26, 29);
    eq(next.map((d) => [d.start, d.end, d.origin]), [
      [360, 390, 'weekly'],
      [390, 450, 'new'],
      [450, 480, 'weekly'],
    ]);
    eq(next[1].name, 'Study');
    /* A range always paints from the base, so dragging back and forth is stable. */
    eq(paintDraft([WEEK_BLOCK], STUDY_BRUSH, 26, 29), next);
  });
  test('a touched weekly block becomes dated stand-ins, never a template edit', () => {
    const next = paintDraft([WEEK_BLOCK], STUDY_BRUSH, 26, 29);
    const plan = planDayCommit('2026-11-03', next, [WEEK_BLOCK]);
    eq(plan.updates, []);
    eq(plan.deletes, []);
    eq(plan.skips, ['w1']);
    eq(plan.creates.map((c) => [c.start, c.end, c.replaces, c.date]), [
      ['06:00', '06:30', 'w1', '2026-11-03'],
      ['07:30', '08:00', 'w1', '2026-11-03'],
      ['06:30', '07:30', null, '2026-11-03'],
    ]);
    /* An untouched weekly block is not copied or skipped. */
    eq(planDayCommit('2026-11-03', [WEEK_BLOCK], [WEEK_BLOCK]),
      { updates: [], creates: [], deletes: [], skips: [] });
    /* Covering it completely only skips it for this day. */
    eq(planDayCommit('2026-11-03', [], [WEEK_BLOCK]).skips, ['w1']);
  });
  test('a dated block is edited and deleted in place', () => {
    const dated = { ...WEEK_BLOCK, key: 'd1', origin: 'dated', scheduleId: 'd1', replaces: 'w1' };
    const moved = planDayCommit('2026-11-03', [{ ...dated, start: 390, end: 480 }], [dated]);
    eq(moved.updates, [{ id: 'd1', start: '06:30', end: '08:00' }]);
    const gone = planDayCommit('2026-11-03', [], [dated]);
    eq(gone.deletes, ['d1']);
    /* Deleting the stand-in does not reveal the weekly occurrence it replaced. */
    eq(gone.skips, ['w1']);
  });
  test('moving and resizing snap to slots and cut what they land on', () => {
    const other = { ...WEEK_BLOCK, key: 'w2', scheduleId: 'w2', name: 'Maths', start: 540, end: 600 };
    const moved = moveDraft([WEEK_BLOCK, other], 'w1', 570);
    eq(moved.map((d) => [d.key, d.start, d.end]), [['w2', 540, 570], ['w1', 570, 690]]);
    eq(resizeDraft([WEEK_BLOCK], 'w1', 'end', 540)[0].end, 540);
    /* A block keeps at least one slot. */
    eq(resizeDraft([WEEK_BLOCK], 'w1', 'start', 480)[0].start, 465);
    eq(resizeDraft([WEEK_BLOCK], 'w1', 'start', -30)[0].start, 0);
  });
  test('a crossing block is read-only in the grid, split into two days', () => {
    const night = { start: '23:00', end: '01:30' };
    eq(crossesMidnight(night), true);
    eq(todayPart(night), { start: 1380, end: 1440 });
    eq(carryPart(night), { start: 0, end: 90 });
    eq(blockSpan(night).end, DAY_MIN);
    eq(minToHM(DAY_MIN), '00:00');
  });
  test('an overlap check catches touched times and crossing-midnight edges', () => {
    const existing = normalizeSchedule({
      id: 'a', name: 'Study', start: '09:30', end: '10:30', days: [2], enabled: true,
    });
    const candidate = { start: '09:00', end: '10:00' };
    eq(findScheduleOverlap([existing], candidate, ['2026-11-03']).schedule.id, 'a');
    /* Touching edges are free. */
    eq(findScheduleOverlap([existing], { start: '10:30', end: '11:30' }, ['2026-11-03']), null);
  });
  test('an overlap check sees a block that runs past midnight into the morning', () => {
    const night = normalizeSchedule({
      id: 'n', name: 'Sleep', start: '23:00', end: '01:30', days: [2], enabled: true,
    });
    const overlap = findScheduleOverlap([night], { start: '00:30', end: '01:00' }, ['2026-11-04']);
    eq(overlap?.schedule.id, 'n');
    eq(findScheduleOverlap([night], { start: '01:30', end: '02:00' }, ['2026-11-04']), null);
  });
  test('an overlap check respects ignored ids and skipped occurrences', () => {
    const a = normalizeSchedule({
      id: 'a', name: 'Study', start: '09:00', end: '10:00', days: [2], enabled: true,
    });
    const candidate = { start: '09:30', end: '10:30' };
    eq(findScheduleOverlap([a], candidate, ['2026-11-03'], { ignoreIds: ['a'] }), null);
    eq(findScheduleOverlap([a], candidate, ['2026-11-03'], { isSkipped: () => true }), null);
  });
  test('painting beside the same activity merges without touching the base', () => {
    const base = [{
      key: 'd1', origin: 'dated', scheduleId: 'd1', name: 'Study', kind: 'study',
      start: 360, end: 420, alarm: true, endAlert: true, remind: 5, lock: 'off', replaces: null,
    }];
    const frozen = JSON.stringify(base);
    /* 07:00–08:00 touches the 06:00–07:00 block, so the two must merge. */
    const next = paintDraft(base, STUDY_BRUSH, 28, 31);
    eq(JSON.stringify(base), frozen);
    eq(next.length, 1);
    eq([next[0].start, next[0].end], [360, 480]);
    /* And the commit still sees a change: the base is the before-list. */
    const plan = planDayCommit('2026-11-03', next, base);
    eq(plan.updates, [{ id: 'd1', start: '06:00', end: '08:00' }]);
  });
  test('a whole-day paint becomes a real block, not a zero-length one', () => {
    const plan = planDayCommit('2026-11-03', paintDraft([], STUDY_BRUSH, 0, SLOTS - 1), []);
    eq(plan.creates[0].start, '00:00');
    eq(plan.creates[0].end, '23:59');
    eq(normalizeSchedule(plan.creates[0]).end, '23:59');
  });
  test('"same every day" leaves a weekly block that is switched off alone', () => {
    const on = normalizeSchedule({ id: 'a', name: 'Maths', start: '08:00', end: '09:00', days: [1], alarm: true });
    const off = normalizeSchedule({ id: 'b', name: 'Gym', start: '10:00', end: '11:00', days: [1], enabled: false });
    const plan = repeatDayEveryDay([on, off], new Date(2026, 11, 14));
    eq(plan.deletes.includes('a'), true);
    eq(plan.deletes.includes('b'), false);
  });

  group('Plan settings');
  test('an explicit plan-alert switch survives the migration', () => {
    /* A boolean in the document is the user's answer, not a default. */
    eq(migrate({ v: 1, settings: { betaAlarms: false, scheduleAlarms: true } }).settings.scheduleAlarms, true);
    eq(migrate({ v: 1, settings: { betaAlarms: true, scheduleAlarms: false } }).settings.scheduleAlarms, false);
    /* Only a document with no switch at all inherits the beta flag. */
    eq(migrate({ v: 1, settings: { betaAlarms: true } }).settings.scheduleAlarms, true);
    eq(migrate({ v: 1, settings: { betaAlarms: false } }).settings.scheduleAlarms, false);
    /* Once migrated, a later change to the beta flag cannot move it again. */
    eq(migrate({ v: 1, settings: { scheduleAlarms: false, planAlertsMigrated: true, betaAlarms: true } })
      .settings.scheduleAlarms, false);
  });
  test('a fresh install gets quiet but complete plan settings', () => {
    const st = migrate({ v: 1, settings: {} });
    eq([st.settings.planOn, st.settings.endAlerts, st.settings.planNudge], [true, true, true]);
    eq(st.settings.alarmTone, 'bell');
    eq(st.settings.planNudgeAt, 1290);
    eq(st.settings.minimums, { on: false, sleep: 480, study: 360 });
    eq([st.settings.planSetupDone, st.settings.scheduleAlarms], [false, false]);
  });
  test('a bad floor is clamped instead of trusted', () => {
    const st = migrate({ v: 1, settings: { minimums: { on: 'yes', sleep: 5000, study: -2 } } });
    eq(st.settings.minimums, { on: false, sleep: 600, study: 60 });
    eq(migrate({ v: 1, settings: { minimums: { on: true, sleep: 450, study: 400 } } }).settings.minimums,
      { on: true, sleep: 450, study: 390 });
  });
  test('a bad plan setting falls back to its safe value', () => {
    const st = migrate({ v: 1, settings: { alarmTone: 'vuvuzela', planNudgeAt: 9999, planOn: 'no' } });
    eq([st.settings.alarmTone, st.settings.planNudgeAt, st.settings.planOn], ['bell', 1439, true]);
  });

  group('Activity palette');
  test('palette dedupes by lowercased name and kind, not alert settings', () => {
    const schedules = [
      { ...DEEP, id: 'a', name: 'Classes', kind: 'study', alarm: true, remind: 5 },
      { ...DEEP, id: 'b', name: 'classes', kind: 'study', alarm: false, remind: 0 },
    ];
    const list = paletteBrushes({ schedules, remind: 10 });
    eq(list.filter((b) => b.name.toLowerCase() === 'classes').length, 1);
    eq(list[0].alarm, true); // first seen wins
    eq(activityKey({ name: 'Classes', kind: 'study' }), 'classes|study');
  });
  test('starters ship Study, Classes, Sleep, Rest, Misc in order', () => {
    eq(paletteBrushes({}).map((b) => b.name), ['Study', 'Classes', 'Sleep', 'Rest', 'Misc']);
    eq(paletteBrushes({})[2], {
      id: 'sleep|sleep', name: 'Sleep', kind: 'sleep',
      alarm: true, endAlert: true, remind: 0, lock: 'off',
    });
  });
  test('legacy seeds without act_ are ignored and act_ entries sit before starters', () => {
    const activities = [
      { id: 'sleep', name: 'Sleep', kind: 'sleep' },
      { id: 'meal', name: 'Meals', kind: 'meal' },
      { id: 'act_1', name: 'Gym', kind: 'other' },
    ];
    const names = paletteBrushes({ activities }).map((b) => b.name);
    eq(isPaletteActivity({ id: 'act_1' }), true);
    eq(isPaletteActivity({ id: 'sleep' }), false);
    eq(names.includes('Meals'), false);
    eq(names.slice(0, 2), ['Gym', 'Study']);
  });
  test('activity names are trimmed and checked case-insensitively', () => {
    const dupStarter = validateActivityName('  study ', []);
    eq([dupStarter.ok, dupStarter.error], [false, 'You already have that activity.']);
    const dupSaved = validateActivityName('GYM', [{ id: 'act_1', name: 'Gym', kind: 'other' }]);
    eq(dupSaved.ok, false);
    eq(validateActivityName('  Gym   time ', []).name, 'Gym time');
    eq(validateActivityName('x'.repeat(25), []).ok, false);
    eq(validateActivityName('   ', []).ok, false);
  });
  test('addActivity trims, defaults the kind and persists', () => {
    Store.set((s) => { s.activities = []; });
    const id = Store.addActivity({ name: '  Gym  ', kind: 'nonsense' });
    eq(id.startsWith('act_'), true);
    eq(Store.activity(id), { id, name: 'Gym', kind: 'other' });
    eq(Store.addActivity({ name: 'Gym' }), null);
    eq(Store.addActivity({ name: 'Study' }), null); // starter name
  });
  test('removeActivity refuses legacy ids and keeps schedules', () => {
    Store.set((s) => {
      s.activities = [{ id: 'sleep', name: 'Sleep', kind: 'sleep' }];
      s.schedules = [{ ...DEEP, id: 's1' }];
    });
    eq(Store.removeActivity('sleep'), false);
    const id = Store.addActivity({ name: 'Lab', kind: 'study' });
    eq(Store.removeActivity(id), true);
    eq(Store.schedule('s1').id, 's1');
    eq(Store.activity(id), null);
  });

  group('Every day');
  test('scope fields map day, week and every', () => {
    eq(scopedScheduleFields('day', { subject: '2026-12-16', weekday: 3, days: [1, 2] }),
      { date: '2026-12-16', days: [3] });
    eq(scopedScheduleFields('week', { subject: '2026-12-16', weekday: 3, days: [5, 1, 1] }),
      { date: null, days: [1, 5] });
    eq(scopedScheduleFields('every', { subject: '2026-12-16', weekday: 3, days: [3] }),
      { date: null, days: [0, 1, 2, 3, 4, 5, 6] });
    eq(EVERY_DAY.length, 7);
  });
  test('same every day rebuilds the template and clears old one-day changes', () => {
    const weeklyA = { ...DEEP, id: 'wA', name: 'Classes', days: [1] };
    const weeklyB = { ...DEEP, id: 'wB', name: 'Physics', start: '10:00', end: '11:00', days: [4] };
    const standIn = { ...DEEP, id: 'dA', name: 'Classes', date: '2026-12-16', days: [3], replaces: 'wA' };
    const dateBlock = { ...DEEP, id: 'd2', name: 'Lab', date: '2026-12-14', days: [1] };
    const otherDate = { ...DEEP, id: 'd3', name: 'Essay', date: '2026-12-17', days: [4] };
    const plan = repeatDayEveryDay(
      [weeklyA, weeklyB, standIn, dateBlock, otherDate], new Date(2026, 11, 14));
    eq(plan.deletes.sort(), ['d2', 'dA', 'wA', 'wB']);
    eq(plan.creates.map((c) => [c.name, c.days, c.date, c.replaces]), [
      ['Classes', [0, 1, 2, 3, 4, 5, 6], null, null],
      ['Lab', [0, 1, 2, 3, 4, 5, 6], null, null],
    ]);
    eq(plan.deletes.includes('d3'), false);
  });
  test('same every day is a no-op without source blocks', () => {
    const weekly = { ...DEEP, id: 'wA', days: [1] };
    eq(repeatDayEveryDay([weekly], new Date(2026, 11, 15)),
      { weekday: 2, deletes: [], creates: [], sourceCount: 0 });
  });

  group('Data in / out');
  test('importJSON rejects corrupted JSON and keeps the state', () => {
    const before = Store.state;
    let threw = false;
    try { Store.importJSON('{not json'); } catch (_) { threw = true; }
    eq(threw, true);
    eq(Store.state, before);
  });
  test('importJSON rejects a backup without the right version', () => {
    let threw = false;
    try { Store.importJSON(JSON.stringify({ v: 99, tasks: [] })); } catch (_) { threw = true; }
    eq(threw, true);
  });
  test('importJSON round-trips a real export', () => {
    Store.set((s) => { s.tasks = [{ id: 'tk9', date: T, title: 'Round trip', stages: [], doneAt: null }]; });
    const dump = Store.exportJSON();
    Store.reset();
    eq(Store.state.tasks.length, 0);
    Store.importJSON(dump);
    eq(Store.state.tasks.length, 1);
    eq(Store.state.tasks[0].title, 'Round trip');
  });

  group('Extension daily limits');
  test('limitMinutes defaults to zero and clamps to one day', () => {
    eq(limitMinutes({}, 'youtube.com'), 0);
    eq(limitMinutes({ 'youtube.com': 30 }, 'youtube.com'), 30);
    eq(limitMinutes({ 'youtube.com': 9999 }, 'youtube.com'), MAX_LIMIT_MIN);
    eq(limitMinutes({ 'youtube.com': -5 }, 'youtube.com'), 0);
  });
  test('usedSeconds only counts the local day', () => {
    const usage = {
      '2026-11-03': { 'youtube.com': 9999 },
      '2026-11-04': { 'youtube.com': 120 },
    };
    const now = new Date(2026, 10, 4, 12, 0, 0).getTime();
    eq(usedSeconds(usage, 'youtube.com', now), 120);
    eq(usedSeconds(usage, 'youtube.com', new Date(2026, 10, 5, 0, 1, 0).getTime()), 0);
  });
  test('isSpent is true exactly at the allowance, not before', () => {
    const limits = { 'youtube.com': 10 };
    const now = new Date(2026, 10, 4, 12, 0, 0).getTime();
    const at = (secs) => isSpent(limits, { '2026-11-04': { 'youtube.com': secs } }, 'youtube.com', now);
    eq(at(599), false);
    eq(at(600), true);
    eq(isSpent({}, { '2026-11-04': { 'youtube.com': 99999 } }, 'youtube.com', now), false);
  });
  test('spentSites skips unchecked sites and sites without a limit', () => {
    const now = new Date(2026, 10, 4, 12, 0, 0).getTime();
    const usage = { '2026-11-04': { a: 600, b: 600, c: 600 } };
    const limits = { a: 10, b: 10 };
    const off = { b: true };
    eq([...spentSites(['a', 'b', 'c'], off, limits, usage, now)], ['a']);
  });
  test('msUntilReset lands on the next local midnight', () => {
    const now = new Date(2026, 10, 4, 23, 50, 0);
    const next = new Date(now.getTime() + msUntilReset(now.getTime()));
    eq(
      [next.getFullYear(), next.getMonth(), next.getDate(), next.getHours(), next.getMinutes(), next.getSeconds()],
      [2026, 10, 5, 0, 0, 0],
    );
  });
  test('matchSite maps subdomains to the most specific configured site', () => {
    const sites = ['youtube.com', 'music.youtube.com', 'instagram.com'];
    eq(matchSite('m.youtube.com', sites), 'youtube.com');
    eq(matchSite('music.youtube.com', sites), 'music.youtube.com');
    eq(matchSite('www.instagram.com', sites), 'instagram.com');
    eq(matchSite('youtube.com.evil.test', sites), null);
    eq(matchSite('notyoutube.com', sites), null);
  });
  test('creditedSeconds clips a sleep-sized gap but keeps a normal minute', () => {
    eq(creditedSeconds(60_000), 60);
    eq(creditedSeconds(0), 0);
    eq(creditedSeconds(-5_000), 0);
    eq(creditedSeconds(8 * 60 * 60 * 1000), MAX_COMMIT_SEC);
    eq(creditedSeconds(89_400), 89);
  });

  group('Short-video matcher');
  test('matches the short feed on each supported surface', () => {
    eq(shortSurface('https://www.youtube.com/shorts/abc123')?.id, 'youtube-shorts');
    eq(shortSurface('https://m.youtube.com/shorts')?.id, 'youtube-shorts');
    eq(shortSurface('https://instagram.com/reels/')?.id, 'instagram-reels');
    eq(shortSurface('https://www.instagram.com/reel/CxYz/')?.id, 'instagram-reels');
    eq(shortSurface('https://facebook.com/reel/12345')?.id, 'facebook-reels');
    eq(shortSurface('https://www.facebook.com/reels')?.id, 'facebook-reels');
    eq(shortSurface('https://snapchat.com/spotlight/abc')?.id, 'snapchat-spotlight');
  });
  test('does not match normal pages, channel paths or lookalike hosts', () => {
    eq(shortSurface('https://www.youtube.com/watch?v=abc'), null);
    eq(shortSurface('https://youtube.com/@channel/shorts'), null);
    eq(shortSurface('https://instagram.com/p/abc'), null);
    eq(shortSurface('https://notyoutube.com/shorts/abc'), null);
    eq(shortSurface('https://youtube.com.evil.test/shorts'), null);
    eq(shortSurface('chrome://newtab'), null);
    eq(shortSurface('not a url'), null);
    eq(isShortsUrl(''), false);
  });
  test('path boundaries stop /shortsomething from matching', () => {
    eq(isShortsUrl('https://youtube.com/shortstack'), false);
    eq(isShortsUrl('https://instagram.com/reelsofsteel'), false);
    eq(isShortsUrl('https://youtube.com/shorts?feature=share'), true);
    eq(isShortsUrl('https://YOUTUBE.com/SHORTS/abc'), true);
  });
  test('surfaceForDomain finds the label shown on the blocked page', () => {
    eq(surfaceForDomain('www.youtube.com')?.label, 'YouTube Shorts');
    eq(surfaceForDomain('snapchat.com')?.label, 'Snapchat Spotlight');
    eq(surfaceForDomain('example.com'), null);
  });
  test('shortsFilters dedupes and names the surface', () => {
    const filters = shortsFilters();
    const values = filters.map((f) => f.filter);
    eq(new Set(values).size, values.length);
    eq(values.includes('||youtube.com/shorts'), true);
    eq(values.includes('||snapchat.com/spotlight'), true);
    eq(filters.find((f) => f.filter === '||instagram.com/reel')?.surface, 'instagram-reels');
    eq(SHORTS_SURFACES.length, 4);
  });

  group('App search');
  test('normalizeAppText folds case, accents and punctuation', () => {
    eq(normalizeAppText('  Café  &  Co. '), 'cafe and co');
    eq(normalizeAppText('Prime-Video'), 'prime video');
    eq(normalizeAppText(null), '');
  });
  test('a plain word finds the app under another label', () => {
    const apps = [
      { package: 'com.google.android.dialer', label: 'Phone' },
      { package: 'com.android.chrome', label: 'Chrome' },
    ];
    eq(searchApps(apps, 'phone').map((a) => a.label), ['Phone']);
    eq(searchApps(apps, 'dialer').map((a) => a.label), ['Phone']);
    eq(searchApps(apps, 'call').map((a) => a.label), ['Phone']);
    eq(searchApps(apps, 'browser').map((a) => a.label), ['Chrome']);
  });
  test('the Google Phone label is found from either word', () => {
    const apps = [
      { package: 'com.google.android.dialer', label: 'Google Phone' },
      { package: 'com.google.android.apps.photos', label: 'Photos' },
    ];
    eq(searchApps(apps, 'phone')[0].label, 'Google Phone');
    eq(searchApps(apps, 'google')[0].label, 'Google Phone');
  });
  test('every query word must match, directly or through a synonym', () => {
    const apps = [
      { package: 'com.google.android.dialer', label: 'Google Phone' },
      { package: 'com.google.android.apps.photos', label: 'Google Photos' },
    ];
    eq(searchApps(apps, 'google ph').map((a) => a.label), ['Google Phone', 'Google Photos']);
    eq(searchApps(apps, 'google photo').map((a) => a.label), ['Google Photos']);
    eq(searchApps(apps, 'google calendar').length, 0);
  });
  test('ranking puts the label ahead of a package-only hit', () => {
    const apps = [
      { package: 'com.example.phonebook', label: 'Contacts' },
      { package: 'com.example.notes', label: 'Phone' },
    ];
    eq(searchApps(apps, 'phone').map((a) => a.label), ['Phone', 'Contacts']);
  });
  test('empty query keeps the list and the limit holds', () => {
    const apps = [
      { package: 'a.b', label: 'A' },
      { package: 'a.c', label: 'B' },
      { package: 'a.d', label: 'C' },
    ];
    eq(searchApps(apps, '   ').length, 3);
    eq(searchApps(apps, '', 2).length, 2);
    eq(searchApps(null, 'x').length, 0);
  });

  group('App marks');
  test('a known package or label returns a bundled mark', () => {
    for (const pkg of ['com.google.android.youtube', 'com.instagram.android', 'com.android.chrome']) {
      if (!brandIcon(pkg).startsWith('data:image/svg+xml')) throw new Error(`no mark for ${pkg}`);
    }
    for (const label of ['YouTube', 'Instagram', 'WhatsApp', 'Chrome', 'Spotify']) {
      if (!brandIcon('', label).startsWith('data:image/svg+xml')) throw new Error(`no mark for ${label}`);
    }
  });
  test('labels are folded before lookup', () => {
    eq(brandIcon('', '  PRIME   video '), brandIcon('', 'Prime Video'));
    eq(brandIcon('', 'YouTube®'), brandIcon('', 'YouTube'));
  });
  test('the package wins over a stale label', () => {
    eq(brandIcon('com.google.android.youtube', 'Instagram'), brandIcon('', 'YouTube'));
  });
  test('an unknown app keeps the letter fallback', () => {
    eq(brandIcon('com.example.notes', 'Notes'), '');
    eq(brandIcon('', ''), '');
  });
  test('every bundled mark decodes to an svg', () => {
    for (const key of BRAND_KEYS) {
      const url = brandIcon('', key.replace('primevideo', 'prime video'));
      if (!url.startsWith('data:image/svg+xml;charset=utf-8,')) throw new Error(`bad url for ${key}`);
      const decoded = decodeURIComponent(url.split(',').slice(1).join(','));
      if (!decoded.startsWith('<svg') || !decoded.endsWith('</svg>')) throw new Error(`bad svg for ${key}`);
    }
  });

  group('Sync merge math');
  test('stableStringify is key-order insensitive', () => {
    eq(stableStringify({ a: 1, b: [2, 3] }), stableStringify({ b: [2, 3], a: 1 }));
    eq(stableStringify({ a: 1 }), '{"a":1}');
  });
  test('diffCollection finds add, change and remove', () => {
    const shadow = {
      t1: { id: 't1', title: 'A', updatedAt: 5 },
      t3: { id: 't3', title: 'C', updatedAt: 5 },
    };
    const current = [
      { id: 't1', title: 'A2', updatedAt: 5 },
      { id: 't2', title: 'B' },
    ];
    const d = diffCollection(current, shadow);
    eq(d.removedIds, ['t3']);
    eq(d.upserts.map((e) => e.id), ['t1', 't2']);
  });
  test('diffCollection is a no-op when content matches, ignoring updatedAt', () => {
    const shadow = { t1: { id: 't1', title: 'A', updatedAt: 5 } };
    const d = diffCollection([{ id: 't1', title: 'A', updatedAt: 9 }], shadow);
    eq(d.upserts, []);
    eq(d.removedIds, []);
  });
  test('diffCollection resurrects an entity the shadow holds as a tombstone', () => {
    const shadow = { t1: { id: 't1', deleted: true, updatedAt: 9 } };
    const d = diffCollection([{ id: 't1', title: 'Back' }], shadow);
    eq(d.upserts.map((e) => e.id), ['t1']);
    eq(d.removedIds, []);
  });
  test('diffScalar ignores updatedAt and flags real changes', () => {
    eq(diffScalar({ a: 1, updatedAt: 5 }, { a: 1, updatedAt: 9 }), false);
    eq(diffScalar({ a: 1 }, { a: 2 }), true);
  });
  test('mergeDocs append unions by id and never overwrites', () => {
    const local = [{ id: 's1', mins: 25 }];
    const out = mergeDocs(local, [
      { id: 's1', mins: 99, updatedAt: 9 },
      { id: 's2', mins: 45, updatedAt: 9 },
    ], 'append');
    eq(out.arr, [{ id: 's1', mins: 25 }, { id: 's2', mins: 45, updatedAt: 9 }]);
    eq([out.added, out.updated, out.deleted], [1, 0, 0]);
  });
  test('mergeDocs append: a newer tombstone deletes a session for good', () => {
    const local = [{ id: 's1', mins: 25, updatedAt: 100 }];
    const out = mergeDocs(local, [{ id: 's1', deleted: true, updatedAt: 200 }], 'append');
    eq(out.arr, []);
    eq(out.deleted, 1);
  });
  test('mergeDocs append: an older tombstone cannot delete a newer local copy', () => {
    const local = [{ id: 's1', mins: 25, updatedAt: 300 }];
    const out = mergeDocs(local, [{ id: 's1', deleted: true, updatedAt: 200 }], 'append');
    eq(out.arr, local);
    eq(out.deleted, 0);
  });
  test('mergeDocs append: a tombstone for an unknown session is not inserted', () => {
    const out = mergeDocs([], [{ id: 'gone', deleted: true, updatedAt: 200 }], 'append');
    eq(out.arr, []);
    eq(out.added, 0);
  });
  test('mergeDocs lww: a newer remote wins', () => {
    const out = mergeDocs(
      [{ id: 't1', title: 'old', updatedAt: 100 }],
      [{ id: 't1', title: 'new', updatedAt: 200 }],
      'lww');
    eq(out.arr[0].title, 'new');
    eq(out.updated, 1);
  });
  test('mergeDocs lww: identical content never counts as a change', () => {
    const local = [{ id: 't1', title: 'same', updatedAt: 100 }];
    const out = mergeDocs(
      local,
      [{ id: 't1', title: 'same', updatedAt: 900 }],
      'lww');
    eq(out.arr, local);       // keeps the exact object
    eq(out.updated, 0);       // so the sync engine never re-syncs it
  });
  test('mergeDocs lww: a newer local survives', () => {
    const local = [{ id: 't1', title: 'mine', updatedAt: 300 }];
    const out = mergeDocs(local, [{ id: 't1', title: 'theirs', updatedAt: 200 }], 'lww');
    eq(out.arr, local);
    eq(out.updated, 0);
  });
  test('mergeDocs lww: a tombstone removes an older local copy', () => {
    const out = mergeDocs(
      [{ id: 't1', title: 'doomed', updatedAt: 100 }],
      [{ id: 't1', deleted: true, updatedAt: 200 }],
      'lww');
    eq(out.arr, []);
    eq(out.deleted, 1);
  });
  test('mergeDocs lww: a local edit newer than the tombstone survives', () => {
    const local = [{ id: 't1', title: 'edited after', updatedAt: 300 }];
    const out = mergeDocs(local, [{ id: 't1', deleted: true, updatedAt: 200 }], 'lww');
    eq(out.arr, local);
  });
  test('mergeDocs lww: a local copy without updatedAt loses to any remote', () => {
    const out = mergeDocs(
      [{ id: 't1', title: 'fresh device' }],
      [{ id: 't1', title: 'cloud', updatedAt: 5 }],
      'lww');
    eq(out.arr[0].title, 'cloud');
  });
  test('mergeScalar keeps local when content matches, else newest wins', () => {
    const a = { name: 'Rudra', updatedAt: 5 };
    eq(mergeScalar(a, { name: 'Rudra', updatedAt: 9 }), a); // identical content, no churn
    eq(mergeScalar(a, { name: 'Other', updatedAt: 9 }).name, 'Other');
    eq(mergeScalar({ name: 'New', updatedAt: 50 }, { name: 'Old', updatedAt: 9 }).name, 'New');
    eq(mergeScalar({ name: 'A', updatedAt: 5 }, { name: 'B', updatedAt: 5 }).name, 'B'); // tie → remote
  });
  test('mergeDocs lww: an unpushed local edit survives a newer remote', () => {
    const local = [{ id: 't1', title: 'mine, edited', updatedAt: 100 }];
    const out = mergeDocs(local, [{ id: 't1', title: 'theirs', updatedAt: 900 }], 'lww', {
      protect: new Set(['t1']),
    });
    eq(out.arr, local);
    eq(out.updated, 0);
  });
  test('mergeDocs lww: an unpushed local edit survives a remote tombstone', () => {
    const local = [{ id: 't1', title: 'mine', updatedAt: 100 }];
    const out = mergeDocs(local, [{ id: 't1', deleted: true, updatedAt: 900 }], 'lww', {
      protect: new Set(['t1']),
    });
    eq(out.arr, local);
    eq(out.deleted, 0);
  });
  test('mergeScalar keeps a locally edited slice when asked to protect it', () => {
    const local = { name: 'mine', updatedAt: 100 };
    eq(mergeScalar(local, { name: 'theirs', updatedAt: 900 }, { protect: true }), local);
  });
  test('pendingIds only names entities the shadow already knew', () => {
    const local = [{ id: 't1', title: 'A' }, { id: 't2', title: 'B' }];
    eq([...pendingIds(local, null)], []);                                    // fresh device: adopt the cloud
    eq([...pendingIds(local, { t1: { id: 't1', title: 'A' } })], ['t2']);     // t2 is new here
    eq([...pendingIds(local, { t1: { id: 't1', title: 'old' } })], ['t1', 't2']); // t1 edited since the push
  });
  test('mergePulled protects an unpushed edit, but a fresh device adopts the cloud', () => {
    const local = [{ id: 't1', title: 'mine, edited' }];
    const shadow = { t1: { id: 't1', title: 'mine' } };
    const out = mergePulled(local, [{ id: 't1', title: 'theirs', updatedAt: 900 }], 'lww', shadow);
    eq(out.arr, local);
    eq(out.updated, 0);

    const fresh = mergePulled(local, [{ id: 't1', title: 'theirs', updatedAt: 900 }], 'lww', null);
    eq(fresh.arr[0].title, 'theirs');
    eq(fresh.updated, 1);
  });
  test('mergePulled adopts the cloud once the local copy matches the shadow', () => {
    const local = [{ id: 't1', title: 'mine' }];
    const out = mergePulled(
      local,
      [{ id: 't1', title: 'theirs', updatedAt: 900 }],
      'lww',
      { t1: { id: 't1', title: 'mine' } });
    eq(out.arr[0].title, 'theirs');
    eq(out.updated, 1);
  });
  test('mergePulledScalar protects an unpushed slice, but adopts on a fresh device', () => {
    const local = { name: 'mine' };
    const remote = { name: 'cloud', updatedAt: 900 };
    eq(mergePulledScalar(local, remote, { name: 'theirs' }), local);
    eq(mergePulledScalar(local, remote, { name: 'mine' }).name, 'cloud');
    eq(mergePulledScalar(local, remote, null).name, 'cloud');
  });
  test('stampRestored makes a restored backup the newest edit', () => {
    const state = {
      tasks: [{ id: 't1', title: 'A', updatedAt: 1 }],
      sessions: [{ id: 's1', start: 1 }],
      profile: { name: 'me', updatedAt: 2 },
      activities: [{ id: 'sleep' }],
    };
    const out = stampRestored(state, 5000);
    eq(out.tasks[0].updatedAt, 5000);
    eq(out.sessions[0].updatedAt, 5000);
    eq(out.profile.updatedAt, 5000);
    eq(state.tasks[0].updatedAt, 1);          // the snapshot is not mutated
    eq(out.activities, state.activities);     // non-synced slices are untouched
  });
  test('a stamped restore beats an older cloud copy on a full pull', () => {
    const restored = stampRestored({ settings: { theme: 'dim', updatedAt: 1 } }, 5000);
    eq(mergePulledScalar(restored.settings, { theme: 'dark', updatedAt: 4000 }, null).theme, 'dim');
  });
  group('Settings slices');
  test('every shipped setting belongs to exactly one slice', () => {
    const owned = new Map();
    for (const name of SETTINGS_SLICES) {
      for (const key of SETTINGS_KEYS[name]) {
        eq(owned.has(key), false); // no key may live in two documents
        owned.set(key, name);
      }
    }
    /* Both the defaults and a really-booted store, so goalHistory (created per
       store, not in the defaults) is covered too. */
    const shipped = new Set([...Object.keys(SETTINGS_DEFAULTS), ...Object.keys(Store.state.settings)]);
    for (const key of shipped) {
      if (key === 'updatedAt') continue;
      eq(owned.has(key), true); // a new setting cannot silently stop syncing
    }
  });
  test('sliceOf ships its own keys, never a sibling\'s', () => {
    const settings = {
      theme: 'dim', kiosk: true, pairCode: 'code', ownerUid: 'u1', lastMin: 40, updatedAt: 7,
    };
    eq(sliceOf(settings, 'ui'), { theme: 'dim', updatedAt: 7 });
    eq(sliceOf(settings, 'focus'), { kiosk: true, lastMin: 40, updatedAt: 7 });
    eq(sliceOf(settings, 'pair'), { pairCode: 'code', ownerUid: 'u1', updatedAt: 7 });
  });
  test('applySlice replaces one slice and leaves its siblings alone', () => {
    const settings = {
      theme: 'dark', kiosk: false, pairCode: 'code', ownerUid: 'u1', updatedAt: 1,
    };
    const next = applySlice(settings, 'ui', { theme: 'dim', updatedAt: 9 });
    eq(next.theme, 'dim');
    eq(next.updatedAt, 9);
    eq(next.kiosk, false);
    eq(next.pairCode, 'code');
    eq(next.ownerUid, 'u1');
    eq(settings.theme, 'dark'); // pure
  });
  test('a slice from an older build never deletes a setting it predates', () => {
    /* A focus document uploaded before Study-only existed carries no `study`
       key. Reading that absence as a removal wiped the local value on every
       signed-in device and left the Study screen blank. */
    const study = { youtube: true, floorMin: 6, channels: ['@a'], listVersion: 2 };
    const settings = { theme: 'dim', study, updatedAt: 9 };
    const next = applySlice(settings, 'focus', { kiosk: false, updatedAt: 12 });
    eq(next.kiosk, false);
    eq(next.study, study);
    eq(next.theme, 'dim');
    eq(next.updatedAt, 12);
  });
  test('mergeSettings keeps a local setting an old focus slice does not carry', () => {
    const study = { youtube: true, floorMin: 4, channels: ['@khanacademy'], listVersion: 2 };
    const local = { study, kiosk: false, updatedAt: 10 };
    const out = mergeSettings(local, {
      slices: { focus: [{ kiosk: true, updatedAt: 900 }] },
      shadow: null,
    });
    eq(out.settings.kiosk, true); // the cloud still wins for what it carries
    eq(out.settings.study, study); // and cannot erase what it never knew
    /* The kept value is dirty against the cloud, so the next push teaches it. */
    eq(sliceOf(out.settings, 'focus').study, study);
    eq(local.kiosk, false); // pure
  });
  test('a slice applied back over itself changes nothing', () => {
    const settings = {
      theme: 'dim', kiosk: true, pairCode: 'code', ownerUid: 'u1', updatedAt: 3,
    };
    for (const name of SETTINGS_SLICES) {
      eq(diffScalar(applySlice(settings, name, sliceOf(settings, name)), settings), false);
    }
  });
  test('a restored backup stamps the settings container', () => {
    const out = stampRestored({ settings: { theme: 'dim' } }, 5000);
    eq(out.settings.updatedAt, 5000);
    eq(sliceOf(out.settings, 'ui').updatedAt, 5000);
  });
  test('mergeSettings seeds a fresh device from the legacy document', () => {
    const local = { theme: 'dark', kiosk: false };
    const out = mergeSettings(local, {
      legacy: { theme: 'light', kiosk: true, updatedAt: 900 },
      slices: {},
      shadow: null,
    });
    eq(out.settings.theme, 'light');
    eq(out.settings.kiosk, true);
    eq(out.touched, true);
    eq(local.theme, 'dark'); // pure
  });
  test('a legacy settings document cannot erase a setting it predates', () => {
    const study = { youtube: true, floorMin: 4, channels: ['@a'], listVersion: 2 };
    const out = mergeSettings({ study, theme: 'dark' }, {
      legacy: { theme: 'dim', updatedAt: 900 },
      slices: {},
      shadow: null,
    });
    eq(out.settings.theme, 'dim');
    eq(out.settings.study, study);
  });
  test('once slices exist the legacy document is ignored', () => {
    const local = { theme: 'dim', kiosk: false };
    const out = mergeSettings(local, {
      legacy: { theme: 'light', kiosk: true, updatedAt: 900 },
      slices: { ui: [{ theme: 'dim', updatedAt: 800 }] },
      shadow: null,
    });
    eq(out.settings.theme, 'dim');
    eq(out.settings.kiosk, false); // the stale one-doc copy does not resurface
  });
  test('mergeSettings keeps an unpushed slice but adopts the rest', () => {
    const local = { theme: 'dim', pairCode: 'mine', updatedAt: 5 };
    const shadow = {
      ui: { theme: 'dark', updatedAt: 1 },
      pair: { pairCode: 'mine', updatedAt: 5 },
    };
    const out = mergeSettings(local, {
      slices: {
        ui: [{ theme: 'light', updatedAt: 900 }],
        pair: [{ pairCode: 'theirs', updatedAt: 900 }],
      },
      shadow,
    });
    eq(out.settings.theme, 'dim'); // edited since the push: protected
    eq(out.settings.pairCode, 'theirs'); // untouched here: the cloud wins
  });
  test('each slice compares with its own stamp, not the newest sibling\'s', () => {
    /* focus was pushed at 100, so the container stamp is 100; the local ui copy
       is still the cloud one from 50. A remote ui edit at 75 is newer than the
       ui this device has, even though it is older than the focus push. */
    const local = { theme: 'dark', kiosk: true, updatedAt: 100 };
    const shadow = {
      ui: { theme: 'dark', updatedAt: 50 },
      focus: { kiosk: true, updatedAt: 100 },
    };
    const fresh = mergeSettings(local, {
      slices: { ui: [{ theme: 'dim', updatedAt: 75 }] },
      shadow,
    });
    eq(fresh.settings.theme, 'dim');

    /* The reverse: a remote ui from 25 is older than the ui here (50). */
    const stale = mergeSettings(local, {
      slices: { ui: [{ theme: 'light', updatedAt: 25 }] },
      shadow,
    });
    eq(stale.settings.theme, 'dark');
  });
  test('dirtySlices names only what changed and clears after a push', () => {
    const settings = { theme: 'dim', kiosk: true, pairCode: 'c', updatedAt: 9 };
    eq(dirtySlices(settings, null), ['ui', 'focus', 'pair']);
    const shadow = {
      ui: sliceOf(settings, 'ui'),
      focus: sliceOf(settings, 'focus'),
      pair: sliceOf(settings, 'pair'),
    };
    eq(dirtySlices(settings, shadow), []);
    eq(dirtySlices({ ...settings, theme: 'dark' }, shadow), ['ui']);
  });
  test('nextCursor advances to the largest updatedAt seen', () => {
    eq(nextCursor(10, [{ updatedAt: 3 }, { updatedAt: 42 }]), 42);
    eq(nextCursor(42, []), 42);
    eq(nextCursor(0, [{ id: 'x' }]), 0);
  });
  test('chunks keeps every entry once, in order, at any size', () => {
    eq(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    eq(chunks([1, 2, 3, 4], 2), [[1, 2], [3, 4]]);
    eq(chunks([], 500), []);
    eq(chunks([1], 500), [[1]]);
  });

  group('Store recovery');
  test('a store written by a newer build is refused, not reset', () => {
    eq(storeProblem(JSON.stringify({ v: 2, tasks: [] }), 1), 'newer');
  });
  test('unreadable bytes and a wrong version are refused', () => {
    eq(storeProblem('{ not json', 1), 'unreadable');
    eq(storeProblem('null', 1), 'unreadable');
    eq(storeProblem(JSON.stringify({ v: 0 }), 1), 'unreadable');
  });
  test('a matching version is usable, and an absent key is a first run', () => {
    eq(storeProblem(JSON.stringify({ v: 1 }), 1), '');
    eq(storeProblem(null, 1), '');
  });
  test('a quarantined copy keeps the key and names the moment', () => {
    eq(quarantineKey('lockin.store.v1', 1730000000000), 'lockin.store.v1.broken.1730000000000');
  });

  group('Public summary');
  test('the summary never carries the account id', () => {
    eq('uid' in buildSummary(), false);
  });
  test('the summary publishes the target in force that day', () => {
    const settings = Store.state.settings;
    const before = { min: settings.goalMin, history: settings.goalHistory };
    settings.goalMin = 45;
    settings.goalHistory = [{ day: todayKey(), min: 90 }];
    try {
      eq(buildSummary().goalMin, 90);
    } finally {
      settings.goalMin = before.min;
      settings.goalHistory = before.history;
    }
  });

  group('Account ownership');
  test('a device with no owner lets the first account claim it', () => {
    eq(ownership('', 'alice'), 'claim');
  });
  test('the same account may sync, a different one must be asked', () => {
    eq(ownership('alice', 'alice'), 'match');
    eq(ownership('alice', 'bob'), 'ask');
  });
  test('signed out is not an ownership question', () => {
    eq(ownership('alice', ''), 'signed-out');
  });

  group('Google sign-in errors');
  test('cancellations stay silent', () => {
    eq(isCancel({ code: 'auth/popup-closed-by-user' }), true);
    eq(isCancel({ code: '12501' }), true);
    eq(isCancel(new Error('Activity cancelled.')), true);
    eq(authErrorMessage({ code: 'auth/popup-closed-by-user' }), '');
  });
  test('a disabled provider names the exact Firebase screen', () => {
    const msg = authErrorMessage({ code: 'auth/operation-not-allowed' });
    if (!msg.includes('Authentication')) throw new Error(msg);
  });
  test('an unauthorized domain is actionable', () => {
    const msg = authErrorMessage({ code: 'auth/unauthorized-domain' });
    if (!msg.includes('Authorized domains')) throw new Error(msg);
  });
  test('DEVELOPER_ERROR explains the signing certificate', () => {
    const native = authErrorMessage({ code: '10', message: '10: DEVELOPER_ERROR' }, { native: true });
    if (!native.includes('signing certificate')) throw new Error(native);
  });
  test('network failures are recognised from code or message', () => {
    eq(authErrorMessage({ code: 'auth/network-request-failed' }), authErrorMessage(new Error('Failed to fetch')));
    if (!authErrorMessage(new Error('Failed to fetch')).includes('connection')) throw new Error('no hint');
  });
  test('missing id token gets its own code', () => {
    eq(errorCodeOf({ code: 'lockin/no-id-token' }), 'lockin/no-id-token');
    if (!authErrorMessage({ code: 'lockin/no-id-token' }).includes('ID token')) throw new Error('no hint');
  });

  group('Release versioning');
  test('a tenth patch keeps a distinct version code', () => {
    eq(versionCodeOf('1.28.9'), 12809);
    eq(versionCodeOf('1.28.10'), 12810);
    eq(versionCodeOf('1.29.0'), 12900);
  });
  test('versionCode refuses a component that would overflow', () => {
    let threw = false;
    try { versionCodeOf('1.100.0'); } catch (_) { threw = true; }
    eq(threw, true);
  });

  group('Shared space');
  test('a blank space has one shape on every surface', () => {
    const space = blankSpace(1000);
    eq(space.v, SPACE_VERSION);
    eq(space.updatedAt, 1000);
    eq(space.session, null);
    eq(space.policy.shorts.on, true);
    eq(space.policy.block.until, 0);
    eq(space.settings.ui.updatedAt, 0);
    eq(space.days, {});
    eq(spaceIdFor({ uid: 'u1', pairCode: 'AB12' }), 'u1');
    eq(spaceIdFor({ pairCode: 'AB12' }), 'AB12');
    eq(spaceIdFor({}), '');
  });
  test('legacy settings fan out into ui and focus, never pair', () => {
    const legacy = {
      settings: {
        theme: 'dim',
        goalMin: 90,
        pairCode: 'ABCD',
        pomo: { focus: 25, break: 5, cycles: 3 },
        updatedAt: 500,
      },
      schedules: [{ id: 's1', name: 'Morning', start: '06:00', end: '07:00', days: [1] }],
      tasks: [{ id: 't1', text: 'Read', done: false }],
      sessions: [{
        id: 'x1', kind: 'focus', day: '2026-01-02',
        start: new Date(2026, 0, 2, 6, 0).getTime(),
        end: new Date(2026, 0, 2, 6, 30).getTime(),
      }],
      profile: { name: 'A', email: '', exam: '', examId: '', examDate: '' },
      screenTime: [{
        id: '2026-01-02', day: '2026-01-02', mins: 120,
        apps: [{ package: 'com.google.android.youtube', label: 'YouTube', mins: 45 }],
      }],
    };
    const space = migrateSpace(legacy, 900);
    eq(space.settings.ui.theme, 'dim');
    eq(space.settings.focus.goalMin, 90);
    /* The pairing code is the key to the space, so it never travels in it. */
    eq(space.settings.pair.pairCode, undefined);
    eq(space.settings.ui.updatedAt, 500);
    eq(space.schedule[0].updatedAt, 500);
    eq(space.profile.name, 'A');
    eq(space.profile.updatedAt, 500);
    const day = space.days['2026-01-02'];
    eq(day.focusMin, 30);
    eq(day.sessions, 1);
    eq(day.phoneMin, 120);
    eq(day.phoneApps.YouTube, 45);
  });
  test('an extension state becomes policy and browser days', () => {
    const ext = {
      sites: ['youtube.com', 'instagram.com'],
      off: { 'instagram.com': true },
      limits: { 'youtube.com': 30, 'x.com': 10 },
      shorts: false,
      blockUntil: 10000,
      usage: { '2026-01-02': { 'youtube.com': 3600, 'www.reddit.com': 60 } },
      updatedAt: 700,
    };
    const space = migrateSpace(ext, 900);
    eq(space.policy.sites['youtube.com'].on, true);
    eq(space.policy.sites['youtube.com'].min, 30);
    eq(space.policy.sites['instagram.com'].on, false);
    eq(space.policy.sites['x.com'].min, 10);
    eq(space.policy.shorts.on, false);
    eq(space.policy.block.until, 10000);
    const day = space.days['2026-01-02'];
    eq(day.webMin, 61);
    eq(day.webSites['youtube.com'], 3600);
    eq(day.webSites['reddit.com'], 60);
    eq(policySites(space.policy), ['x.com', 'youtube.com']);
  });
  test('migrating a migrated space changes nothing', () => {
    const once = migrateSpace({
      settings: { theme: 'dim', goalMin: 90, updatedAt: 500 },
      sessions: [{ id: 'x1', kind: 'focus', day: '2026-01-02', start: 1, end: 60001 }],
      schedule: [],
    }, 900);
    eq(migrateSpace(once, 1200), once);
  });
  test('host normalisation closes the trailing-dot bypass', () => {
    eq(normalizeHost('HTTPS://WWW.YouTube.com.:443/shorts?x=1'), 'youtube.com');
    eq(normalizeHost('m.youtube.com'), 'm.youtube.com');
    eq(normalizeHost('  youtube.com  '), 'youtube.com');
    eq(normalizeHost(''), '');
  });

  group('Space merge');
  test('policy merges per site, newest stamp wins', () => {
    const a = blankPolicy();
    a.sites = {
      'youtube.com': { on: true, min: 30, updatedAt: 100 },
      'x.com': { on: true, min: 5, updatedAt: 100 },
    };
    const b = blankPolicy();
    b.sites = {
      'youtube.com': { on: true, min: 60, updatedAt: 200 },
      'reddit.com': { on: true, min: 10, updatedAt: 200 },
    };
    const merged = mergePolicy(a, b);
    eq(merged.sites['youtube.com'].min, 60);
    eq(merged.sites['x.com'].min, 5);
    eq(merged.sites['reddit.com'].min, 10);
    eq(merged.sites['youtube.com'].updatedAt, 200);
  });
  test('a deleted site stays deleted', () => {
    const a = blankPolicy();
    a.sites = { 'x.com': { on: true, min: 5, updatedAt: 100 } };
    const b = blankPolicy();
    b.sites = { 'x.com': { deleted: true, updatedAt: 200 } };
    const merged = mergePolicy(a, b);
    eq(merged.sites['x.com'].deleted, true);
    eq(policySites(merged).includes('x.com'), false);
  });
  test('shorts and the manual block merge by stamp', () => {
    const a = blankPolicy();
    a.shorts = { on: true, updatedAt: 100 };
    a.block = { until: 0, updatedAt: 100 };
    const b = blankPolicy();
    b.shorts = { on: false, updatedAt: 200 };
    b.block = { until: 9999, updatedAt: 200 };
    const merged = mergePolicy(a, b);
    eq(merged.shorts.on, false);
    eq(merged.block.until, 9999);
  });
  test('the owner keeps the session and a later start takes the room', () => {
    const running = { id: 's1', by: 'phone', phase: 'running', startedAt: 100, plannedEnd: 500, updatedAt: 300 };
    const paused = { id: 's1', by: 'phone', phase: 'paused', pausedAt: 400, updatedAt: 400 };
    eq(mergeSession(running, paused).phase, 'paused');
    const browser = { id: 's2', by: 'browser', startedAt: 200, plannedEnd: 600, updatedAt: 100 };
    eq(mergeSession(running, browser).id, 's2');
    eq(mergeSession(running, null).id, 's1');
    const ended = { id: 's1', phase: 'ended', endedAt: 450, updatedAt: 500 };
    eq(mergeSession(running, ended).phase, 'ended');
  });
  test('days only grow, field by field', () => {
    const a = normalizeDay({
      focusMin: 30, sessions: 1, phoneMin: 100, webMin: 10,
      webSites: { 'youtube.com': 600 },
      phoneApps: { YouTube: 50 },
      updatedAt: 100,
    });
    const b = normalizeDay({
      focusMin: 20, sessions: 3, phoneMin: 120, webMin: 5,
      webSites: { 'youtube.com': 300, 'x.com': 60 },
      phoneApps: { YouTube: 80, Instagram: 10 },
      updatedAt: 200,
    });
    const merged = mergeDay(a, b);
    eq(merged.focusMin, 30);
    eq(merged.sessions, 3);
    eq(merged.phoneMin, 120);
    eq(merged.webMin, 10);
    eq(merged.webSites['youtube.com'], 600);
    eq(merged.webSites['x.com'], 60);
    eq(merged.phoneApps.YouTube, 80);
    eq(merged.phoneApps.Instagram, 10);
    eq(merged.updatedAt, 200);
    const days = mergeDays({ '2026-01-02': a }, { '2026-01-03': b });
    eq(Object.keys(days).sort(), ['2026-01-02', '2026-01-03']);
  });
  test('two devices editing different limits both survive', () => {
    const phone = blankSpace(100);
    phone.policy.sites = { 'youtube.com': { on: true, min: 30, updatedAt: 100 } };
    const browser = blankSpace(200);
    browser.policy.sites = { 'reddit.com': { on: true, min: 15, updatedAt: 200 } };
    const merged = mergeSpace(phone, browser);
    eq(merged.policy.sites['youtube.com'].min, 30);
    eq(merged.policy.sites['reddit.com'].min, 15);
    eq(merged.updatedAt, 200);
  });
  test('an equal stamp lands on the same answer in both directions', () => {
    const a = normalizePolicy({
      updatedAt: 100,
      sites: { 'x.com': { on: true, min: 5, updatedAt: 100 } },
      shorts: { on: true, updatedAt: 100 },
    });
    const b = normalizePolicy({
      updatedAt: 100,
      sites: { 'x.com': { on: true, min: 6, updatedAt: 100 } },
      shorts: { on: false, updatedAt: 100 },
    });
    eq(mergePolicy(a, b), mergePolicy(b, a));
    eq(newer({ updatedAt: 5, v: 'a' }, { updatedAt: 5, v: 'b' }),
      newer({ updatedAt: 5, v: 'b' }, { updatedAt: 5, v: 'a' }));
  });
  test('a whole space merges slice by slice', () => {
    const a = blankSpace(100);
    a.days = { '2026-01-02': { focusMin: 30 } };
    a.session = { id: 's1', phase: 'running', startedAt: 100, plannedEnd: 500, updatedAt: 100 };
    const b = blankSpace(200);
    b.days = { '2026-01-02': { webMin: 10 } };
    b.session = { id: 's1', phase: 'paused', pausedAt: 300, updatedAt: 200 };
    const merged = mergeSpace(a, b);
    eq(merged.days['2026-01-02'].focusMin, 30);
    eq(merged.days['2026-01-02'].webMin, 10);
    eq(merged.session.phase, 'paused');
  });

  group('One rule engine');
  test('a running session blocks a listed site until plannedEnd', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: false, updatedAt: 1 };
    const session = { phase: 'running', startedAt: 1000, plannedEnd: 5000, updatedAt: 1000 };
    eq(shouldBlock({ host: 'm.youtube.com', now: 2000, policy, session }),
      { blocked: true, reason: BLOCK.SESSION, until: 5000 });
    eq(shouldBlock({ host: 'm.youtube.com', now: 6000, policy, session }).blocked, false);
  });
  test('a paused session keeps blocking, and a stopwatch blocks until it ends', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: false, updatedAt: 1 };
    const session = { phase: 'running', startedAt: 1000, plannedEnd: 5000, updatedAt: 1000 };
    eq(shouldBlock({ host: 'm.youtube.com', now: 3000, policy, session: { ...session, phase: 'paused' } }),
      { blocked: true, reason: BLOCK.SESSION, until: 5000 });
    const stop = { phase: 'running', startedAt: 1000, plannedEnd: 0, cfg: { mode: 'stop' }, updatedAt: 1000 };
    eq(shouldBlock({ host: 'm.youtube.com', now: 9e9, policy, session: stop }),
      { blocked: true, reason: BLOCK.SESSION, until: 0 });
    eq(shouldBlock({ host: 'm.youtube.com', now: 9e9, policy, session: { ...stop, phase: 'ended' } }).blocked, false);
    eq(shouldBlock({ host: 'm.youtube.com', now: 500, policy, session }).blocked, false);
  });
  test('a schedule occurrence blocks, and overnight too', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: false, updatedAt: 1 };
    const block = { id: 'b', start: '23:00', end: '01:00', days: [1], enabled: true };
    const at = new Date(2026, 0, 5, 23, 30).getTime();
    eq(shouldBlock({ host: 'youtube.com', now: at, policy, schedule: [block] }),
      { blocked: true, reason: BLOCK.SCHEDULE, until: new Date(2026, 0, 6, 1, 0).getTime() });
    const occ = ongoingSchedule([block], at);
    eq(occ.schedule.id, 'b');
  });
  test('a spent allowance holds until midnight', () => {
    const at = new Date(2026, 0, 2, 15, 0).getTime();
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 30, updatedAt: 1 } };
    policy.shorts = { on: false, updatedAt: 1 };
    const usage = { [dateKey(new Date(at))]: { 'youtube.com': 30 * 60 } };
    const verdict = shouldBlock({ host: 'youtube.com', now: at, policy, usage });
    eq(verdict.reason, BLOCK.LIMIT);
    eq(verdict.until, at + msUntilReset(at));
    eq(shouldBlock({
      host: 'youtube.com', now: at, policy,
      usage: { [dateKey(new Date(at))]: { 'youtube.com': 29 * 60 } },
    }).blocked, false);
  });
  test('shorts block off-list feeds, and the toggle releases them', () => {
    const policy = blankPolicy();
    policy.sites = {};
    policy.shorts = { on: true, updatedAt: 1 };
    eq(shouldBlock({ url: 'https://www.youtube.com/shorts/abc', now: 1000, policy }),
      { blocked: true, reason: BLOCK.SHORTS, until: 0 });
    policy.shorts = { on: false, updatedAt: 2 };
    eq(shouldBlock({ url: 'https://www.youtube.com/shorts/abc', now: 1000, policy }).blocked, false);
  });
  test('an unchecked site is not blocked', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: false, min: 30, updatedAt: 1 } };
    policy.shorts = { on: false, updatedAt: 1 };
    const session = { phase: 'running', startedAt: 1000, plannedEnd: 5000, updatedAt: 1000 };
    eq(shouldBlock({ host: 'youtube.com', now: 2000, policy, session }).blocked, false);
  });
  test('a manual block owns the reason and expires', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: false, updatedAt: 1 };
    policy.block = { until: 2000, updatedAt: 1 };
    const session = { phase: 'running', startedAt: 1000, plannedEnd: 5000, updatedAt: 1000 };
    eq(shouldBlock({ host: 'youtube.com', now: 1500, policy, session }).reason, BLOCK.MANUAL);
    eq(shouldBlock({ host: 'youtube.com', now: 2500, policy, session }).reason, BLOCK.SESSION);
  });
  test('unparseable or non-http urls never block', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: true, updatedAt: 1 };
    eq(shouldBlock({ url: 'chrome-extension://abc/blocked.html', now: 1000, policy }).blocked, false);
    eq(shouldBlock({ url: 'not a url', now: 1000, policy }).blocked, false);
    eq(shouldBlock({ url: 'about:blank', now: 1000, policy }).blocked, false);
  });
  test('shorts respect an unchecked site', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: false, min: 0, updatedAt: 1 } };
    policy.shorts = { on: true, updatedAt: 1 };
    eq(shouldBlock({ url: 'https://youtube.com/shorts/abc', now: 1000, policy }).blocked, false);
    eq(shouldBlock({ url: 'https://instagram.com/reel/abc', now: 1000, policy }).reason, BLOCK.SHORTS);
  });
  test('the reason names the cause, not the rule', () => {
    const at = new Date(2026, 0, 2, 18, 42).getTime();
    eq(reasonLabel(BLOCK.SESSION, at), 'session ends 18:42');
    eq(reasonLabel(BLOCK.SESSION, 0), 'focus session');
    eq(reasonLabel(BLOCK.LIMIT, at), 'daily limit reached');
    eq(reasonLabel(BLOCK.SHORTS, 0), 'short videos are blocked');
    eq(reasonLabel(null, 0), '');
  });

  group('Rule compiler');
  test('an idle day compiles nothing, and a manual block compiles one rule per site', () => {
    const policy = blankPolicy();
    policy.sites = {
      'youtube.com': { on: true, min: 0, updatedAt: 1 },
      'x.com': { on: true, min: 0, updatedAt: 1 },
    };
    policy.shorts = { on: false, updatedAt: 1 };
    eq(compileRules({ policy, now: 1000 }).count, 0);
    policy.block = { until: 5000, updatedAt: 2 };
    const out = compileRules({ policy, now: 2000 });
    eq(out.count, 2);
    eq(out.rules.map((r) => r.host), ['x.com', 'youtube.com']);
    eq(out.rules[0].priority, RULE_PRIORITY.block);
    eq(out.byReason.block, 2);
    eq(out.rules[0].path, blockedPath('x.com', 'block'));
    eq(dnrRule(out.rules[0]).action.redirect.extensionPath, out.rules[0].path);
  });
  test('the session reason outranks shorts and the whole-site rule is not duplicated', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: true, updatedAt: 1 };
    const session = { phase: 'running', startedAt: 1000, plannedEnd: 5000, updatedAt: 1000 };
    const out = compileRules({ policy, session, now: 2000 });
    const youtube = out.rules.filter((r) => r.host === 'youtube.com');
    eq(youtube.length, 1);
    eq(youtube[0].reason, BLOCK.SESSION);
    const instagram = out.rules.filter((r) => r.host === 'instagram.com');
    eq(instagram.map((r) => r.reason), ['shorts', 'shorts']);
  });
  test('a five-minute pass removes every rule for that host', () => {
    const policy = blankPolicy();
    policy.sites = { 'youtube.com': { on: true, min: 0, updatedAt: 1 } };
    policy.shorts = { on: true, updatedAt: 1 };
    const session = { phase: 'running', startedAt: 1000, plannedEnd: 9000, updatedAt: 1000 };
    const passes = { 'm.youtube.com': 6000 };
    const out = compileRules({ policy, session, now: 2000, passes });
    eq(out.rules.filter((r) => r.host === 'youtube.com').length, 0);
    eq(out.rules.filter((r) => r.host === 'instagram.com').length, 2);
    eq(compileRules({ policy, session, now: 7000, passes }).rules
      .filter((r) => r.host === 'youtube.com').length, 1);
  });
  test('the rule budget clips instead of failing silently', () => {
    const policy = blankPolicy();
    for (let i = 0; i < 12; i += 1) policy.sites[`site${i}.com`] = { on: true, min: 0, updatedAt: 1 };
    policy.shorts = { on: false, updatedAt: 1 };
    policy.block = { until: 5000, updatedAt: 2 };
    const out = compileRules({ policy, now: 1000, budget: 5 });
    eq(out.count, 5);
    eq(out.total, 12);
    eq(out.clipped, true);
    eq(out.budget, 5);
    eq(RULE_BUDGET, 1000);
  });

  group('Day split');
  test('phone and browser add up to one screen-time number', () => {
    let day = blankDay();
    day = addPhone(day, 200, { YouTube: 60 });
    day = addWeb(day, 0, { 'youtube.com': 3900 }); // 65 minutes
    day = addWatched(day, 25);
    const split = screenSplit(day);
    eq(split.phoneMin, 200);
    eq(split.webMin, 65);
    eq(split.watchedMin, 25);
    eq(split.totalMin, 265);
    eq(day.phoneApps.YouTube, 60);
  });
  test('focus minutes belong to the day the session started', () => {
    const start = new Date(2026, 0, 2, 23, 50).getTime();
    const end = new Date(2026, 0, 3, 0, 20).getTime();
    eq(dayKeyOf(start), '2026-01-02');
    const day = addFocus(blankDay(), (end - start) / 60000, 1);
    eq(day.focusMin, 30);
    eq(day.sessions, 1);
    eq(dayAt({ '2026-01-02': day }, '2026-01-02').focusMin, 30);
    eq(dayAt({}, '2026-01-02').focusMin, 0);
  });
  test('days prune to the retention window', () => {
    const days = { '2024-01-01': blankDay(), '2026-01-02': blankDay() };
    const out = pruneDays(days, new Date(2026, 0, 3).getTime(), 24);
    eq(out.removed, ['2024-01-01']);
    eq(Object.keys(out.days), ['2026-01-02']);
  });

  group('Space wire');
  test('timestamps arrive as milliseconds from every Firestore shape', () => {
    eq(toMillis(1234), 1234);
    eq(toMillis(new Date(5000)), 5000);
    eq(toMillis({ toMillis: () => 6000 }), 6000);
    eq(toMillis({ seconds: 7, nanoseconds: 500000000 }), 7500);
    eq(toMillis({ _seconds: 2, _nanoseconds: 0 }), 2000);
    eq(toMillis('2026-01-02T00:00:00.000Z'), Date.parse('2026-01-02T00:00:00.000Z'));
    eq(toMillis(null), 0);
    eq(toMillis(-5), 0);
  });
  test('fromFirestore converts every stamp key, at any depth', () => {
    const raw = fromFirestore({
      updatedAt: { seconds: 10, nanoseconds: 0 },
      policy: { updatedAt: { seconds: 11 }, sites: { 'youtube.com': { updatedAt: { toMillis: () => 12 } } } },
      days: { '2026-01-02': { updatedAt: { seconds: 13 }, startedAt: { seconds: 14 } } },
      session: { startedAt: { seconds: 15 }, plannedEnd: { seconds: 16 }, phase: 'running' },
    });
    eq(raw.updatedAt, 10000);
    eq(raw.policy.updatedAt, 11000);
    eq(raw.policy.sites['youtube.com'].updatedAt, 12);
    eq(raw.days['2026-01-02'].updatedAt, 13000);
    eq(raw.days['2026-01-02'].startedAt, 14000);
    eq(raw.session.plannedEnd, 16000);
    eq(raw.session.phase, 'running');
  });
  test('a moved stamp is not a change', () => {
    const local = blankSpace(1000);
    eq(diffSpace(local, blankSpace(2000)).any, false);
    local.policy.sites['youtube.com'] = { on: true, min: 30, updatedAt: 1000 };
    const dirty = diffSpace(local, blankSpace(2000));
    eq(dirty.any, true);
    eq(dirty.slices, ['policy']);
    eq(dirty.policySites, ['youtube.com']);
  });
  test('the day diff honours the shared horizon', () => {
    const local = blankSpace(1000);
    local.days = {
      '2020-01-01': { ...blankDay(1000), focusMin: 10 },
      '2026-01-02': { ...blankDay(1000), focusMin: 20 },
    };
    eq(diffSpace(local, null, { sinceKey: '2026-01-01' }).days, ['2026-01-02']);
    eq(diffSpace(local, null).days, ['2020-01-01', '2026-01-02']);
  });
  test('stamping marks the changed slices and leaves the rest alone', () => {
    const local = blankSpace(0);
    local.policy.sites['youtube.com'] = { on: true, min: 45, updatedAt: 0 };
    const stamped = stampSpace(local, 5000, diffSpace(local, blankSpace(0)), null);
    eq(stamped.policy.updatedAt, 5000);
    eq(stamped.policy.sites['youtube.com'].updatedAt, 5000);
    eq(stamped.updatedAt, 5000);
    eq(stamped.settings.ui.updatedAt, 0);
    /* The input is never mutated: the engine keeps its own copy. */
    eq(local.policy.sites['youtube.com'].updatedAt, 0);
    eq(local.updatedAt, 0);
  });
  test('the next stamp floors above everything already seen', () => {
    const space = blankSpace(10);
    space.policy.sites['youtube.com'] = { on: true, min: 5, updatedAt: 4000 };
    space.settings.ui = { theme: 'dim', updatedAt: 2500 };
    eq(maxUpdatedAt(space), 4000);
  });
  test('applying a space never overwrites the address or the pair', () => {
    const remote = blankSpace(900);
    remote.settings.ui = { theme: 'dim', updatedAt: 900 };
    remote.profile = { name: 'Rae', updatedAt: 900 };
    const state = {
      settings: { theme: 'dark', pairCode: 'abcdefgh', extKey: 'abcdefghijklmnopqrstuvwx', updatedAt: 800 },
      profile: { name: 'Old', email: 'me@example.com' },
      schedules: [],
      days: {},
    };
    const patch = statePatch(remote, state);
    eq(patch.settings.theme, 'dim');
    eq(patch.settings.pairCode, 'abcdefgh');
    eq(patch.settings.extKey, 'abcdefghijklmnopqrstuvwx');
    eq(patch.profile.name, 'Rae');
    eq(patch.profile.email, 'me@example.com');
    eq(patch.session, undefined);
  });
  test('the first join lets the account seed the device and keeps phone days', () => {
    const remote = blankSpace(900);
    remote.settings.focus = { goalMin: 120, updatedAt: 900 };
    remote.profile = { name: 'Rae', updatedAt: 900 };
    remote.days = { '2026-01-01': { ...blankDay(900), focusMin: 45 } };
    const state = {
      settings: { theme: 'dark', goalMin: 90, extKey: 'abcdefghijklmnopqrstuvwx', updatedAt: 800 },
      profile: { name: 'Mine', email: 'me@example.com' },
      schedules: [],
      sessions: [],
      screenTime: [],
      days: { '2026-01-02': { ...blankDay(800), focusMin: 30, phoneMin: 12 } },
    };
    const { space, patch } = adoptFirst({ state, remote, now: 1000 });
    /* The account wrote no UI slice, so the device keeps its theme; it wrote
       focus, so the account's target wins. */
    eq(patch.settings.theme, 'dark');
    eq(patch.settings.goalMin, 120);
    eq(patch.settings.extKey, 'abcdefghijklmnopqrstuvwx');
    /* The account's day arrives; the phone's own day survives in the patch. */
    eq(patch.days['2026-01-01'].focusMin, 45);
    eq(patch.days['2026-01-02'].focusMin, 30);
    eq(patch.days['2026-01-02'].phoneMin, 12);
    eq(space.days['2026-01-02'].focusMin, 30);
    eq(space.days['2026-01-02'].phoneMin, 12);
    /* The account's name wins; the address is never copied through the space. */
    eq(patch.profile.name, 'Rae');
    eq(patch.profile.email, 'me@example.com');
  });
  test('policy can be left out of a diff for a surface that does not own it', () => {
    const local = blankSpace(1);
    local.policy.sites['x.com'] = { on: true, min: 5, updatedAt: 1 };
    const dirty = diffSpace(local, blankSpace(1), { policy: false });
    eq(dirty.any, false);
    eq(dirty.policySites, []);
    eq(dirty.shorts, false);
  });
  test('the app never re-stamps a browser policy it does not own', () => {
    const remote = blankSpace(900);
    remote.policy.sites['youtube.com'] = { on: true, min: 30, updatedAt: 900 };
    remote.policy.shorts = { on: false, updatedAt: 900 };
    remote.policy.updatedAt = 900;
    const shadow = blankSpace(800);
    shadow.policy.sites['youtube.com'] = { on: true, min: 10, updatedAt: 800 };
    const state = {
      settings: { theme: 'dark', updatedAt: 700 },
      profile: { name: 'Mine', email: 'me@example.com' },
      schedules: [],
      sessions: [],
      screenTime: [],
      days: {},
    };
    const { space } = adoptSpace({ state, remote, shadow, now: 1000 });
    eq(space.policy.sites['youtube.com'].min, 30);
    eq(space.policy.sites['youtube.com'].updatedAt, 900);
    eq(space.policy.shorts.on, false);
  });
  test('the extension key hashes to the vector Firestore rules compare', async () => {
    const hash = await sha256Hex('abc');
    eq(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  group('Extension format');
  test('a number always carries its unit', () => {
    eq(mins(0), '0m');
    eq(mins(45), '45m');
    eq(mins(64), '1h 04m');
    eq(mins(120), '2h');
    eq(secs(90), '2m');
    eq(secs(59), '1m');
  });
  test('a countdown is a duration, not a clock face', () => {
    eq(countdown(60000), '1:00');
    eq(countdown(3661000), '1:01:01');
    eq(countdown(0), '0:00');
    eq(left(0), 'now');
    eq(left(30000), 'less than a minute');
    eq(left(19 * 60000), '19m');
  });
  test('ago is honest about a missing sync', () => {
    const now = 10 * 3600000;
    eq(ago(now, now), 'just now');
    eq(ago(now - 2 * 60000, now), '2m ago');
    eq(ago(now - 3 * 3600000, now), '3h ago');
    eq(ago(now - 2 * 86400000, now), '2d ago');
    eq(ago(0, now), 'never');
    eq(ago(now, now, true), 'offline');
  });
  test('a long host loses its middle, never its tail', () => {
    eq(truncateHost('m.youtube.com', 22), 'm.youtube.com');
    const long = truncateHost('a.very.long.subdomain.example.com', 22);
    eq(long.length, 22);
    eq(long.endsWith('example.com'), true);
    eq(plural(1, 'site'), '1 site');
    eq(plural(3, 'site'), '3 sites');
  });
  test('today splits into focus, browser and phone with a real total', () => {
    const split = daySplit({ focusMin: 30, webSites: { 'youtube.com': 120 }, phoneMin: 10 });
    eq(split, { focusMin: 30, webMin: 2, phoneMin: 10, totalMin: 42 });
    eq(percent(30, 0), 0);
    eq(percent(30, 60), 50);
    eq(percent(90, 60), 100);
  });

  group('Quiet filters');
  test('every family names its pages, its removals and its keeps', () => {
    eq(QUIET_FAMILIES.length >= 6, true);
    for (const family of QUIET_FAMILIES) {
      eq(Boolean(family.id && family.name && family.host), true);
      eq(family.removes.length > 0, true, `${family.id} removes`);
      eq(family.keeps.length > 0, true, `${family.id} keeps`);
      eq(family.entries.length > 0, true, `${family.id} entries`);
      for (const entry of family.entries) {
        eq(entry.matches.length > 0, true, entry.id);
        eq(entry.matches.every((m) => /^https:\/\/[^/]+\/.*$/.test(m)), true, `${entry.id} matches`);
        eq(entry.selectors.every(safeSelector), true, `${entry.id} selectors`);
        eq(quietCss(entry).includes('display: none !important;'), true, entry.id);
      }
    }
  });
  test('a selector may never hide the document', () => {
    for (const bad of ['html', 'body', ':root', '*', 'main', '#root', 'ytd-app']) {
      eq(safeSelector(bad), false, bad);
    }
    eq(safeSelector('div:contains(feed)'), false);
    eq(safeSelector('ytd-browse[page-subtype="home"] ytd-rich-grid-renderer'), true);
    eq(safeSelector('main[role="main"] article'), true);
  });
  test('quiet files match the entries one to one', () => {
    const files = quietFiles();
    const entries = QUIET_FAMILIES.flatMap((family) => family.entries);
    eq(Object.keys(files).length, entries.length);
    for (const entry of entries) eq(Boolean(files[`cosmetics/${entry.id}.css`]), true, entry.id);
  });
  test('only switched-on families register scripts', () => {
    eq(quietScripts({}).length, 0);
    const scripts = quietScripts({ ...quietDefaults(), youtube: true });
    eq(scripts.length, 3);
    eq(scripts.every((script) => script.id.startsWith('quiet-youtube-')), true);
    eq(scripts.every((script) => script.css[0].startsWith('cosmetics/')), true);
    eq(
      normalizeQuiet({ youtube: 'yes', reddit: true, nope: true }),
      { ...quietDefaults(), reddit: true },
    );
  });

  group('Omnibox');
  test('an alias blocks one host for the default 25 minutes', () => {
    eq(parseOmnibox('yt'), { kind: 'block', host: 'youtube.com', min: 25 });
    eq(parseOmnibox('YT 45'), { kind: 'block', host: 'youtube.com', min: 45 });
  });
  test('a pasted address becomes a host', () => {
    eq(parseOmnibox('https://www.reddit.com/r/all'), { kind: 'block', host: 'reddit.com', min: 25 });
    eq(parseOmnibox('x'), { kind: 'block', host: 'x.com', min: 25 });
    eq(parseOmnibox('twitter'), { kind: 'block', host: 'x.com', min: 25 });
  });
  test('off, focus and the clamps are exact', () => {
    eq(parseOmnibox('off'), { kind: 'end-block' });
    eq(parseOmnibox('focus'), { kind: 'focus', min: 25 });
    eq(parseOmnibox('focus 45'), { kind: 'focus', min: 45 });
    eq(parseOmnibox('yt 999').min, 240);
    eq(parseOmnibox('yt 0').kind, 'error');
    eq(parseOmnibox('nonsense').kind, 'error');
    eq(parseOmnibox('').kind, 'hint');
    eq(omniboxHint({ kind: 'block', host: 'youtube.com', min: 25 }), 'Block youtube.com for 25 minutes');
  });

  group('Study only');

  test('a channel link becomes one stable key', () => {
    eq(channelKey('https://www.youtube.com/@KhanAcademy'), '@khanacademy');
    eq(channelKey('/@KhanAcademy/videos'), '@khanacademy');
    eq(channelKey('https://www.youtube.com/channel/UC4a-Gbdw7vOacUoFdvKjJTA'), 'channel:uc4a-gbdw7vOacUoFdvKjJTA'.toLowerCase());
    eq(channelKey('/c/CrashCourse'), 'c:crashcourse');
    eq(channelKey('/user/Computerphile'), 'user:computerphile');
    eq(channelKey('/watch?v=abc'), '');
    eq(channelKey('/shorts/abc'), '');
    eq(channelKey('/results?search_query=study'), '');
    eq(channelKey(''), '');
  });

  test('the list is deduped, lowercased and capped', () => {
    eq(normalizeChannels(['@A', '@a', 'https://youtube.com/@B', 'nonsense']), ['@a', '@b']);
    eq(normalizeChannels(['@a', '@b'], 1), ['@a']);
    const added = addStudyChannel(['@a'], '@B');
    eq(added, ['@a', '@b']);
    eq(addStudyChannel(added, '@b'), ['@a', '@b']);
    eq(removeStudyChannel(added, '@A'), ['@b']);
  });

  test('the study shape has a floor and a shipped list', () => {
    eq(normalizeStudy(undefined).youtube, false);
    eq(normalizeStudy(undefined).channels.length, STUDY_CHANNELS.length);
    eq(normalizeStudy({ floorMin: 1 }).floorMin, STUDY_FLOOR_MIN);
    eq(normalizeStudy({ floorMin: 99 }).floorMin, 30);
    eq(normalizeStudy({ youtube: true, channels: ['@a'], listVersion: STUDY_LIST_VERSION }).channels, ['@a']);
    eq(isStudyChannel('@a', ['@a']), true);
    eq(isStudyChannel('@a', ['@b']), false);
  });

  test('an old stored list is merged with the shipped list once', () => {
    const old = normalizeStudy({ channels: ['@mine'] });
    eq(old.channels.includes('@mine'), true);
    eq(old.channels.includes('@khanacademy'), true);
    eq(old.channels.length > 1, true);
    eq(old.listVersion, STUDY_LIST_VERSION);
    /* once the version is stored, a removal sticks */
    const now = normalizeStudy({ channels: ['@mine'], listVersion: STUDY_LIST_VERSION });
    eq(now.channels, ['@mine']);
  });

  test('the verdict uses the list and the Education label', () => {
    const channels = ['@khanacademy'];
    eq(studyVerdict({ pathname: '/shorts/abc', channels }), { action: 'block', reason: 'shorts' });
    eq(studyVerdict({ pathname: '/watch', channels }).action, 'allow');
    eq(studyVerdict({ pathname: '/watch', channel: '@other', channels }).action, 'gate');
    eq(studyVerdict({ pathname: '/watch', channel: '@khanacademy', channels }).action, 'allow');
    eq(studyVerdict({
      pathname: '/watch', channel: '@khanacademy', channels, durationSec: 90,
    }), { action: 'gate', reason: 'short' });
    eq(studyVerdict({
      pathname: '/watch', channel: '@khanacademy', channels, durationSec: 600,
    }).action, 'allow');
    /* a channel that is not on the list is allowed when YouTube says Education */
    eq(studyVerdict({
      pathname: '/watch', channel: '@other', channels, category: 'Education', durationSec: 600,
    }), { action: 'allow', reason: 'category' });
    /* the label does not beat the floor */
    eq(studyVerdict({
      pathname: '/watch', channel: '@other', channels, category: 'Education', durationSec: 60,
    }), { action: 'gate', reason: 'short' });
    /* a known channel that is not listed and is not Education gates */
    eq(studyVerdict({
      pathname: '/watch', channel: '@other', channels, category: 'Music', durationSec: 600,
    }), { action: 'gate', reason: 'channel' });
    /* a page with no readable channel and a non-education label gates */
    eq(studyVerdict({
      pathname: '/watch', channels, category: 'Music', durationSec: 600,
    }), { action: 'gate', reason: 'category' });
    eq(studyVerdict({ pathname: '/results', channels }).action, 'filter');
    eq(studyVerdict({ pathname: '/', channels }).action, 'browse');
    eq(studyVerdict({ pathname: '/@other', channel: '@other', channels }).action, 'gate');
    eq(studyVerdict({ pathname: '/@khanacademy', channel: '@khanacademy', channels }).action, 'browse');
  });

  test('the stylesheet hides shelves, never the document', () => {
    const css = studyCss();
    eq(css.includes('html[data-lockin-study="on"] ytd-reel-shelf-renderer'), true);
    eq(css.includes('display: none !important;'), true);
    eq(/html\[data-lockin-study="on"\] (?:html|body|:root|main)\b/.test(css), false);
    eq(studySummary({ youtube: true, channels: ['@a', '@b'], listVersion: STUDY_LIST_VERSION, floorMin: 4 }), '2 channels · 4 min floor');
    eq(studySummary({ youtube: false }), 'off');
  });

  test('study-only forces the YouTube Shorts rules even with no site armed', () => {
    const policy = { ...blankPolicy(), shorts: { on: false } };
    const out = compileRules({ policy, study: { youtube: true }, now: 2000 });
    eq(out.count, 1);
    eq(out.rules[0].reason, 'shorts');
    eq(out.rules[0].host, 'youtube.com');
    eq(out.rules[0].urlFilter, '||youtube.com/shorts');
    eq(compileRules({ policy, now: 2000 }).count, 0);
  });

  group('Opening film setup');
  test('recommended setup fills every setting with sensible defaults', () => {
    const rec = recommendedSetup();
    eq(rec.theme, 'dark');
    eq(rec.look, 'study');
    eq(rec.accent, 'lime');
    eq(rec.wakelock, true);
    eq(rec.notifs, true);
    eq(rec.nudge, true);
    eq(rec.nudgeAt, 1200);
    eq(rec.scheduleAlarms, true);
    eq(rec.alarmSound, true);
    eq(rec.alarmVibrate, true);
    eq(rec.endAlerts, true);
    eq(rec.alarmTone, 'bell');
    eq(rec.tactile, true);
    eq(rec.remindDefault, 5);
    eq(rec.planNudge, true);
    eq(rec.planNudgeAt, 1290);
    eq(rec.planOn, true);
    eq(rec.pomo, { focus: 25, break: 5, cycles: 3 });
    eq(rec.study, { youtube: true, floorMin: 5 });
    eq(rec.minimums, { on: true, sleep: 480, study: 120 });
    eq(rec.alarmFullScreen, true);
    eq(SETUP_RECOMMENDATION.alarmFullScreen, true);
    eq(Object.isFrozen(SETUP_RECOMMENDATION), true);
  });
  test('the study floor follows the daily target on a 30-minute grid', () => {
    eq(studyFloorForGoal(120), 120);
    eq(studyFloorForGoal(90), 90);
    eq(studyFloorForGoal(45), 60);
    eq(studyFloorForGoal(30), 60);
    eq(studyFloorForGoal(240), 240);
    eq(studyFloorForGoal(400), 360);
    eq(studyFloorForGoal(0), 120);
    eq(studyFloorForGoal('nonsense'), 120);
    eq(studyFloorForGoal(-60), 120);
  });
  test('weekends aim for half the weekday bar, never below 15 minutes', () => {
    eq(weekendTargetFor(120), 60);
    eq(weekendTargetFor(90), 45);
    eq(weekendTargetFor(20), 15);
    eq(weekendTargetFor(10), 15);
    eq(weekendTargetFor(0), 60);
    eq(weekendTargetFor(-30), 60);
    eq(weekendTargetFor(600), 300);
    eq(weekendTargetFor(5000), 600);
  });
  test('each call returns a fresh editable patch', () => {
    const a = recommendedSetup(180);
    a.pomo.focus = 50;
    a.study.floorMin = 12;
    a.minimums.study = 300;
    const b = recommendedSetup(180);
    eq(b.pomo.focus, 25);
    eq(b.study.floorMin, 5);
    eq(b.minimums.study, 180);
    eq(SETUP_RECOMMENDATION.pomo.focus, 25);
    eq(SETUP_RECOMMENDATION.study.floorMin, 5);
  });

  group('Unlock ceremony');
  test('the steps are the ones the sheet will ask for', () => {
    eq(ceremonySteps(CEREMONY_DEFAULTS), ['hold', 'delay', 'release']);
    eq(ceremonySteps({ ...CEREMONY_DEFAULTS, reason: true }), ['reason', 'hold', 'delay', 'release']);
    eq(ceremonySteps({ holdMs: 0, delayMs: 0 }), ['release']);
    eq(ceremonySteps(CEREMONY_DEFAULTS, { strict: true }), ['blocked']);
    eq(HOLD_STEPS, [0, 1500, 3000]);
    eq(DELAY_STEPS, [0, 10000]);
  });
  test('an unknown setting falls back to the default, not to zero', () => {
    eq(normalizeCeremony(undefined), { ...CEREMONY_DEFAULTS });
    eq(normalizeCeremony({ holdMs: 9999, delayMs: -1, reason: 'yes' }), { ...CEREMONY_DEFAULTS });
    eq(normalizeCeremony({ holdMs: 0, delayMs: 0, reason: true }), { holdMs: 0, delayMs: 0, reason: true });
    eq(normalizeCeremony({ holdMs: 3000, delayMs: 10000 }).holdMs, 3000);
  });
  test('a reason is one clean line and only three are kept', () => {
    eq(cleanReason('  checking\n messages  '), 'checking messages');
    eq(cleanReason('x'.repeat(120)).length, 80);
    eq(cleanReason('   '), '');
    let list = [];
    list = addReason(list, 'first', 1);
    list = addReason(list, 'second', 2);
    list = addReason(list, 'third', 3);
    list = addReason(list, 'fourth', 4);
    eq(list.map((entry) => entry.text), ['fourth', 'third', 'second']);
    eq(addReason(list, '   ', 5).length, 3);
  });

  group('Per-site block');
  test('a host block holds only that host, until its deadline', () => {
    const now = 1000000;
    const policy = normalizePolicy({
      sites: {
        'youtube.com': { on: true, until: now + 60000 },
        'x.com': { on: true },
      },
    }, now);
    const blocked = shouldBlock({ host: 'youtube.com', now, policy });
    eq(blocked.reason, BLOCK.MANUAL);
    eq(blocked.until, now + 60000);
    eq(shouldBlock({ host: 'x.com', now, policy }).blocked, false);
    eq(shouldBlock({ host: 'youtube.com', now: now + 60000, policy }).blocked, false);
    eq(policy.sites['x.com'].until, 0);
  });
  test('a site block is manual, even while a schedule is running', () => {
    const now = new Date(2026, 10, 22, 10, 0, 0).getTime();
    const policy = normalizePolicy({ sites: { 'youtube.com': { on: true, until: now + 60000 } } }, now);
    const schedule = [{
      id: 's1', name: 'Study', start: '09:00', end: '11:00', days: [0, 1, 2, 3, 4, 5, 6], enabled: true,
    }];
    eq(shouldBlock({ host: 'youtube.com', now, policy, schedule }).reason, BLOCK.MANUAL);
  });

  group('PDF payload');
  test('base64 round-trips bytes and UTF-8 text', () => {
    const bytes = utf8Bytes('Grüße · 数学');
    eq(utf8Text(base64ToBytes(bytesToBase64(bytes))), 'Grüße · 数学');
    eq(bytesToBase64(new Uint8Array([0, 1, 2, 253, 254])).includes('='), true);
  });
  test('pdfModel builds a Monday-first week with a legend', () => {
    const mon = normalizeSchedule({ id: 'a', name: 'Classes', start: '08:00', end: '09:30', days: [1], kind: 'study' });
    const tue = normalizeSchedule({ id: 'b', name: 'classes', start: '10:00', end: '11:00', days: [2], kind: 'study' });
    const model = pdfModel({ schedules: [mon, tue], weekStart: new Date(2026, 11, 14) });
    eq(model.days.map((d) => d.weekday), [1, 2, 3, 4, 5, 6, 0]);
    eq(model.days[0].date, '2026-12-14');
    eq(model.total, 2);
    eq(model.legend[0].minutes, 150);
    eq(model.window, { from: 420, to: 780 });
  });
  test('cross-midnight ends exceed 1440 and a day page keeps one date', () => {
    const night = normalizeSchedule({ id: 'n', name: 'Night', start: '23:00', end: '01:00', days: [3], kind: 'sleep' });
    const day = pdfModel({ schedules: [night], weekStart: new Date(2026, 11, 14), scope: 'day', selected: '2026-12-16' });
    eq(day.days.length, 1);
    eq(day.days[0].blocks[0].end, 1500);
  });
  test('payload round-trips the model and rejects a bad version', () => {
    const model = pdfModel({ schedules: [], weekStart: new Date(2026, 11, 14) });
    const payload = timetablePayload(model, 1765632000000);
    const line = payloadLine(payload);
    eq(line.startsWith('%LOCKIN_V1:'), true);
    const back = readPayload(`%PDF-1.4\n${line}\n`);
    eq(back.payload.v, 1);
    eq(back.model.days.length, 7);
    eq(readPayload('%PDF-1.4\n%LOCKIN_V1:bm90IGpzb24=\n'), null);
  });

  group('PDF writer');
  const pdfText = (bytes) => new TextDecoder('latin1').decode(bytes);
  const sampleModel = () => pdfModel({
    schedules: [
      normalizeSchedule({ id: 'a', name: 'Classes', start: '08:00', end: '09:30', days: [1], kind: 'study' }),
      normalizeSchedule({ id: 'b', name: 'Grüße', start: '10:00', end: '11:00', days: [1], kind: 'other' }),
    ],
    weekStart: new Date(2026, 11, 14),
  });
  test('writer emits one A4 page with a valid xref', () => {
    const bytes = writePdf(sampleModel());
    const s = pdfText(bytes);
    eq(s.startsWith('%PDF-1.4\n%LOCKIN_V1:'), true);
    eq(s.trimEnd().endsWith('%%EOF'), true);
    eq((s.match(/\/Type \/Page\b/g) || []).length, 1);
    eq(s.includes('/MediaBox [0 0 842 595]'), true);
    const at = Number(/startxref\n(\d+)\n%%EOF/.exec(s)[1]);
    eq(s.slice(at, at + 4), 'xref');
    const offsets = [...s.slice(at).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    eq(offsets.length, 7);
    offsets.forEach((off, i) => eq(s.slice(off).startsWith(`${i + 1} 0 obj`), true));
  });
  test('the payload decodes to the same visible blocks', () => {
    const model = sampleModel();
    const back = readPayload(pdfText(writePdf(model)));
    eq(back.model.days[0].blocks.map((b) => [b.name, b.start, b.end, b.kind]),
      model.days[0].blocks.map((b) => [b.name, b.start, b.end, b.kind]));
  });
  test('non-Latin names print as a middle dot but survive the payload', () => {
    const s = pdfText(writePdf(sampleModel()));
    eq(s.includes('Grüße'), false);
    eq(s.includes('·'), true);
    eq(readPayload(s).model.days[0].blocks[1].name, 'Grüße');
  });
  test('a full six-block week survives the payload, however long the line', () => {
    const names = ['Advanced Mathematics', 'Physics practical lab', 'Chemistry revision',
      'English literature', 'History coursework', 'Art portfolio'];
    const schedules = [];
    names.forEach((name, n) => {
      for (let weekday = 0; weekday < 7; weekday += 1) {
        schedules.push(normalizeSchedule({
          id: `s${n}-${weekday}`, name, kind: 'study',
          start: toHM(480 + n * 90), end: toHM(540 + n * 90), days: [weekday],
        }));
      }
    });
    const model = pdfModel({ schedules, weekStart: new Date(2026, 11, 14) });
    eq(model.total, 42);
    /* The old reader only looked at the first 4 KB: this line is longer. */
    eq(payloadLine(timetablePayload(model)).length > 4096, true);
    const back = readPayload(pdfText(writePdf(model)));
    eq(back.model.total, 42);
    eq(back.model.days[6].blocks[5].name, 'Art portfolio');
  });

  group('Insights: golden hours, adherence, wrapped, debrief');

  test('golden hours bin by start hour and skip voided sessions', () => {
    const at = (h, m = 0) => new Date(2026, 11, 16, h, m).getTime();
    const sessions = [
      { kind: 'focus', start: at(18, 5), end: at(18, 50) },
      { kind: 'focus', start: at(18, 55), end: at(19, 25) },
      { kind: 'focus', start: at(9), end: at(10), voided: true },
      { kind: 'break', start: at(9), end: at(10) },
      { kind: 'focus', start: at(7), end: at(7), secs: 600 },
    ];
    eq(sessionMins(sessions[0]), 45);
    eq(sessionMins(sessions[4]), 10);
    eq(focusSessions(sessions).length, 3);
    const hours = goldenHours(sessions);
    eq(hours.length, 24);
    eq(hours[18].mins, 75);
    eq(hours[18].count, 2);
    eq(hours[19].mins, 0);
    eq(hours[9].mins, 0);
    eq(hours[7].mins, 10);
    const sum = goldenSummary(sessions);
    eq(sum.hasData, true);
    eq(sum.peak.hour, 18);
    eq(sum.peak.mins, 75);
    eq(sum.totalMins, 85);
    eq(sum.top.map((h) => h.hour), [18, 7]);
    eq(hourLabel(18), '18:00');
    eq(hourLabel(30), '23:00');
    eq(goldenSummary([]).hasData, false);
  });

  test('adherence compares focus minutes with planned block minutes', () => {
    const row = adherenceRow({ day: '2026-12-16', planned: 100, actual: 80 });
    eq(row.pct, 80);
    eq(row.delta, -20);
    eq(row.met, true);
    eq(adherenceRow({ planned: 100, actual: 79 }).met, false);
    eq(adherenceRow({ planned: 0, actual: 30 }).pct, 0);
    const at = (h) => new Date(2026, 11, 16, h).getTime();
    const rows = adherenceRows({
      days: ['2026-12-16'],
      sessions: [{ kind: 'focus', day: '2026-12-16', start: at(9), end: at(10) }],
      blocksOn: () => [
        { id: 'a', kind: 'study', s: 20, e: 22 },
        { id: 'b', kind: 'sleep', s: 0, e: 16 },
      ],
    });
    eq(rows[0].planned, 60);
    eq(rows[0].actual, 60);
    const sum = adherenceSummary(rows.concat([{ day: '2026-12-17', planned: 60, actual: 0 }]));
    eq(sum.planned, 120);
    eq(sum.actual, 60);
    eq(sum.pct, 50);
    eq(sum.metDays, 1);
  });

  test('month wrapped rolls focus, targets, streak and tasks into one card', () => {
    eq(monthKeyOf('2026-12-29'), '2026-12');
    eq(monthRange('2026-12').days, 31);
    eq(shiftMonth('2026-12', 1), '2027-01');
    eq(shiftMonth('2026-01', -1), '2025-12');
    eq(monthLabel('2026-12'), 'December 2026');
    const at = (d, h) => new Date(2026, 11, d, h).getTime();
    const sessions = [
      { kind: 'focus', day: '2026-12-28', start: at(28, 18), end: at(28, 19) },
      { kind: 'focus', day: '2026-12-29', start: at(29, 18), end: at(29, 20) },
      { kind: 'focus', day: '2026-12-27', start: at(27, 9), end: at(27, 9), secs: 1800 },
      { kind: 'focus', day: '2026-11-30', start: new Date(2026, 10, 30, 10).getTime(), end: new Date(2026, 10, 30, 11).getTime() },
      { kind: 'focus', day: '2026-12-29', start: at(29, 21), end: at(29, 22), voided: true },
    ];
    const tasks = [
      { id: 't1', title: 'Finish flashcards', date: '2026-12-29', doneAt: at(29, 12) },
      { id: 't2', title: 'Old task', date: '2026-12-20', doneAt: at(20, 12) },
      { id: 't3', title: 'Not done', date: '2026-12-29' },
    ];
    const wrap = monthWrapped({
      monthKey: '2026-12', today: '2026-12-29', sessions, tasks, goalFor: () => 30,
    });
    eq(wrap.total, 60 + 120 + 30);
    eq(wrap.focusDays, 3);
    eq(wrap.targetDays, 3);
    eq(wrap.streak, 3);
    eq(wrap.bestDay, '2026-12-29');
    eq(wrap.bestMins, 120);
    eq(wrap.bestHour, 18);
    eq(wrap.average, Math.round(210 / 29));
    eq(wrap.prevTotal, 60);
    eq(wrap.changePct, 250);
    eq(wrap.tasksDone, 2);
    eq(wrap.topTask, 'Finish flashcards');
    eq(wrap.hasData, true);
    eq(wrap.elapsedDays, 29);
    const empty = monthWrapped({ monthKey: '2026-01', today: '2026-12-29', sessions: [] });
    eq(empty.hasData, false);
    eq(empty.changePct, null);
  });

  test('end-of-day summary compares planned blocks with real focus', () => {
    const at = (h) => new Date(2026, 11, 29, h).getTime();
    const sum = daySummary({
      day: '2026-12-29',
      sessions: [{ kind: 'focus', day: '2026-12-29', start: at(9), end: at(10) }],
      blocks: [{ kind: 'study', s: 20, e: 24 }, { kind: 'sleep', s: 0, e: 14 }],
      tasks: [
        { title: 'A', date: '2026-12-29', doneAt: at(11) },
        { title: 'B', date: '2026-12-29' },
      ],
    });
    eq(sum.actual, 60);
    eq(sum.planned, 120);
    eq(sum.pct, 50);
    eq(sum.met, false);
    eq(sum.tasksDone, 1);
    eq(sum.tasksOpen, 1);
  });

  group('ICS export + shareable plan links');

  test('ICS export escapes, folds and stamps a day model as UTC events', () => {
    eq(icsEscape('A; B, C\\D\ne'), 'A\\; B\\, C\\\\D\\ne');
    eq(icsStamp(new Date(Date.UTC(2026, 11, 16, 8, 30, 5))), '20261216T083005Z');
    const long = icsFold(`SUMMARY:${'x'.repeat(120)}`);
    eq(long.split('\r\n').length > 1, true);
    eq(long.split('\r\n').every((l, i) => i === 0 || l.startsWith(' ')), true);
    const model = pdfModel({
      schedules: [
        normalizeSchedule({ id: 'a', name: 'Physics; Lab', start: '09:00', end: '10:30', days: [3], kind: 'study' }),
        normalizeSchedule({ id: 'b', name: 'Gym', start: '18:00', end: '19:00', days: [3], kind: 'other' }),
      ],
      weekStart: new Date(2026, 11, 14),
      scope: 'day',
      selected: '2026-12-16',
    });
    const events = eventsFromModel(model);
    eq(events.length, 2);
    eq(events[0].summary, 'Physics; Lab');
    const { text, name } = icsFromModel(model, { now: new Date(Date.UTC(2026, 0, 1)) });
    eq(name, 'lockin-day-2026-12-16.ics');
    eq(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'), true);
    eq(text.endsWith('END:VCALENDAR\r\n'), true);
    eq(text.includes('SUMMARY:Physics\\; Lab'), true);
    eq(text.includes(`DTSTART:${icsStamp(new Date(2026, 11, 16, 9, 0))}`), true);
    eq(text.includes(`DTEND:${icsStamp(new Date(2026, 11, 16, 10, 30))}`), true);
    eq(text.includes('DTSTAMP:20260101T000000Z'), true);
    eq(icsFileName(model), 'lockin-day-2026-12-16.ics');
    const week = icsFromModel({ ...model, scope: 'week', weekStart: '2026-12-14' });
    eq(week.name, 'lockin-week-2026-12-14.ics');
    eq(buildIcs({ events: [], calendarName: 'A, B' }).includes('X-WR-CALNAME:A\\, B'), true);
    eq(buildIcs({ events: [events[0], { ...events[0], end: events[0].start }] }).match(/BEGIN:VEVENT/g).length, 1);
  });

  test('plan links survive unicode, dates and round-tripping', () => {
    const text = 'study — 物理';
    eq(b64urlDecode(b64urlEncode(text)), text);
    const schedules = [
      normalizeSchedule({ id: 'a', name: 'Physics — 物理', start: '09:00', end: '10:30', days: [1, 3, 5], kind: 'study', lock: 'apps', remind: 10 }),
      normalizeSchedule({ id: 'b', name: 'Lab', start: '18:00', end: '19:00', date: '2026-12-16', kind: 'other', alarm: false, endAlert: false }),
      normalizeSchedule({ id: 'c', name: 'Disabled', start: '08:00', end: '09:00', days: [2], enabled: false }),
    ];
    const token = encodePlan(schedules);
    eq(token.length > 10, true);
    eq(token.includes('='), false);
    const decoded = decodePlan(token);
    eq(decoded.length, 2);
    eq(decoded[0].name, 'Physics — 物理');
    eq(decoded[0].days, [1, 3, 5]);
    eq(decoded[0].lock, 'apps');
    eq(decoded[0].remind, 10);
    eq(decoded[1].date, '2026-12-16');
    eq(decoded[1].alarm, false);
    const link = buildPlanLink(schedules);
    eq(link.startsWith('https://lockin.surge.sh/#/schedule?plan='), true);
    eq(parsePlanToken(link), token);
    eq(parsePlanToken(token), token);
    eq(parsePlanToken('https://x.test/#/schedule?plan=' + token + '&x=1'), token);
    const incoming = planFromParams({ plan: token });
    eq(incoming.schedules.length, 2);
    eq(planFromParams({ plan: '!!!!' }), null);
    eq(planFromParams({}), null);
    eq(decodePlan('not a token'), null);
    eq(decodePlan(b64urlEncode('{"v":2,"p":[]}')), null);
    eq(encodePlan([]), '');
    eq(buildPlanLink([]), '');
  });

  group('Day plan PDF + image + notes');

  test('a day PDF is one A4 landscape page with a timeline, not a week grid', () => {
    const day = pdfModel({
      schedules: [
        normalizeSchedule({ id: 'a', name: 'Physics', start: '09:00', end: '10:30', days: [3], kind: 'study' }),
        normalizeSchedule({ id: 'b', name: 'Gym', start: '18:00', end: '19:00', days: [3], kind: 'other' }),
      ],
      weekStart: new Date(2026, 11, 14),
      scope: 'day',
      selected: '2026-12-16',
    });
    const s = pdfText(writePdf(day, { now: new Date(2026, 11, 16) }));
    eq((s.match(/\/Type \/Page\b/g) || []).length, 1);
    eq(s.includes('/MediaBox [0 0 842 595]'), true);
    eq(s.includes('DAILY PLAN'), true);
    eq(s.includes('TIMELINE'), true);
    eq(s.includes('STUDY PLANNED'), true);
    eq(s.includes('DAY COVERED'), true);
    eq(s.includes('Physics'), true);
    eq(s.includes('Wednesday'), true);
    eq(s.includes('Nothing planned yet'), false);
    eq(s.trimEnd().endsWith('%%EOF'), true);
  });

  test('an empty day PDF says so and still keeps one page', () => {
    const day = pdfModel({
      schedules: [], weekStart: new Date(2026, 11, 14), scope: 'day', selected: '2026-12-16',
    });
    const s = pdfText(writePdf(day));
    eq((s.match(/\/Type \/Page\b/g) || []).length, 1);
    eq(s.includes('Nothing planned yet'), true);
  });

  test('day poster facts sort blocks, total study time and date the day', () => {
    const model = pdfModel({
      schedules: [
        normalizeSchedule({ id: 'b', name: 'Gym', start: '18:00', end: '19:00', days: [3], kind: 'other' }),
        normalizeSchedule({ id: 'a', name: 'Physics', start: '09:00', end: '10:30', days: [3], kind: 'study' }),
        normalizeSchedule({ id: 'c', name: 'Maths', start: '11:00', end: '12:00', days: [3], kind: 'study' }),
      ],
      weekStart: new Date(2026, 11, 14),
      scope: 'day',
      selected: '2026-12-16',
    });
    const meta = posterMeta(model);
    eq(meta.blocks.map((b) => b.name), ['Physics', 'Maths', 'Gym']);
    eq(meta.study, 150);
    eq(meta.studyLabel, '2h 30m');
    eq(meta.weekday, 'WED');
    eq(meta.dateLine, '16 December 2026');
    eq(meta.blockLabel, '3 blocks');
    eq(posterDuration(60), '1h');
    eq(posterDuration(45), '45m');
    const empty = posterMeta({ days: [] });
    eq(empty.weekday, 'DAY');
    eq(empty.blockLabel, '0 blocks');
    eq(empty.dateLine, '');
  });

  test('soundscape choice only accepts brown noise or rain', () => {
    eq(soundscapeChoice('brown'), 'brown');
    eq(soundscapeChoice('rain'), 'rain');
    eq(soundscapeChoice('off'), 'off');
    eq(soundscapeChoice('thunder'), 'off');
    eq(soundscapeKind(), 'off');
    playSoundscape('thunder');
    eq(soundscapeKind(), 'off');
    stopSoundscape();
    eq(soundscapeKind(), 'off');
  });

  test('recall is offered only for sessions of 15 minutes or more', () => {
    eq(recallEligible(15), true);
    eq(recallEligible(60), true);
    eq(recallEligible(14), false);
    eq(recallEligible(0), false);
  });

  test('note entries search label, note and recall; progress shows only saved notes', () => {
    const tasks = [{ id: 't1', title: 'Thermodynamics' }, { id: 't2', title: 'Algebra' }];
    const saved = {
      id: 's1', label: '', taskIds: ['t1'], recall: 'Entropy always rises',
      checkin: { productive: 'yes', note: 'First and second law', remember: 'partly' },
    };
    const recallOnly = { id: 's2', recall: 'Mitochondria', taskIds: ['t2'] };
    const empty = { id: 's3', checkin: { productive: '', note: '' } };
    eq(noteEligible(saved), true);
    eq(noteEligible(recallOnly), true);
    eq(noteEligible(empty), false);
    eq(noteEligible(null), false);
    const a = noteEntry(saved, tasks);
    const b = noteEntry(recallOnly, tasks);
    eq(a.label, 'Thermodynamics');
    eq(a.note, 'First and second law');
    eq(a.recall, 'Entropy always rises');
    eq(a.productive, 'yes');
    eq(PRODUCTIVE_LABEL.no, 'Not productive');
    eq(b.label, 'Algebra');
    eq(filterNoteEntries([a, b], 'entropy').map((e) => e.id), ['s1']);
    eq(filterNoteEntries([a, b], 'ALGEBRA').map((e) => e.id), ['s2']);
    eq(filterNoteEntries([a, b], 'second law').map((e) => e.id), ['s1']);
    eq(filterNoteEntries([a, b], '  ').map((e) => e.id), ['s1', 's2']);
    eq(filterNoteEntries([a, b], 'chemistry').length, 0);
  });

  group('PDF reader');
  const rotatedFixture = () => {
    const content = 'BT /F1 12 Tf 40 700 Td (Math 09:00) Tj ET';
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 '
        + '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let out = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((body, i) => {
      offsets[i] = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefAt = out.length;
    out += 'xref\n0 6\n0000000000 65535 f \n';
    offsets.forEach((off) => { out += `${String(off).padStart(10, '0')} 00000 n \n`; });
    out += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
    return out;
  };
  test('extracts text and the payload from our own PDF', async () => {
    const bytes = writePdf(sampleModel());
    const { runs } = await extractPdf(bytes);
    eq(runs.some((r) => r.text.includes('Classes')), true);
    eq(readPayload(new TextDecoder('latin1').decode(bytes)).payload.v, 1);
  });
  test('honours /Rotate 90', async () => {
    eq((await extractPdf(utf8Bytes(rotatedFixture()))).runs.length > 0, true);
  });

  group('Timetable parser');
  const tline = (text, x, y, size = 10) => ({ page: 0, x, y, size, text });
  test('agenda fixture: day header then time ranges', () => {
    const p = parseTimetable([
      tline('Monday 15/12', 100, 700), tline('09:00 - 10:00 Mathematics', 100, 680),
      tline('10:15–11:00 English', 100, 660), tline('Tuesday', 100, 600),
      tline('9 am to 10:30 Physics', 100, 580),
    ]);
    eq(p.days.map((d) => d.weekday), [1, 2]);
    eq(p.days[0].blocks.map((b) => [b.name, b.start, b.end]),
      [['Mathematics', 540, 600], ['English', 615, 660]]);
    eq(p.days[1].blocks[0], { name: 'Physics', start: 540, end: 630 });
  });
  test('grid fixture assigns cells by column and row', () => {
    const p = parseTimetable([
      tline('MON', 100, 700), tline('TUE', 300, 700),
      tline('08:00', 20, 680), tline('09:00', 20, 600),
      tline('Math', 100, 660), tline('Physics', 300, 660),
    ]);
    eq(p.days[0].blocks[0], { name: 'Math', start: 480, end: 540 });
    eq(p.days[1].blocks[0], { name: 'Physics', start: 480, end: 540 });
  });
  test('impossible range, duplicate and over-12h cells are dropped', () => {
    const p = parseTimetable([
      tline('Monday', 100, 700), tline('23:00 - 22:00 Bad', 100, 680),
      tline('06:00 - 19:00 Long', 100, 660),
      tline('09:00 - 10:00 Math', 100, 620), tline('09:00 - 10:00 Math', 100, 600),
    ]);
    eq(p.days[0].blocks.map((b) => b.name), ['Math']);
  });
  test('a reversed range is rejected, not stretched by twelve hours', () => {
    const p = parseTimetable([
      tline('Monday', 100, 700), tline('10:00 - 09:00 Maths', 100, 680),
      tline('11:00 - 12:00 Physics', 100, 660),
    ]);
    eq(p.days[0].blocks.map((b) => b.name), ['Physics']);
  });
  test('empty input returns no days and a warning', () => {
    const p = parseTimetable([]);
    eq(p.days, []);
    eq(p.warnings.includes('no-days'), true);
  });

  group('PDF import');
  test('every parsed block lands inside the selected week, even from an old date', () => {
    const parsed = { days: [{ date: '2019-03-05', weekday: 2, blocks: [{ name: 'Math', start: 540, end: 600 }] }], warnings: [] };
    const { blocks } = mapImport(parsed, { weekStart: new Date(2026, 11, 14) });
    eq(blocks[0].date, null);
    eq(blocks[0].days, [2]);
    const week = mapImport(parsed, { weekStart: new Date(2026, 11, 14), scope: 'this' });
    eq(week.blocks[0].date, '2026-12-15');
  });
  test('payload kind wins and foreign names infer study', () => {
    const parsed = { days: [{ weekday: 3, blocks: [
      { name: 'Physics', start: 540, end: 600, kind: 'other' },
      { name: 'History', start: 600, end: 660 },
    ] }], warnings: [] };
    const { blocks } = mapImport(parsed, { weekStart: new Date(2026, 11, 14) });
    eq(blocks.map((b) => b.kind), ['other', 'study']);
    eq(inferKind('Gym'), 'other');
    for (const subject of ['English', 'History', 'Geography', 'Science', 'Art', 'Music', 'Business', 'Economics', 'Psychology', 'Law', 'Computing']) {
      eq(inferKind(subject), 'study');
    }
  });
  test('duplicates and overlaps are counted per model', () => {
    const existing = normalizeSchedule({ id: 'x', name: 'Math', start: '09:00', end: '10:00', days: [2], kind: 'study' });
    const parsed = { days: [{ weekday: 2, blocks: [
      { name: 'Math', start: 540, end: 600 },
      { name: 'Physics', start: 570, end: 630 },
    ] }], warnings: [] };
    const out = mapImport(parsed, { weekStart: new Date(2026, 11, 14), schedules: [existing] });
    eq(out.duplicates, 1);
    eq(out.overlaps, 1);
    eq(out.blocks.length, 1);
  });

  group('Plan with AI');
  test('providers are OpenAI-compatible presets with a custom escape hatch', () => {
    eq(AI_PROVIDERS.map((p) => p.id), ['gemini', 'openrouter', 'groq', 'ollama', 'custom']);
    eq(aiProvider('gemini').baseUrl.startsWith('https://'), true);
    eq(aiProvider('ollama').baseUrl.startsWith('http://localhost'), true);
    eq(aiProvider('nope').id, 'gemini');
  });
  test('only https or local http endpoints are allowed, and local ones need no key', () => {
    eq(isAllowedAiUrl('https://example.com/v1/chat/completions'), true);
    eq(isAllowedAiUrl('http://localhost:11434/v1/chat/completions'), true);
    eq(isAllowedAiUrl('http://127.0.0.1:8080/v1/chat/completions'), true);
    eq(isAllowedAiUrl('http://example.com/v1/chat/completions'), false);
    eq(isAllowedAiUrl('javascript:alert(1)'), false);
    eq(needsAiKey('http://localhost:11434/v1/chat/completions'), false);
    eq(needsAiKey('https://example.com/v1/chat/completions'), true);
  });
  test('config problems name the missing piece', () => {
    eq(aiConfigProblem(null), 'Pick a provider first.');
    eq(aiConfigProblem({ baseUrl: '', model: 'm', apiKey: 'k' }), 'Add the endpoint address.');
    eq(aiConfigProblem({ baseUrl: 'http://example.com/x', model: 'm', apiKey: 'k' }), 'Use an https address (or a local http one).');
    eq(aiConfigProblem({ baseUrl: 'https://x.test/v1', model: '', apiKey: 'k' }), 'Add a model name.');
    eq(aiConfigProblem({ baseUrl: 'https://x.test/v1', model: 'm', apiKey: '' }), 'Add your API key.');
    eq(aiConfigProblem({ baseUrl: 'http://localhost:11434/v1', model: 'llama3.2', apiKey: '' }), '');
  });
  test('request shape is a chat completion with the key in an Authorization header', () => {
    const req = buildAiRequest({ baseUrl: ' https://x.test/v1/chat ', model: ' m1 ', apiKey: ' sk-1 ' }, 'hello');
    eq(req.url, 'https://x.test/v1/chat');
    eq(req.headers.Authorization, 'Bearer sk-1');
    eq(req.headers['Content-Type'], 'application/json');
    const body = JSON.parse(req.body);
    eq(body.model, 'm1');
    eq(body.messages.map((m) => m.role), ['system', 'user']);
    eq(body.messages[1].content, 'hello');
    const local = buildAiRequest({ baseUrl: 'http://localhost:11434/v1', model: 'llama3.2', apiKey: '' }, 'x');
    eq('Authorization' in local.headers, false);
  });
  test('assistant text is pulled from OpenAI, Gemini and array replies', () => {
    eq(extractAiText({ choices: [{ message: { content: 'A' } }] }), 'A');
    eq(extractAiText({ choices: [{ text: 'B' }] }), 'B');
    eq(extractAiText({ choices: [{ message: { content: [{ type: 'text', text: 'C' }, { type: 'text', text: 'D' }] } }] }), 'CD');
    eq(extractAiText({ candidates: [{ content: { parts: [{ text: 'E' }] } }] }), 'E');
    eq(extractAiText({ message: { content: 'F' } }), 'F');
    eq(extractAiText(null), '');
  });
  test('a fenced or chatty reply still parses into clean blocks', () => {
    const reply = 'Sure! Here is your day:\n```json\n{"blocks":[' +
      '{"name":"Wake up","start":"7:00","end":"7:30","kind":"rest"},' +
      '{"title":"Study maths","from":"09:10","to":"10:40","type":"focus"},' +
      '{"name":"Sleep","start":"23:00","end":"07:00","kind":"sleep"}' +
      ']}\n```\nEnjoy.';
    const blocks = parsePlanReply(reply);
    eq(blocks.map((b) => [b.start, b.end, b.kind]), [
      [420, 450, 'rest'],
      [555, 645, 'study'],
    ]);
    eq(blocks[0].name, 'Wake up');
    eq(blocks[1].name, 'Study maths');
  });
  test('blocks snap to 15 minutes, overlaps trim, bad rows drop', () => {
    const blocks = parsePlanReply(JSON.stringify([
      { name: 'A', start: '09:01', end: '10:02', kind: 'study' },
      { name: 'B', start: '09:45', end: '11:00', kind: 'study' },
      { name: 'C', start: '12:00', end: '12:10', kind: 'other' },
      { name: 'D', start: '13:00', end: '12:00', kind: 'other' },
      { name: 'E', start: '14:00', end: '15:00', kind: 'weird' },
    ]));
    eq(blocks.map((b) => b.name), ['A', 'B', 'C', 'E']);
    eq(blocks[0].start, 540);
    eq(blocks[0].end, 615);
    eq(blocks[1].start, 615);
    eq(blocks[1].end, 660);
    eq([blocks[2].start, blocks[2].end], [720, 735]);
    eq(blocks[3].kind, 'other');
  });
  test('a block ending at midnight survives the parser', () => {
    const blocks = parsePlanReply(JSON.stringify([
      { name: 'Wind down', start: '22:00', end: '23:30', kind: 'rest' },
      { name: 'Sleep', start: '23:30', end: '00:00', kind: 'sleep' },
      { name: 'Nope', start: '24:00', end: '24:00', kind: 'sleep' },
    ]));
    eq(blocks.map((b) => [b.name, b.start, b.end]), [
      ['Wind down', 1320, 1410],
      ['Sleep', 1410, 1440],
    ]);
  });
  test('empty or nonsense replies return no blocks', () => {
    eq(parsePlanReply(''), []);
    eq(parsePlanReply('I cannot plan that.'), []);
    eq(parsePlanReply('{"blocks":[]}'), []);
    eq(parsePlanReply('{"blocks":"nope"}'), []);
  });
  test('fill mode cuts proposed blocks out of busy time and drops slivers', () => {
    const busy = [{ start: 540, end: 660 }, { start: 720, end: 750 }];
    const blocks = [
      { name: 'Study', start: 480, end: 780, kind: 'study' },
      { name: 'Tiny', start: 540, end: 550, kind: 'other' },
      { name: 'Gym', start: 900, end: 960, kind: 'rest' },
    ];
    const out = fitBlocksToGaps(blocks, busy);
    eq(out.map((b) => [b.name, b.start, b.end]), [
      ['Study', 480, 540],
      ['Study', 660, 720],
      ['Study', 750, 780],
      ['Gym', 900, 960],
    ]);
    eq(out.every((b) => b.kind === (b.name === 'Gym' ? 'rest' : 'study')), true);
  });
  test('fill mode leaves blocks untouched when the day is empty', () => {
    const blocks = [{ name: 'Study', start: 540, end: 600, kind: 'study' }];
    eq(fitBlocksToGaps(blocks, []), blocks);
  });
  test('drafts have the shape planDayCommit writes into dated blocks', () => {
    const drafts = blocksToDrafts([{ name: 'Study', start: 540, end: 600, kind: 'study' }], 5);
    eq(drafts.length, 1);
    eq([drafts[0].origin, drafts[0].scheduleId, drafts[0].start, drafts[0].end, drafts[0].remind], ['new', null, 540, 600, 5]);
    const plan = planDayCommit('2026-11-03', drafts, []);
    eq(plan.creates.length, 1);
    eq([plan.creates[0].start, plan.creates[0].end, plan.creates[0].date, plan.creates[0].days], ['09:00', '10:00', '2026-11-03', [2]]);
  });
  test('the prompt carries the day, the request, existing blocks and minimums', () => {
    const prompt = buildPlanPrompt({
      date: '2026-11-03', dayLabel: 'Tue 3 Nov', nowLabel: '08:30',
      description: 'Study all morning',
      existing: [{ name: 'Gym', kind: 'rest', start: 360, end: 420 }],
      activities: [{ name: 'Maths' }],
      minimums: { on: true, sleep: 420, study: 120 },
    });
    eq(prompt.includes('Tue 3 Nov'), true);
    eq(prompt.includes('08:30'), true);
    eq(prompt.includes('Study all morning'), true);
    eq(prompt.includes('- 06:00–07:00 Gym (rest)'), true);
    eq(prompt.includes('Preferred activities: Maths'), true);
    eq(prompt.includes('sleep 7h'), true);
    eq(prompt.includes('study 2h'), true);
    eq(buildPlanPrompt({ date: '2026-11-03', description: 'x' }).includes('The day is empty.'), true);
    eq(blocksForPrompt([{ name: 'A', start: 540, end: 600, kind: 'study' }])[0].start, '09:00');
  });
  test('model listing uses the OpenAI /models route, with a Gemini native fallback', () => {
    const gem = aiProvider('gemini');
    const req = modelsRequest({ provider: 'gemini', baseUrl: gem.baseUrl, apiKey: 'k' });
    eq(req.url, 'https://generativelanguage.googleapis.com/v1beta/openai/models');
    eq(req.headers.Authorization, 'Bearer k');
    const fallback = modelsRequest({ provider: 'gemini', baseUrl: gem.baseUrl, apiKey: 'k' }, true);
    eq(fallback.url, 'https://generativelanguage.googleapis.com/v1beta/models');
    eq(fallback.headers['x-goog-api-key'], 'k');
    const or = modelsRequest(aiProvider('openrouter'));
    eq(or.url, 'https://openrouter.ai/api/v1/models');
    const ollama = modelsRequest(aiProvider('ollama'));
    eq(ollama.url, 'http://localhost:11434/v1/models');
    eq('Authorization' in ollama.headers, false);
  });
  test('model replies parse from OpenAI and Gemini shapes and drop non-chat models', () => {
    eq(parseModelsReply({ data: [{ id: 'b' }, { id: 'a' }, { id: 'text-embedding-3' }] }), ['a', 'b']);
    const gem = parseModelsReply({ models: [
      { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
    ] });
    eq(gem, ['gemini-3.8-flash', 'gemini-helium']);
    eq(preferModel(gem, 'gemini-helium', 'gemini'), 'gemini-helium');
    eq(preferModel(gem, 'old-model', 'gemini'), 'gemini-3.8-flash');
    eq(preferModel(['x'], '', 'custom'), 'x');
    eq(preferModel([], 'm', 'gemini'), '');
  });
  test('a fenced reply after prose with braces still parses', () => {
    const reply = 'Note [draft]: use {time}.\n\n```json\n{"blocks":[{"name":"A","start":"09:00","end":"10:00"}]}\n```\nTip: [let me know]';
    eq(parsePlanReply(reply).map((b) => b.name), ['A']);
  });
  test('the prompt teaches the AI to think and plan a whole day, not just an anchor block', () => {
    eq(AI_SYSTEM_PROMPT.includes('realistic, well-thought-out day'), true);
    eq(AI_SYSTEM_PROMPT.includes('Whole-day request'), true);
    eq(AI_SYSTEM_PROMPT.includes('complete day from 00:00 to 24:00'), true);
    eq(AI_SYSTEM_PROMPT.includes('anchors, never the whole answer'), true);
    eq(AI_SYSTEM_PROMPT.includes('Plan like a thoughtful mentor'), true);
    eq(AI_SYSTEM_PROMPT.includes('6.5-8 hours of sleep'), true);
    eq(AI_SYSTEM_PROMPT.includes('focused study blocks in the preferred subjects'), true);
    eq(AI_SYSTEM_PROMPT.includes('Single-block request'), true);
    eq(AI_SYSTEM_PROMPT.includes('WITHOUT asking you to plan the day'), true);
    eq(AI_SYSTEM_PROMPT.includes('ONLY when the user explicitly asks'), true);
    eq(AI_SYSTEM_PROMPT.includes('never add'), true);
    eq(AI_SYSTEM_PROMPT.includes('Do not invent random activities'), true);
    eq(AI_SYSTEM_PROMPT.includes('return ONLY that block'), true);
    eq(AI_SYSTEM_PROMPT.includes('no block may cross midnight'), true);
    eq(AI_SYSTEM_PROMPT.includes('Example for a WHOLE-DAY request only'), true);
    eq(AI_SYSTEM_PROMPT.includes('Coaching","start":"13:00","end":"21:00"'), true);
    const prompt = buildPlanPrompt({ date: '2026-11-03', description: 'Plan my whole day, including 1-9 coaching as an aspirant' });
    eq(prompt.includes('Return the JSON for this request.'), true);
  });
  test('provider failures map to readable messages', () => {
    eq(aiErrorText(401, '').includes('rejected the key'), true);
    eq(aiErrorText(403, '').includes('rejected the key'), true);
    eq(aiErrorText(404, '').includes('model'), true);
    eq(aiErrorText(429, '').includes('rate-limiting'), true);
    eq(aiErrorText(503, '').includes('server error'), true);
    eq(aiErrorText(400, '{"error":{"message":"bad model"}}'), 'The provider said: bad model');
    eq(aiErrorText(400, '{"error":{"code":"bad"}}').includes('[object Object]'), false);
    eq(aiErrorText(400, ''), 'The provider refused the request (400).');
  });

  if (dom) {
    group('DOM factory');
    test('el() builds nodes with class, attrs, children', () => {
      const node = el('button', { class: 'chip', 'aria-label': 'go' }, 'hi', el('i', { class: 'dot' }));
      eq(node.className, 'chip');
      eq(node.getAttribute('aria-label'), 'go');
      eq(node.textContent, 'hi');
      eq(node.children.length, 1); // the <i>
    });
    test('el() wires onclick through a listener', () => {
      let fired = 0;
      const node = el('button', { class: 'chip', onclick: () => { fired += 1; } }, 'go');
      node.click();
      eq(fired, 1); // handler runs
      eq(node.onclick, null); // attached via addEventListener, never prop-assigned
    });
    test('el() parses our svg() markup strings into real SVG', () => {
      const node = el('button', { class: 'btn' }, 'Start', svg('play'));
      eq(node.children.length, 1);
      const kid = node.firstElementChild;
      eq(kid.nodeType, 1);
      eq(kid.namespaceURI, 'http://www.w3.org/2000/svg');
      eq(kid.getAttribute('viewBox'), '0 0 24 24');
      eq(kid.getAttribute('width'), '20');
    });
    test('el() keeps text that merely mentions svg as text', () => {
      const node = el('span', {}, 'says <svg><path d="x"/></svg> out loud');
      eq(node.children.length, 0); // nothing template-parsed its way into the DOM
      eq(node.textContent, 'says <svg><path d="x"/></svg> out loud');
    });
    test('el() accepts plain svg strings too (any markup is inert in a template)', () => {
      const node = el('i', {}, '<svg viewBox="0 0 8 8"></svg>');
      eq(node.children.length, 1);
      eq(node.firstElementChild.getAttribute('viewBox'), '0 0 8 8');
    });
  }

  await run();
}
