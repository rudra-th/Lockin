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
import { isNative, exitApp } from './native.js';

const PARENT = {
  '/progress': '/home',
  '/screen-time': '/control',
  '/start': '/home',
};

/* Modules that own a full-screen surface (the beta alarm card today) register
   a guard instead of being imported here. That keeps them out of the boot
   graph: nothing that is switched off is ever parsed. Each guard returns a
   truthy label when it handled the press, or false to pass it on. */
const guards = new Set();

/** Register a back handler. Returns a function that removes it again. */
export function addBackGuard(fn) {
  guards.add(fn);
  return () => guards.delete(fn);
}

let bound = false;

/** One press, one step. Exported so tests can drive it directly. */
export function handleBack() {
  for (const guard of guards) {
    const handled = guard();
    if (handled) return handled;
  }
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
