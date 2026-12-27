/* Lockin — Home: today, in one glance.
   Editorial header, one glass hero (minutes focused, the ring, the one Start),
   the next block, the week as seven quiet bars, and the sessions already
   banked today. The record and the heatmap live on Progress. */

import { Store } from '../store.js';
import { Router } from '../router.js';
import {
  el, todayKey, fmtMin, daysUntil, dateKey, clockLabel,
  nextOccurrence, addDays, parseKey, DAYS,
} from '../util.js';
import { svg } from '../icons.js';
import { openSheet, hint } from '../ui.js';
import { daySummary } from '../../../shared/core/insights.js';

export function initHome(Router) {
  Router.register('/home', { mount, unmount });
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** A target reads as a length of time, not a clock figure: "2 hours". */
function goalWords(min) {
  if (min >= 60 && min % 60 === 0) {
    const h = min / 60;
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  return fmtMin(min);
}

const dayKeyOf = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function greetingBase() {
  const h = new Date().getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 22) return 'Good evening';
  return 'Still going';
}

function studyLabel() {
  const h = new Date().getHours();
  if (h < 5) return 'Late-night study';
  if (h < 12) return "This morning's study";
  if (h < 17) return "This afternoon's study";
  return "Tonight's study";
}

function dateLine() {
  const d = new Date();
  return `${d.toLocaleDateString(undefined, { weekday: 'long' })} · ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function dayLabel(date) {
  const now = new Date();
  if (dayKeyOf(date) === dayKeyOf(now)) return 'Today';
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (dayKeyOf(date) === dayKeyOf(tomorrow)) return 'Tomorrow';
  return DAYS[date.getDay()];
}

/** "in 3h 12m" / "in 18m" / "in 2d" — rounded up, never a fake zero. */
function untilLabel(ms) {
  const mins = Math.max(0, Math.ceil(ms / 60000));
  if (mins <= 1) return 'in a minute';
  if (mins < 60) return `in ${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return `in ${h}h${m ? ` ${m}m` : ''}`;
  return `in ${Math.round(h / 24)}d`;
}

/** Minutes inside the live session that are not banked yet. */
function liveMinutes() {
  const s = Store.state.session;
  if (!s || !['running', 'paused'].includes(s.phase)) return 0;
  if (s.cfg?.mode === 'stop') {
    const ms = (s.savedMs || 0) + (s.phase === 'running' ? Date.now() - s.startedAt : 0);
    return Math.max(0, Math.floor(ms / 60000));
  }
  return Math.max(0, Math.floor((Date.now() - s.startedAt) / 60000));
}

function isLive() {
  return Boolean(Store.state.session
    && ['running', 'break', 'paused'].includes(Store.state.session.phase));
}

/* ---------- header ---------- */

function topBar() {
  const p = Store.state.profile || {};
  const greet = el('h1', { class: 'home-greet' });
  const base = greetingBase();
  const first = String(p.name || '').trim().split(/\s+/)[0];
  if (first) {
    greet.append(document.createTextNode(`${base}, `), el('em', {}, first));
  } else {
    greet.append(document.createTextNode(base));
  }

  /* Plain text, not a pill: the exam is a fact, not a control that needs a
     frame. The whole line is still one 44px-tall tap target. */
  const exam = el('button', {
    class: `home-exam-line${p.exam || p.examDate ? '' : ' is-empty'}`,
    type: 'button',
    onclick: () => Router.go('/settings?profile=1'),
    'aria-label': 'Exam countdown — edit your exam',
  });

  if (!p.exam && !p.examDate) {
    exam.append(el('span', {}, 'Set your exam date'));
  } else {
    const days = p.examDate ? daysUntil(p.examDate) : null;
    const label = p.exam || 'Your exam';
    if (days == null) {
      exam.append(el('span', {}, label), el('span', { class: 'exam-dot' }, '·'), el('span', {}, 'add date'));
    } else if (days < 0) {
      exam.append(el('span', { class: 'exam-name' }, label), el('span', { class: 'exam-dot' }, '·'), el('span', {}, 'passed'));
    } else {
      exam.append(
        el('span', { class: 'exam-name' }, label),
        el('span', { class: 'exam-dot' }, '·'),
        el('b', {}, days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} left`),
      );
    }
  }

  return el('header', { class: 'home-top' },
    el('div', { class: 'home-date' }, dateLine()),
    greet,
    exam,
  );
}

/* ---------- hero: today's minutes ---------- */

function ringNode() {
  const size = 86;
  const r = 36;
  const c = 2 * Math.PI * r;
  const id = `ring-${Math.random().toString(36).slice(2, 8)}`;
  const fill = el('circle', {
    cx: size / 2, cy: size / 2, r, fill: 'none',
    stroke: `url(#${id})`, 'stroke-width': 5, 'stroke-linecap': 'round',
    'stroke-dasharray': String(c), 'stroke-dashoffset': String(c),
    transform: `rotate(-90 ${size / 2} ${size / 2})`,
  });
  const node = el('svg', {
    class: 'hero-ring', width: size, height: size, viewBox: `0 0 ${size} ${size}`,
    role: 'img', 'aria-label': 'No focus banked yet',
  },
    el('defs', {},
      el('linearGradient', { id, x1: '0', y1: '0', x2: '1', y2: '1' },
        el('stop', { offset: '0', 'stop-color': 'var(--acc-2)' }),
        el('stop', { offset: '1', 'stop-color': 'var(--acc)' }),
      ),
    ),
    el('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'rgba(255,255,255,.13)', 'stroke-width': 5 }),
    fill,
    el('circle', { cx: size / 2, cy: size / 2, r: 27, fill: 'none', stroke: 'rgba(255,255,255,.045)', 'stroke-width': 1 }),
  );
  return { node, fill, c, size };
}

function heroCard() {
  const suggested = Store.state.settings.pomo?.focus || 25;
  const ring = ringNode();

  const num = el('b', {});
  const goalLabel = el('span', {});
  const note = el('p', { class: 'hero-note' });
  const live = el('span', { class: 'hero-live', hidden: true }, el('i', { 'aria-hidden': 'true' }), 'Live');
  const streak = el('span', { class: 'hero-streak' });

  const ctaIco = el('span', { class: 'home-cta-ico', 'aria-hidden': 'true', innerHTML: svg(isLive() ? 'play' : 'lock', 15) });
  const ctaTxt = el('span', {});
  const cta = el('button', {
    class: 'btn btn-primary home-cta', type: 'button',
    onclick: () => Router.go(isLive() ? '/focus' : `/focus?min=${suggested}&mode=timer`),
  }, ctaIco, ctaTxt);

  const foot = el('div', { class: 'hero-foot' },
    note,
    el('button', {
      class: 'hero-link', type: 'button',
      onclick: () => Router.go('/progress'),
      'aria-label': 'Open Progress — your focus record',
    }, 'Progress ›'),
  );

  const card = el('section', { class: 'hero' },
    el('div', { class: 'hero-top' },
      el('span', { class: 'hero-label' }, studyLabel()),
      live,
      streak,
    ),
    el('div', { class: 'hero-main' },
      el('div', { class: 'hero-num' }, num, goalLabel),
      ring.node,
    ),
    foot,
    cta,
  );

  const paintCta = (nowLive) => {
    ctaIco.innerHTML = svg(nowLive ? 'play' : 'lock', 15);
    ctaTxt.textContent = nowLive ? 'Back to the room' : `Start ${suggested} minute${suggested === 1 ? '' : 's'}`;
  };

  function update(min, nowLive) {
    const g = Store.goalToday();
    const shown = nowLive ? Math.max(min, Store.focusMinutesOn(todayKey()) + liveMinutes()) : min;
    const pct = g ? clamp01(shown / g) : 0;
    num.textContent = fmtMin(shown);
    goalLabel.textContent = g ? `of ${goalWords(g)}` : 'focused';
    ring.fill.setAttribute('stroke-dashoffset', String(ring.c * (1 - pct)));
    ring.node.setAttribute('aria-label', g
      ? `${Math.round(pct * 100)}% of ${fmtMin(g)} focused`
      : `${fmtMin(shown)} focused`);
    card.classList.toggle('is-met', Boolean(g) && shown >= g);

    live.hidden = !nowLive;
    const days = Store.goalStreak();
    const showStreak = !nowLive && days >= 1;
    streak.hidden = !showStreak;
    if (showStreak) {
      const word = days < WORDS.length ? WORDS[days] : String(days);
      streak.textContent = `${word} good day${days === 1 ? '' : 's'}`;
    }

    note.replaceChildren(el('em', {}, !g
      ? 'Set a daily target in You'
      : !shown
        ? `${fmtMin(g)} to go`
        : shown >= g
          ? `${fmtMin(shown - g)} over target`
          : `${fmtMin(g - shown)} to go`));

    paintCta(nowLive);
  }

  update(Store.focusMinutesOn(todayKey()), isLive());
  return { node: card, update };
}

/* ---------- the next block ---------- */

function nextBlock() {
  const time = el('span', { class: 'next-time' });
  const kicker = el('span', { class: 'next-kicker' });
  const name = el('span', { class: 'next-name' });
  const meta = el('span', { class: 'next-meta' });
  const node = el('button', {
    class: 'next', type: 'button',
    onclick: () => Router.go('/schedule'),
    'aria-label': 'Open the plan',
  },
    time,
    el('span', { class: 'next-body' }, kicker, name, meta),
    el('span', { class: 'next-go', innerHTML: svg('chevR', 17) }),
  );

  function update() {
    const now = new Date();
    const all = Store.schedules();
    const schedules = Store.planSchedules();
    const next = nextOccurrence(schedules, now,
      (occ) => Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start)));

    if (!next) {
      node.classList.add('is-empty');
      time.textContent = '—';
      kicker.hidden = true;
      kicker.textContent = '';
      if (!all.length) {
        name.textContent = 'Nothing planned';
        meta.textContent = 'Add a block';
      } else if (!Store.planOn()) {
        name.textContent = 'Plan paused';
        meta.textContent = 'Alerts and blocking are off';
      } else {
        name.textContent = 'No blocks this week';
        meta.textContent = 'Open the plan';
      }
      return;
    }

    node.classList.remove('is-empty');
    const s = next.schedule;
    const start = new Date(next.start);
    if (next.ongoing) {
      time.replaceChildren(el('b', {}, 'Now'), el('span', {}, `→ ${clockLabel(next.end)}`));
      kicker.hidden = false;
      kicker.textContent = 'In a block';
      kicker.classList.add('is-now');
      name.textContent = s.name;
      meta.textContent = `ends ${untilLabel(next.end - now)}`;
    } else {
      time.replaceChildren(
        el('b', {}, clockLabel(start)),
        el('span', {}, dayLabel(start)),
      );
      /* The row already reads as the next thing on the plan; only a live
         block needs a state word above its name. */
      kicker.hidden = true;
      kicker.textContent = '';
      kicker.classList.remove('is-now');
      name.textContent = s.name;
      const mins = Math.max(1, Math.round((next.end - next.start) / 60000));
      meta.textContent = `${fmtMin(mins)} · ${untilLabel(next.start - now)}`;
    }
  }

  update();
  return { node, update };
}

/* ---------- this week, as seven bars ---------- */

function weekStrip() {
  const t = todayKey();
  const dow = (parseKey(t).getDay() + 6) % 7; // Monday first
  const monday = addDays(t, -dow);
  const days = [];
  for (let i = 0; i < 7; i += 1) days.push(addDays(monday, i));

  const vals = days.map((d) => (d > t ? 0 : Store.focusMinutesOn(d)));
  const max = Math.max(60, ...vals);
  const total = vals.reduce((a, b) => a + b, 0);
  const met = days.filter((d) => d <= t && Store.dayGoalMet(d)).length;

  const strip = el('div', {
    class: 'week-strip', role: 'img',
    'aria-label': `This week: ${fmtMin(total)} focused, ${met} day${met === 1 ? '' : 's'} on target`,
  }, days.map((d, i) => {
    const mins = vals[i];
    const on = mins > 0;
    const future = d > t;
    return el('div', {
      class: `week-day${on ? ' is-on' : ''}${d === t ? ' is-today' : ''}`,
      title: future ? 'Still to come' : `${fmtMin(mins)} focused`,
    },
      el('div', { class: 'week-bar' },
        el('i', { style: `height:${on ? Math.max(4, Math.round((mins / max) * 30)) : 3}px` }),
      ),
      el('em', {}, WEEK_LETTERS[i]),
    );
  }));

  return el('section', { class: 'week' },
    el('div', { class: 'week-head' },
      el('span', { class: 'week-label' }, 'This week'),
      el('span', { class: 'week-val' }, fmtMin(total)),
    ),
    strip,
  );
}

/* ---------- earlier today ---------- */

function earlierToday() {
  const t = todayKey();
  const rows = (Store.state.sessions || [])
    .filter((s) => s.kind === 'focus' && s.day === t && !s.voided && Store.sessionMins(s) >= 1)
    .sort((a, b) => a.start - b.start)
    .slice(-3);

  const log = el('section', { class: 'log', hidden: rows.length === 0, 'aria-label': 'Earlier today' });
  if (!rows.length) return log;

  const titleOf = (s) => {
    const task = (s.taskIds || [])
      .map((id) => (Store.state.tasks || []).find((task) => task.id === id))
      .find(Boolean);
    if (task?.name) return task.name;
    const block = s.scheduleId
      ? Store.schedules().find((sch) => sch.id === s.scheduleId)
      : null;
    return block?.name || 'Focus session';
  };

  log.append(
    el('div', { class: 'log-head' },
      el('span', {}, 'Earlier today'),
      el('button', {
        class: 'log-all', type: 'button',
        onclick: () => Router.go('/progress'),
        'aria-label': 'View every session in Progress',
      }, 'View all ›'),
    ),
    ...rows.map((s) => el('div', { class: 'log-row' },
      el('span', { class: 'log-tick' }, svg('check', 9)),
      el('span', { class: 'log-main' },
        el('b', {}, titleOf(s)),
        el('span', {}, `${clockLabel(s.start)} – ${clockLabel(s.end)}${s.aborted ? ' · ended early' : ''}`),
      ),
      el('span', { class: 'log-mins' }, fmtMin(Store.sessionMins(s))),
    )),
  );

  return log;
}

/* ---------- end-of-day debrief + replan ---------- */

const MOODS = [
  ['good', 'Went well'],
  ['mixed', 'Mixed'],
  ['hard', 'Hard day'],
];

function todaySummary(day = todayKey()) {
  return daySummary({
    day,
    sessions: Store.state.sessions,
    blocks: Store.blocks(day).map((b) => ({
      ...b,
      kind: Store.activity(b.actId)?.kind || 'other',
    })),
    tasks: Store.state.tasks,
  });
}

function debriefText(sum) {
  const bits = [];
  if (sum.planned > 0) bits.push(`${fmtMin(sum.actual)} of ${fmtMin(sum.planned)} planned`);
  else bits.push(`${fmtMin(sum.actual)} focused`);
  if (sum.tasksDone || sum.tasksOpen) {
    bits.push(`${sum.tasksDone} task${sum.tasksDone === 1 ? '' : 's'} done`);
    if (sum.tasksOpen) bits.push(`${sum.tasksOpen} left`);
  }
  return bits.join(' \u00b7 ');
}

function openDebrief(day, redraw) {
  const sum = todaySummary(day);
  const saved = Store.state.debriefs?.[day] || null;
  const tomorrow = addDays(day, 1);
  const tomorrowBlocks = Store.blocks(tomorrow)
    .filter((b) => Store.activity(b.actId)?.kind !== 'sleep');
  const tomorrowTasks = Store.state.tasks.filter((t) => t.date === tomorrow && !t.doneAt);

  let mood = saved?.mood || '';
  let replan = saved?.replan ?? true;

  const note = el('textarea', {
    class: 'input debrief-note', rows: '3', maxlength: '600',
    placeholder: 'One line about how today went...',
    'aria-label': 'Debrief note',
  });
  note.value = saved?.note || '';

  const moodBtns = MOODS.map(([value, label]) => {
    const btn = el('button', {
      class: `debrief-mood${mood === value ? ' is-on' : ''}`,
      type: 'button', 'aria-pressed': String(mood === value),
    }, label);
    btn.addEventListener('click', () => {
      mood = mood === value ? '' : value;
      moodBtns.forEach((b, i) => {
        const on = mood === MOODS[i][0];
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', String(on));
      });
    });
    return btn;
  });

  const replanBtn = el('button', {
    class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(replan),
    'aria-label': 'Replan tomorrow after saving',
  });
  replanBtn.classList.toggle('is-on', replan);
  replanBtn.addEventListener('click', () => {
    replan = !replan;
    replanBtn.classList.toggle('is-on', replan);
    replanBtn.setAttribute('aria-checked', String(replan));
  });

  const save = (goPlan) => {
    Store.set((st) => {
      if (!st.debriefs || typeof st.debriefs !== 'object') st.debriefs = {};
      st.debriefs[day] = {
        mood,
        note: note.value.trim().slice(0, 600),
        replan: Boolean(goPlan && replan),
        doneAt: Date.now(),
      };
    });
  };

  openSheet('Close out today', (close) => [
    el('p', { class: 'sheet-lede' }, debriefText(sum)),
    el('div', { class: 'debrief-summary' },
      el('div', { class: 'debrief-stat' },
        el('b', {}, fmtMin(sum.actual)),
        el('span', {}, sum.planned ? `of ${fmtMin(sum.planned)} planned` : 'focused today')),
      el('div', { class: 'debrief-stat' },
        el('b', {}, sum.planned ? `${sum.pct}%` : '-'),
        el('span', {}, 'of the plan kept')),
      el('div', { class: 'debrief-stat' },
        el('b', {}, `${sum.tasksDone}/${sum.tasksDone + sum.tasksOpen}`),
        el('span', {}, 'tasks done')),
    ),
    el('div', { class: 'debrief-label' }, 'How did today feel?'),
    el('div', { class: 'debrief-moods' }, moodBtns),
    el('label', { class: 'debrief-label', for: 'debrief-note' }, 'Anything worth remembering?'),
    note,
    el('div', { class: 'debrief-tomorrow' },
      el('div', { class: 'grow' },
        el('b', {}, 'Replan tomorrow'),
        el('span', {}, tomorrowBlocks.length || tomorrowTasks.length
          ? `${tomorrowBlocks.length} block${tomorrowBlocks.length === 1 ? '' : 's'} and ${tomorrowTasks.length} open task${tomorrowTasks.length === 1 ? '' : 's'} already set.`
          : 'Tomorrow is empty. Open the plan and paint what matters.')),
      replanBtn),
    el('div', { class: 'btn-stack' },
      el('button', {
        class: 'btn btn-primary btn-block', type: 'button',
        onclick: () => {
          save(true);
          close();
          if (replan) Router.go(`/schedule?day=${tomorrow}`);
          else { hint('Debrief saved.'); redraw(); }
        },
      }, 'Save & plan tomorrow'),
      el('button', {
        class: 'btn btn-subtle btn-block', type: 'button',
        onclick: () => { save(false); close(); hint('Debrief saved.'); redraw(); },
      }, 'Save debrief'),
    ),
  ]);
}

function debriefSlot() {
  const slot = el('div', { class: 'debrief-slot' });
  const draw = () => {
    slot.textContent = '';
    const day = todayKey();
    const sum = todaySummary(day);
    const saved = Store.state.debriefs?.[day] || null;
    const hour = new Date().getHours();
    if (!saved && sum.actual <= 0 && hour < 17) return;

    if (saved) {
      const moodLabel = MOODS.find(([value]) => value === saved.mood)?.[1] || '';
      slot.append(el('div', { class: 'card debrief-card is-done' },
        el('div', { class: 'debrief-top' },
          el('div', { class: 'grow' },
            el('span', { class: 'debrief-kicker' }, 'Day debriefed'),
            el('h2', {}, moodLabel || 'Closed out'),
          ),
          el('button', {
            class: 'ctl-inline-btn', type: 'button',
            onclick: () => openDebrief(day, draw),
          }, 'Edit'),
        ),
        saved.note ? el('p', { class: 'debrief-note-text' }, saved.note) : null,
        el('div', { class: 'debrief-foot' },
          el('span', {}, debriefText(sum)),
          el('button', {
            class: 'debrief-plan', type: 'button',
            onclick: () => Router.go(`/schedule?day=${addDays(day, 1)}`),
          }, 'Plan tomorrow', el('span', { 'aria-hidden': 'true', innerHTML: svg('chevR', 14) })),
        ),
      ));
      return;
    }

    slot.append(el('div', { class: 'card debrief-card' },
      el('span', { class: 'debrief-kicker' }, 'End of day'),
      el('h2', {}, 'Close the loop on today'),
      el('p', { class: 'debrief-copy' }, debriefText(sum)),
      el('div', { class: 'debrief-actions' },
        el('button', {
          class: 'btn btn-primary', type: 'button',
          onclick: () => openDebrief(day, draw),
        }, 'Debrief today'),
        el('button', {
          class: 'btn btn-subtle', type: 'button',
          onclick: () => Router.go(`/schedule?day=${addDays(day, 1)}`),
        }, 'Plan tomorrow'),
      ),
    ));
  };
  draw();
  return slot;
}

/* ---------- render ---------- */

let tickTimer = null;
let paintedDay = '';

function paint(host, animate = true) {
  clearInterval(tickTimer);
  paintedDay = todayKey();

  const hero = heroCard();
  const next = nextBlock();

  host.append(el('section', { class: `home${animate ? ' view-anim' : ''}` },
    topBar(),
    hero.node,
    next.node,
    weekStrip(),
    earlierToday(),
    debriefSlot(),
  ));

  tickTimer = setInterval(() => {
    if (todayKey() !== paintedDay) {
      host.textContent = '';
      paint(host, false);
      return;
    }
    hero.update(Store.focusMinutesOn(paintedDay) + liveMinutes(), isLive());
    next.update();
  }, 30000);
}

function mount(host) {
  document.body.dataset.mode = '';
  paint(host);
}

function unmount() {
  clearInterval(tickTimer);
  tickTimer = null;
}
