/* Lockin options — the slower surface.
 *
 * Policy, schedule and pairing can all be edited here. The worker applies
 * every change and recompiles the rules; this page only sends messages and
 * renders the snapshot it gets back. Pairing is the one flow with a secret:
 * the pairing code reads, the extension key writes, and the worker keeps both
 * out of every document another client can see. */

import { dateKey } from '../core/time.js';
import { DAYS, normalizeSchedule } from '../core/schedule.js';
import { QUIET_FAMILIES, quietReviewedAt } from '../core/cosmetics.js';
import {
  STUDY_FLOOR_MIN, STUDY_FLOOR_MAX, STUDY_REVIEWED_AT, studySummary,
} from '../core/study.js';
import { DELAY_STEPS, HOLD_STEPS } from '../core/ceremony.js';
import { ago, mins, secs, truncateHost } from '../ui/format.js';
import { announce, captureFocus, h, restoreFocus } from '../ui/dom.js';

const app = document.getElementById('app');
const nav = document.querySelector('.index');
const LIMIT_STEP = 15;
const LIMIT_MAX = 240;

let state = null;
let bytes = 0;
let hostAccess = false;
let observer = null;
let signature = '';

function usageTotal(snapshot) {
  let total = 0;
  for (const bucket of Object.values(snapshot?.usage || {})) {
    for (const seconds of Object.values(bucket || {})) total += Number(seconds) || 0;
  }
  return total;
}

function stampOf(snapshot) {
  return [
    snapshot?.rev,
    snapshot?.session?.updatedAt,
    snapshot?.rules?.at,
    snapshot?.pair?.lastSyncAt,
    usageTotal(snapshot),
  ].join('|');
}

function isTyping() {
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '');
}

function send(message) {
  return chrome.runtime.sendMessage(message);
}

async function act(message, note = '') {
  const focus = captureFocus(app);
  try {
    const result = await send(message);
    if (!result?.ok) {
      announce(result?.error || 'That did not work.');
      return false;
    }
    if (result.state) {
      state = result.state;
      signature = stampOf(state);
    }
    if (note) announce(note);
    paint();
    restoreFocus(app, focus);
    return true;
  } catch (_) {
    announce('The extension is not responding.');
    return false;
  }
}

/* ---------- small pieces ---------- */

function row({ title, sub = '', value = '', actions = [], stack = false }) {
  return h('div', { class: `row${stack ? ' is-stack' : ''}` },
    h('div', { class: 'row-main' },
      h('span', { class: 'row-title' }, title),
      sub ? h('span', { class: 'row-sub' }, sub) : null),
    h('div', { class: 'row-actions' },
      value ? h('span', { class: 'row-value' }, value) : null,
      actions));
}

function section(id, title, lede, ...children) {
  return h('section', { class: 'section', id },
    h('h2', {}, title),
    h('p', {}, lede),
    ...children);
}

function toggle(checked, label, onchange, disabled = false) {
  return h('button', {
    class: 'toggle',
    type: 'button',
    role: 'switch',
    'aria-checked': String(Boolean(checked)),
    'aria-label': label,
    disabled,
    onclick: onchange,
  }, h('i'));
}

function textButton(label, { cls = 'btn btn-quiet', focus, onclick, disabled, title, pressed, submit } = {}) {
  return h('button', {
    class: cls,
    type: submit ? 'submit' : 'button',
    'data-focus': focus,
    'aria-pressed': pressed === undefined ? undefined : String(pressed),
    disabled,
    title,
    onclick,
  }, label);
}

function dayLabel(days) {
  const list = Array.isArray(days) ? days : [];
  if (list.length === 7) return 'every day';
  if (list.length === 5 && [1, 2, 3, 4, 5].every((d) => list.includes(d))) return 'weekdays';
  if (list.length === 2 && list.includes(0) && list.includes(6)) return 'weekends';
  return list.map((d) => DAYS[d]).join(' ');
}

function fmtBytes(n) {
  const value = Math.max(0, Number(n) || 0);
  if (value < 1024) return `${value} B`;
  return `${Math.round(value / 1024)} KB`;
}

