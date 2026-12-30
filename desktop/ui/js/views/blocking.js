/* Blocking — the control room for the native guard. Everything here maps to
   one rule: what the guard should shut while you are meant to be elsewhere. */

import {
  state, SITE_PRESETS, APP_PRESETS, addSite, removeSite, toggleSite, updateSite,
  blockAllSites, clearManualBlock, blockSite, addApp, removeApp, setSettings,
} from '../store.js';
import { guardStatus, siteVerdict } from '../guard.js';
import { BLOCK } from '../core/enforce.js';
import { invoke } from '../native.js';
import { esc, fmtCountdown, fmtUntil } from '../ui.js';
import { icon } from '../icons.js';

function reasonText(reason) {
  switch (reason) {
    case BLOCK.LIMIT: return 'Daily limit spent';
    case BLOCK.MANUAL: return 'Locked by you';
    case BLOCK.SCHEDULE: return 'Plan block';
    case BLOCK.SESSION: return 'Focus session';
    case BLOCK.SHORTS: return 'Shorts';
    default: return 'Locked';
  }
}

function usageFor(host, status) {
  const day = status?.day;
  const days = status?.usageByDay;
  if (days && day && days[day]) return Number(days[day][host]) || 0;
  return Number(status?.usage?.[host]) || 0;
}

function siteRow(host, entry, now, status) {
  const on = entry.on !== false;
  const verdict = on ? siteVerdict(host, now) : { blocked: false };
  const limit = Number(entry.min) || 0;
  const used = usageFor(host, status);
  const usedMin = used / 60;
  const pct = limit > 0 ? Math.min(1, usedMin / limit) : 0;
  const spent = verdict.blocked && verdict.reason === BLOCK.LIMIT;
  let pill;
  if (!on) pill = '<span class="pill">Paused</span>';
  else if (verdict.blocked) {
    const until = verdict.until ? ` · <span class="tnum" data-until="${verdict.until}" data-fmt="clock">${fmtCountdown(verdict.until - now)}</span>` : '';
    pill = `<span class="pill ${spent ? 'warn' : 'dead'}">${esc(reasonText(verdict.reason))}${until}</span>`;
  } else if (limit > 0) pill = `<span class="pill ${pct > 0.85 ? 'warn' : 'ok'}">${Math.round(usedMin)} / ${limit}m today</span>`;
  else pill = '<span class="pill ok">Allowed</span>';

  const bar = limit > 0
    ? `<div class="usage-bar"><span style="width:${(pct * 100).toFixed(1)}%"></span></div>`
    : '';
  const blockedByYou = Number(entry.until) > now;
  return `<li class="site-row ${on ? '' : 'is-off'} ${verdict.blocked ? 'is-blocked' : ''}" data-host="${esc(host)}">
    <div class="site-mark">${esc(host[0] || '?')}</div>
    <div class="site-main">
      <div class="site-top"><span class="site-host">${esc(host)}</span>${pill}</div>
      <div class="site-sub">${limit > 0 ? `Daily allowance ${limit} min · ${Math.round(usedMin)} min used` : 'No daily limit'}</div>
      ${bar}
    </div>
    <div class="site-actions">
      <label class="limit-field" title="Daily limit in minutes (0 = no limit)">
        <input class="input tnum sm" type="number" min="0" max="1440" step="5" value="${limit}" data-site-limit="${esc(host)}" aria-label="Daily limit for ${esc(host)}">
        <span>min</span>
      </label>
      <button class="btn ghost sm ${blockedByYou ? 'on' : ''}" data-site-block="${esc(host)}" title="Block this site for 25 minutes">${blockedByYou ? `${fmtUntil(Number(entry.until) - now)} left` : 'Block 25m'}</button>
      ${siteToggle(host, on)}
      <button class="icon-btn sm danger-hover" data-site-del="${esc(host)}" aria-label="Remove ${esc(host)}">${icon('trash', 15)}</button>
    </div>
  </li>`;
}

function siteToggle(host, on) {
  return `<label class="switch" title="${on ? 'Watching this site' : 'Paused'}">
    <input type="checkbox" data-site-toggle="${esc(host)}" ${on ? 'checked' : ''}>
    <span class="switch-track"><span class="switch-thumb"></span></span>
  </label>`;
}

