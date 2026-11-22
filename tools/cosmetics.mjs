/* Lockin — the quiet registry as generated files.
 *
 * Both the generator and `npm run check` read this, so there is one answer to
 * "what should extension/cosmetics contain". */

import { quietFiles } from '../app/shared/core/cosmetics.js';
import { studyCss } from '../app/shared/core/study.js';

/** Map of `cosmetics/<id>.css` → exact file content. */
export function cosmeticFiles() {
  return quietFiles();
}

/** Map of `study/<id>.css` → exact file content. */
export function studyFiles() {
  return { 'study/youtube.css': studyCss() };
}
