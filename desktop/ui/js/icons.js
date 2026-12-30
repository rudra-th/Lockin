/* Lockin desktop — one stroke-icon set, drawn inline so it stays crisp at
   any scale and inherits the text colour. */

const P = {
  today: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  focus: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.6 2.2M9 2.5h6M12 2.5V5"/>',
  plan: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 2.8v4.4M16 2.8v4.4"/>',
  blocking: '<path d="M12 3 4.5 6v5.4c0 4.6 3.1 8 7.5 9.6 4.4-1.6 7.5-5 7.5-9.6V6L12 3Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
  progress: '<path d="M4 20V9M10 20V4M16 20v-7M22 20H2" stroke-linecap="round"/><path d="m4 6 6-3 6 5 5-5" opacity=".55"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  play: '<path d="M8 5.5v13c0 .8.9 1.3 1.6.9l10.4-6.5c.6-.4.6-1.4 0-1.8L9.6 4.6C8.9 4.2 8 4.7 8 5.5Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.4" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.9 12.2A1.8 1.8 0 0 0 9.2 21h5.6a1.8 1.8 0 0 0 1.8-1.8L17.5 7M10 11v6M14 11v6"/>',
  check: '<path d="m5 12.5 4.6 4.6L19 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  edit: '<path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 7.5 3 3"/>',
  expand: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
  shrink: '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>',
  flame: '<path d="M12 21c3.9 0 6.5-2.5 6.5-6.2 0-2.6-1.4-4.5-3.2-6.1-.5 1.1-1.2 1.8-2 2.2.2-2.6-1.1-5.2-3.6-6.9.1 2.3-.9 3.9-2.4 5.6-1.2 1.4-1.8 3-1.8 4.8C5.5 18.4 8.1 21 12 21Z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.6"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2.6"/><path d="M8 10.5V8a4 4 0 0 1 7.5-1.8"/>',
  globe: '<circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2M12 3.4c2.4 2.2 3.6 5.1 3.6 8.6s-1.2 6.4-3.6 8.6c-2.4-2.2-3.6-5.1-3.6-8.6S9.6 5.6 12 3.4Z"/>',
  apps: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="2"/><path d="M16.8 13.6v6.8M13.4 17h6.8"/>',
  clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5V12l3.2 2"/>',
  left: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
  right: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  arrow: '<path d="M4.5 12h15M13.5 6l6 6-6 6"/>',
  sparkle: '<path d="M12 3.5c.6 4.4 2.1 6 6.5 6.5-4.4.6-5.9 2.1-6.5 6.5-.6-4.4-2.1-5.9-6.5-6.5 4.4-.5 5.9-2.1 6.5-6.5ZM18.5 15.5c.3 1.9.9 2.5 2.5 2.7-1.6.3-2.2.9-2.5 2.3-.3-1.4-.9-2-2.5-2.3 1.6-.2 2.2-.8 2.5-2.7Z" fill="currentColor" stroke="none"/>',
  sound: '<path d="M4 9.5h3.2L12 5.3v13.4l-4.8-4.2H4v-5Z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3.2L12 5.3v13.4l-4.8-4.2H4v-5Z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  download: '<path d="M12 4v11M7.5 11 12 15.5 16.5 11M4.5 19.5h15"/>',
  upload: '<path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M4.5 19.5h15"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.2L4 9M4 4.5V9h4.5M4 13a8 8 0 0 0 14.5 4.2L20 15M20 19.5V15h-4.5"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.6"/><path d="m16 16 4.4 4.4"/>',
  external: '<path d="M13.5 5H19v5.5M19 5l-8 8M9.5 6H6.6A1.6 1.6 0 0 0 5 7.6v9.8A1.6 1.6 0 0 0 6.6 19h9.8a1.6 1.6 0 0 0 1.6-1.6V14.5"/>',
  coffee: '<path d="M4.5 9h12v5.5a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1-4.5-4.5V9ZM16.5 10.5h1.8a2.6 2.6 0 0 1 0 5.2h-1.8M8 3.5c-.8.9-.8 1.7 0 2.6M12 3.5c-.8.9-.8 1.7 0 2.6"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5ZM4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>',
  bolt: '<path d="M13 3 5 13.5h5.5L10 21l8.5-11H13l0-7Z"/>',
  command: '<path d="M9 6.5a2.5 2.5 0 1 0-2.5 2.5H9m0-2.5V9m0-2.5h6M9 9h6m0-2.5A2.5 2.5 0 1 1 17.5 9H15m0 0v6m0-6H9m6 6a2.5 2.5 0 1 0 2.5 2.5H15V15m0 0H9m0 0a2.5 2.5 0 1 1-2.5-2.5H9V15"/>',
  winMin: '<path d="M6 12h12"/>',
  winMax: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.4"/>',
  winRestore: '<rect x="5.5" y="8.5" width="10" height="10" rx="1.4"/><path d="M8.5 8.5V6.6a1.1 1.1 0 0 1 1.1-1.1h7.8a1.1 1.1 0 0 1 1.1 1.1v7.8a1.1 1.1 0 0 1-1.1 1.1h-2"/>',
  winClose: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  hold: '<path d="M12 3.5a8.5 8.5 0 1 1-8.4 7.2"/><path d="M3.2 5.6v5h5" />',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2ZM9.8 20.5a2.4 2.4 0 0 0 4.4 0"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.7-3.8 3.6-6 7.5-6s6.8 2.2 7.5 6"/>',
  layers: '<path d="m12 3.5 9 4.8-9 4.8-9-4.8 9-4.8ZM3.5 12.3 12 17l8.5-4.7M3.5 16.3 12 21l8.5-4.7"/>',
};

export function icon(name, size = 18, stroke = 1.7) {
  const body = P[name] || P.sparkle;
  return `<svg class="ico ico-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const LOGO_MARK = `<svg class="logo-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="lg-tile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#151a22"/><stop offset="1" stop-color="#08090c"/>
    </linearGradient>
    <linearGradient id="lg-ring" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#e6ff85"/><stop offset=".55" stop-color="#c6f24e"/><stop offset="1" stop-color="#9bd42a"/>
    </linearGradient>
  </defs>
  <rect width="40" height="40" rx="11" fill="url(#lg-tile)"/>
  <rect x=".7" y=".7" width="38.6" height="38.6" rx="10.4" stroke="rgba(255,255,255,.11)" stroke-width="1.4"/>
  <circle cx="20" cy="20" r="10.6" stroke="rgba(198,242,78,.16)" stroke-width="4.2"/>
  <circle cx="20" cy="20" r="10.6" stroke="url(#lg-ring)" stroke-width="4.4" stroke-linecap="round" stroke-dasharray="50 16.6" transform="rotate(-45 20 20)"/>
  <circle cx="20" cy="9.4" r="2.15" fill="#d9ff6e"/>
  <circle cx="20" cy="20" r="3.7" fill="#c6f24e"/>
  <circle cx="20" cy="20" r="1.45" fill="#0b0d11"/>
</svg>`;
