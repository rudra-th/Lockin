/* Lockin — which build this copy is.

   Kept in its own tiny module so the release sheet, the live feed and the
   feedback box can all name the running version without importing each other
   (which would make a cycle). tools/version.mjs keeps the meta tag in sync. */

export const RUNNING = (
  typeof document !== 'undefined'
    ? (document.querySelector('meta[name="app-version"]')?.content || '')
    : ''
).trim();
