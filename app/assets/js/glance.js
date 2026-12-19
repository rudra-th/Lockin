/* Lockin — the Android home-screen glance.
   The widget and the Quick Settings tile live outside the WebView, so they
   cannot read the store. This module mirrors *facts* into native storage
   whenever the app writes: the day, the exam date, seven days of rows and the
   next two weeks of block instants. Android does the arithmetic at draw time,
   so a closed app still has a correct today, countdown and "next". */

import { Store } from './store.js';
import { dateKey } from './util.js';
import { glanceFacts } from '../../shared/core/glance.js';
import { isNative, pushWidget } from './native.js';
import { resolveAppearance } from './appearance.js';

/* A running session moves without a store write; the rest is drawn natively. */
const REFRESH_MS = 60000;

let listening = false;
let lastSignature = '';

/** What the widget stores: facts, plus legacy answers for an older APK. */
function snapshot() {
  const now = new Date();
  const session = Store.state?.session;
  const live = Boolean(session && ['running', 'break', 'paused'].includes(session.phase));
  const day = dateKey(now);

  return {
    ...glanceFacts({
      now,
      schedules: Store.schedules(),
      isSkipped: (occ) => Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start)),
      minutesOn: (day) => Store.focusMinutesOn(day),
      goalForDay: (day) => Store.goalFor(day),
      streak: Store.goalStreak(),
      profile: Store.state.profile || {},
      session: live,
      until: live ? Number(session.plannedEnd) || 0 : 0,
    }),
    /* The screen-time widget reads usage live natively; this is the fallback
       for a phone that has not granted usage access, and the first paint. */
    screen: {
      day,
      minutes: Number((Store.state.screenTime || []).find((row) => row.day === day)?.mins) || 0,
    },
    /* Widgets follow Settings → Appearance; resolved here so a sync carries it. */
    appearance: (() => {
      const { look, accent, dim } = resolveAppearance(
        Store.state.settings,
        matchMedia('(prefers-color-scheme: dark)').matches,
      );
      return { look, accent, dim };
    })(),
  };
}

async function sync() {
  if (!isNative) return;
  const data = snapshot();
  const signature = JSON.stringify(data);
  if (signature === lastSignature) return;
  lastSignature = signature;
  await pushWidget(data);
}

/** Start the mirror. Safe on the web: nothing happens outside the shell. */
export function startGlance() {
  if (!isNative || listening) return false;
  listening = true;

  sync();
  document.addEventListener('lockin:changed', sync);
  addEventListener('pagehide', sync);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sync();
  });
  setInterval(sync, REFRESH_MS);
  return true;
}
