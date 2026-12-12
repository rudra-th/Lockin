/* Lockin — the plan alert loader.
   The engine is real, working code that most sessions do not need: someone
   who keeps plan alerts and the bedtime nudge off should not pay for it at
   boot. This module is the only place that knows where it lives, and it
   imports it on demand.

   Gated on `scheduleAlarms` and `planNudge`, not on the retired `betaAlarms`
   switch: leaving beta did not make alerts louder, it only made them a
   normal setting. */

import { Store } from './store.js';

let engine = null;
let loading = null;

/** Is anything listening for a block or a bedtime? */
export function planAlertsOn() {
  const s = Store.state?.settings;
  if (s?.planOn === false) return false;
  return Boolean(s?.scheduleAlarms || s?.planNudge);
}

/**
 * Bring the engine in line with the settings: load and start it when plan
 * alerts or the nudge are on, stop it when neither is. Safe to call on every
 * change event.
 */
export async function syncAlarmEngine() {
  if (planAlertsOn()) {
    if (engine) return engine;
    /* One in-flight import at a time; a double toggle must not start two
       engines. */
    loading = loading || import('./alarms.js');
    const mod = await loading;
    /* The switch may have been turned off while the module loaded, and a
       second caller may have started the engine while this one waited. */
    if (!planAlertsOn()) { loading = null; return null; }
    if (engine) return engine;
    engine = mod.startAlarms();
    return engine;
  }

  if (engine) {
    engine.stop();
    engine = null;
  }
  loading = null;
  return null;
}