function appRow(name) {
  return `<li class="app-row">
    <div class="app-mark">${esc(name.slice(0, 2))}</div>
    <div class="app-name">${esc(name)}<span>.exe</span></div>
    <button class="icon-btn sm danger-hover" data-app-del="${esc(name)}" aria-label="Remove ${esc(name)}">${icon('x', 15)}</button>
  </li>`;
}

function heroHtml(now, status) {
  const s = state();
  const enabled = s.settings.guardOn !== false;
  const active = enabled && Boolean(status?.active);
  const listed = Object.entries(s.sites || {}).filter(([, e]) => e.on !== false).length;
  const spentCount = (status?.limitSpent || []).length;
  const until = active && Number(status?.untilMs) > now
    ? `<div class="gh-until"><span class="gh-until-lbl">Lifts in</span> <span class="tnum" data-until="${status.untilMs}" data-fmt="clock">${fmtCountdown(status.untilMs - now)}</span></div>`
    : '';
  let title;
  let copy;
  if (!enabled) { title = 'Guard is off'; copy = 'Turn the guard on and the proxy, daily limits and app watchdog come back online.'; }
  else if (active) { title = status.blackout ? 'Total blackout is on' : s.manualUntil > now && !s.session ? 'Sites are locked by you' : 'Sites are locked'; copy = status.reason || 'The listed sites are closed until this block ends.'; }
  else { title = 'Standing by'; copy = listed ? 'Everything is set. The moment a focus session, a plan block or a manual lock starts, listed sites close.' : 'Add a site to the list and the guard starts watching it during focus and plan blocks.'; }

  const trackedBlocked = Object.keys(s.sites || {}).filter((host) => {
    const e = s.sites[host];
    return e.on !== false && siteVerdict(host, now).blocked;
  }).length;
  const blockedNow = status?.active ? Math.max(trackedBlocked, status.blackout ? listed : 0) : 0;
  return `<section class="card guard-hero ${enabled ? (active ? 'is-live' : 'is-ready') : 'is-off'}">
    <div class="gh-visual" aria-hidden="true">
      <div class="radar">
        <span class="radar-ring r1"></span><span class="radar-ring r2"></span><span class="radar-ring r3"></span>
        <span class="radar-sweep"></span>
        <span class="radar-core">${icon(active ? 'lock' : enabled ? 'blocking' : 'unlock', 34, 1.5)}</span>
      </div>
    </div>
    <div class="gh-copy">
      <div class="eyebrow"><span class="dot-live ${active ? 'on' : ''}"></span>System-wide guard</div>
      <h2 class="gh-title">${esc(title)}</h2>
      <p class="gh-copy-text">${esc(copy)}</p>
      ${until}
      <div class="gh-stats">
        <div class="gh-stat"><span class="tnum">${listed}</span><small>sites listed</small></div>
        <div class="gh-stat"><span class="tnum">${s.apps.length}</span><small>apps watched</small></div>
        <div class="gh-stat"><span class="tnum">${spentCount}</span><small>limits spent</small></div>
        <div class="gh-stat"><span class="tnum">${blockedNow}</span><small>blocked now</small></div>
      </div>
      <div class="gh-actions">
        <button class="btn primary" data-lockall="25">${icon('lock', 16)} Lock everything · 25m</button>
        <button class="btn ghost" data-lockall="45">45m</button>
        <button class="btn ghost" data-lockall="90">90m</button>
        ${(s.manualUntil > now || Object.values(s.sites || {}).some((e) => Number(e.until) > now)) ? `<button class="btn ghost warn-ghost" data-release>${icon('unlock', 16)} Release manual blocks</button>` : ''}
      </div>
      <div class="gh-meta">
        <span class="gh-meta-item">${icon('globe', 14)} Local proxy <span class="mono">127.0.0.1:${status?.port || '—'}</span></span>
        <span class="gh-meta-item">${icon('layers', 14)} PAC auto-config ${status?.proxySet ? '<span class="ok-text">active</span>' : '<span class="dim-text">idle</span>'}</span>
        <span class="gh-meta-item">${icon('clock', 14)} Resets at local midnight</span>
      </div>
    </div>
  </section>`;
}

