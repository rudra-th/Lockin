/* Lockin — Control: the phone side in one place.
   Screen time, app blocking, per-app limits, distraction presets and the
   optional kiosk. Everything here is device-local by design; the synced store
   only holds the kiosk preference. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import { el, fmtMin, parseKey, clockLabel, todayKey } from '../util.js';
import { svg } from '../icons.js';
import { openSheet, hint } from '../ui.js';
import {
  isNative, blockingStatus, saveBlocking, listLaunchableApps,
  saveAppLimits, openAccessibilitySettings, strictStatus, saveStrictPackages,
  nativeStatus, queryUsageToday, queryUsageDaily, openUsageAccessSettings,
  requestWidgetPin, screenWidgets, setScreenWidgetStyle, appIcons,
} from '../native.js';
import { isTrial, trialScreenTime } from '../trial.js';
import { fmtDur, appHue, recentDays } from '../usage-format.js';
import { haptic, slideThumb } from '../motion.js';

export function initControl(Router) {
  Router.register('/control', { mount, unmount });
}

const LIMIT_STEPS = [15, 30, 45, 60, 90, 120, 180];

/* Quick presets: the apps that most often swallow an evening. Only the ones
   actually installed are shown. The list is intentionally conservative — the
   full picker still reaches every launchable app. */
const DISTRACTIONS = [
  {
    group: 'Short videos',
    apps: [
      { pkg: 'com.google.android.youtube', name: 'YouTube' },
      { pkg: 'com.instagram.android', name: 'Instagram' },
      { pkg: 'com.facebook.katana', name: 'Facebook' },
      { pkg: 'com.snapchat.android', name: 'Snapchat' },
      { pkg: 'com.zhiliaoapp.musically', name: 'TikTok' },
      { pkg: 'com.ss.android.ugc.trill', name: 'TikTok' },
    ],
  },
  {
    group: 'Feeds & chat',
    apps: [
      { pkg: 'com.twitter.android', name: 'X' },
      { pkg: 'com.reddit.frontpage', name: 'Reddit' },
      { pkg: 'com.discord', name: 'Discord' },
      { pkg: 'org.telegram.messenger', name: 'Telegram' },
      { pkg: 'com.whatsapp', name: 'WhatsApp' },
    ],
  },
  {
    group: 'Streaming',
    apps: [
      { pkg: 'com.netflix.mediaclient', name: 'Netflix' },
      { pkg: 'com.amazon.avod.media.playback', name: 'Prime Video' },
      { pkg: 'tv.twitch.android.app', name: 'Twitch' },
    ],
  },
];
const OWNER_CMD = 'adb shell dpm set-device-owner com.lockin.app/.LockinDeviceAdminReceiver';
const REMOVE_CMD = 'adb shell dpm remove-active-admin com.lockin.app/.LockinDeviceAdminReceiver';

/* ---------- shared device state ---------- */

let device = null;        // blockingStatus()
let deviceError = false;
let saveError = false;    // the last write to the native service failed
let strict = null;        // strictStatus()
let appList = [];
let appsLoaded = false;

let paints = [];
let cleanup = null;
let refreshing = false;

function appLabel(pkg) {
  const found = appList.find((a) => a.package === pkg);
  if (found) return found.label;
  const tail = String(pkg).split('.').filter(Boolean).pop() || String(pkg);
  return tail.charAt(0).toUpperCase() + tail.slice(1);
}

async function loadApps() {
  appList = await listLaunchableApps();
  appsLoaded = true;
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [st, strictSt] = await Promise.all([blockingStatus(), strictStatus()]);
    if (st) { device = st; deviceError = false; saveError = false; } else { deviceError = true; }
    if (strictSt) strict = strictSt;
    if (!appsLoaded) await loadApps();
    paintAll();
  } finally {
    refreshing = false;
  }
}

function paintAll() {
  for (const paint of paints) {
    try { paint(); } catch (_) { /* one broken card must not blank the screen */ }
  }
}

/* Blocking edits share one queue so quick taps cannot drop each other. */
let blockingSaving = false;
let blockingDirty = false;

async function persistBlocking() {
  if (!device) return;
  if (blockingSaving) { blockingDirty = true; return; }
  blockingSaving = true;
  try {
    do {
      blockingDirty = false;
      const next = await saveBlocking({
        enabled: Boolean(device.enabled),
        always: Boolean(device.always),
        packages: [...device.packages],
      });
      if (!next) {
        saveError = true;
        hint('Could not save app blocking. Try again.');
        const actual = await blockingStatus();
        if (actual) device = actual;
        break;
      }
      saveError = false;
      /* Keep edits made while the save was in flight; take fresh usage. */
      device = {
        ...next,
        enabled: device.enabled,
        always: device.always,
        packages: device.packages,
        limits: device.limits,
      };
      paintAll();
    } while (blockingDirty);
  } finally {
    blockingSaving = false;
    paintAll();
  }
}

/* Limit edits use their own queue; the native keys do not overlap. */
let limitsSaving = false;
let limitsDirty = false;

async function persistLimits() {
  if (!device) return;
  if (limitsSaving) { limitsDirty = true; return; }
  limitsSaving = true;
  try {
    do {
      limitsDirty = false;
      const next = await saveAppLimits({ ...device.limits });
      if (!next) {
        hint('Could not save that limit. Try again.');
        const actual = await blockingStatus();
        if (actual) device = actual;
        break;
      }
      device = {
        ...next,
        enabled: device.enabled,
        packages: device.packages,
        limits: device.limits,
      };
      paintAll();
    } while (limitsDirty);
  } finally {
    limitsSaving = false;
    paintAll();
  }
}

function setLimit(pkg, minutes) {
  if (!device) return;
  const limits = { ...device.limits };
  if (minutes > 0) limits[pkg] = minutes;
  else delete limits[pkg];
  device = { ...device, limits };
  paintAll();
  persistLimits();
}

/* ---------- screens ---------- *
   Control is a hub, the way You is: the summary you came for, then one row
   per room. Each room is a normal page with a back row, so the hardware back
   gesture and the back row mean the same thing. */

const SECTIONS = [
  { id: 'blocking', label: 'App blocking', icon: 'lock', sub: 'Covered all day, or during focus' },
  { id: 'limits', label: 'Daily limits', icon: 'target', sub: 'An allowance for one app' },
  { id: 'distractions', label: 'Distractions', icon: 'broom', sub: 'The usual time sinks, in one tap' },
  { id: 'kiosk', label: 'Kiosk', icon: 'shield', sub: 'One screen during sessions' },
  { id: 'widget', label: 'Screen time widget', icon: 'grid', sub: 'Today on your home screen' },
];

