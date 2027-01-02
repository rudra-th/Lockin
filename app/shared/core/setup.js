/* Lockin core — the opening film's recommended configuration.

   The setup film should never ask a student to configure anything by hand.
   These are the values the film pre-fills (and applies) on a fresh install;
   every one of them is still editable later in You. Pure on purpose, so the
   same choices can be checked in Node tests. */

export const SETUP_RECOMMENDATION = Object.freeze({
  theme: 'dark',
  look: 'study',
  accent: 'lime',
  wakelock: true,
  notifs: true,
  nudge: true,
  nudgeAt: 20 * 60,
  scheduleAlarms: true,
  alarmSound: true,
  alarmVibrate: true,
  alarmFullScreen: true,
  endAlerts: true,
  alarmTone: 'bell',
  tactile: true,
  remindDefault: 5,
  planNudge: true,
  planNudgeAt: 21 * 60 + 30,
  planOn: true,
  pomo: Object.freeze({ focus: 25, break: 5, cycles: 3 }),
  study: Object.freeze({ youtube: true, floorMin: 5 }),
});

/** A sensible study floor (in minutes) for the Plan minimums card: the
 *  daily target rounded to the 30-minute step the stepper uses, kept inside
 *  the 1h–6h range that card allows. */
export function studyFloorForGoal(goalMin) {
  const raw = Number(goalMin);
  if (!Number.isFinite(raw) || raw <= 0) return 120;
  const rounded = Math.round(raw / 30) * 30;
  return Math.max(60, Math.min(360, rounded));
}

/** A lighter weekend target: half the weekday target on the 15-minute grid,
 *  never below 15m. Used by the "Lighter weekends" rhythm preset. */
export function weekendTargetFor(goalMin) {
  const raw = Number(goalMin);
  const base = Number.isFinite(raw) && raw > 0 ? raw : 120;
  const half = Math.round((base * 0.5) / 15) * 15;
  return Math.max(15, Math.min(600, half));
}

/** The complete settings patch the film applies on a fresh install. */
export function recommendedSetup(goalMin = 120) {
  return {
    ...SETUP_RECOMMENDATION,
    pomo: { ...SETUP_RECOMMENDATION.pomo },
    study: { ...SETUP_RECOMMENDATION.study },
    minimums: { on: true, sleep: 480, study: studyFloorForGoal(goalMin) },
  };
}