export function render(ctx, now = Date.now()) {
  const s = state();
  const status = guardStatus();
  const entries = Object.entries(s.sites || {}).sort((a, b) => Number(b[1].addedAt || 0) - Number(a[1].addedAt || 0));
  const notAdded = SITE_PRESETS.filter((h) => !s.sites?.[h]);
  const siteHtml = entries.length
    ? `<ul class="site-list">${entries.map(([host, entry]) => siteRow(host, entry, now, status)).join('')}</ul>`
    : `<div class="empty"><div class="empty-ico">${icon('globe', 26)}</div><div class="empty-title">No sites on the list yet</div><div class="empty-sub">Add the places you drift to. They close whenever focus, a plan block or a manual lock is on.</div></div>`;
  const appsHtml = s.apps.length
    ? `<ul class="app-list">${s.apps.map(appRow).join('')}</ul>`
    : `<div class="empty small"><div class="empty-ico">${icon('apps', 22)}</div><div class="empty-title">No apps guarded</div><div class="empty-sub">Steam, Discord, a game launcher — anything by process name.</div></div>`;
  const appPresets = APP_PRESETS.filter((p) => !s.apps.some((a) => a.toLowerCase() === p.toLowerCase()));

  return `<div class="page page-blocking">
    <header class="page-head">
      <div>
        <div class="eyebrow">Blocking</div>
        <h1 class="title">Make the internet <span class="soft">say no for you.</span></h1>
        <p class="sub">One guard, enforced below the browser at the system proxy. No extension required for host blocking.</p>
      </div>
      <div class="head-actions">
        <label class="master-switch ${s.settings.guardOn !== false ? 'on' : ''}">
          <span class="ms-copy"><span class="ms-title">Guard</span><span class="ms-state">${s.settings.guardOn !== false ? 'On' : 'Off'}</span></span>
          <input type="checkbox" data-guard-toggle ${s.settings.guardOn !== false ? 'checked' : ''}>
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </label>
      </div>
    </header>
    ${heroHtml(now, status)}
    <div class="blocking-grid stagger">
      <div class="blocking-main">
        <section class="card sites-card">
          <div class="card-head">
            <div><div class="eyebrow">The list</div><h2 class="card-title">Sites that close <span class="count">${entries.length}</span></h2></div>
          </div>
          <form class="site-add" data-form="site-add" autocomplete="off">
            <span class="site-add-ico">${icon('globe', 17)}</span>
            <input class="input" name="host" placeholder="Add a site — e.g. youtube.com" maxlength="120" required>
            <button class="btn primary" type="submit">${icon('plus', 16)} Add site</button>
          </form>
          ${notAdded.length ? `<div class="preset-row"><span class="preset-lbl">Quick add</span>${notAdded.map((h) => `<button class="chip" data-preset-site="${h}">${icon('plus', 12)} ${esc(h.replace(/^www\./, ''))}</button>`).join('')}</div>` : ''}
          ${siteHtml}
          <p class="card-note">${icon('sparkle', 14)} Subdomains are covered automatically — listing <span class="mono">youtube.com</span> also closes <span class="mono">music.youtube.com</span>. Allowances are metered by the guard, per local day.</p>
        </section>
      </div>
      <aside class="blocking-side stagger">
        <section class="card card-pad setting-card">
          <div class="setting-row">
            <div class="setting-copy"><div class="setting-title">${icon('lock', 17)} Total blackout</div><div class="setting-sub">While a focus session, plan block or manual lock runs, close every non-local site — not just the list.</div></div>
            <label class="switch"><input type="checkbox" data-setting="blackout" ${s.settings.blackout ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span></label>
          </div>
        </section>
        <section class="card apps-card">
          <div class="card-head"><div><div class="eyebrow">Watchdog</div><h2 class="card-title">Apps that step away</h2></div>
            <label class="switch" title="Block apps during focus and plan blocks"><input type="checkbox" data-setting="blockApps" ${s.settings.blockApps ? 'checked' : ''}><span class="switch-track"><span class="switch-thumb"></span></span></label>
          </div>
          <p class="apps-intro">${s.settings.blockApps ? 'These processes are ended while a focus session or plan block is running.' : 'App blocking is off — processes are left alone.'}</p>
          <form class="site-add compact" data-form="app-add" autocomplete="off">
            <span class="site-add-ico">${icon('apps', 16)}</span>
            <input class="input" name="app" placeholder="App name, e.g. Steam" maxlength="60" required>
            <button class="btn primary sm" type="submit">Add</button>
          </form>
          ${appPresets.length ? `<div class="preset-row"><span class="preset-lbl">Suggestions</span>${appPresets.map((p) => `<button class="chip" data-preset-app="${p}">${icon('plus', 12)} ${p}</button>`).join('')}</div>` : ''}
          ${appsHtml}
          <p class="card-note">${icon('sparkle', 14)} Matched by process name, case-insensitive. System processes and Lockin itself are never touched.</p>
        </section>
        <section class="card card-pad companion-card">
          <div class="companion-ico">${icon('bolt', 20)}</div>
          <div>
            <div class="setting-title">Shorts &amp; Quiet feeds</div>
            <p class="setting-sub">Blocking individual Shorts or hidden feeds happens inside the page, so it lives in the Lockin browser extension for Chrome and Edge. Host blocking above works without it.</p>
            <button class="btn ghost sm" data-get-ext>${icon('external', 14)} Get the extension</button>
          </div>
        </section>
      </aside>
    </div>
  </div>`;
}