function menuRow(meta) {
  return el('button', {
    class: 'menu-row', type: 'button',
    onclick: () => Router.go(`/control?section=${meta.id}`),
  },
    el('span', { class: 'menu-icon' }, svg(meta.icon, 18)),
    el('span', { class: 'menu-txt' }, el('b', {}, meta.label), el('span', {}, meta.sub)),
    el('span', { class: 'menu-go', innerHTML: svg('chevR', 16) }),
  );
}

function hub() {
  const screen = phoneHero();
  cleanup = () => screen.cleanup();

  return el('section', { class: 'view-anim stagger' },
    el('div', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h1', {}, 'Phone')),
      el('button', {
        class: 'iconbtn', 'aria-label': 'Refresh device state',
        onclick: () => { refresh(); screen.load(); },
      }, svg('refresh', 17)),
    ),
    screen.node,
    el('div', { class: 'menu' }, SECTIONS.map(menuRow)),
  );
}

function sectionScreen(meta) {
  /* The page heading names the room, so the card inside it does not repeat
     the name in a second, smaller heading. */
  const bare = { head: false };
  const cards = {
    blocking: [blockingCard(bare)],
    limits: [limitsCard(bare)],
    distractions: [distractionCard(bare)],
    kiosk: [strictCard(bare)],
    widget: [widgetCard(bare)],
  }[meta.id] || [];

  paints = cards.map((card) => card.paint).filter(Boolean);

  return el('section', { class: 'view-anim stagger' },
    el('button', {
      class: 'backrow', type: 'button', onclick: () => Router.back('/control'),
    }, svg('chevL', 16), 'Phone'),
    el('header', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h1', {}, meta.label)),
    ),
    cards.map((card) => card.node).filter(Boolean),
  );
}

function webScreen() {
  const screen = isTrial ? phoneHero() : null;
  if (screen) cleanup = () => screen.cleanup();

  return el('section', { class: 'view-anim stagger' },
    el('div', { class: 'app-head' },
      el('div', { class: 'grow' }, el('h1', {}, 'Phone')),
    ),
    screen ? screen.node : null,
    webCard(),
  );
}

function mount(host, params = {}) {
  paints = [];
  cleanup = null;

  const meta = isNative ? SECTIONS.find((s) => s.id === params.section) : null;
  if (!isNative) host.append(webScreen());
  else host.append(meta ? sectionScreen(meta) : hub());

  const onVisible = () => { if (!document.hidden) refresh(); };
  addEventListener('visibilitychange', onVisible);
  const stop = cleanup;
  cleanup = () => {
    removeEventListener('visibilitychange', onVisible);
    if (stop) stop();
  };

  refresh();
}

function unmount() {
  if (cleanup) cleanup();
  cleanup = null;
  paints = [];
}

/* ---------- screen time ---------- */

function lastSeven(rows) {
  return recentDays(rows, 7);
}

function phoneHero() {
  const node = el('div', { class: 'phone-hero' });
  let data = { loading: true, usageOn: isNative || isTrial, week: [], apps: [], demo: isTrial };
  let busy = false;

  function fmtDay(day) {
    const d = parseKey(day);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Today';
    return d.toLocaleDateString(undefined, { weekday: 'short' });
  }

  function paint() {
    const { week, apps, demo, usageOn, loading } = data;
    const head = el('div', { class: 'phone-hero-head' },
      el('span', { class: 'eyebrow' }, 'Screen time'),
      usageOn
        ? el('a', {
            class: 'more-link',
            href: '#/screen-time',
            onclick: (ev) => { ev.preventDefault(); Router.go('/screen-time'); },
            'aria-label': 'Open screen time details for the past 30 days',
          }, 'More', svg('chevR', 14))
        : el('span', { class: 'ctl-tag' }, loading ? '…' : 'Off'),
    );

    if (!usageOn) {
      node.replaceChildren(
        head,
        el('div', { class: 'empty-state' },
          el('b', {}, 'Usage access is off'),
          el('p', {}, 'Android shares per-app foreground time only with apps you allow. Lockin reads the app name and the minutes — never page content, text or keystrokes.'),
          el('button', {
            class: 'btn btn-primary btn-block',
            onclick: () => openUsageAccessSettings(),
          }, 'Open usage access')),
      );
      return;
    }

    const days = lastSeven(week);
    const todayMs = days[days.length - 1].ms || apps.reduce((n, row) => n + row.ms, 0);
    const max = Math.max(...days.map((row) => row.ms), 1);
    const previous = days.slice(0, -1).filter((row) => row.ms > 0);
    const average = previous.length
      ? previous.reduce((n, row) => n + row.ms, 0) / previous.length
      : 0;
    const diff = average && todayMs ? todayMs - average : 0;
    const deltaText = !average || !todayMs
      ? 'No week to compare yet'
      : Math.abs(diff) < 10 * 60000
        ? 'About your 7-day average'
        : `${fmtDur(Math.abs(diff))} ${diff > 0 ? 'above' : 'below'} your 7-day average`;

    const chartLabel = `Daily screen time: ${days.map((row) => `${fmtDay(row.day)} ${fmtDur(row.ms)}`).join(', ')}.`;
    const chart = el('div', {
      class: 'day-chart', role: 'img', 'aria-label': chartLabel,
    }, days.map((row, i) => {
      const today = i === days.length - 1;
      const pct = Math.max(6, Math.round((row.ms / max) * 100));
      return el('div', {
        class: `day-col${today ? ' is-today' : ''}`,
        title: `${fmtDay(row.day)} · ${fmtDur(row.ms)}`,
      },
        el('i', { class: 'day-bar', style: `height:${pct}%` }),
        el('span', {}, today ? 'Today' : fmtDay(row.day).slice(0, 2)));
    }));

    const top = apps.slice(0, 3);
    const appMax = Math.max(...top.map((row) => row.ms), 1);
    const most = top.length
      ? el('div', {}, top.map((row) => {
        const label = String(row.label || row.package || 'App');
        const pct = Math.max(4, Math.round((row.ms / appMax) * 100));
        return el('div', { class: 'app-line' },
          el('span', {
            class: 'app-badge', style: `--h:${appHue(label)}`,
            'aria-hidden': 'true',
          }, label.charAt(0).toUpperCase()),
          el('span', { class: 'app-name' }, label),
          el('span', { class: 'app-time' }, fmtDur(row.ms)),
          el('span', {
            class: 'app-track', role: 'progressbar',
            'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct),
            'aria-label': `${label}: ${fmtDur(row.ms)} today`,
          }, el('i', { style: `width:${pct}%` })));
      }))
      : el('p', { class: 'muted', style: 'margin:8px 0 0' }, 'No foreground time yet today. Pick up the phone and this fills in.');

    node.replaceChildren(
      head,
      el('div', { class: 'phone-total' },
        el('b', {}, todayMs ? fmtDur(todayMs) : '0m'),
        el('span', {}, 'today')),
      el('p', { class: `phone-delta${diff > 0 ? ' is-up' : ''}` }, deltaText),
      chart,
      el('div', { class: 'chart-foot' },
        el('span', {}, 'Last 7 days'),
        el('span', {}, demo ? 'Demo data' : average ? `avg ${fmtDur(average)}` : '')),
      el('div', { class: 'most-head' },
        el('b', {}, 'Most used'),
        el('span', {}, 'Today')),
      most,
    );
  }

  async function load() {
    if (busy) return;
    busy = true;
    try {
      if (isTrial) {
        const demo = trialScreenTime();
        data = { loading: false, usageOn: true, week: demo.week, apps: demo.apps, demo: true };
      } else if (isNative) {
        const [status, today, week] = await Promise.all([
          nativeStatus(), queryUsageToday(), queryUsageDaily(7),
        ]);
        data = {
          loading: false, usageOn: Boolean(status?.usage),
          week, apps: today, demo: false,
        };
      } else {
        data = { loading: false, usageOn: false, week: [], apps: [], demo: false };
      }
      paint();
    } finally {
      busy = false;
    }
  }

  paint();
  setTimeout(load, 0);

  const onVisible = () => {
    if (!document.contains(node)) { removeEventListener('visibilitychange', onVisible); return; }
    if (!document.hidden) load();
  };
  addEventListener('visibilitychange', onVisible);

  return {
    node,
    load,
    cleanup: () => removeEventListener('visibilitychange', onVisible),
  };
}

