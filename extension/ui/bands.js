/* Lockin extension — the bands.
 *
 * One column, one thing per band. The side panel, the popup fallback and the
 * options page all render these components, so a state change never means
 * two designs. No card borders between sections: 24px of space is enough.
 *
 * Bands do not own data. They receive a snapshot and call `actions`; the
 * worker is the only writer. */

import { dateKey } from '../core/time.js';
import { addWeb, blankDay, growDay } from '../core/day.js';
import { nextOccurrence } from '../core/schedule.js';
import { remainingSec } from '../core/session.js';
import { policySites, policyEntry } from '../core/space.js';
import { studySummary } from '../core/study.js';
import { h, icon, button } from './dom.js';
import { holdButton } from './hold.js';
import { dayline } from './dayline.js';
import { ring, setRing, ringText } from './ring.js';
import {
  ago, clock, countdown, daySplit, left, mins, percent, secs, truncateHost,
} from './format.js';

const START_MIN = 25;

/* ---------- derived state ---------- */

export function todayOf(state, now = Date.now()) {
  const key = dateKey(new Date(now));
  const stored = state?.days?.[key] || blankDay();
  const used = state?.usage?.[key] || {};
  const total = Object.values(used).reduce((sum, n) => sum + Math.max(0, Number(n) || 0), 0);
  return { key, day: growDay(stored, addWeb(blankDay(), total, used)) };
}

export function sessionLive(session, now = Date.now()) {
  if (!session) return false;
  if (session.phase !== 'running' && session.phase !== 'paused') return false;
  if (session.cfg?.mode === 'stop') return true;
  return Number(session.plannedEnd) > Number(now);
}

function totalMs(session) {
  const start = Number(session?.startedAt) || 0;
  const end = Number(session?.plannedEnd) || 0;
  return Math.max(1, end - start);
}

function sessionProgress(session, now) {
  if (!session) return 0;
  if (session.cfg?.mode === 'stop') return 0;
  const at = Number(session.pausedAt) > 0 ? Number(session.pausedAt) : now;
  return Math.max(0, Math.min(1, (at - Number(session.startedAt || 0)) / totalMs(session)));
}

function sessionRemaining(session, now) {
  if (!session) return 0;
  if (session.cfg?.mode === 'stop') {
    const start = Number(session.watchStart || session.startedAt) || now;
    return Math.max(0, now - start);
  }
  return Math.max(0, Math.round(remainingSec(session.plannedEnd, session.pausedAt, now) * 1000));
}

/* ---------- bands ---------- */

function headerBand(state, now) {
  const live = sessionLive(state.session, now);
  const strict = Boolean(state.strict);
  const remain = sessionRemaining(state.session, now);
  const status = live
    ? left(remain)
    : state.rules?.count ? 'holding' : 'open';
  const dot = ring({ size: 28, stroke: 1.5, progress: live ? sessionProgress(state.session, now) : 0, tone: live ? 'acc' : 'dim' });
  return h('header', { class: 'band band-head' },
    h('span', { class: 'wordmark' }, 'lockin', h('em', {}, '.')),
    h('span', { class: `head-status${live ? ' is-live' : ''}` },
      strict && live ? icon('lock', 12) : dot,
      h('span', { 'data-tick': 'head-left' }, status)));
}

