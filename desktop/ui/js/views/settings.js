/* Settings — profile, rhythm, guard, system and data. */

import {
  state, setProfile, setSettings, setUi, exportJSON, importJSON, resetState, goalMin, fmtHM,
} from '../store.js';
import { invoke } from '../native.js';
import { occurrencesBetween } from '../core/schedule.js';
import { eventsFromModel, buildIcs } from '../core/ics.js';
import { dateKey } from '../core/time.js';
import {
  esc, openModal, confirmDialog, tactile, chime, timeAgo,
} from '../ui.js';
import { icon, LOGO_MARK } from '../icons.js';
import { openAiSetupModal } from '../plan-ai-ui.js';
import { loadAiConfig } from '../ai.js';
import { accountState, signIn, signOut, authErrorMessage } from '../cloud.js';
import { syncStatus, syncNow } from '../sync.js';
import { openWalkthrough } from '../walkthrough.js';

let info = null;
let autostart = false;
let eventsBound = false;
let activeCtx = null;
const AI_PROVIDER_NAMES = { gemini: 'Gemini', openrouter: 'OpenRouter', groq: 'Groq', ollama: 'Ollama', custom: 'a custom endpoint' };

export async function preload() {
  const r = await invoke('get_app_info');
  if (r && typeof r === 'object') {
    info = r;
    autostart = Boolean(r.autostart);
  }
}

function row(iconName, title, sub, control) {
  return `<div class="setting-row">
    <div class="setting-ico">${icon(iconName, 18)}</div>
    <div class="setting-copy"><div class="setting-title">${esc(title)}</div><div class="setting-sub">${sub}</div></div>
    <div class="setting-control">${control}</div>
  </div>`;
}

function toggle(attr, on) {
  return `<label class="switch"><input type="checkbox" ${attr} ${on ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span></label>`;
}

function deviceLabel(kind) {
  if (kind === 'phone') return 'Phone';
  if (kind === 'browser') return 'Browser extension';
  if (kind === 'desktop') return 'Desktop';
  return 'Device';
}

function accountCard(acct, sy) {
  if (!acct.signedIn) {
    return `<section class="card card-pad settings-card" data-account-card>
      <div class="card-head"><div><div class="eyebrow">Cloud</div><h2 class="card-title">Account &amp; sync</h2></div></div>
      <div class="account-hero">
        <div class="account-avatar is-out">${icon('user', 22)}</div>
        <div class="account-copy">
          <div class="account-title">Sync across phone, browser and desktop</div>
          <div class="account-sub">Optional. Sign in with Google to share your profile, weekly plan and focus history with the Lockin phone app and browser extension. Everything works offline while signed out — the cloud is only a mirror.</div>
        </div>
      </div>
      <div class="account-actions">
        <button class="btn primary" data-account-signin ${acct.pending ? 'disabled' : ''}>${icon('globe', 16)} ${acct.pending ? 'Waiting for your browser…' : 'Continue with Google'}</button>
      </div>
      ${acct.error ? `<p class="account-error">${esc(acct.error)}</p>` : ''}
      <div class="setting-note">${icon('lock', 14)} <span>Sign-in opens in your system browser and comes straight back here. Lockin only touches your own records in the Lockin cloud project.</span></div>
    </section>`;
  }
  const user = acct.user || {};
  const name = user.displayName || user.email || 'Google account';
  const initial = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  const avatar = user.photoURL
    ? `<img class="account-avatar" src="${esc(user.photoURL)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="account-avatar">${esc(initial)}</div>`;
  let statusText = 'Waiting for the first sync';
  let statusKind = '';
  if (sy.syncing) { statusText = 'Syncing…'; statusKind = ' is-busy'; }
  else if (sy.error) { statusText = sy.error; statusKind = ' is-bad'; }
  else if (sy.lastSyncAt) statusText = `Synced ${timeAgo(sy.lastSyncAt)}`;
  else if (sy.lastSyncAt === 0) statusText = 'Waiting for the first sync';
  const devices = [...(sy.devices || [])].sort((a, b) => (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0));
  const devicesHtml = devices.length
    ? `<div class="account-devices">${devices.map((d) => `<div class="account-device">
        <span class="account-device-ico">${icon(d.kind === 'desktop' ? 'focus' : d.kind === 'phone' ? 'apps' : 'globe', 14)}</span>
        <span class="account-device-name">${esc(d.name || deviceLabel(d.kind))}</span>
        ${String(d.name || '').toLowerCase() === deviceLabel(d.kind).toLowerCase() ? '' : `<span class="account-device-kind">${esc(deviceLabel(d.kind))}</span>`}
        <span class="account-device-time">${d.lastSeen ? esc(timeAgo(Number(d.lastSeen))) : ''}</span>
      </div>`).join('')}</div>`
    : '';
  return `<section class="card card-pad settings-card" data-account-card>
    <div class="card-head"><div><div class="eyebrow">Cloud</div><h2 class="card-title">Account &amp; sync</h2></div></div>
    <div class="account-hero">
      ${avatar}
      <div class="account-copy">
        <div class="account-title">${esc(name)}</div>
        <div class="account-sub">${user.email && user.displayName ? `${esc(user.email)}<br>` : ''}<span class="account-status${statusKind}">${esc(statusText)}</span></div>
      </div>
    </div>
    ${devicesHtml}
    <div class="account-actions">
      <button class="btn ghost" data-account-sync ${sy.syncing ? 'disabled' : ''}>${icon('refresh', 15)} ${sy.syncing ? 'Syncing…' : 'Sync now'}</button>
      <button class="btn ghost" data-account-signout>${icon('external', 15)} Sign out</button>
    </div>
    <div class="setting-note">${icon('lock', 14)} <span>Your records are mirrored privately to your Google account. This desktop adds its own focus minutes to the shared days the phone and extension read — it never rewrites their plan or limits. Signing out leaves every local record untouched.</span></div>
  </section>`;
}

