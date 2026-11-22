/* Lockin — the quiet registry as generated files.
 *
 * Both the generator and `npm run check` read this, so there is one answer to
 * "what should extension/cosmetics contain". */

import { quietFiles } from '../app/shared/core/cosmetics.js';

/** Map of `cosmetics/<id>.css` → exact file content. */
export function cosmeticFiles() {
  return quietFiles();
}
