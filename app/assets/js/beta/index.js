/* Lockin — the beta feature switchboard.
   Beta features are real, working code that is not part of the product yet.
   They stay out of the boot graph: this module is the only place that knows
   where they live, and it imports them on demand.

   Today there is one: plan alarms. `You -> Beta features` flips
   `settings.betaAlarms`; everything else follows from that flag. */

import { Store } from '../store.js';

let engine = null;
let loading = null;

/** The master switch, read from the store so it can change at runtime. */
export function betaAlarmsOn() {
  return Store.state?.settings?.betaAlarms === true;
}

/**
 * Bring the alarm engine in line with the flag: load and start it when the
 * beta is on, stop it when it is off. Safe to call on every change event.
 */
export async function syncBetaAlarms() {
  if (betaAlarmsOn()) {
    if (engine) return engine;
    /* One in-flight import at a time; a double toggle must not start two
       engines. */
    loading = loading || import('./alarms.js');
    const mod = await loading;
    /* The switch may have been turned off while the module loaded, and a
       second caller may have started the engine while this one waited. */
    if (!betaAlarmsOn()) { loading = null; return null; }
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