/* ---------- app blocking ---------- */

/* The card is the state, not the editor: one switch, one sentence that says
   what is happening right now, and the apps that are covered. Choosing apps
   happens in a sheet, because a list of every app belongs in its own room. */
function blockingCard(opts = {}) {
  const headTag = el('span', { class: 'ctl-tag' }, 'During focus');

  const master = el('button', {
    class: 'switch', role: 'switch', 'aria-checked': 'false',
    'aria-label': 'Block selected apps during focus',
    onclick: () => {
      if (!device) return;
      device = { ...device, enabled: !device.enabled };
      haptic(6);
      paintAll();
      persistBlocking();
    },
  });

  const statusText = el('span', { class: 'ctl-status-text' });
  const statusBtn = el('button', { class: 'ctl-inline-btn', type: 'button', hidden: true });
  const status = el('div', { class: 'ctl-status' },
    el('i', { class: 'ctl-status-dot', 'aria-hidden': 'true' }),
    statusText,
    statusBtn);

  /* When blocking applies. Two answers, one row — a schedule editor would be
     a second app, and the schedule already lives on its own tab. */
  const modeSeg = el('div', {
    class: 'segmented ctl-mode', role: 'group', 'aria-label': 'When chosen apps are blocked',
  }, [
    ['focus', 'During focus'],
    ['always', 'Always on'],
  ].map(([id, label]) => el('button', {
    class: 'seg-btn', type: 'button', 'data-mode': id,
    'aria-pressed': String(id === 'focus'),
    onclick: () => setMode(id),
  }, label)));

  const masterSub = el('span', {}, 'During schedule blocks and Study Mode.');

  function setMode(mode) {
    if (!device) return;
    const always = mode === 'always';
    if (Boolean(device.always) === always) return;
    device = { ...device, always };
    haptic(6);
    paintAll();
    persistBlocking();
  }

  const count = el('span', { class: 'blocking-count' }, 'None yet');
  const picked = el('div', { class: 'app-picked', role: 'group', 'aria-label': 'Apps to block' });
  const choose = el('button', {
    class: 'btn btn-subtle btn-block', type: 'button',
    onclick: () => openBlockPicker(),
  }, svg('grid', 16), 'Choose apps');

  /* Chips that just appeared animate in; the ones already there stay still. */
  let shown = new Set();

  function togglePackage(pkg) {
    if (!device) return;
    const set = new Set(device.packages);
    if (set.has(pkg)) set.delete(pkg); else set.add(pkg);
    device = { ...device, packages: [...set] };
    haptic(4);
    paintAll();
    persistBlocking();
  }

  function openBlockPicker() {
    openSheet('Apps to block', (close) => {
      const search = el('input', {
        class: 'inp', type: 'search', placeholder: 'Search apps',
        'aria-label': 'Search apps to block', autocomplete: 'off', spellcheck: 'false',
      });
      const list = el('div', {
        class: 'app-list sheet-app-list', role: 'group', 'aria-label': 'Every app on this phone',
      });
      const wrap = el('div', { class: 'app-list-wrap' }, list);
      const done = el('button', { class: 'btn btn-primary btn-block', type: 'button' });
      done.onclick = () => close();

      let q = '';
      let first = true;

      function summary() {
        const n = device?.packages?.length || 0;
        done.textContent = n ? `Done · ${n} blocked` : 'Done';
      }

      function render() {
        const scroll = list.scrollTop;
        list.replaceChildren();
        if (!appsLoaded) {
          list.append(el('p', { class: 'app-empty' }, 'Reading installed apps…'));
          return;
        }
        const matches = appList.filter((app) => !q
          || app.label.toLowerCase().includes(q)
          || app.package.toLowerCase().includes(q));
        if (!matches.length) {
          list.append(el('p', { class: 'app-empty' },
            appList.length ? 'No app matches that.' : 'No launchable apps found.'));
          return;
        }

        const chosen = new Set(device?.packages || []);
        matches.slice(0, 60).forEach((app, i) => {
          const on = chosen.has(app.package);
          const row = el('button', {
            class: `app-row${on ? ' on' : ''}${first ? ' is-in' : ''}`,
            type: 'button',
            'aria-pressed': String(on),
            title: app.package,
            ...(first ? { style: `--i:${Math.min(i, 14)}` } : {}),
          },
            el('span', { class: 'app-check' }, on ? svg('check', 13) : ''),
            el('span', { class: 'app-name' }, app.label));

          row.onclick = () => {
            togglePackage(app.package);
            const now = new Set(device?.packages || []);
            const next = now.has(app.package);
            row.classList.toggle('on', next);
            row.setAttribute('aria-pressed', String(next));
            row.querySelector('.app-check').replaceChildren(next ? svg('check', 13) : '');
            summary();
          };
          list.append(row);
        });

        if (matches.length > 60) {
          list.append(el('p', { class: 'app-empty' },
            `${matches.length - 60} more — keep typing to narrow the list.`));
        }
        list.scrollTop = scroll;
        first = false;
      }

      search.oninput = () => {
        q = search.value.trim().toLowerCase();
        first = false;
        render();
      };
      search.onkeydown = (ev) => { if (ev.key === 'Enter') ev.preventDefault(); };
      render();
      summary();

      const note = el('p', { class: 'tiny sheet-note' },
        device?.service
          ? 'Covered whenever a schedule block or Study Mode is running.'
          : 'The accessibility service is off, so nothing is covered yet.');
      note.classList.toggle('warn', Boolean(device) && !device.service);

      return [
        el('p', { class: 'sheet-lede' }, 'Pick the apps that should disappear while you study.'),
        search, wrap, done, note,
      ];
    });
  }

  function renderPicked(pkgs) {
    picked.replaceChildren();
    if (!device) {
      shown = new Set();
      picked.append(el('p', { class: 'app-picked-empty' }, 'Reading blocking state…'));
      return;
    }
    if (!pkgs.length) {
      shown = new Set();
      picked.append(el('p', { class: 'app-picked-empty' },
        'Nothing chosen — no app is covered.'));
      return;
    }
    const next = new Set();
    for (const pkg of pkgs) {
      const label = appLabel(pkg);
      const fresh = !shown.has(pkg);
      if (fresh) next.add(pkg); else next.add(pkg);
      picked.append(el('button', {
        class: `app-pick-chip${fresh ? ' is-new' : ''}`,
        type: 'button', title: pkg,
        'aria-label': `Stop blocking ${label}`,
        onclick: () => togglePackage(pkg),
      }, el('span', {}, label), svg('x', 11)));
    }
    shown = next;
  }

  function paint() {
    const ready = Boolean(device);
    const pkgs = device?.packages || [];
    const always = Boolean(device?.always);
    const live = Boolean(ready && device.service && device.enabled
      && pkgs.length && (always || device.active));

    master.setAttribute('aria-checked', String(Boolean(device?.enabled)));
    master.disabled = !ready;

    headTag.textContent = always ? 'Always on' : live ? 'Covering' : 'During focus';
    headTag.classList.toggle('is-live', live);
    masterSub.textContent = always
      ? 'Every chosen app, all day. No window to wait for.'
      : 'During schedule blocks and Study Mode.';
    [...modeSeg.querySelectorAll('.seg-btn')].forEach((btn) => {
      btn.setAttribute('aria-pressed', String((btn.dataset.mode === 'always') === always));
    });
    slideThumb(modeSeg);

    count.textContent = pkgs.length
      ? `${pkgs.length} ${pkgs.length === 1 ? 'app' : 'apps'}`
      : 'None yet';

    let text;
    let warn = false;
    let action = null;
    if (deviceError) {
      text = 'Could not read the blocking state.';
      warn = true;
      action = { label: 'Retry', run: () => refresh() };
    } else if (!ready) {
      text = 'Reading blocking status…';
    } else if (saveError) {
      text = 'Could not save that change.';
      warn = true;
    } else if (!device.service) {
      text = 'Accessibility is off — nothing is blocked.';
      warn = true;
      action = { label: 'Turn on', run: () => openAccessibilitySettings() };
    } else if (!device.enabled) {
      text = 'Service on. Blocking is off.';
    } else if (!pkgs.length) {
      text = 'No apps chosen yet.';
      action = { label: 'Choose', run: () => openBlockPicker() };
    } else if (always) {
      text = 'Covered all day, wherever you go.';
    } else if (device.active) {
      text = `Covering ${device.active.label} until ${clockLabel(device.active.end)}.`;
    } else if (device.next) {
      text = `Next: ${device.next.label}, ${new Date(device.next.start).toLocaleDateString([], { weekday: 'short' })} ${clockLabel(device.next.start)}.`;
    } else {
      text = 'No focus windows in the next 14 days.';
    }

    statusText.textContent = text;
    status.classList.toggle('is-warn', warn);
    status.classList.toggle('is-live', live);

    if (action) {
      statusBtn.hidden = false;
      statusBtn.textContent = action.label;
      statusBtn.onclick = action.run;
    } else {
      statusBtn.hidden = true;
      statusBtn.onclick = null;
    }

    renderPicked(pkgs);
  }

  const node = el('div', { class: 'card ctl-blocking' },
    opts.head !== false ? el('div', { class: 'ctl-card-head' },
      el('h2', { class: 'blocking-head' }, svg('lock', 16), el('span', {}, 'App blocking')),
      headTag) : null,
    el('div', { class: 'ctl-master' },
      el('div', { class: 'ctl-master-icon' }, svg('shield', 21)),
      el('div', { class: 'ctl-master-txt' },
        el('b', {}, 'Block selected apps'),
        masterSub),
      master),
    el('div', { class: 'ctl-when' },
      el('span', { class: 'ctl-when-label' }, 'When'),
      modeSeg),
    status,
    el('div', { class: 'ctl-apps-block' },
      el('div', { class: 'ctl-apps-head' },
        el('b', {}, 'Blocked apps'), count),
      picked,
      choose));

  return { node, paint };
}

