/* Lockin extension — one sheet.
 *
 * A native <dialog> keeps the focus trap, Escape and the backdrop for free.
 * The caller owns the body and the actions; this file owns the frame, focus
 * restoration and the one way out. */

import { button, h } from './dom.js';

/**
 * `openSheet({ title, lede, body, onClose })` → `{ dialog, body, close }`.
 * `body` is an element the caller may replace; `close()` is idempotent.
 */
export function openSheet({ title, lede = '', body, onClose = () => {} } = {}) {
  const before = document.activeElement;
  const content = h('div', { class: 'sheet-body' }, body);
  let closed = false;

  const closeButton = button('Close', {
    cls: 'btn btn-quiet sheet-close',
    focus: 'sheet-close',
    onclick: () => close(),
  });

  const dialog = h('dialog', {
    class: 'sheet',
    'aria-labelledby': 'sheet-title',
  },
  h('div', { class: 'sheet-head' },
    h('h2', { id: 'sheet-title' }, title),
    closeButton),
  lede ? h('p', { class: 'sheet-lede' }, lede) : null,
  content);

  function close() {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    onClose();
    if (before?.focus) {
      try { before.focus({ preventScroll: true }); } catch (_) { /* gone */ }
    }
  }

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    if (!closed) close();
  });

  document.body.append(dialog);
  dialog.showModal();
  requestAnimationFrame(() => dialog.querySelector('.sheet-close')?.focus({ preventScroll: true }));

  return { dialog, body: content, close };
}
