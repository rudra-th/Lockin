/* Lockin — Screen time detail.
   The Phone tab keeps one number; this screen is where the days live. It
   shows a 7- or 30-day chart, the selected day's apps, and a plain list of
   past days. Android owns the counters; nothing here leaves the phone.

   Two things are editable here, because this is where they are felt:
   an app can be ignored from the count, and one can be given a daily limit.
   Both write through the same native services the rest of the app uses. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import { el, parseKey, todayKey, addDays } from '../util.js';
import { svg } from '../icons.js';
import { openSheet, hint } from '../ui.js';
import {
  isNative, nativeStatus, queryUsageDaily, openUsageAccessSettings,
  listLaunchableApps, saveScreenExclusions, readScreenExclusions,
  blockingStatus, saveBlocking,
} from '../native.js';
import { isTrial, trialScreenTime } from '../trial.js';
import { fmtDur, appHue, recentDays } from '../usage-format.js';
import { slideThumb, haptic } from '../motion.js';

export function initScreenTime(Router) {
  Router.register('/screen-time', { mount });
}

function dayName(day) {
  if (day === todayKey()) return 'Today';
  if (day === addDays(todayKey(), -1)) return 'Yesterday';
  return parseKey(day).toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
  });
}

function shortName(day) {
  const d = parseKey(day);
  if (day === todayKey()) return 'Today';
  return d.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2);
}

function appLabel(pkg) {
  const tail = String(pkg || '').split('.').filter(Boolean).pop() || String(pkg || 'App');
  return tail.charAt(0).toUpperCase() + tail.slice(1);
}

function badge(label) {
  return el('span', {
    class: 'app-badge', style: `--h:${appHue(label)}`,
    'aria-hidden': 'true',
  }, label.charAt(0).toUpperCase());
}

function tile(label, value, caption) {
  return el('div', { class: 'tile' },
    el('div', { class: 'tlabel' }, label),
    el('div', { class: 'tvalue' }, value),
    el('div', { class: 'tcaption' }, caption));
}

function mount(host) {
  let range = 7;
  let selected = todayKey();
  let rows = (Store.state.screenTime || []).map((row) => ({
    day: row.day,
    ms: row.mins * 60000,
    apps: (row.apps || []).map((a) => ({ label: a.label, package: a.package, ms: a.mins * 60000 })),
  }));
  let excluded = new Set(Store.state.settings.screenExclude || []);
  let usageOn = isNative || isTrial;
  let demo = isTrial;
  let loading = isNative;
  let busy = false;
  let catalog = []; // installed apps, filled the first time a picker opens

  if (isTrial) {
    const t = trialScreenTime();
    rows = t.week.map((row) => ({ ...row, apps: t.apps }));
  }

  const root = el('section', { class: 'view-anim' });
  host.append(root);

  /* ---------- exclusions ---------- */

  async function setExcluded(list) {
    const next = [...new Set(list.filter(Boolean))].slice(0, 100);
    excluded = new Set(next);
    Store.set((s) => { s.settings.screenExclude = next; });

    if (isNative) {
      const saved = await saveScreenExclusions(next);
      if (saved) {
        excluded = new Set(saved);
        Store.set((s) => { s.settings.screenExclude = saved; });
      } else {
        hint('Could not save that. Try again.');
      }
    }

    if (!document.contains(root)) return;
    paint();
    if (isNative) await load();
  }

  function knownApps() {
    const index = new Map();
    for (const row of rows) {
      for (const app of row.apps || []) {
        if (app.package && !index.has(app.package)) {
          index.set(app.package, { package: app.package, label: app.label || appLabel(app.package) });
        }
      }
    }
    for (const app of catalog) {
      if (!index.has(app.package)) index.set(app.package, app);
    }
    return [...index.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  async function ensureCatalog() {
    if (catalog.length || !isNative) return;
    catalog = await listLaunchableApps();
  }

  function openExcludePicker() {
    const draft = new Set(excluded);
    const search = el('input', {
      class: 'inp', type: 'search', placeholder: 'Search apps',
      'aria-label': 'Search apps to ignore', autocomplete: 'off', spellcheck: 'false',
    });
    const list = el('div', {
      class: 'app-list sheet-app-list', role: 'group', 'aria-label': 'Apps screen time can ignore',
    });
    const wrap = el('div', { class: 'app-list-wrap' }, list);
    const done = el('button', { class: 'btn btn-primary btn-block', type: 'button' });
    let first = true;

    function summary() {
      done.textContent = draft.size ? `Done · ${draft.size} ignored` : 'Done';
    }

    function render() {
      const scroll = list.scrollTop;
      const q = search.value.trim().toLowerCase();
      const apps = knownApps();
      list.replaceChildren();
      if (!apps.length) {
        list.append(el('p', { class: 'app-empty' }, 'No apps read yet. Open usage once.'));
        return;
      }
      const matches = apps.filter((app) => !q
        || app.label.toLowerCase().includes(q)
        || app.package.toLowerCase().includes(q));
      if (!matches.length) {
        list.append(el('p', { class: 'app-empty' }, 'No app matches that.'));
        return;
      }
      matches.slice(0, 80).forEach((app, i) => {
        const on = draft.has(app.package);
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
          if (draft.has(app.package)) draft.delete(app.package);
          else draft.add(app.package);
          haptic(3);
          const now = draft.has(app.package);
          row.classList.toggle('on', now);
          row.setAttribute('aria-pressed', String(now));
          row.querySelector('.app-check').replaceChildren(now ? svg('check', 13) : '');
          summary();
        };
        list.append(row);
      });
      first = false;
      list.scrollTop = scroll;
    }

    let closeSheet = () => {};
    search.oninput = render;
    done.onclick = () => { closeSheet(); setExcluded([...draft]); };
    summary();
    render();

    openSheet('Not counted', (close) => {
      closeSheet = close;
      return [
        el('p', { class: 'muted', style: 'margin:0 0 10px' },
          'Ignored apps leave the day total and the per-app list. Calls and banking are the usual ones.'),
        search,
        wrap,
        done,
      ];
    });
  }

  function excludedCard() {
    const list = [...excluded];
    const add = el('button', {
      class: 'btn btn-subtle btn-block', type: 'button',
      onclick: async () => { await ensureCatalog(); openExcludePicker(); },
    }, svg('plus', 16), 'Add an app');

    const head = el('div', { class: 'card-head' },
      svg('x', 14),
      el('span', {}, 'Not counted'),
      el('span', { class: 'blocking-count' }, list.length ? String(list.length) : ''));

    if (!list.length) {
      return el('div', { class: 'card' },
        head,
        el('p', { class: 'tiny', style: 'margin:0 0 12px' },
          'Banking, calls, the camera — anything that should not read as phone time.'),
        add);
    }

    const index = new Map(knownApps().map((app) => [app.package, app.label]));
    return el('div', { class: 'card' },
      head,
      el('div', { class: 'ctl-preset-list', style: 'margin-bottom:12px' },
        list.map((pkg) => {
          const label = index.get(pkg) || appLabel(pkg);
          return el('div', { class: 'ctl-preset-row' },
            badge(label),
            el('span', { class: 'ctl-preset-name' }, label),
            el('button', {
              class: 'ctl-inline-btn', type: 'button',
              'aria-label': `Count ${label} again`,
              onclick: () => setExcluded(list.filter((item) => item !== pkg)),
            }, 'Count'));
        })),
      add);
  }

  /* ---------- per-app actions ---------- */

  async function blockApp(app) {
    const status = await blockingStatus();
    if (!status) { hint('Could not read app blocking.'); return; }
    const packages = [...new Set([...status.packages, app.package])];
    const saved = await saveBlocking({
      enabled: true,
      always: Boolean(status.always),
      packages,
    });
    hint(saved
      ? `${app.label} is on the blocked list`
      : 'Could not save that. Try again.');
  }

  function openAppActions(app) {
    const label = app.label || appLabel(app.package);
    const ignored = excluded.has(app.package);
    const share = app.ms && selectedTotal() ? Math.round((app.ms / selectedTotal()) * 100) : 0;

    const rows = [];
    let closeSheet = () => {};

    if (isNative) {
      rows.push(el('button', {
        class: 'menu-row', type: 'button',
        onclick: () => {
          closeSheet();
          setExcluded(ignored
            ? [...excluded].filter((pkg) => pkg !== app.package)
            : [...excluded, app.package]);
        },
      },
        el('span', { class: 'menu-icon' }, svg('x', 18)),
        el('span', { class: 'menu-txt' },
          el('b', {}, ignored ? 'Count it again' : 'Ignore from screen time'),
          el('span', {}, ignored
            ? 'Put today’s minutes back in the total.'
            : 'Leave it out of the total and the list.')),
        el('span', { class: 'menu-go', innerHTML: svg('chevR', 16) })));

      rows.push(el('button', {
        class: 'menu-row', type: 'button',
        onclick: () => { closeSheet(); Router.go('/control?section=limits'); },
      },
        el('span', { class: 'menu-icon' }, svg('target', 18)),
        el('span', { class: 'menu-txt' },
          el('b', {}, 'Set a daily limit'),
          el('span', {}, 'Stop at a number of minutes each day.')),
        el('span', { class: 'menu-go', innerHTML: svg('chevR', 16) })));

      rows.push(el('button', {
        class: 'menu-row', type: 'button',
        onclick: () => { closeSheet(); blockApp({ ...app, label }); },
      },
        el('span', { class: 'menu-icon' }, svg('lock', 18)),
        el('span', { class: 'menu-txt' },
          el('b', {}, 'Block this app'),
          el('span', {}, 'Cover it with the rest of your blocked list.')),
        el('span', { class: 'menu-go', innerHTML: svg('chevR', 16) })));
    }

    openSheet(label, (close) => {
      closeSheet = close;
      return [
        el('div', { class: 'app-sheet-head' },
          badge(label),
          el('div', { class: 'grow' },
            el('b', {}, fmtDur(app.ms)),
            el('span', {}, `${share}% of ${dayName(selected).toLowerCase()}`))),
        isNative
          ? el('div', { class: 'menu', style: 'margin:4px 0 0' }, rows)
          : el('p', { class: 'muted', style: 'margin:0' },
            'App blocking and limits run on the Android app.'),
        ignored
          ? el('p', { class: 'tiny', style: 'margin:12px 0 0' }, 'This app is not counted right now.')
          : null,
      ];
    });
  }

  /* ---------- paint ---------- */

  function selectedTotal() {
    return rows.find((row) => row.day === selected)?.ms || 0;
  }

  function paint() {
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const days = recentDays(rows, range);
    const todayRow = byDay.get(todayKey());
    const todayMs = todayRow?.ms || 0;

    const previous = days
      .filter((row) => row.day !== todayKey() && row.ms > 0)
      .slice(-7);
    const average = previous.length
      ? previous.reduce((n, row) => n + row.ms, 0) / previous.length
      : 0;
    const diff = average && todayMs ? todayMs - average : 0;
    const deltaText = !average || !todayMs
      ? 'No week to compare yet'
      : Math.abs(diff) < 10 * 60000
        ? 'About your 7-day average'
        : `${fmtDur(Math.abs(diff))} ${diff > 0 ? 'above' : 'below'} your 7-day average`;

    const max = Math.max(...days.map((row) => row.ms), 1);
    const chart = el('div', {
      class: `day-chart${range === 30 ? ' is-month' : ''}`,
      role: 'img',
      'aria-label': `Daily screen time: ${days.map((row) => `${dayName(row.day)} ${fmtDur(row.ms)}`).join(', ')}.`,
    }, days.map((row, i) => {
      const isToday = row.day === todayKey();
      const on = row.day === selected;
      const label = range === 30
        ? (i % 5 === 0 || isToday ? shortName(row.day) : '')
        : (isToday ? 'Today' : shortName(row.day));
      return el('button', {
        class: `day-col${isToday ? ' is-today' : ''}${on ? ' is-on' : ''}`,
        type: 'button',
        title: `${dayName(row.day)} · ${fmtDur(row.ms)}`,
        'aria-pressed': String(on),
        onclick: () => { selected = row.day; paint(); },
      },
        el('i', { class: 'day-bar', style: `height:${Math.max(5, Math.round((row.ms / max) * 100))}%` }),
        el('span', {}, label));
    }));

    const head = el('header', { class: 'app-head' },
      el('div', { class: 'grow' },
        el('h1', {}, 'Screen time'),
        el('div', { class: 'sub' }, demo
          ? 'A demo month for the trial. Real numbers live on the Android app.'
          : 'Foreground time from Android, minus the home screen and Lockin. It stays on this phone.'),
      ),
    );

    if (!usageOn) {
      root.replaceChildren(
        el('button', { class: 'backrow', type: 'button', onclick: () => Router.back('/control') },
          svg('chevL', 16), 'Phone'),
        head,
        el('div', { class: 'card' },
          el('div', { class: 'empty-state' },
            el('b', {}, isNative ? 'Usage access is off' : 'Screen time is an Android feature'),
            el('p', {}, isNative
              ? 'Android shares per-app foreground time only with apps you allow. Lockin reads the app name and the minutes — never page content, text or keystrokes.'
              : 'On the phone, Lockin reads how long apps stay in front. The web app cannot see other apps, so there is nothing to show here.'),
            isNative
              ? el('button', {
                  class: 'btn btn-primary btn-block',
                  onclick: () => openUsageAccessSettings(),
                }, 'Open usage access')
              : null)),
      );
      return;
    }

    const selectedRow = byDay.get(selected) || { day: selected, ms: 0, apps: [] };
    const selectedApps = (selectedRow.apps || []).slice(0, 6);
    const appMax = Math.max(...selectedApps.map((a) => a.ms), 1);

    const appList = selectedApps.length
      ? el('div', {}, selectedApps.map((app) => {
        const label = String(app.label || app.package || 'App');
        const pct = Math.max(4, Math.round((app.ms / appMax) * 100));
        return el('button', {
          class: 'app-line app-line-btn', type: 'button',
          onclick: () => openAppActions({ ...app, label }),
        },
          badge(label),
          el('span', { class: 'app-name' }, label),
          el('span', { class: 'app-time' }, fmtDur(app.ms)),
          el('span', {
            class: 'app-track', role: 'progressbar',
            'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct),
            'aria-label': `${label}: ${fmtDur(app.ms)}`,
          }, el('i', { style: `width:${pct}%` })));
      }))
      : el('p', { class: 'muted' }, selectedRow.ms
        ? 'No app breakdown stored for this day.'
        : 'No foreground time recorded for this day.');

    const list = el('div', { class: 'day-list' }, days.slice().reverse().map((row) =>
      el('button', {
        class: `day-row${row.day === selected ? ' is-on' : ''}`,
        type: 'button',
        'aria-pressed': String(row.day === selected),
        onclick: () => { selected = row.day; paint(); },
      },
        el('span', { class: 'dr-day' }, dayName(row.day)),
        el('span', { class: 'dr-total' }, fmtDur(row.ms)),
        el('span', { class: 'menu-go', innerHTML: svg('chevR', 15) }))));

    const rangeSeg = el('div', { class: 'segmented range-row', role: 'group', 'aria-label': 'Chart range' },
      [7, 30].map((n) => el('button', {
        class: 'seg-btn', type: 'button',
        'aria-pressed': String(range === n),
        onclick: () => {
          if (range === n) return;
          range = n;
          if (!recentDays(rows, n).some((row) => row.day === selected)) selected = todayKey();
          paint();
        },
      }, `${n} days`)));

    /* Four facts the chart cannot say out loud. */
    const weekDays = recentDays(rows, 7);
    const weekMs = weekDays.reduce((n, row) => n + row.ms, 0);
    const biggest = weekDays.reduce((best, row) => (row.ms > best.ms ? row : best), { day: '', ms: 0 });
    const topToday = (todayRow?.apps || [])[0];
    const facts = el('div', { class: 'tilestrip' },
      tile('This week', weekMs ? fmtDur(weekMs) : '0m', 'seven days, today included'),
      tile('Daily average', average ? fmtDur(average) : '—', average ? 'on days with time' : 'not enough days'),
      tile('Biggest day', biggest.ms ? fmtDur(biggest.ms) : '—', biggest.ms ? dayName(biggest.day) : 'no data yet'),
      tile('Top app', topToday ? (topToday.label || appLabel(topToday.package)) : '—',
        topToday ? fmtDur(topToday.ms) : 'nothing yet today'));

    root.replaceChildren(
      el('button', { class: 'backrow', type: 'button', onclick: () => Router.back('/control') },
        svg('chevL', 16), 'Phone'),
      head,
      rangeSeg,
      el('div', { class: 'detail-hero' },
        el('div', { class: 'phone-total' },
          el('b', {}, todayMs ? fmtDur(todayMs) : '0m'),
          el('span', {}, 'today')),
        el('p', { class: `phone-delta${diff > 0 ? ' is-up' : ''}` }, deltaText)),
      facts,
      el('div', { class: 'card' },
        el('div', { class: 'card-head' },
          svg('clock', 14), el('span', {}, `Last ${range} days`)),
        chart),
      el('div', { class: 'select-day' },
        el('span', { class: 'sd-date' }, dayName(selected)),
        el('div', { class: 'sd-total' }, fmtDur(selectedRow.ms)),
        el('span', { class: 'sd-note' },
          selectedApps.length
            ? `${selectedApps.length} app${selectedApps.length === 1 ? '' : 's'} · tap an app for actions`
            : 'Top apps for this day'),
        el('div', { class: 'split-bar' }, appList)),
      isNative ? excludedCard() : null,
      el('div', { class: 'most-head' },
        el('b', {}, 'Past days'),
        el('span', {}, loading ? 'Refreshing…' : demo ? 'Demo' : 'On device')),
      list,
      demo
        ? el('p', { class: 'tiny', style: 'margin-top:16px' }, 'Demo data for the trial. On Android this is your real foreground time, read on the phone.')
        : null,
    );
    slideThumb(rangeSeg);
  }

  async function load() {
    if (busy || !isNative) return;
    busy = true;
    try {
      const [status, daily] = await Promise.all([
        nativeStatus(), queryUsageDaily(30),
      ]);
      usageOn = Boolean(status?.usage);
      if (usageOn) {
        rows = daily.length
          ? daily.map((row) => ({
              day: row.day,
              ms: row.ms,
              apps: (row.apps || []).map((a) => ({ label: a.label, package: a.package, ms: a.ms })),
            }))
          : rows;
        demo = false;
      }
    } finally {
      loading = false;
      busy = false;
      if (document.contains(root)) paint();
    }
  }

  /* The native list is the source of truth; the synced copy is the fallback
     for a build that has never written one. */
  async function loadExclusions() {
    if (!isNative) return;
    const saved = await readScreenExclusions();
    if (saved.length) {
      const same = saved.length === excluded.size
        && saved.every((pkg) => excluded.has(pkg));
      excluded = new Set(saved);
      if (!same) Store.set((s) => { s.settings.screenExclude = saved; });
    } else if (excluded.size) {
      await saveScreenExclusions([...excluded]);
    }
  }

  paint();
  loadExclusions().then(load);

  const onVisible = () => {
    if (!document.contains(root)) { removeEventListener('visibilitychange', onVisible); return; }
    if (!document.hidden) { loadExclusions(); load(); }
  };
  addEventListener('visibilitychange', onVisible);
}