function sessionBand(state, now, actions, compact) {
  const session = state.session;
  const live = sessionLive(session, now);
  const strict = Boolean(state.strict);
  const mine = String(session?.by || '') === String(state.deviceId || '');
  const canEnd = !strict || mine;
  const phase = session?.phase;
  const paused = phase === 'paused';
  const breakPhase = phase === 'break';
  const remain = sessionRemaining(session, now);
  const progress = live || breakPhase ? sessionProgress(session, now) : 0;
  const tone = breakPhase || paused ? 'warn' : live ? 'acc' : 'dim';
  const size = compact ? 28 : 96;

  const face = ring({ size, stroke: compact ? 1.5 : 2, progress, tone });
  if (compact) {
    const label = breakPhase ? `break · ${countdown(remain)}` : live ? countdown(remain) : 'not blocking';
    const rounds = Number(session?.cfg?.rounds) || 1;
    const idx = Number(session?.roundIdx) || 1;
    return h('section', { class: 'band band-session is-compact' },
      h('div', { class: 'session-row' },
        face,
        h('div', { class: 'session-copy' },
          h('b', { 'data-tick': 'session-time' }, label),
          h('small', { 'data-tick': 'session-sub' }, live && rounds > 1 ? `round ${idx} of ${rounds}` : live ? 'focus' : '')),
        live && !breakPhase
          ? holdButton({ label: 'End', focus: 'end', holdMs: 1400, disabled: !canEnd, note: canEnd ? '' : 'only the phone can end this', onConfirm: actions.end })
          : breakPhase
            ? button('Skip break', { cls: 'btn btn-quiet', focus: 'skip', onclick: actions.skipBreak })
            : button('Start 25m', { cls: 'btn btn-primary', focus: 'start', onclick: actions.start })));
  }

  const rounds = Math.max(1, Number(session?.cfg?.rounds) || 1);
  const idx = Math.max(1, Number(session?.roundIdx) || 1);
  const sub = live
    ? (rounds > 1 ? `round ${idx} of ${rounds}` : 'focus')
    : paused ? 'paused' : breakPhase ? 'break' : 'not blocking';

  let primary;
  if (live && !paused) {
    primary = holdButton({
      label: 'End session',
      focus: 'end',
      holdMs: 1400,
      disabled: !canEnd,
      note: canEnd ? '' : 'only the phone can end this',
      onConfirm: actions.end,
    });
  } else if (paused) {
    primary = h('div', { class: 'session-actions' },
      button('Resume', { cls: 'btn btn-primary', focus: 'resume', onclick: actions.resume }),
      holdButton({
        label: 'End',
        cls: 'btn btn-quiet hold',
        focus: 'end',
        disabled: !canEnd,
        note: canEnd ? '' : 'only the phone can end this',
        onConfirm: actions.end,
      }));
  } else if (breakPhase) {
    primary = button('Skip break', { cls: 'btn btn-primary', focus: 'skip', onclick: actions.skipBreak });
  } else {
    primary = button('Start focus 25m', { cls: 'btn btn-primary btn-wide', focus: 'start', onclick: actions.start, iconName: 'arrow' });
  }

  ringText(face, live ? (paused ? 'paused' : countdown(remain)) : breakPhase ? countdown(remain) : '—', sub);

  return h('section', { class: `band band-session${live ? ' is-live' : ''}${breakPhase ? ' is-break' : ''}` },
    h('div', { class: 'session-face' }, face),
    h('div', { class: 'session-under' },
      primary,
      h('a', {
        class: 'handoff',
        href: live
          ? 'https://lockin.surge.sh/actions/open?to=focus'
          : `https://lockin.surge.sh/actions/focus?min=${START_MIN}`,
        target: '_blank',
        rel: 'noreferrer',
        'data-focus': 'handoff',
      }, 'Open on phone', icon('arrow', 12))));
}

/* A manual block is a state, not a toast: it gets its own band with the
   countdown and the one way out. */
function blockBand(state, now, actions) {
  const globalUntil = Number(state.policy?.block?.until) || 0;
  const sites = Object.entries(state.policy?.sites || {})
    .filter(([, entry]) => entry && !entry.deleted && Number(entry.until) > now)
    .map(([host, entry]) => ({ host, until: Number(entry.until) }));
  const until = Math.max(globalUntil, ...sites.map((site) => site.until));
  if (until <= now) return null;

  const all = globalUntil > now;
  const label = all
    ? (sites.length ? `every listed site and ${sites.length} one-off${sites.length === 1 ? '' : 's'}` : 'every listed site')
    : sites.length === 1 ? sites[0].host : `${sites.length} sites`;

  return h('section', { class: 'band band-block' },
    h('p', { class: 'eyebrow' }, 'Manual block'),
    h('p', { class: 'block-time', 'data-tick': 'block-left' }, countdown(until - now)),
    h('p', { class: 'block-why' }, `${label} · until ${clock(until)}`),
    button('Let me back in', {
      cls: 'btn btn-quiet',
      focus: 'release',
      onclick: actions.release,
    }));
}

function todayBand(state, now, compact) {
  const { day } = todayOf(state, now);
  const split = daySplit(day);
  const goal = Math.max(0, Number(state.goalMin) || 0);
  const total = Math.max(0, split.totalMin);
  const focusPct = total ? (split.focusMin / total) * 100 : 0;
  const webPct = total ? (split.webMin / total) * 100 : 0;
  const phonePct = total ? (split.phoneMin / total) * 100 : 0;
  const hero = total ? mins(total) : '0m';
  const goalLabel = goal ? `of ${mins(goal)}` : '';

  const bar = h('div', { class: 'split-bar', role: 'img', 'aria-label': total
    ? `${mins(split.focusMin)} focus, ${mins(split.webMin)} browser, ${mins(split.phoneMin)} phone`
    : 'No time recorded today' },
  total
    ? [
      focusPct ? h('i', { class: 'split-focus', style: { width: `${focusPct}%` } }) : null,
      webPct ? h('i', { class: 'split-web', style: { width: `${webPct}%` } }) : null,
      phonePct ? h('i', { class: 'split-phone', style: { width: `${phonePct}%` } }) : null,
    ]
    : h('i', { class: 'split-empty' }));

  return h('section', { class: 'band band-today' },
    h('p', { class: 'eyebrow' }, 'Today'),
    h('p', { class: 'today-hero' },
      h('b', { 'data-tick': 'today-total' }, hero),
      goalLabel ? h('span', {}, goalLabel) : null),
    compact ? null : h('p', { class: 'today-split' },
      `${mins(split.focusMin)} focus · ${mins(split.webMin)} web · ${mins(split.phoneMin)} phone`),
    bar);
}