/* ---------- daily limits ---------- */

function limitsCard(opts = {}) {
  const body = el('div', { class: 'ctl-limits' });
  const empty = el('p', { class: 'ctl-empty-line' }, 'No daily limits yet.');
  const pickBtn = el('button', {
    class: 'btn btn-subtle btn-block', type: 'button',
    onclick: () => openLimitPicker(),
  }, svg('plus', 16), 'Add a limit');
  const serviceNote = el('p', { class: 'tiny ctl-note warn' },
    'Accessibility is off, so limits cannot count. Turn it on in App blocking.');

  /* Rows are reused so a stepped allowance slides instead of rebuilding. */
  const rows = new Map();

  function stepLimit(pkg, dir) {
    if (!device) return;
    const current = device.limits[pkg] || 0;
    let idx = LIMIT_STEPS.indexOf(current);
    if (idx < 0) idx = LIMIT_STEPS.findIndex((v) => v >= current);
    if (idx < 0) idx = LIMIT_STEPS.length - 1;
    let next;
    if (dir > 0) next = LIMIT_STEPS[Math.min(LIMIT_STEPS.length - 1, idx + 1)];
    else next = idx <= 0 ? 0 : LIMIT_STEPS[idx - 1];
    haptic(4);
    setLimit(pkg, next);
  }

  function makeRow(pkg) {
    const name = el('b');
    const time = el('span', { class: 'ctl-limit-time' });
    const meter = el('i');
    const bar = el('div', {
      class: 'ctl-limit-meter', role: 'progressbar',
      'aria-valuemin': '0', 'aria-valuemax': '100',
    }, meter);
    const cap = el('span', { class: 'ctl-limit-cap' });
    const val = el('span', { class: 'ctl-limit-val' });
    const node = el('div', { class: 'ctl-limit' },
      el('div', { class: 'ctl-limit-top' }, name, time),
      bar,
      el('div', { class: 'ctl-limit-controls' },
        cap,
        el('button', {
          class: 'ctl-mini', 'aria-label': `Fewer minutes for ${appLabel(pkg)}`,
          onclick: () => stepLimit(pkg, -1),
        }, svg('minus', 14)),
        val,
        el('button', {
          class: 'ctl-mini', 'aria-label': `More minutes for ${appLabel(pkg)}`,
          onclick: () => stepLimit(pkg, 1),
        }, svg('plus', 14)),
        el('button', {
          class: 'ctl-mini ctl-off', 'aria-label': `Remove the ${appLabel(pkg)} limit`,
          onclick: () => setLimit(pkg, 0),
        }, svg('x', 13))));
    return { node, name, time, meter, bar, cap, val };
  }

  function openLimitPicker() {
    if (!device) return;
    openSheet('Add a daily limit', (close) => {
      const search = el('input', {
        class: 'inp', type: 'search', placeholder: 'Search apps',
        'aria-label': 'Search apps for a limit', autocomplete: 'off', spellcheck: 'false',
      });
      const list = el('div', {
        class: 'app-list sheet-app-list', role: 'group', 'aria-label': 'Apps to limit',
      });
      const wrap = el('div', { class: 'app-list-wrap' }, list);
      const done = el('button', { class: 'btn btn-primary btn-block', type: 'button' }, 'Done');
      done.onclick = () => close();

      let q = '';
      let first = true;

      function render() {
        const scroll = list.scrollTop;
        list.replaceChildren();
        if (!appsLoaded) {
          list.append(el('p', { class: 'app-empty' }, 'Reading installed apps…'));
          return;
        }
        const matches = appList.filter((app) => !q
          || app.label.toLowerCase().includes(q)
          || app.package.toLowerCase().includes(q));
        if (!matches.length) {
          list.append(el('p', { class: 'app-empty' }, 'No app matches that.'));
          return;
        }
        matches.slice(0, 60).forEach((app, i) => {
          const limit = device?.limits?.[app.package] || 0;
          const row = el('button', {
            class: `app-row${limit ? ' on' : ''}${first ? ' is-in' : ''}`,
            type: 'button',
            'aria-pressed': String(Boolean(limit)),
            title: app.package,
            ...(first ? { style: `--i:${Math.min(i, 14)}` } : {}),
          },
            el('span', { class: 'app-check' }, limit ? svg('check', 13) : ''),
            el('span', { class: 'app-name' }, app.label),
            el('span', { class: 'app-limit-tag' }, limit ? fmtMin(limit) : ''));
          row.onclick = () => {
            haptic(4);
            setLimit(app.package, limit ? 0 : 30);
            render();
          };
          list.append(row);
        });
        if (matches.length > 60) {
          list.append(el('p', { class: 'app-empty' },
            `${matches.length - 60} more — keep typing to narrow the list.`));
        }
        list.scrollTop = scroll;
        first = false;
      }

      search.oninput = () => {
        q = search.value.trim().toLowerCase();
        first = false;
        render();
      };
      render();

      return [
        el('p', { class: 'sheet-lede' },
          'Tap an app to start at 30 minutes. Fine-tune the allowance on the card.'),
        search, wrap, done,
      ];
    });
  }

  function paint() {
    body.replaceChildren();

    if (!device) {
      body.append(el('p', { class: 'app-empty' }, 'Reading limits…'));
    } else {
      const entries = Object.entries(device.limits).sort((a, b) => {
        const pa = (device.usage[a[0]] || 0) / (a[1] * 60000);
        const pb = (device.usage[b[0]] || 0) / (b[1] * 60000);
        return pb - pa;
      });

      if (!entries.length) body.append(empty);

      for (const [pkg, limit] of entries) {
        let row = rows.get(pkg);
        if (!row) { row = makeRow(pkg); rows.set(pkg, row); }

        const used = device.usage[pkg] || 0;
        const ratio = Math.min(1, used / Math.max(1, limit * 60000));
        const over = used >= limit * 60000;
        const label = appLabel(pkg);

        row.node.classList.toggle('is-over', over);
        row.name.textContent = label;
        row.time.replaceChildren(el('b', {}, fmtDur(used)), ` / ${fmtMin(limit)}`);
        row.bar.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
        row.bar.setAttribute('aria-label', `${label}: ${fmtDur(used)} of ${fmtMin(limit)} used today`);
        row.meter.style.width = `${Math.max(2, ratio * 100)}%`;
        row.meter.classList.toggle('is-warn', ratio >= 0.8);
        row.cap.textContent = over ? 'Over limit' : 'Allowance';
        row.val.textContent = fmtMin(limit);
        body.append(row.node);
      }

      const keep = new Set(entries.map(([pkg]) => pkg));
      for (const [pkg, row] of rows) {
        if (!keep.has(pkg)) { row.node.remove(); rows.delete(pkg); }
      }
    }

    serviceNote.hidden = !device || Boolean(device.service);
    pickBtn.disabled = !device;
  }

  const node = el('div', { class: 'card' },
    opts.head !== false ? el('div', { class: 'ctl-card-head' },
      el('h2', { class: 'blocking-head' }, svg('clock', 16), el('span', {}, 'Daily limits')),
      el('span', { class: 'ctl-tag' }, 'Per app')) : null,
    body,
    pickBtn,
    serviceNote);

  return { node, paint };
}