export function render() {
  const s = state();
  const acct = accountState();
  const sy = syncStatus();
  const goal = goalMin();
  const guardOn = s.settings.guardOn !== false;
  const version = info?.version || '4.0.0';
  const platform = info?.platform || 'windows';
  const aiCfg = loadAiConfig();
  const aiName = AI_PROVIDER_NAMES[aiCfg.provider] || aiCfg.provider;
  const aiReady = Boolean(aiCfg.model && (aiCfg.apiKey || /localhost|127\.0\.0\.1/.test(aiCfg.baseUrl)));

  return `<div class="page page-settings">
    <header class="page-head">
      <div>
        <div class="eyebrow">Settings</div>
        <h1 class="title">Make it yours. <span class="soft">Then forget about it.</span></h1>
        <p class="sub">Everything stays on this machine, in one local record — sync only if you choose to.</p>
      </div>
    </header>
    <div class="settings-grid stagger">
      <section class="card card-pad settings-card">
        <div class="card-head"><div><div class="eyebrow">You</div><h2 class="card-title">Profile</h2></div></div>
        <div class="form-grid">
          <div class="field"><label class="field-label" for="set-name"><span>Name</span></label>
            <input class="input" id="set-name" data-profile="name" maxlength="40" placeholder="What should Lockin call you?" value="${esc(s.profile.name || '')}"></div>
          <div class="field"><label class="field-label" for="set-exam"><span>Exam or goal</span><span class="field-hint">optional</span></label>
            <input class="input" id="set-exam" data-profile="exam" maxlength="50" placeholder="e.g. JEE Advanced, Finals" value="${esc(s.profile.exam || '')}"></div>
          <div class="field"><label class="field-label" for="set-examdate"><span>Countdown date</span><span class="field-hint">optional</span></label>
            <input class="input" id="set-examdate" type="date" data-profile="examDate" value="${esc(s.profile.examDate || '')}"></div>
        </div>
      </section>

      ${accountCard(acct, sy)}

      <section class="card card-pad settings-card">
        <div class="card-head"><div><div class="eyebrow">Rhythm</div><h2 class="card-title">Daily target</h2></div></div>
        <div class="goal-edit">
          <button class="icon-btn round" data-goal-step="-15" aria-label="Lower goal">${icon('minus', 18)}</button>
          <div class="goal-edit-val"><span class="tnum">${goal}</span><small>min / day</small></div>
          <button class="icon-btn round" data-goal-step="15" aria-label="Raise goal">${icon('plus', 18)}</button>
        </div>
        <input class="range" type="range" min="30" max="480" step="15" value="${goal}" data-goal-range aria-label="Daily goal in minutes">
        <div class="range-ends"><span>30m</span><span>${fmtHM(goal)} a day</span><span>8h</span></div>
        <div class="setting-list">
          ${row('focus', 'Immersive stage', 'Focus sessions take over the whole window with a giant clock.', toggle('data-setting="immersive"', s.settings.immersive !== false))}
          ${row('expand', 'Auto full screen', 'Enter full screen when a focus session starts, leave it on breaks.', toggle('data-setting="autoFullscreen"', s.settings.autoFullscreen !== false))}
          ${row('sound', 'Chimes', 'Soft tones when a round starts, a break begins or a session completes.', toggle('data-setting="sound"', s.settings.sound !== false))}
          ${row('bolt', 'Chime voice', 'Which voice sounds when a round starts or ends.', `<select class="select sm" data-setting="alarmTone" aria-label="Chime voice">${[['bell', 'Bell'], ['soft', 'Soft'], ['pulse', 'Pulse']].map(([v, l]) => `<option value="${v}" ${s.settings.alarmTone === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
          ${row('sparkle', 'Tactile taps', 'A barely-there tick under buttons, chips and drags. Switch it off for chimes only.', toggle('data-setting="tactile"', s.settings.tactile !== false))}
          ${row('bell', 'Desktop notifications', 'A system notification when a timed session or break ends.', toggle('data-setting="notify"', s.settings.notify !== false))}
        </div>
      </section>

      <section class="card card-pad settings-card">
        <div class="card-head"><div><div class="eyebrow">Protection</div><h2 class="card-title">Guard &amp; apps</h2></div></div>
        <div class="setting-list">
          ${row('blocking', 'System guard', 'Local proxy + PAC that closes listed sites in every browser while blocks are on.', toggle('data-setting="guardOn"', guardOn))}
          ${row('lock', 'Total blackout', 'During focus, plan blocks and manual locks, close everything that is not local.', toggle('data-setting="blackout"', s.settings.blackout))}
          ${row('apps', 'App watchdog', 'End listed desktop apps while a focus session or plan block runs.', toggle('data-setting="blockApps"', s.settings.blockApps))}
        </div>
        <div class="setting-note">${icon('sparkle', 14)} <span>Manage the site list, allowances and app names on the <button class="link" data-go="blocking">Blocking</button> page. The guard never needs administrator rights and is restored when Lockin quits.</span></div>
      </section>

      <section class="card card-pad settings-card">
        <div class="card-head"><div><div class="eyebrow">System</div><h2 class="card-title">Desktop behaviour</h2></div></div>
        <div class="setting-list">
          ${row('bolt', 'Launch at login', 'Start Lockin quietly when you sign in to Windows.', toggle('data-autostart', autostart))}
          ${row('refresh', 'Keep running in the tray', 'Closing the window keeps sessions and the guard alive in the notification area.', '<span class="fixed-val">Always on</span>')}
          ${row('sparkle', 'Setup walkthrough', 'Walk through the basics again — name, daily target, starter week and guard. Your current data and plan stay as they are.', `<button class="btn ghost sm" data-walkthrough-replay>${icon('refresh', 14)} Replay</button>`)}
        </div>
        <div class="shortcuts">
          <div class="shortcut"><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>F</kbd><span>Start focus from anywhere</span></div>
          <div class="shortcut"><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>L</kbd><span>Bring Lockin to the front</span></div>
          <div class="shortcut"><kbd>Ctrl</kbd><kbd>K</kbd><span>Command palette</span></div>
          <div class="shortcut"><kbd>1</kbd>–<kbd>6</kbd><span>Jump between pages</span></div>
        </div>
      </section>

      <section class="card card-pad settings-card">
        <div class="card-head"><div><div class="eyebrow">Intelligence</div><h2 class="card-title">Bring your own AI</h2></div></div>
        <div class="setting-list">
          ${row('sparkle', 'Plan with AI', 'Describe your day in plain words and let your provider draft timed blocks in Plan. Gemini, OpenRouter, Groq, Ollama or any OpenAI-compatible endpoint.', `<button class="btn ghost sm" data-ai-setup>${icon('settings', 14)} ${aiReady ? 'Manage key' : 'Set up'} </button>`)}
        </div>
        <div class="setting-note">${icon('lock', 14)} <span>Your key is kept only on this machine and sent only to the provider you choose. ${aiReady ? `Using <b>${esc(aiName)}</b>.` : 'No key saved yet — add one, or point Lockin at a local Ollama server.'}</span></div>
      </section>

      <section class="card card-pad settings-card">
        <div class="card-head"><div><div class="eyebrow">Data</div><h2 class="card-title">Your record</h2></div></div>
        <p class="setting-sub loose">Sessions, plan, sites and settings live in one local backup. Move them to another machine or keep a copy before resetting.</p>
        <div class="data-actions">
          <button class="btn ghost" data-export>${icon('download', 16)} Export backup</button>
          <button class="btn ghost" data-import>${icon('upload', 16)} Import backup</button>
          <button class="btn ghost" data-ics>${icon('plan', 16)} Export .ics</button>
          <button class="btn danger-ghost" data-reset>${icon('trash', 16)} Reset everything</button>
        </div>
      </section>

      <section class="card card-pad settings-card about-card">
        <div class="about-top">
          <div class="about-logo"><div class="about-logo-mark about-mark">${LOGO_MARK}</div><div><div class="about-name">Lockin</div><div class="about-ver">Version ${esc(version)} · ${esc(String(platform)[0].toUpperCase() + String(platform).slice(1))} desktop</div></div></div>
          <button class="btn ghost sm" data-about-link>${icon('external', 14)} Release notes</button>
        </div>
        <p class="setting-sub loose">A focus clock that locks in the web. The same rule engine as the Lockin PWA, extension and Android app — now at the system level, with a guard that works in every browser.</p>
        <div class="about-meta">
          <span>${icon('layers', 14)} Engine: shared core</span>
          <span>${icon('globe', 14)} Proxy: 127.0.0.1 (local only)</span>
          <span>${icon('lock', 14)} Local-first · optional Google sync</span>
        </div>
      </section>
    </div>
  </div>`;
}

export function mount(ctx, root) {
  const rerenderLater = () => ctx.rerender();
  activeCtx = ctx;
  if (!eventsBound) {
    eventsBound = true;
    const live = () => {
      if (state().ui?.lastRoute !== 'settings') return;
      if (document.body.classList.contains('modal-open')) return;
      if (document.activeElement?.matches?.('input, textarea, select')) return;
      activeCtx?.rerender();
    };
    window.addEventListener('lockin:desktop-account', live);
    window.addEventListener('lockin:desktop-sync', live);
  }

  root.querySelector('[data-account-signin]')?.addEventListener('click', async () => {
    if (accountState().pending) return;
    ctx.toast('Opening Google sign-in in your browser…', 'info', 3600);
    try {
      const user = await signIn();
      ctx.toast(`Signed in as ${user.email || user.displayName || 'Google'}`, 'good');
    } catch (err) {
      ctx.toast(authErrorMessage(err), 'bad', 5600);
    }
    ctx.rerender();
  });

  root.querySelector('[data-account-sync]')?.addEventListener('click', async () => {
    const res = await syncNow('manual');
    if (res?.error) ctx.toast(res.error, 'warn', 5200);
    else if (!res?.signedIn) ctx.toast('Sign in with Google first', 'info');
    else ctx.toast('Synced — every device is up to date', 'good', 2400);
    ctx.rerender();
  });

  root.querySelector('[data-account-signout]')?.addEventListener('click', async () => {
    const yes = await confirmDialog({
      title: 'Sign out of Google?',
      body: 'Lockin stops syncing on this machine. Your local sessions, plan and settings stay exactly where they are.',
      confirm: 'Sign out',
    });
    if (!yes) return;
    signOut();
    ctx.toast('Signed out — local data untouched', 'info');
    ctx.rerender();
  });

  root.querySelector('[data-walkthrough-replay]')?.addEventListener('click', () => {
    openWalkthrough({ replay: true });
  });

  root.querySelectorAll('[data-profile]').forEach((input) => {
    input.addEventListener('change', () => {
      setProfile({ [input.dataset.profile]: input.value.trim() });
      ctx.toast('Profile saved', 'good', 1600);
    });
  });
  root.querySelectorAll('[data-goal-step]').forEach((btn) => btn.addEventListener('click', () => {
    const step = Number(btn.dataset.goalStep) || 15;
    setSettings({ goalMin: goalMin() + step });
  }));
  const range = root.querySelector('[data-goal-range]');
  range?.addEventListener('change', () => setSettings({ goalMin: Number(range.value) || 120 }));

  root.querySelectorAll('[data-setting]').forEach((box) => box.addEventListener('change', () => {
    const key = box.dataset.setting;
    const value = box.tagName === 'SELECT' ? box.value : box.checked;
    setSettings({ [key]: value });
    if (key === 'tactile' && value) tactile('snap');
    if (key === 'alarmTone') { setSettings({ sound: true }); chime('start', true); }
    if (key === 'guardOn' || key === 'blackout' || key === 'blockApps') {
      if (ctx.forceGuard) ctx.forceGuard();
      if (ctx.syncGuard) ctx.syncGuard();
    }
    if (key === 'guardOn') {
      ctx.toast(box.checked ? 'Guard on' : 'Guard off — the local proxy is released', box.checked ? 'good' : 'warn');
    }
  }));

  root.querySelector('[data-ai-setup]')?.addEventListener('click', () => openAiSetupModal());

  root.querySelector('[data-autostart]')?.addEventListener('change', async (event) => {
    const want = event.currentTarget.checked;
    const actual = await invoke('set_autostart_enabled', { enabled: want });
    autostart = Boolean(actual);
    if (info) info.autostart = autostart;
    ctx.toast(autostart ? 'Lockin will start at login' : 'Launch at login is off', autostart ? 'good' : 'info');
    rerenderLater();
  });

  root.querySelector('[data-export]')?.addEventListener('click', () => {
    const json = exportJSON();
    openModal({
      title: 'Export backup',
      eyebrow: 'Your record',
      width: 620,
      body: `<p class="modal-lead">Copy this JSON somewhere safe. It contains your sessions, plan, tasks, sites and settings — nothing leaves this machine unless you move it.</p>
        <textarea class="code-box" rows="12" readonly data-export-box>${esc(json)}</textarea>`,
      footer: '<button class="btn ghost" data-modal-close>Close</button><button class="btn primary" data-copy>Copy JSON</button>',
      onMount(wrap, api) {
        wrap.querySelector('[data-copy]').addEventListener('click', async () => {
          const box = wrap.querySelector('[data-export-box]');
          try {
            await navigator.clipboard.writeText(box.value);
            ctx.toast('Backup copied to clipboard', 'good');
          } catch (_) {
            box.select();
            const ok = document.execCommand?.('copy');
            ctx.toast(ok ? 'Backup copied to clipboard' : 'Select the text and copy it manually', ok ? 'good' : 'warn');
          }
          api.close();
        });
      },
    });
  });

  root.querySelector('[data-import]')?.addEventListener('click', () => {
    openModal({
      title: 'Import backup',
      eyebrow: 'Your record',
      width: 620,
      body: `<p class="modal-lead">Paste a Lockin backup below. Importing replaces the current record on this machine.</p>
        <textarea class="code-box" rows="12" placeholder='{ "v": 1, "sessions": [ ... ] }' data-import-box></textarea>
        <p class="form-error" data-import-error hidden></p>`,
      footer: '<button class="btn ghost" data-modal-close>Cancel</button><button class="btn primary" data-import-go>Replace with backup</button>',
      onMount(wrap, api) {
        wrap.querySelector('[data-import-go]').addEventListener('click', () => {
          const err = wrap.querySelector('[data-import-error]');
          const text = wrap.querySelector('[data-import-box]').value.trim();
          err.hidden = true;
          if (!text) { err.textContent = 'Paste a backup first.'; err.hidden = false; return; }
          try {
            importJSON(text);
          } catch (e) {
            err.textContent = e?.message || 'That is not a valid Lockin backup.';
            err.hidden = false;
            return;
          }
          api.close();
          if (ctx.forceGuard) ctx.forceGuard();
          if (ctx.syncGuard) ctx.syncGuard();
          ctx.toast('Backup restored', 'good');
        });
      },
    });
  });

  root.querySelector('[data-ics]')?.addEventListener('click', () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(start.getTime() + 14 * 86400000);
    const occs = occurrencesBetween(state().schedules || [], start, end);
    const byDay = new Map();
    for (const occ of occs) {
      const fromMs = Math.max(occ.start.getTime(), start.getTime());
      const toMs = Math.min(occ.end.getTime(), end.getTime());
      if (toMs <= fromMs) continue;
      const dayStart = new Date(fromMs);
      dayStart.setHours(0, 0, 0, 0);
      const key = dateKey(dayStart);
      const mins = (toMs - dayStart.getTime()) / 60000;
      if (mins > 1440) continue;
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push({
        start: Math.round((fromMs - dayStart.getTime()) / 60000),
        end: Math.round(mins),
        name: occ.schedule.name,
        kind: occ.schedule.kind,
      });
    }
    const events = eventsFromModel({ days: [...byDay].map(([date, blocks]) => ({ date, blocks })) });
    const text = buildIcs({ events, calendarName: 'Lockin plan', now });
    const name = `lockin-plan-${dateKey(now)}.ics`;
    openModal({
      title: 'Calendar export',
      eyebrow: 'Next 14 days',
      width: 620,
      body: `<p class="modal-lead">${events.length ? `${events.length} planned block${events.length === 1 ? '' : 's'} in one .ics file. Import it into Google Calendar, Outlook or Apple Calendar.` : 'There are no blocks in the next 14 days yet.'}</p>
        <textarea class="code-box" rows="10" readonly data-ics-box>${esc(text)}</textarea>`,
      footer: `<button class="btn ghost" data-modal-close>Close</button>
        <button class="btn ghost" data-ics-dl ${events.length ? '' : 'disabled'}>${icon('download', 15)} Download .ics</button>
        <button class="btn primary" data-ics-copy ${events.length ? '' : 'disabled'}>Copy .ics</button>`,
      onMount(wrap, api) {
        const box = wrap.querySelector('[data-ics-box]');
        wrap.querySelector('[data-ics-copy]')?.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(box.value);
            ctx.toast('Calendar file copied', 'good');
          } catch (_) {
            box.select();
            ctx.toast(document.execCommand?.('copy') ? 'Calendar file copied' : 'Select the text and copy it', 'good');
          }
          api.close();
        });
        wrap.querySelector('[data-ics-dl]')?.addEventListener('click', () => {
          try {
            const blob = new Blob([box.value], { type: 'text/calendar;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = name;
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            ctx.toast('Calendar file saved to Downloads', 'good');
          } catch (_) {
            ctx.toast('Download blocked — copy the text instead', 'warn');
          }
        });
      },
    });
  });

  root.querySelector('[data-reset]')?.addEventListener('click', async () => {
    const yes = await confirmDialog({
      title: 'Reset everything?',
      body: 'Sessions, tasks, your weekly plan, site list, apps and settings will be erased on this machine. Export a backup first if you might want them back.',
      confirm: 'Erase and start over', danger: true,
    });
    if (!yes) return;
    resetState();
    setUi({ lastRoute: 'today' });
    if (ctx.forceGuard) ctx.forceGuard();
    if (ctx.syncGuard) ctx.syncGuard();
    ctx.toast('Lockin reset — a clean desk', 'info');
    ctx.go('today');
  });

  root.querySelector('[data-about-link]')?.addEventListener('click', () => {
    invoke('open_url', { url: 'https://github.com/rudra-th/Lockin/releases/tag/v4.0.0' });
  });
}

export function tick() {
  /* static */
}