export function mount(ctx, root) {
  const refresh = async () => {
    if (ctx.syncGuard) await ctx.syncGuard();
    ctx.rerender();
  };
  root.querySelector('[data-guard-toggle]')?.addEventListener('change', (event) => {
    const on = event.currentTarget.checked;
    setSettings({ guardOn: on });
    if (ctx.forceGuard) ctx.forceGuard();
    refresh();
    ctx.toast(on ? 'Guard on — sites will close on focus and plan blocks' : 'Guard off — blocking is disabled', on ? 'good' : 'warn');
  });
  root.querySelectorAll('[data-setting]').forEach((box) => box.addEventListener('change', () => {
    setSettings({ [box.dataset.setting]: box.checked });
    if (ctx.forceGuard) ctx.forceGuard();
    refresh();
  }));
  root.querySelectorAll('[data-lockall]').forEach((btn) => btn.addEventListener('click', () => {
    const min = Number(btn.dataset.lockall) || 25;
    blockAllSites(min);
    ctx.toast(`Everything locked for ${min} minutes`, 'good');
  }));
  root.querySelector('[data-release]')?.addEventListener('click', () => {
    clearManualBlock();
    ctx.toast('Manual blocks released', 'info');
  });
  root.querySelector('[data-form="site-add"]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input[name="host"]');
    const host = addSite(input.value);
    if (!host) {
      ctx.toast('That does not look like a site address', 'warn');
      return;
    }
    ctx.toast(`${host} added to the list`, 'good');
  });
  root.querySelectorAll('[data-preset-site]').forEach((btn) => btn.addEventListener('click', () => {
    const host = addSite(btn.dataset.presetSite);
    if (host) ctx.toast(`${host} added to the list`, 'good');
  }));
  root.querySelectorAll('[data-site-toggle]').forEach((box) => box.addEventListener('change', () => toggleSite(box.dataset.siteToggle)));
  root.querySelectorAll('[data-site-limit]').forEach((input) => {
    input.addEventListener('change', () => {
      const host = input.dataset.siteLimit;
      const val = Math.max(0, Math.min(1440, Math.round(Number(input.value) || 0)));
      updateSite(host, { min: val });
      ctx.toast(val ? `${host} limited to ${val} min a day` : `${host} limit removed`, 'info');
    });
  });
  root.querySelectorAll('[data-site-block]').forEach((btn) => btn.addEventListener('click', () => {
    const host = btn.dataset.siteBlock;
    blockSite(host, 25);
    ctx.toast(`${host} locked for 25 minutes`, 'good');
  }));
  root.querySelectorAll('[data-site-del]').forEach((btn) => btn.addEventListener('click', () => {
    removeSite(btn.dataset.siteDel);
    ctx.toast('Site removed', 'info');
  }));
  root.querySelector('[data-form="app-add"]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector('input[name="app"]');
    const name = addApp(input.value);
    if (!name) return;
    ctx.toast(`${name} is now watched`, 'good');
  });
  root.querySelectorAll('[data-preset-app]').forEach((btn) => btn.addEventListener('click', () => {
    addApp(btn.dataset.presetApp);
  }));
  root.querySelectorAll('[data-app-del]').forEach((btn) => btn.addEventListener('click', () => removeApp(btn.dataset.appDel)));
  root.querySelector('[data-get-ext]')?.addEventListener('click', () => {
    invoke('open_url', { url: 'https://github.com/rudra-th/Lockin/releases/tag/v4.0.0' });
    ctx.toast('Opening the Lockin release page', 'info');
  });
}

export function tick() {
  /* countdowns via [data-until] */
}
