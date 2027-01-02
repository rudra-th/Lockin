/* Lockin — shared task controls: add, tick, remove. Used by Plan and Home. */

import { Store, uid } from './store.js';
import { el, todayKey, addDays, parseKey, prettyDate, weekdayShort } from './util.js';
import { svg } from './icons.js';
import { openSheet, hint } from './ui.js';

export function taskRow(t, onChange = () => {}) {
  const body = el('div', { class: 'body' }, el('div', { class: 'label' }, t.title));

  if ((t.stages || []).length) {
    const stages = el('div', { class: 'stages' });
    t.stages.forEach((g, gi) => {
      const box = el('input', {
        type: 'checkbox',
        checked: !!g.done,
        onchange: () => {
          Store.set((s) => {
            const task = s.tasks.find((y) => y.id === t.id);
            if (task?.stages?.[gi]) task.stages[gi].done = !g.done;
          });
          onChange();
        },
      });
      stages.append(el('label', {
        class: 'stage',
        style: g.done ? 'text-decoration:line-through;color:var(--tx-3)' : '',
      }, box, g.label));
    });
    body.append(stages);
  }

  const tick = el('button', {
    class: 'tick', innerHTML: svg('check', 13),
    'aria-label': t.doneAt ? 'Reopen task' : 'Complete task',
    onclick: () => {
      Store.set((s) => {
        const task = s.tasks.find((y) => y.id === t.id);
        if (task) task.doneAt = task.doneAt ? null : Date.now();
      });
      onChange();
    },
  });

  const del = el('button', {
    class: 'del', 'aria-label': `Delete “${t.title}”`, innerHTML: svg('trash', 15),
    onclick: () => {
      Store.set((s) => { s.tasks = s.tasks.filter((y) => y.id !== t.id); });
      onChange();
    },
  });

  return el('div', { class: `taskrow ${t.doneAt ? 'done' : ''}` }, tick, body, del);
}

export function taskAddForm(day, { placeholder = 'Add a task…', onChange = () => {} } = {}) {
  const input = el('input', {
    type: 'text', placeholder, maxlength: 120, 'aria-label': placeholder,
  });
  return el('form', {
    class: 'addtask',
    dataset: { day },
    onsubmit: (ev) => {
      ev.preventDefault();
      const title = input.value.trim();
      if (!title) return;
      Store.set((s) => s.tasks.push({
        id: uid('tk'), date: day, title, stages: [], doneAt: null,
      }));
      onChange();
      setTimeout(() => {
        document.querySelector(`.addtask[data-day="${day}"] input`)?.focus();
      }, 60);
    },
  },
    input,
    el('button', { type: 'submit', class: 'btn btn-primary', 'aria-label': 'Add task' }, svg('plus', 17)),
  );
}

/**
 * tasks: today's list. onAdd: when given, the inline form becomes one
 * always-visible "Add task" row that opens the full composer (Plan does this).
 */
export function taskList(day, tasks, { emptyText, placeholder, onChange, onAdd } = {}) {
  const list = el('div', { class: 'tasklist' });
  if (!tasks.length) list.append(el('div', { class: 'empty task-empty' }, emptyText));
  tasks.forEach((t) => list.append(taskRow(t, onChange)));
  if (onAdd) {
    list.append(el('button', { type: 'button', class: 'addtask-row', onclick: onAdd },
      el('span', { class: 'addtask-plus', innerHTML: svg('plus', 16) }),
      'Add task'));
  } else {
    list.append(taskAddForm(day, { placeholder, onChange }));
  }
  return list;
}

const MAX_STEPS = 12;

/**
 * The Plan's task composer: title, a day picker, optional steps, and both
 * "Add task" and "Add another" so several tasks go in without reopening it.
 */
export function openTaskComposer({ day = todayKey(), onChange = () => {} } = {}) {
  const today = todayKey();
  let picked = day || today;

  openSheet('New task', (close) => {
    const titleInp = el('input', {
      class: 'inp tc-title', type: 'text', maxlength: 120, placeholder: 'What needs doing?',
      autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Task title',
    });

    /* A full week starting on the day being viewed, so it is always one row
       of seven and never wraps. */
    const keys = Array.from({ length: 7 }, (_, i) => addDays(picked, i));
    const dayButtons = keys.map((key) => {
      const btn = el('button', {
        type: 'button', class: 'daypick-btn',
        'aria-pressed': String(key === picked),
        'aria-label': prettyDate(key),
        onclick: (ev) => {
          picked = key;
          dayButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.day === picked)));
          ev.currentTarget.blur();
        },
      },
        el('span', { class: 'tc-dow' }, key === today ? 'Today' : weekdayShort(key)),
        el('span', { class: 'tc-dom' }, String(parseKey(key).getDate())));
      btn.dataset.day = key;
      return btn;
    });
    const days = el('div', { class: 'daypick tc-days', role: 'group', 'aria-label': 'Day' }, dayButtons);

    const steps = el('div', { class: 'tc-steps' });
    const addStepBtn = el('button', {
      type: 'button', class: 'tc-addstep',
      onclick: () => addStep(),
    }, el('span', { class: 'tc-addstep-ic', innerHTML: svg('plus', 14) }), 'Add a step');

    const renumber = () => {
      [...steps.querySelectorAll('.tc-stepinp')].forEach((inp, i) => {
        inp.placeholder = `Step ${i + 1}`;
      });
      addStepBtn.hidden = steps.children.length >= MAX_STEPS;
    };

    const addStep = () => {
      if (steps.children.length >= MAX_STEPS) {
        hint(`Up to ${MAX_STEPS} steps.`);
        return;
      }
      const inp = el('input', {
        class: 'inp tc-stepinp', type: 'text', maxlength: 80,
        placeholder: `Step ${steps.children.length + 1}`, autocomplete: 'off', spellcheck: 'false',
        'aria-label': 'Step',
      });
      const row = el('div', { class: 'tc-step' }, inp,
        el('button', {
          type: 'button', class: 'iconbtn tc-stepdel', 'aria-label': 'Remove step',
          innerHTML: svg('x', 14),
          onclick: () => { row.remove(); renumber(); },
        }));
      steps.append(row);
      renumber();
      inp.focus();
    };

    const save = (again) => {
      const title = titleInp.value.trim();
      if (!title) {
        hint('Give the task a title first.');
        titleInp.focus();
        return;
      }
      const stages = [...steps.querySelectorAll('.tc-stepinp')]
        .map((i) => i.value.trim())
        .filter(Boolean)
        .map((label) => ({ label, done: false }));

      Store.set((s) => s.tasks.push({
        id: uid('tk'), date: picked, title, stages, doneAt: null,
      }));
      onChange();

      if (!again) {
        close();
        hint(`Added to ${prettyDate(picked)}.`);
        return;
      }
      titleInp.value = '';
      steps.replaceChildren();
      renumber();
      hint('Task added. Add the next one.');
      titleInp.focus();
    };

    const form = el('form', {
      class: 'fields tc-form',
      onsubmit: (ev) => { ev.preventDefault(); save(false); },
    },
      el('div', { class: 'field' },
        el('span', {}, 'Task'),
        titleInp),
      el('div', { class: 'field' },
        el('span', {}, 'Day'),
        days),
      el('div', { class: 'field' },
        el('span', {}, 'Steps (optional)'),
        steps,
        addStepBtn),
      el('div', { class: 'tc-actions' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, 'Add task'),
        el('button', {
          type: 'button', class: 'btn btn-subtle',
          onclick: () => save(true),
        }, 'Add another')));

    setTimeout(() => titleInp.focus({ preventScroll: true }), 80);
    return form;
  });
}