function todayKey() {
  return dateKey(new Date());
}

function usedFor(host) {
  const key = todayKey();
  const usage = Number(state.usage?.[key]?.[host]) || 0;
  const day = Number(state.days?.[key]?.webSites?.[host]) || 0;
  return Math.max(usage, day);
}

function strictLive() {
  const phase = state?.session?.phase;
  return Boolean(state?.strict) && (phase === 'running' || phase === 'paused' || phase === 'break');
}

/* ---------- sections ---------- */

function listText(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length <= 1) return list[0] || '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function quietSection() {
  const quiet = state.quiet || {};
  const rows = QUIET_FAMILIES.map((family) => row({
    title: family.name,
    sub: `removes ${listText(family.removes)} · keeps ${listText(family.keeps)}`,
    actions: toggle(quiet[family.id] === true, `Quiet ${family.name}`, () => act({
      type: 'action',
      action: 'setQuiet',
      payload: { family: family.id, on: quiet[family.id] !== true },
    }, `${family.name} ${quiet[family.id] === true ? 'restored' : 'quiet'}`)),
  }));

  return section('quiet', 'Quiet',
    'Keep the tool, remove the feed. This hides what you came to scroll and leaves search, a profile and one video alone. It is CSS only: Lockin never reads the page, and if a site changes its markup the page simply stays whole.',
    h('div', { class: 'rows' }, rows),
    h('div', { class: 'form-line' },
      textButton('A filter broke', {
        cls: 'btn btn-quiet',
        focus: 'report-filter',
        onclick: () => reportFilter(),
      })),
    h('p', { class: 'note' },
      `Selectors reviewed ${quietReviewedAt()}. Autoplay and in-page suggestions inside an allowed feed are not covered.`));
}

function studySection() {
  const study = state.study || {};
  const on = study.youtube === true;
  const channels = Array.isArray(study.channels) ? study.channels : [];
  const floor = Number(study.floorMin) || STUDY_FLOOR_MIN;

  const input = h('input', {
    class: 'input is-host',
    type: 'text',
    placeholder: '@channel or a channel link',
    autocomplete: 'off',
    spellcheck: false,
    'data-focus': 'study-input',
  });
  const addButton = textButton('Add', {
    cls: 'btn btn-quiet',
    focus: 'study-add',
    onclick: async () => {
      const value = input.value.trim();
      if (!value) return;
      const ok = await act({
        type: 'action',
        action: 'studyAllow',
        payload: { channel: value },
      }, 'Channel added');
      if (ok) input.value = '';
    },
  });

  const channelRows = channels.map((key) => row({
    title: key.startsWith('channel:') ? `channel ${key.slice(8, 18)}…` : key,
    actions: textButton('Remove', {
      cls: 'btn btn-quiet',
      focus: `study-remove-${key}`,
      onclick: () => act({
        type: 'action',
        action: 'studyRemove',
        payload: { channel: key },
      }, 'Channel removed'),
    }),
  }));

  return section('study', 'Study only',
    'YouTube becomes a library. Shorts, the home feed, comments and the watch-page rail are hidden; a watch page opens when its channel is on this list or YouTube labels it Education, and it is long enough. The browser reads the channel link, the video length and the category label, never the title, the comments or the page text.',
    h('div', { class: 'rows' },
      row({
        title: 'YouTube',
        sub: 'The gate, the shelves and the Shorts rule.',
        actions: toggle(on, 'Study-only YouTube', () => act({
          type: 'action',
          action: 'setStudy',
          payload: { on: !on },
        }, on ? 'Study only off' : 'Study only on')),
      }),
      row({
        title: 'Long-form floor',
        sub: 'A video shorter than this is gated even on an allowed channel.',
        stack: true,
        actions: h('div', { class: 'theme-row' },
          [4, 6, 10, 15, 20].filter((value) => value <= STUDY_FLOOR_MAX).map((value) => textButton(`${value}m`, {
            cls: 'btn btn-quiet',
            pressed: floor === value,
            focus: `study-floor-${value}`,
            onclick: () => act({
              type: 'action',
              action: 'setStudy',
              payload: { on, floorMin: value },
            }, `${value} minute floor`),
          }))),
      })),
    h('div', { class: 'form-line' }, input, addButton),
    h('details', { class: 'study-list' },
      h('summary', {}, `${channels.length} channel${channels.length === 1 ? '' : 's'} · ${studySummary(study)}`),
      h('div', { class: 'rows' }, channelRows),
      h('div', { class: 'form-line' },
        textButton('Restore the shipped list', {
          cls: 'btn btn-quiet',
          focus: 'study-reset',
          onclick: () => act({ type: 'action', action: 'studyReset' }, 'List restored'),
        }))),
    h('p', { class: 'note' },
      `Selectors and the shipped list reviewed ${STUDY_REVIEWED_AT}. A channel link that moves fails open; add the channel again from the gate.`));
}

