/* Lockin — the Android back gesture, answered by the app.
   MainActivity hands every press to `lockin:back`; this decides what it means:

     1. a ringing start card closes,
     2. an open sheet closes,
     3. any screen above Home pops its real history entry,
     4. a deep link steps to its parent screen,
     5. Home on the first entry leaves the app.

   Web builds never fire the event; the browser's own back already walks the
   hash history, so nothing here fights it. */

import { Router } from './router.js';
import { closeSheet, isSheetOpen } from './ui.js';
import { dismissAlarm } from './alarms.js';
import { isNative, exitApp } from './native.js';

const PARENT = {
  '/progress': '/home',
  '/screen-time': '/control',
  '/start': '/home',
};

let bound = false;

/** One press, one step. Exported so tests can drive it directly. */
export function handleBack() {
  if (dismissAlarm()) return 'alarm';
  if (isSheetOpen()) { closeSheet(); return 'sheet'; }

  if (Router.depth > 0) { Router.back('/home'); return 'history'; }

  const { path, params } = Router.parse();
  /* A card room entered from a link still belongs to its hub. */
  if (params.section && (path === '/control' || path === '/settings')) {
    Router.replace(path);
    return 'parent';
  }
  if (path !== '/home') {
    Router.replace(PARENT[path] || '/home');
    return 'parent';
  }

  if (isNative) exitApp();
  return 'exit';
}

export function bindBack() {
  if (bound) return;
  bound = true;
  addEventListener('lockin:back', handleBack);
}