function nextBand(state, now) {
  const occ = nextOccurrence(state.schedule || [], new Date(now));
  if (!occ) {
    return h('section', { class: 'band band-next' },
      h('p', { class: 'eyebrow' }, 'Next'),
      h('p', { class: 'next-line is-empty' }, 'No blocks scheduled'),
      dayline({ schedule: state.schedule, now, wide: true }));
  }
  const from = `${clock(occ.start.getTime())}–${clock(occ.end.getTime())}`;
  const when = occ.ongoing
    ? `now · until ${clock(occ.end.getTime())}`
    : `in ${left(occ.start.getTime() - now)}`;
  return h('section', { class: 'band band-next' },
    h('p', { class: 'eyebrow' }, occ.ongoing ? 'Now' : 'Next'),
    h('p', { class: 'next-line' }, `${from} · ${when}`),
    dayline({ schedule: state.schedule, now, wide: true }));
}

function siteRow(state, host, now, actions, compact, strict) {
  const entry = policyEntry(state.policy, host) || { on: true, min: 0 };
  const today = todayOf(state, now).day;
  const used = Math.max(0, Number(today.webSites?.[host]) || 0);
  const limit = Math.max(0, Number(entry.min) || 0);
  const spent = limit > 0 && used >= limit * 60;
  const pct = limit > 0 ? Math.min(100, Math.round((used / (limit * 60)) * 100)) : 0;
  const passUntil = Number(state.passes?.[host]) || 0;
  const passed = passUntil > now;

  const toggle = h('button', {
    class: `site-dot${entry.on === false ? ' is-off' : ''}${spent ? ' is-spent' : ''}`,
    type: 'button',
    role: 'switch',
    'aria-checked': String(entry.on !== false),
    'aria-label': `${entry.on === false ? 'Block' : 'Unblock'} ${host}`,
    'data-focus': `site-${host}`,
    disabled: strict,
    title: strict ? 'locked by strict' : '',
    onclick: () => actions.toggleSite(host, entry.on === false),
  }, h('i'));

  const right = limit > 0
    ? `${secs(used)} / ${mins(limit)}`
    : secs(used);

  return h('div', { class: `site-row${spent ? ' is-spent' : ''}${passed ? ' is-passed' : ''}` },
    toggle,
    h('div', { class: 'site-main' },
      h('div', { class: 'site-line' },
        h('span', { class: 'site-host', title: host }, truncateHost(host, compact ? 18 : 24)),
        h('span', { class: 'site-time', 'data-tick': `site-${host}` },
          passed ? 'pass' : right)),
      h('div', { class: `site-bar${limit ? '' : ' is-none'}`, 'aria-hidden': 'true' },
        limit ? h('i', { style: { width: `${pct}%` } }) : null)));
}

function sitesBand(state, now, actions, compact, openAdd) {
  const strict = Boolean(state.strict) && sessionLive(state.session, now);
  const hosts = policySites(state.policy);
  const rows = hosts
    .slice()
    .sort((a, b) => {
      const ua = Number(todayOf(state, now).day.webSites?.[a]) || 0;
      const ub = Number(todayOf(state, now).day.webSites?.[b]) || 0;
      return ub - ua || a.localeCompare(b);
    })
    .slice(0, compact ? 4 : 8)
    .map((host) => siteRow(state, host, now, actions, compact, strict));

  const add = openAdd
    ? h('form', {
      class: 'add-site',
      onsubmit: (event) => {
        event.preventDefault();
        const input = event.currentTarget.querySelector('input');
        actions.addSite(input?.value || '');
      },
    },
    h('input', {
      type: 'text',
      name: 'host',
      placeholder: 'youtube.com',
      autocomplete: 'off',
      spellcheck: false,
      'aria-label': 'Add a site to block',
      'data-focus': 'add-input',
    }),
    h('button', { class: 'btn btn-quiet', type: 'submit', 'data-focus': 'add-submit' }, 'Add'))
    : button('Block a site', {
      cls: 'btn btn-plain',
      focus: 'add-open',
      iconName: 'plus',
      onclick: actions.openAdd,
      disabled: strict,
    });

  return h('section', { class: 'band band-sites' },
    strict ? h('p', { class: 'sites-locked' }, 'locked by strict') : null,
    hosts.length ? rows : h('p', { class: 'sites-empty' }, 'No sites on the list.'),
    add);
}