/* ---------- distraction presets ---------- */

function installedPresets() {
  return DISTRACTIONS
    .map((section) => ({
      group: section.group,
      apps: section.apps
        .filter((app) => appList.some((a) => a.package === app.pkg))
        .filter((app, i, list) => list.findIndex((x) => x.name === app.name) === i),
    }))
    .filter((section) => section.apps.length);
}

/* Three rows instead of twelve chips: a group is the unit of intent, and the
   app sheet is where one single app is chosen. */
function distractionCard(opts = {}) {
  const tag = el('span', { class: 'native-pill' }, 'None');
  const list = el('div', { class: 'ctl-preset-list' });
  const allBtn = el('button', { class: 'btn btn-subtle btn-block', type: 'button' });

  function apply(packages, enable, message) {
    device = { ...device, packages, enabled: enable ? true : device.enabled };
    haptic(5);
    paintAll();
    persistBlocking();
    hint(message);
  }

  function toggleSection(section) {
    if (!device) return;
    const set = new Set(device.packages);
    const total = section.apps.length;
    const on = section.apps.filter((a) => set.has(a.pkg)).length;
    const clearing = on === total;
    section.apps.forEach((a) => {
      if (clearing) set.delete(a.pkg); else set.add(a.pkg);
    });
    apply([...set], !clearing,
      clearing ? `${section.group} lifted.` : `${section.group} is covered in focus.`);
  }

  function toggleAll(sections) {
    if (!device) return;
    const set = new Set(device.packages);
    const total = sections.reduce((n, s) => n + s.apps.length, 0);
    const on = sections.reduce((n, s) => n + s.apps.filter((a) => set.has(a.pkg)).length, 0);
    const clearing = total > 0 && on === total;
    sections.forEach((s) => s.apps.forEach((a) => {
      if (clearing) set.delete(a.pkg); else set.add(a.pkg);
    }));
    apply([...set], !clearing,
      clearing ? 'Every group lifted.' : 'Every distraction group is covered.');
  }

  function paint() {
    const sections = installedPresets();
    const total = sections.reduce((n, s) => n + s.apps.length, 0);
    const chosen = sections.reduce(
      (n, s) => n + s.apps.filter((a) => device?.packages?.includes(a.pkg)).length, 0);

    tag.textContent = chosen ? `${chosen} of ${total}` : 'None';
    tag.classList.toggle('on', chosen > 0);

    list.replaceChildren();
    if (!sections.length) {
      list.append(el('p', { class: 'ctl-empty-line' }, appsLoaded
        ? 'None of the usual distraction apps are installed.'
        : 'Reading installed apps…'));
    } else {
      for (const section of sections) {
        const count = section.apps.filter(
          (a) => device?.packages?.includes(a.pkg)).length;
        const all = count === section.apps.length;
        list.append(el('button', {
          class: `ctl-preset-row${all ? ' is-on' : count ? ' is-part' : ''}`,
          type: 'button',
          'aria-pressed': String(all),
          'aria-label': `${all ? 'Stop blocking' : 'Block'} ${section.group}`,
          onclick: () => toggleSection(section),
        },
          el('span', { class: 'ctl-preset-name' }, section.group),
          el('span', { class: 'ctl-preset-meta' },
            all ? `All ${count}` : count
              ? `${count} of ${section.apps.length}`
              : 'Off'),
          el('span', {
            class: 'ctl-check',
            'aria-hidden': 'true',
          }, all ? svg('check', 12) : count ? el('i') : '')));
      }
    }

    allBtn.hidden = !sections.length;
    allBtn.textContent = total && chosen === total ? 'Lift every group' : `Cover all ${total}`;
    allBtn.disabled = !device || !total;
  }

  allBtn.onclick = () => toggleAll(installedPresets());

  const node = el('div', { class: 'card' },
    opts.head !== false ? el('div', { class: 'ctl-card-head' },
      el('h2', { class: 'blocking-head' }, svg('film', 16), el('span', {}, 'Distraction apps')),
      tag) : null,
    list,
    allBtn,
    el('p', { class: 'tiny ctl-note' },
      'Android covers the whole app, not one page — Lockin never reads screen content.'));

  return { node, paint };
}