function unlockSection() {
  const ceremony = state.ceremony || {};
  const hold = Number(ceremony.holdMs);
  const delay = Number(ceremony.delayMs);
  const reasons = Array.isArray(state.reasons) ? state.reasons : [];
  const set = (patch, note) => act({
    type: 'action',
    action: 'setCeremony',
    payload: { ...ceremony, ...patch },
  }, note);

  return section('unlock', 'Unlocking',
    'A little friction before a block lifts. A strict session ignores all three: only the phone can end one.',
    h('div', { class: 'rows' },
      row({
        title: 'Hold',
        sub: 'The same hold as ending a session.',
        actions: h('div', { class: 'theme-row' },
          HOLD_STEPS.map((value) => textButton(value ? `${value / 1000}s` : 'Off', {
            cls: 'btn btn-quiet',
            pressed: hold === value,
            focus: `hold-${value}`,
            onclick: () => set({ holdMs: value }, value ? `Hold ${value / 1000}s` : 'Hold off'),
          }))),
      }),
      row({
        title: 'Cooling-off',
        sub: 'A countdown before the block lifts.',
        actions: h('div', { class: 'theme-row' },
          DELAY_STEPS.map((value) => textButton(value ? `${value / 1000}s` : 'Off', {
            cls: 'btn btn-quiet',
            pressed: delay === value,
            focus: `delay-${value}`,
            onclick: () => set({ delayMs: value }, value ? `Cooling-off ${value / 1000}s` : 'Cooling-off off'),
          }))),
      }),
      row({
        title: 'Ask why',
        sub: 'Optional, kept on this browser. The last three are below.',
        actions: toggle(ceremony.reason === true, 'Ask why before releasing', () => set(
          { reason: ceremony.reason !== true },
          ceremony.reason === true ? 'Reason off' : 'Reason on',
        )),
      })),
    reasons.length
      ? h('div', { class: 'rows' },
        reasons.map((entry) => row({ title: entry.text, value: ago(entry.at) })))
      : h('p', { class: 'note' }, 'No releases recorded on this browser.'));
}

function reportFilter() {
  const version = chrome.runtime.getManifest?.().version || '—';
  const body = [
    'What is still showing:',
    '',
    '',
    'Site:',
    '',
    'Browser:',
    `Lockin extension: ${version}`,
    '',
    'Screenshots help: a filter that hides nothing is better than one that hides the page.',
  ].join('\n');
  const url = `https://github.com/rudra-th/Lockin/issues/new?title=${encodeURIComponent('Quiet filter broke')}&body=${encodeURIComponent(body)}`;
  chrome.tabs.create({ url }).catch(() => announce('Could not open the issue page.'));
}

