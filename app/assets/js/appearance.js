/* Lockin — the app's Appearance, resolved once for CSS and for native widgets.
   The settings screen stores three plain choices: look, accent and canvas
   preference. `resolveAppearance` turns them into the values the document and
   the Android home-screen widgets both paint from. */

export const LOOKS = ['study', 'warm', 'nocturne', 'momentum'];
export const ACCENTS = ['lime', 'brass', 'violet', 'amber', 'cyan', 'rose'];
export const CANVAS = {
  study: '#08090b',
  warm: '#121311',
  nocturne: '#08090b',
  momentum: '#060907',
};

/**
 * Resolve the stored preference into the applied appearance.
 * `prefersDark` is the system colour-scheme result, used only for `system`.
 */
export function resolveAppearance(settings = {}, prefersDark = true) {
  const pref = settings.theme || 'dark';
  const dim = pref === 'dim' || (pref === 'system' && !prefersDark);
  const look = LOOKS.includes(settings.look) ? settings.look : 'study';
  const accent = ACCENTS.includes(settings.accent) ? settings.accent : 'lime';
  return {
    look,
    accent,
    dim,
    canvas: dim ? 'dim' : 'dark',
    color: dim ? '#121311' : CANVAS[look] || CANVAS.study,
  };
}