/* ---------- optional kiosk ---------- */

function strictCard(opts = {}) {
  const pillEl = el('span', { class: 'native-pill' }, 'Reading…');
  const liveRow = el('div', { class: 'ctl-live is-idle' },
    el('i', { class: 'ctl-live-dot' }),
    el('span', { class: 'ctl-live-text' }, 'Reading kiosk…'));
  const chipsEl = el('div', { class: 'ctl-chips' });
  const allowCount = el('span', { class: 'blocking-count' }, '0 allowed');
  const setupBody = el('div');
  const setup = el('details', { class: 'ctl-setup' }, el('summary', {}, 'Set up a real kiosk (one time)'), setupBody);

  const kioskSwitch = el('button', {
    class: 'switch', role: 'switch',
    'aria-checked': String(Boolean(Store.state.settings.kiosk)),
    'aria-label': 'Use kiosk mode during sessions',
    onclick: () => {
      const next = !Store.state.settings.kiosk;
      Store.set((s) => { s.settings.kiosk = next; });
      kioskSwitch.setAttribute('aria-checked', String(next));
      if (next && !strict?.deviceOwner) {
        hint('Kiosk not set up — Android will still let you press Home.');
      }
      if (next && strict && strict.packages.length === 0) {
        hint('No apps allowed yet — only Lockin will open.');
      }
      paintAll();
    },
  });

  const chooseBtn = el('button', {
    class: 'btn btn-subtle btn-block',
    onclick: () => openStrictPicker(),
  }, svg('grid', 16), 'Choose allowed apps');

  let saving = false;
  let pending = null;

  async function persist(list) {
    pending = [...list];
    strict = { ...(strict || {}), packages: [...list] };
    paintAll();
    if (saving) return;
    saving = true;
    while (pending) {
      const next = pending;
      pending = null;
      const res = await saveStrictPackages(next);
      if (!res) {
        hint('Could not save the allowlist. Try again.');
        break;
      }
      strict = { ...res, packages: pending ? strict.packages : res.packages };
      paintAll();
    }
    saving = false;
    paintAll();
  }

  function openStrictPicker() {
    openSheet('Allowed in the kiosk', (close) => {
      const search = el('input', {
        class: 'inp', type: 'search', placeholder: 'Search apps',
        'aria-label': 'Search allowed apps', autocomplete: 'off', spellcheck: 'false',
      });
      const list = el('div', {
        class: 'app-list sheet-app-list', role: 'group', 'aria-label': 'Allowed apps',
      });
      const wrap = el('div', { class: 'app-list-wrap' }, list);
      const done = el('button', { class: 'btn btn-primary btn-block', type: 'button' }, 'Done');
      done.onclick = () => close();

      let q = '';
      let first = true;
      function render() {
        list.replaceChildren();
        if (!appsLoaded) {
          list.append(el('p', { class: 'app-empty' }, 'Reading installed apps…'));
          return;
        }
        const matches = appList.filter((app) => !q
          || app.label.toLowerCase().includes(q)
          || app.package.toLowerCase().includes(q));
        if (!matches.length) {
          list.append(el('p', { class: 'app-empty' }, 'No app matches that.'));
          return;
        }
        const chosen = new Set(strict?.packages || []);
        for (const app of matches.slice(0, 60)) {
          const on = chosen.has(app.package);
          list.append(el('button', {
            class: `app-row${on ? ' on' : ''}${first ? ' is-in' : ''}`,
            type: 'button',
            'aria-pressed': String(on),
            title: app.package,
            ...(first ? { style: `--i:${Math.min(matches.indexOf(app), 14)}` } : {}),
            onclick: () => {
              const set = new Set(strict?.packages || []);
              if (set.has(app.package)) set.delete(app.package); else set.add(app.package);
              haptic(4);
              persist([...set]);
              render();
            },
          },
            el('span', { class: 'app-check' }, on ? svg('check', 13) : ''),
            el('span', { class: 'app-name' }, app.label)));
        }
        first = false;
      }

      search.oninput = () => { q = search.value.trim().toLowerCase(); first = false; render(); };
      render();
      return [
        el('p', { class: 'sheet-lede' },
          'Lockin is always allowed. Everything else on the phone stays covered while a kiosk session runs.'),
        search, wrap, done,
      ];
    });
  }

  function paint() {
    const owner = Boolean(strict?.deviceOwner);
    const active = Boolean(strict?.active);
    const locked = strict?.lockTask === 'locked';
    const pinned = strict?.lockTask === 'pinned';

    pillEl.textContent = strict ? (owner ? 'Kiosk ready' : 'Limited kiosk') : 'Reading…';
    pillEl.classList.toggle('on', owner);
    pillEl.classList.toggle('warn', Boolean(strict) && !owner);

    liveRow.classList.toggle('is-idle', !active);
    const liveText = liveRow.querySelector('.ctl-live-text');
    if (!strict) {
      liveText.textContent = 'Reading kiosk…';
    } else if (active) {
      liveText.textContent = locked
        ? 'Kiosk holding now — Home, Recents and Settings are closed. End the session in Lockin.'
        : pinned
          ? 'Screen pinned now. Android still shows its own unpin gesture, so this is a strong nudge, not a cage.'
          : 'Covering every app outside the allowlist until the session ends.';
    } else if (strict.armed) {
      liveText.textContent = 'Armed. The next session will hold the phone.';
    } else if (!device?.service && !owner) {
      liveText.textContent = 'Accessibility is off — the kiosk cannot cover apps. Turn it on in App blocking.';
    } else {
      liveText.textContent = owner
        ? 'Ready. A kiosk session pins the phone to Lockin and the allowlist.'
        : 'Ready. Without device owner, Android can still leave Lockin with Home.';
    }

    const pkgs = strict?.packages || [];
    allowCount.textContent = `${pkgs.length} allowed`;
    chipsEl.replaceChildren();
    if (!pkgs.length) {
      chipsEl.append(el('span', { class: 'ctl-chip is-on' }, svg('lock', 12), 'Only Lockin'));
    } else {
      for (const pkg of pkgs.slice(0, 8)) {
        chipsEl.append(el('span', { class: 'ctl-chip is-on' }, svg('check', 12), appLabel(pkg)));
      }
      if (pkgs.length > 8) {
        chipsEl.append(el('span', { class: 'ctl-chip' }, `+${pkgs.length - 8} more`));
      }
    }

    setupBody.replaceChildren(
      owner
        ? [
          el('p', { class: 'tiny' },
            'This phone is Lockin’s device owner. Kiosk sessions can close Home, Recents and Settings.'),
          el('code', { class: 'ctl-cmd' }, REMOVE_CMD),
          el('button', {
            class: 'btn btn-subtle btn-sm',
            onclick: () => copy(REMOVE_CMD),
          }, svg('copy', 14), 'Copy remove command'),
          el('p', { class: 'tiny' },
            'Removing device owner turns the kiosk back into screen pinning. Your data stays.'),
        ]
        : [
          el('p', { class: 'tiny' },
            'Real kiosk needs one command from a computer with USB debugging, on a phone with no accounts or work profile yet. The release APK must already be installed.'),
          el('code', { class: 'ctl-cmd' }, OWNER_CMD),
          el('button', {
            class: 'btn btn-subtle btn-sm',
            onclick: () => copy(OWNER_CMD),
          }, svg('copy', 14), 'Copy setup command'),
          el('p', { class: 'tiny' },
            'Without it, the kiosk still covers apps and pins the screen, but Android always lets you leave with Home. Lockin says “Limited kiosk” instead of pretending.'),
        ],
    );
    setupBody.append(el('p', { class: 'tiny ctl-note' },
      'The kiosk fails open if Lockin stops responding. Launchers, Settings and the dialer sit outside the overlay.'));
  }

  function copy(text) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => hint('Command copied.'))
        .catch(() => hint('Copy failed — select the command instead.'));
    } else {
      hint('Copy failed — select the command instead.');
    }
  }

  const node = el('div', { class: 'card ctl-strict' },
    opts.head !== false ? el('div', { class: 'ctl-card-head' },
      el('h2', { class: 'blocking-head' }, svg('shield', 16), el('span', {}, 'Kiosk')),
      pillEl) : null,
    liveRow,
    el('div', { class: 'ctl-row' },
      el('div', { class: 'ctl-row-txt' },
        el('b', {}, 'Pin during sessions'),
        el('span', {}, 'Every Study Mode session arms it.')),
      kioskSwitch),
    el('div', { class: 'ctl-allow-head' },
      el('b', {}, 'Allowed apps'), allowCount),
    chipsEl,
    chooseBtn,
    setup);

  return { node, paint };
}

