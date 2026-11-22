/* Lockin extension — tiny DOM helpers.
 *
 * No framework, no virtual DOM. A panel re-renders whole bands, and focus is
 * restored by `data-focus`, the same contract the old popup used. Everything
 * here is safe for a strict CSP: no `innerHTML` for user data. */

/** `h('div', { class: 'band', onclick }, child, 'text')`. */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset') {
      for (const [name, item] of Object.entries(value)) {
        if (item !== undefined && item !== null) node.dataset[name] = String(item);
      }
    } else if (key === 'style' && typeof value === 'object') {
      for (const [name, item] of Object.entries(value)) {
        if (item !== undefined && item !== null && item !== '') node.style.setProperty(name, String(item));
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in node && key !== 'type' && key !== 'value') {
      node[key] = value;
    } else {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

/** Flatten and append strings, nodes and nested arrays; skip null. */
export function append(node, children) {
  for (const child of (Array.isArray(children) ? children.flat(Infinity) : [children])) {
    if (child === undefined || child === null || child === false || child === '') continue;
    node.append(child?.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  if (node) node.replaceChildren();
  return node;
}

const PATHS = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12.5 9.5 17 19 7"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.4"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/>',
  arrow: '<path d="M5 12h13"/><path d="m13 6 6 6-6 6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  cloud: '<path d="M7 18h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 6.7 9.6 3.6 3.6 0 0 0 7 18Z"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.2"/><path d="M10.6 17.6h2.8"/>',
  idle: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l3 1.8"/>',
};

/** A 1.9px stroke icon, inheriting `currentColor`. */
export function icon(name, size = 14) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = PATHS[name] || '';
  return svg;
}

/** A text button that meets the 44px target without looking like a pill. */
export function button(label, { cls = '', onclick, disabled, focus, title, iconName } = {}) {
  const node = h('button', {
    class: cls || 'btn',
    type: 'button',
    disabled,
    title,
    'data-focus': focus,
    onclick,
  });
  if (iconName) node.append(icon(iconName, 14));
  node.append(h('span', {}, label));
  return node;
}

/** Remember which control had focus, so a re-render can return it. */
export function captureFocus(root) {
  const active = root?.ownerDocument?.activeElement;
  if (!active || !root.contains(active)) return '';
  return active.dataset?.focus || '';
}

export function restoreFocus(root, key) {
  if (!key || !root) return false;
  const next = root.querySelector(`[data-focus="${cssEscape(key)}"]`);
  if (!next || next.disabled) return false;
  next.focus({ preventScroll: true });
  return true;
}

function cssEscape(value) {
  if (globalThis.CSS?.escape) return CSS.escape(String(value));
  return String(value).replace(/["\\]/g, '\\$&');
}

/** The one polite live region per view. Announce state changes, not seconds. */
export function announce(text) {
  const el = document.getElementById('a11y-status');
  if (el) el.textContent = String(text || '');
}