function policySection() {
  const locked = strictLive();
  const entries = Object.entries(state.policy?.sites || {})
    .filter(([, entry]) => entry && !entry.deleted)
    .sort(([a], [b]) => a.localeCompare(b));

  const rows = entries.length
    ? entries.map(([host, entry]) => {
      const limit = Math.max(0, Number(entry.min) || 0);
      const used = usedFor(host);
      const value = `${secs(used)}${limit ? ` / ${mins(limit)}` : ''}`;
      const stepper = h('span', { class: 'stepper' },
        textButton('−', {
          cls: 'btn btn-quiet',
          focus: `limit-down-${host}`,
          disabled: locked || limit <= 0,
          title: 'Take 15 minutes off',
          onclick: () => act({
            type: 'action',
            action: 'setLimit',
            payload: { host, min: Math.max(0, limit - LIMIT_STEP) },
          }),
        }),
        textButton('+', {
          cls: 'btn btn-quiet',
          focus: `limit-up-${host}`,
          disabled: locked || limit >= LIMIT_MAX,
          title: 'Add 15 minutes',
          onclick: () => act({
            type: 'action',
            action: 'setLimit',
            payload: { host, min: Math.min(LIMIT_MAX, (limit || 0) + LIMIT_STEP) },
          }),
        }));
      return h('div', { class: 'row row-site', 'data-row': `site-${host}` },
        toggle(entry.on !== false, `${entry.on === false ? 'Block' : 'Allow'} ${host}`, () => act({
          type: 'action',
          action: 'toggleSite',
          payload: { host, on: entry.on === false },
        }), locked),
        h('div', { class: 'row-main' },
          h('span', { class: 'row-title' }, truncateHost(host, 34)),
          h('span', { class: 'row-sub' },
            limit ? `${mins(limit)} a day` : 'no daily limit',
            used ? ` · ${secs(used)} today` : '')),
        h('div', { class: 'row-actions' },
          h('span', { class: 'row-value' }, value),
          locked ? null : stepper,
          locked ? null : textButton('Remove', {
            cls: 'btn btn-quiet',
            focus: `remove-${host}`,
            onclick: () => act({
              type: 'action',
              action: 'removeSite',
              payload: { host },
            }, `${host} removed`),
          })));
    })
    : h('p', { class: 'note' }, 'No sites yet. Add the first one below.');

  const add = h('form', {
    class: 'form-line',
    onsubmit: (event) => {
      event.preventDefault();
      const input = event.currentTarget.querySelector('input');
      const value = input?.value || '';
      act({ type: 'action', action: 'addSite', payload: { host: value } }, 'Site added')
        .then((ok) => { if (ok && input) input.value = ''; });
    },
  },
  h('label', { class: 'field' },
    h('span', {}, 'Site'),
    h('input', {
      class: 'input is-host',
      type: 'text',
      name: 'host',
      placeholder: 'youtube.com',
      autocomplete: 'off',
      spellcheck: false,
      'data-focus': 'add-site',
      disabled: locked,
    })),
  textButton('Block it', { cls: 'btn btn-primary', disabled: locked, submit: true, title: locked ? 'locked by strict' : '' }));

  const shortsRow = row({
    title: 'Short videos',
    sub: 'Shorts, Reels, Spotlight and the rest of the vertical feed.',
    actions: toggle(state.policy?.shorts?.on !== false, 'Block short videos', () => act({
      type: 'action',
      action: 'toggleShorts',
    }), locked),
  });

  return section('policy', 'Policy',
    'The sites the browser holds. Limits reset at local midnight; a site you uncheck is fully open, including its short feeds.',
    h('div', { class: 'rows' }, rows, shortsRow),
    add,
    locked ? h('p', { class: 'note' }, 'locked by strict — this list cannot change until the session ends.') : null);
}