/* ---------- screen time widget ---------- */

function widgetCard(opts = {}) {
  const seed = (Store.state.screenTime || []).find((item) => item.day === todayKey());
  let total = Math.max(0, Number(seed?.mins) || 0) * 60000;
  let apps = (seed?.apps || []).map((app) => ({
    package: app.package,
    label: app.label,
    ms: Math.max(0, Number(app.mins) || 0) * 60000,
  }));
  let placed = [];
  let icons = {};
  let loading = isNative;
  let busy = false;

  const preview = el('div', { class: 'widget-preview', 'aria-hidden': 'true' });
  const placedWrap = el('div', { class: 'wp-placed' });

  const add = el('button', {
    class: 'btn btn-primary btn-block', type: 'button',
  }, svg('grid', 16), 'Add to home screen');

  add.onclick = async () => {
    add.disabled = true;
    const res = await requestWidgetPin('screen');
    add.disabled = false;
    hint(res.requested
      ? 'Place the widget, then pick its style'
      : 'Long-press the home screen, then Widgets → Lockin');
    if (res.requested) setTimeout(load, 1400);
  };

  function iconNode(app) {
    const label = String(app.label || app.package || 'App');
    const url = app.package ? icons[app.package] : '';
    if (url) {
      return el('span', { class: 'wp-icon' },
        el('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' }));
    }
    return el('span', {
      class: 'wp-icon is-letter', style: `--h:${appHue(label)}`,
    }, label.charAt(0).toUpperCase());
  }

  /* A two-row preview, not the compact one: it shows what growing the widget
     buys, which is the point of a resizable surface. */
  function paintPreview() {
    const top = apps.slice(0, 2);
    preview.replaceChildren(
      el('div', { class: 'wp-head' },
        el('span', {}, 'Screen time'),
        el('span', {}, 'today')),
      el('b', {}, total ? fmtDur(total) : '0m'),
      el('span', { class: 'wp-kicker' },
        top.length
          ? `${apps.length} app${apps.length === 1 ? '' : 's'} today`
          : 'Today on your home screen'),
      top.length
        ? el('div', { class: 'wp-rows' }, top.map((app) => el('div', { class: 'wp-row' },
          iconNode(app),
          el('span', { class: 'wp-name' }, app.label || app.package),
          el('span', { class: 'wp-time' }, fmtDur(app.ms)))))
        : '',
    );
  }

  async function chooseStyle(widget, style) {
    if (widget.style === style) return;
    const previous = widget.style;
    widget.style = style;
    paintPlaced();
    haptic(3);
    const saved = await setScreenWidgetStyle(widget.id, style);
    if (!saved) {
      widget.style = previous;
      paintPlaced();
      hint('Could not change that widget. Try again.');
      return;
    }
    widget.style = saved;
    paintPlaced();
  }

  function styleToggle(widget) {
    const seg = el('div', {
      class: 'segmented wp-style', role: 'group',
      'aria-label': `Style for screen-time widget ${widget.index || ''}`.trim(),
    }, [
      ['dark', 'Dark'],
      ['themed', 'App themed'],
    ].map(([style, label]) => el('button', {
      class: 'seg-btn', type: 'button',
      'aria-pressed': String(widget.style === style),
      onclick: () => chooseStyle(widget, style),
    }, label)));
    slideThumb(seg);
    return seg;
  }

  function paintPlaced() {
    placedWrap.replaceChildren();

    if (!isNative) return;
    if (loading) {
      placedWrap.append(el('p', { class: 'tiny wp-empty' }, 'Reading your home screen…'));
      return;
    }
    if (!placed.length) {
      placedWrap.append(el('p', { class: 'tiny wp-empty' },
        'No screen-time widget is placed yet. Add one, then choose its voice here or when you place it.'));
      return;
    }

    placedWrap.append(
      el('div', { class: 'most-head' },
        el('b', {}, 'On your home screen'),
        el('span', {}, `${placed.length} placed`)),
      ...placed.map((widget, i) => {
        const tall = widget.minHeight >= 230;
        const two = widget.minHeight >= 170;
        return el('div', { class: 'wp-placed-row' },
          el('div', { class: 'wp-placed-meta' },
            el('b', {}, `Widget ${widget.index || i + 1}`),
            el('span', {}, tall
              ? 'Tall · apps and times'
              : two ? 'Two app rows' : 'Compact')),
          styleToggle(widget));
      }),
    );
  }

  async function load() {
    if (!isNative || busy) return;
    busy = true;
    try {
      const [live, widgets] = await Promise.all([
        queryUsageToday(), screenWidgets(),
      ]);
      if (live.length) {
        apps = live;
        total = live.reduce((sum, app) => sum + (Number(app.ms) || 0), 0);
      }
      placed = widgets;

      const packages = apps.slice(0, 2).map((app) => app.package).filter(Boolean);
      if (packages.length) {
        const found = await appIcons(packages);
        icons = { ...icons, ...found };
      }
    } finally {
      loading = false;
      busy = false;
      paintPreview();
      paintPlaced();
    }
  }

  paintPreview();
  paintPlaced();
  if (isNative) setTimeout(load, 0);

  return {
    node: el('div', { class: 'card ctl-widget' },
      opts.head !== false ? el('h2', {}, 'Screen time widget') : null,
      el('p', { class: 'tiny', style: 'margin:0 0 14px' },
        'One resizable widget: today’s minutes, then the apps behind them as you make it taller. Its style is chosen per widget.'),
      preview,
      add,
      placedWrap,
      el('p', { class: 'tiny', style: 'margin:12px 0 0' },
        'Read on this phone by Android’s usage service. Nothing is uploaded.')),
    paint: load,
  };
}

/* ---------- web fallback ---------- */

function webCard() {
  return el('div', { class: 'card ctl-upgrade' },
    el('h2', {}, 'The phone side needs Android'),
    el('p', { class: 'ctl-upgrade-lede' },
      'Blocking, daily limits and kiosk sessions use Android’s own accessibility and usage services. A browser cannot cover another app.'),
    el('div', { class: 'btn-stack ctl-upgrade-actions' },
      el('a', {
        class: 'btn btn-primary btn-block',
        href: '/downloads/lockin.apk', download: '',
      }, svg('phone', 17), 'Get the Android app'),
      el('a', {
        class: 'btn btn-subtle btn-block',
        href: '/downloads/lockin-extension.zip', download: '',
      }, svg('copy', 17), 'Chrome extension'),
    ),
  );
}
