/* Command palette (Ctrl+K) — jump anywhere or fire the common actions without
   leaving the keyboard. */

import {
  state, setSettings, blockAllSites, clearManualBlock, toggleBlock, updateSite,
} from './store.js';
import { beginSession } from './session-actions.js';
import { esc } from './ui.js';
import { icon } from './icons.js';

const PAGES = [
  ['today', 'Today', 'today'],
  ['focus', 'Focus', 'focus'],
  ['plan', 'Plan', 'plan'],
  ['blocking', 'Blocking', 'blocking'],
  ['progress', 'Progress', 'progress'],
  ['settings', 'Settings', 'settings'],
];

let isOpen = false;

export function paletteOpen() {
  return isOpen;
}

export function closePalette() {
  const root = document.getElementById('palette-root');
  if (!root) return;
  root.innerHTML = '';
  root.classList.remove('open');
  isOpen = false;
}

export function openPalette(ctx) {
  const root = document.getElementById('palette-root');
  if (!root || isOpen) return;
  isOpen = true;

  const s = state();
  const guardOn = s.settings.guardOn !== false;
  const commands = [
    ...PAGES.map(([route, label, ico]) => ({
      id: `go:${route}`, label: `Go to ${label}`, hint: 'Page', icon: ico, run: () => ctx.go(route),
    })),
    {
      id: 'focus:25', label: 'Start a 25-minute focus session', hint: 'Focus', icon: 'play',
      run: () => beginSession({
        mode: 'timer', min: 25, breakMin: 5, rounds: 1, label: 'Quick focus',
        taskIds: state().tasks.filter((t) => !t.done).slice(0, 2).map((t) => t.id),
      }),
    },
    {
      id: 'focus:pomo', label: 'Start Pomodoro — 4 rounds × 25 min', hint: 'Focus', icon: 'layers',
      run: () => beginSession({
        mode: 'pomo', min: 25, breakMin: 5, rounds: 4, label: 'Pomodoro',
        taskIds: state().tasks.filter((t) => !t.done).slice(0, 3).map((t) => t.id),
      }),
    },
    {
      id: 'focus:60', label: 'Start a 60-minute deep work session', hint: 'Focus', icon: 'bolt',
      run: () => beginSession({
        mode: 'timer', min: 60, breakMin: 5, rounds: 1, label: 'Deep work',
        taskIds: state().tasks.filter((t) => !t.done).slice(0, 3).map((t) => t.id),
      }),
    },
    {
      id: 'lock:25', label: 'Lock every site for 25 minutes', hint: 'Blocking', icon: 'lock',
      run: () => { blockAllSites(25); ctx.toast('Everything locked for 25 minutes', 'good'); },
    },
    {
      id: 'lock:45', label: 'Lock every site for 45 minutes', hint: 'Blocking', icon: 'lock',
      run: () => { blockAllSites(45); ctx.toast('Everything locked for 45 minutes', 'good'); },
    },
    {
      id: 'lock:release', label: 'Release all manual site locks', hint: 'Blocking', icon: 'unlock',
      run: () => { clearManualBlock(); ctx.toast('Manual blocks released', 'info'); },
    },
    {
      id: 'guard:toggle', label: guardOn ? 'Turn the guard off' : 'Turn the guard on', hint: 'Blocking', icon: guardOn ? 'unlock' : 'blocking',
      run: () => {
        setSettings({ guardOn: !guardOn });
        if (ctx.forceGuard) ctx.forceGuard();
        if (ctx.syncGuard) ctx.syncGuard();
        ctx.toast(!guardOn ? 'Guard on' : 'Guard off', !guardOn ? 'good' : 'warn');
      },
    },
    {
      id: 'blackout:toggle', label: s.settings.blackout ? 'Turn total blackout off' : 'Turn total blackout on', hint: 'Blocking', icon: 'blocking',
      run: () => {
        setSettings({ blackout: !state().settings.blackout });
        if (ctx.forceGuard) ctx.forceGuard();
        if (ctx.syncGuard) ctx.syncGuard();
        ctx.toast(!s.settings.blackout ? 'Total blackout on during blocks' : 'Total blackout off', 'info');
      },
    },
    {
      id: 'plan:toggle-first', label: (() => {
        const b = s.schedules[0];
        return b ? `${b.enabled === false ? 'Enable' : 'Pause'} “${b.name}”` : 'Open the week plan';
      })(), hint: 'Plan', icon: 'plan',
      run: () => {
        const b = state().schedules[0];
        if (b) {
          toggleBlock(b.id);
          ctx.toast(b.enabled === false ? `“${b.name}” enabled` : `“${b.name}” paused`, 'info');
        } else {
          ctx.go('plan');
        }
      },
    },
    {
      id: 'limit:clear', label: 'Clear per-site block timers', hint: 'Blocking', icon: 'refresh',
      run: () => {
        for (const host of Object.keys(state().sites || {})) updateSite(host, { until: 0 });
        ctx.toast('Site timers cleared', 'info');
      },
    },
  ];

  root.innerHTML = `<div class="palette-scrim"></div>
    <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="palette-input-row">
        <span class="palette-ico">${icon('search', 19)}</span>
        <input class="palette-input" placeholder="Type a command or page…" autocomplete="off" spellcheck="false">
        <kbd>esc</kbd>
      </div>
      <div class="palette-list" role="listbox"></div>
      <div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> run</span><span class="pf-brand">Lockin</span></div>
    </div>`;
  root.classList.add('open');
  const input = root.querySelector('.palette-input');
  const list = root.querySelector('.palette-list');
  let filtered = commands;
  let active = 0;

  function draw() {
    const q = input.value.trim().toLowerCase();
    filtered = !q
      ? commands
      : commands.filter((c) => `${c.label} ${c.hint}`.toLowerCase().includes(q));
    if (active >= filtered.length) active = Math.max(0, filtered.length - 1);
    list.innerHTML = filtered.length
      ? filtered.map((c, i) => `<button class="palette-item ${i === active ? 'on' : ''}" data-idx="${i}" role="option" aria-selected="${i === active}">
          <span class="pi-ico">${icon(c.icon, 17)}</span>
          <span class="pi-label">${esc(c.label)}</span>
          <span class="pi-hint">${esc(c.hint)}</span>
        </button>`).join('')
      : `<div class="palette-empty">Nothing matches “${esc(input.value)}”.</div>`;
    list.querySelectorAll('.palette-item').forEach((item) => {
      item.addEventListener('mousemove', () => {
        const idx = Number(item.dataset.idx);
        if (idx !== active) {
          active = idx;
          list.querySelectorAll('.palette-item').forEach((x, i) => {
            x.classList.toggle('on', i === active);
            x.setAttribute('aria-selected', String(i === active));
          });
        }
      });
      item.addEventListener('click', () => execute(Number(item.dataset.idx)));
    });
    list.querySelector('.palette-item.on')?.scrollIntoView({ block: 'nearest' });
  }

  function execute(idx) {
    const cmd = filtered[idx];
    if (!cmd) return;
    closePalette();
    try {
      cmd.run(ctx);
    } catch (err) {
      console.error(err);
    }
  }

  input.addEventListener('input', () => { active = 0; draw(); });
  root.querySelector('.palette-scrim').addEventListener('click', closePalette);
  const onKey = (event) => {
    if (!isOpen) {
      document.removeEventListener('keydown', onKey, true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePalette();
      document.removeEventListener('keydown', onKey, true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      active = Math.min(Math.max(0, filtered.length - 1), active + 1);
      draw();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      active = Math.max(0, active - 1);
      draw();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      execute(active);
    }
  };
  document.addEventListener('keydown', onKey, true);
  draw();
  setTimeout(() => input.focus(), 30);
}