function scheduleSection() {
  const locked = strictLive();
  const rows = (state.schedule || []).map((entry) => row({
    title: entry.name || 'Untitled block',
    sub: `${dayLabel(entry.days)} · ${entry.start}–${entry.end}`,
    actions: [
      toggle(entry.enabled !== false, `${entry.enabled === false ? 'Enable' : 'Disable'} ${entry.name}`, () => {
        const next = (state.schedule || []).map((item) => (item.id === entry.id
          ? { ...item, enabled: entry.enabled === false, updatedAt: Date.now() }
          : item));
        return act({ type: 'mutate', patch: { schedule: next } });
      }, locked),
      locked ? null : textButton('Remove', {
        cls: 'btn btn-quiet',
        focus: `schedule-remove-${entry.id}`,
        onclick: () => act({
          type: 'mutate',
          patch: { schedule: (state.schedule || []).filter((item) => item.id !== entry.id) },
        }, 'Block removed'),
      }),
    ],
  }));

  const form = h('form', {
    class: 'form-line',
    onsubmit: (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const name = form.querySelector('[name="name"]')?.value || '';
      const start = form.querySelector('[name="start"]')?.value || '';
      const end = form.querySelector('[name="end"]')?.value || '';
      const days = [...form.querySelectorAll('[name="days"]:checked')].map((input) => Number(input.value));
      const clean = normalizeSchedule({
        id: `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        start,
        end,
        days,
        enabled: true,
        alarm: false,
        remind: 0,
        updatedAt: Date.now(),
      });
      if (!clean) {
        announce('Pick a start, an end and at least one day.');
        return;
      }
      act({ type: 'mutate', patch: { schedule: [...(state.schedule || []), clean] } }, 'Block added');
    },
  },
  h('label', { class: 'field' },
    h('span', {}, 'Name'),
    h('input', {
      class: 'input is-name', type: 'text', name: 'name', placeholder: 'Study', 'data-focus': 'schedule-name',
    })),
  h('label', { class: 'field' },
    h('span', {}, 'From'),
    h('input', { class: 'input is-time', type: 'time', name: 'start', value: '16:00' })),
  h('label', { class: 'field' },
    h('span', {}, 'To'),
    h('input', { class: 'input is-time', type: 'time', name: 'end', value: '18:00' })),
  h('div', { class: 'field' },
    h('span', {}, 'Days'),
    h('div', { class: 'days' }, DAYS.map((label, index) => h('label', { class: 'day-check' },
      h('input', {
        type: 'checkbox',
        name: 'days',
        value: String(index),
        checked: index >= 1 && index <= 5,
      }),
      h('span', {}, label.slice(0, 2)))))),
  textButton('Add block', { cls: 'btn btn-primary', disabled: locked, submit: true }));

  return section('schedule', 'Schedule',
    'Recurring blocks in local time. An overnight block starts on its chosen day and runs past midnight.',
    rows.length ? h('div', { class: 'rows' }, rows) : h('p', { class: 'note' }, 'No scheduled blocks.'),
    form);
}

function sessionSection() {
  const session = state.session;
  const live = session && (session.phase === 'running' || session.phase === 'paused' || session.phase === 'break');
  const remain = live && session.plannedEnd > Date.now()
    ? mins(Math.ceil((session.plannedEnd - Date.now()) / 60000))
    : '';
  const current = live
    ? row({
      title: `A session is ${session.phase}`,
      sub: `${remain ? `${remain} left` : 'open-ended'}${session.cfg?.rounds > 1 ? ` · round ${session.roundIdx} of ${session.cfg.rounds}` : ''}`,
      actions: session.phase === 'paused'
        ? textButton('Resume', {
          cls: 'btn btn-primary',
          onclick: () => act({ type: 'session', action: 'resume' }),
        })
        : null,
    })
    : row({ title: 'No session running', sub: 'A focus started here is the same session as the phone.' });

  const starts = [25, 45, 60].map((min) => textButton(`${min}m`, {
    cls: 'btn btn-quiet',
    focus: `start-${min}`,
    disabled: Boolean(live),
    onclick: () => act({ type: 'session', action: 'start', payload: { min } }, `${min} minute focus started`),
  }));

  return section('session', 'Session',
    'Starting here starts the real thing: the phone sees it, the browser blocks, and the minutes bank into the same day.',
    h('div', { class: 'rows' }, current),
    h('div', { class: 'form-line' }, starts),
    h('p', { class: 'note' },
      state.strict
        ? 'Strict mode is on. Only the phone can end a strict session; this page can start one.'
        : 'Strict mode is decided on the phone.'));
}

function devicesSection() {
  const devices = Array.isArray(state.devices) ? state.devices : [];
  const pair = state.pair || {};
  const mine = row({
    title: 'This browser',
    sub: `${state.deviceName || 'Chrome'} · ${pair.mode === 'write' ? 'can write to the space' : 'read-only'}`,
    value: pair.spaceId ? `space ${pair.spaceId.slice(0, 6)}` : 'not paired',
    actions: pair.code ? textButton('Unpair', {
      cls: 'btn btn-quiet',
      focus: 'unpair',
      onclick: () => act({ type: 'action', action: 'unpair' }, 'Browser unpaired'),
    }) : null,
  });

  const others = devices
    .filter((device) => device.id !== state.deviceId)
    .map((device) => row({
      title: device.name || (device.kind === 'phone' ? 'Phone' : 'Browser'),
      sub: device.kind === 'phone' ? 'phone' : 'browser',
      value: ago(device.lastSeen, Date.now()),
    }));

  const form = h('form', {
    class: 'form-line',
    onsubmit: (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const code = form.querySelector('[name="code"]')?.value || '';
      const extKey = form.querySelector('[name="extKey"]')?.value || '';
      act({ type: 'action', action: 'pair', payload: { code, extKey } }, 'Browser paired')
        .then((ok) => { if (ok) form.reset(); });
    },
  },
  h('label', { class: 'field' },
    h('span', {}, 'Pairing code'),
    h('input', {
      class: 'input is-host',
      type: 'text',
      name: 'code',
      placeholder: 'from Lockin settings',
      autocomplete: 'off',
      spellcheck: false,
      'data-focus': 'pair-code',
    })),
  h('label', { class: 'field' },
    h('span', {}, 'Extension key'),
    h('input', {
      class: 'input is-host',
      type: 'password',
      name: 'extKey',
      placeholder: 'optional — enables writes',
      autocomplete: 'off',
      'data-focus': 'pair-key',
    })),
  textButton('Pair', { cls: 'btn btn-primary', submit: true }));

  return section('devices', 'Devices',
    'The code reads today’s numbers. The key adds writes from this browser. Rotating the code on the phone also rotates the key.',
    h('div', { class: 'rows' }, mine, others),
    form,
    pair.lastError
      ? h('p', { class: 'note' }, pair.lastError)
      : h('p', { class: 'note' }, pair.lastSyncAt
        ? `Last sync ${ago(pair.lastSyncAt, Date.now())}.`
        : 'Not synced yet.'));
}

function diagnosticsSection() {
  const rules = state.rules || {};
  const pair = state.pair || {};
  const rows = [
    row({ title: 'Compiled rules', value: `${rules.count || 0} / ${rules.total ?? rules.count ?? 0}` }),
    row({ title: 'Rule set', sub: rules.clipped ? 'clipped at the 1,000-rule budget' : 'complete', value: rules.byReason ? Object.entries(rules.byReason).map(([k, n]) => `${k} ${n}`).join(' · ') : '' }),
    row({ title: 'Last sync', value: pair.lastSyncAt ? ago(pair.lastSyncAt, Date.now()) : 'never' }),
    row({ title: 'Storage', value: fmtBytes(bytes) }),
    row({ title: 'Host access', value: hostAccess ? 'granted' : 'not granted' }),
    row({
      title: 'Quiet filters',
      sub: `reviewed ${quietReviewedAt()}`,
      value: state.quietState?.count ? `${state.quietState.count} on` : 'off',
    }),
    row({ title: 'Mode', value: pair.mode || 'read' }),
    row({ title: 'Version', value: chrome.runtime.getManifest?.().version || '—' }),
  ];
  return section('diagnostics', 'Diagnostics',
    'Numbers for when something looks wrong. Sync is polling: expect a change to arrive within about 30 seconds, or immediately when you open the panel.',
    h('div', { class: 'rows' }, rows),
    rules.error ? h('p', { class: 'note' }, rules.error) : null,
    state.quietState?.error ? h('p', { class: 'note' }, state.quietState.error) : null,
    h('div', { class: 'form-line' },
      textButton('Refresh', {
        cls: 'btn btn-quiet',
        focus: 'diagnostics-refresh',
        onclick: () => refresh(true),
      }),
      textButton('Reset rules', {
        cls: 'btn btn-quiet',
        onclick: () => act({ type: 'action', action: 'resetRules' }, 'Rules rebuilt'),
      })));
}

function aboutSection() {
  const version = chrome.runtime.getManifest?.().version || '—';
  const theme = state.theme === 'dim' ? 'dim' : 'dark';

  const confirmInput = h('input', {
    class: 'input is-host',
    type: 'text',
    placeholder: 'type delete',
    autocomplete: 'off',
    spellcheck: false,
    'data-focus': 'delete-confirm',
  });
  const confirmButton = textButton('Delete everything', {
    cls: 'btn btn-danger',
    disabled: true,
    onclick: () => act({ type: 'action', action: 'deleteEverything' }, 'Everything deleted'),
  });
  confirmInput.addEventListener('input', () => {
    confirmButton.disabled = confirmInput.value.trim().toLowerCase() !== 'delete';
  });

  const exportButton = textButton('Export a backup', {
    cls: 'btn btn-quiet',
    focus: 'export',
    onclick: () => exportBackup(),
  });

  return section('about', 'About',
    'Lockin is one space across the phone, this browser and the site. There is no white theme: dark is the default, dim is the warmer charcoal.',
    h('div', { class: 'rows' },
      row({ title: 'Theme', sub: 'dim follows a light system without turning the page white.' }),
      row({ title: 'Version', value: version }),
      row({ title: 'Home', sub: 'lockin.surge.sh' })),
    h('div', { class: 'theme-row' },
      textButton('Dark', {
        cls: 'btn btn-quiet',
        pressed: theme === 'dark',
        focus: 'theme-dark',
        onclick: () => act({ type: 'action', action: 'theme', payload: { theme: 'dark' } }),
      }),
      textButton('Dim', {
        cls: 'btn btn-quiet',
        pressed: theme === 'dim',
        focus: 'theme-dim',
        onclick: () => act({ type: 'action', action: 'theme', payload: { theme: 'dim' } }),
      })),
    h('div', { class: 'form-line' },
      textButton('What this sees', {
        cls: 'btn btn-quiet',
        focus: 'trust',
        onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL('trust/index.html') }),
      })),
    h('div', { class: 'danger-zone' },
      exportButton,
      h('div', { class: 'pair-row' }, confirmInput, confirmButton),
      h('p', { class: 'note' }, 'Delete everything clears this browser and unlinks it. The phone keeps its own copy.')));
}

/* ---------- backup ---------- */

async function exportBackup() {
  try {
    const got = await chrome.storage.local.get('lockin.ext.v2');
    const blob = new Blob([JSON.stringify(got['lockin.ext.v2'] || {}, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = h('a', { href: url, download: 'lockin-extension-backup.json' });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce('Backup downloaded.');
  } catch (_) {
    announce('Could not build the backup.');
  }
}

/* ---------- render ---------- */

function paint() {
  if (!state) return;
  const focus = captureFocus(app);
  document.documentElement.dataset.theme = state.theme === 'dim' ? 'dim' : 'dark';
  app.replaceChildren(
    policySection(),
    quietSection(),
    studySection(),
    unlockSection(),
    scheduleSection(),
    sessionSection(),
    devicesSection(),
    diagnosticsSection(),
    aboutSection(),
  );
  restoreFocus(app, focus);
  observe();
}

function observe() {
  if (observer) observer.disconnect();
  if (!('IntersectionObserver' in window)) return;
  const links = new Map([...nav.querySelectorAll('a')].map((a) => [a.getAttribute('href')?.slice(1), a]));
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const [id, link] of links) link.classList.toggle('is-active', id === entry.target.id);
    }
  }, { rootMargin: '-20% 0px -65% 0px' });
  for (const node of app.querySelectorAll('.section')) observer.observe(node);
}

async function loadDiagnostics() {
  try {
    bytes = await chrome.storage.local.getBytesInUse(null);
  } catch (_) { bytes = 0; }
  try {
    hostAccess = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  } catch (_) { hostAccess = false; }
}

async function refresh(force = false) {
  await loadDiagnostics();
  try {
    const result = await send({ type: 'state' });
    if (!result?.ok || !result.state) {
      announce(result?.error || 'The worker is still waking up.');
      return;
    }
    state = result.state;
    const next = stampOf(state);
    if (isTyping() && !force) return;
    if (next === signature && !force) return;
    signature = next;
    paint();
  } catch (_) {
    announce('The extension is not responding.');
  }
}

refresh();
setInterval(refresh, 30000);