function devicesBand(state, now) {
  const list = Array.isArray(state.devices) ? state.devices : [];
  if (!list.length) return null;
  const rows = list.slice(0, 4).map((device) => {
    const mine = String(device.id || '') === String(state.deviceId || '');
    const offline = Number(device.lastSeen) > 0 && now - Number(device.lastSeen) > 10 * 60000;
    return h('span', { class: `device${offline ? ' is-offline' : ''}` },
      h('i', {}),
      h('span', {}, mine ? `${device.name || 'Chrome'} you` : String(device.name || 'Device')),
      h('span', { class: 'device-when' }, mine ? 'now' : ago(device.lastSeen, now, offline)));
  });
  return h('footer', { class: 'band band-devices' }, rows);
}

/* ---------- the view ---------- */

let addOpen = false;

export function resetView() {
  addOpen = false;
}

export function setAddOpen(flag) {
  addOpen = Boolean(flag);
}

/**
 * Render the whole panel into `root`. Returns `{ update(now) }`, which moves
 * only the things that change every second: the ring arc and the countdowns.
 */
export function renderView(root, state, actions, { compact = false } = {}) {
  const now = Date.now();
  const session = state.session;
  const live = sessionLive(session, now);
  const tone = session?.phase === 'break' || session?.phase === 'paused' ? 'warn' : live ? 'acc' : 'dim';

  root.replaceChildren(h('div', { class: `view${compact ? ' is-compact' : ''}` },
    headerBand(state, now),
    sessionBand(state, now, actions, compact),
    blockBand(state, now, actions),
    state.study?.youtube
      ? h('p', { class: 'band study-line' }, `Study only · ${studySummary(state.study)}`)
      : null,
    todayBand(state, now, compact),
    compact ? null : nextBand(state, now),
    sitesBand(state, now, actions, compact, addOpen),
    compact ? null : devicesBand(state, now),
    state.status === 'error' || state.pair?.lastError
      ? h('p', { class: 'band error-line', role: 'status' },
        state.pair?.lastError || 'Could not reach the space. Changes stay on this device.')
      : null,
    h('div', { class: 'band band-foot' },
      button('Settings', { cls: 'btn btn-plain', focus: 'options', iconName: 'chevron', onclick: actions.options }),
      state.pair?.code
        ? h('span', { class: 'pair-state' }, state.pair.spaceId ? `space ${state.pair.spaceId.slice(0, 6)}` : 'paired · read-only')
        : button('Pair phone', { cls: 'btn btn-plain', focus: 'pair', iconName: 'phone', onclick: actions.options }))));

  const face = root.querySelector('.band-session .ring');
  const time = root.querySelector('[data-tick="session-time"]');
  const head = root.querySelector('[data-tick="head-left"]');
  const hero = root.querySelector('[data-tick="today-total"]');
  const blockLeft = root.querySelector('[data-tick="block-left"]');
  const blockUntil = Math.max(
    Number(state.policy?.block?.until) || 0,
    ...Object.values(state.policy?.sites || {}).map((entry) => Number(entry?.until) || 0),
  );

  function update(tickNow = Date.now()) {
    const tickRemain = sessionRemaining(session, tickNow);
    const tickLive = sessionLive(session, tickNow);
    if (blockLeft && blockUntil > 0) {
      const ms = blockUntil - tickNow;
      blockLeft.textContent = countdown(Math.max(0, ms));
      if (ms <= 0) actions.expire?.();
    }
    if (face) {
      setRing(face, tickLive || session?.phase === 'break' ? sessionProgress(session, tickNow) : 0,
        tickLive ? tone : 'dim');
    }
    if (time) {
      time.textContent = session?.phase === 'break'
        ? `break · ${countdown(tickRemain)}`
        : tickLive
          ? (session?.phase === 'paused' ? 'paused' : countdown(tickRemain))
          : 'not blocking';
    }
    if (head) head.textContent = tickLive ? left(tickRemain) : (state.rules?.count ? 'holding' : 'open');
    if (hero) hero.textContent = mins(daySplit(todayOf(state, tickNow).day).totalMin || 0);
    if (tickNow >= Number(session?.plannedEnd || 0) && tickLive) actions.expire?.();
  }

  return { update };
}

export { START_MIN, percent };
