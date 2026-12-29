/* Lockin — Plan → PDF.
   One A4 landscape page you can print or send, and the same file read back:
   a Lockin PDF carries the exact timetable under its header, so importing one
   is lossless; a school PDF is read by its weekday headers and time rows.
   Nothing from a file is trusted beyond the visible week: parsed dates pick a
   weekday, never a date outside the week on screen. */

import { Store } from '../store.js';
import { el, dateKey, parseKey, toHM, startOfWeek } from '../util.js';
import { svg } from '../icons.js';
import { openSheet, hint, closeSheet } from '../ui.js';
import { isNative, shareFile } from '../native.js';
import { pdfModel } from '../../../shared/core/pdf/model.js';
import { writePdf } from '../../../shared/core/pdf/write.js';
import { bytesToBase64 } from '../../../shared/core/pdf/base64.js';
import { readPayload } from '../../../shared/core/pdf/payload.js';
import { extractPdf } from '../../../shared/core/pdf/read.js';
import { parseTimetable } from '../../../shared/core/pdf/parse.js';
import { mapImport } from '../../../shared/core/pdf/import.js';
import { kindOf } from '../../../shared/core/palette.js';
import { makeDayPlanFile, deliverDayPlan } from '../day-image.js';
import { icsFromModel, icsFileName } from '../../../shared/core/ics.js';
import { buildPlanLink } from '../../../shared/core/plan-link.js';

const WEEK_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/* Monday first everywhere in the plan. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const KIND_LABEL = { study: 'Study', sleep: 'Sleep', rest: 'Rest', other: 'Other' };
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function rangeLabel(start, end) {
  const a = MONTH_SHORT[start.getMonth()];
  const b = MONTH_SHORT[end.getMonth()];
  if (a === b) return `${start.getDate()}–${end.getDate()} ${a}`;
  return `${start.getDate()} ${a} – ${end.getDate()} ${b}`;
}

function dayLabel(key) {
  const d = parseKey(key);
  return `${WEEK_SHORT[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

/** The skip predicate the grid uses, so a dismissed block stays dismissed. */
function skipCheck() {
  return (occ) => Store.isBlockSkipped(occ.schedule.id, dateKey(occ.start));
}

function weekStartOf(selected) {
  return startOfWeek(parseKey(selected));
}

/* ---------- save ---------- */

export function openSavePdf(selected) {
  const start = weekStartOf(selected);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  const isSkipped = skipCheck();
  const base = { schedules: Store.schedules(), weekStart: start, isSkipped };
  const week = pdfModel({ ...base, scope: 'week' });
  const day = pdfModel({ ...base, scope: 'day', selected });

  const row = (title, meta, enabled, makeBytes, name, opts = {}) => {
    const mime = opts.mime || 'application/pdf';
    const save = el('button', {
      class: 'plan-pdfsave', type: 'button',
      'aria-label': opts.aria || `Save ${title} as PDF`,
      disabled: !enabled,
    }, 'Save');
    save.addEventListener('click', () => {
      if (!enabled) return;
      closeSheet();
      deliverData(makeBytes(), name, mime);
    });
    return el('div', { class: 'plan-pdfrow' },
      el('div', { class: 'plan-pdfrow-main' },
        el('strong', {}, title),
        el('span', { class: 'plan-pdfmeta' }, meta)),
      save);
  };

  const imageBtn = el('button', {
    class: 'plan-pdfsave', type: 'button', 'aria-label': 'Save this day as an image',
    disabled: !day.total,
  }, 'Save');
  imageBtn.addEventListener('click', async () => {
    if (!day.total) return;
    imageBtn.disabled = true;
    const label = imageBtn.textContent;
    imageBtn.textContent = '…';
    try {
      const made = await makeDayPlanFile(day, selected);
      closeSheet();
      const ok = await deliverDayPlan(made, selected);
      if (!ok) hint("Couldn't share the image.");
    } catch (_) {
      hint("Couldn't build the image.");
    } finally {
      imageBtn.disabled = !day.total;
      imageBtn.textContent = label;
    }
  });

  const icsBytes = (model) => new TextEncoder().encode(icsFromModel(model).text);
  const link = buildPlanLink(Store.schedules());
  let linkNode = null;
  if (link) {
    const input = el('input', {
      class: 'input plan-link-input', type: 'text', readonly: '',
      'aria-label': 'Shareable plan link',
    });
    input.value = link;
    const copyBtn = el('button', {
      class: 'plan-pdfsave', type: 'button', 'aria-label': 'Copy shareable plan link',
    }, 'Copy');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(link);
        hint('Plan link copied');
      } catch (_) {
        input.focus();
        input.select();
        hint('Select and copy the link');
      }
    });
    linkNode = el('div', { class: 'plan-linkblock' },
      el('div', { class: 'plan-pdfrow-main' },
        el('strong', {}, 'Shareable plan link'),
        el('span', { class: 'plan-pdfmeta' }, 'Opens this plan in Lockin for review')),
      el('div', { class: 'plan-linkrow' }, input, copyBtn),
    );
  }

  openSheet('Save or share plan', () => [
    el('p', { class: 'sheet-lede' }, 'A clean page for the day or the week — print it, send it, or post it.'),
    el('div', { class: 'plan-pdfrows' },
      row('This day · PDF', day.total
        ? `${dayLabel(selected)} · ${plural(day.total, 'block')} · one-day page`
        : 'Nothing planned', day.total > 0,
      () => writePdf(day), `lockin-day-${selected}.pdf`),
      el('div', { class: 'plan-pdfrow' },
        el('div', { class: 'plan-pdfrow-main' },
          el('strong', {}, 'This day · Image'),
          el('span', { class: 'plan-pdfmeta' }, day.total
            ? `${dayLabel(selected)} · 4:5 poster for sharing`
            : 'Nothing planned')),
        imageBtn),
      row('This week · PDF', week.total
        ? `${rangeLabel(start, end)} · ${plural(week.total, 'block')}`
        : 'Nothing planned', week.total > 0,
      () => writePdf(week), `lockin-week-${week.weekStart}.pdf`),
      row('This day — Calendar (.ics)', day.total
        ? `${dayLabel(selected)} — import into any calendar`
        : 'Nothing planned', day.total > 0,
      () => icsBytes(day), icsFileName(day), {
        mime: 'text/calendar', aria: 'Save this day as an ICS calendar file',
      }),
      row('This week — Calendar (.ics)', week.total
        ? `${rangeLabel(start, end)} — every planned block`
        : 'Nothing planned', week.total > 0,
      () => icsBytes(week), icsFileName(week), {
        mime: 'text/calendar', aria: 'Save this week as an ICS calendar file',
      })),
    linkNode,
    week.total || day.total ? el('p', { class: 'plan-pdfnote' },
      'Lockin PDFs carry the timetable inside them, so importing one back is exact.') : null,
    week.total || day.total ? null : el('p', { class: 'plan-pdfnote' }, 'Paint a day first.'),
  ]);
}

/** Native shares the file; the web downloads it. */
async function deliverData(data, name, mime) {
  const bytes = data instanceof Uint8Array
    ? data
    : new TextEncoder().encode(String(data ?? ''));
  if (isNative) {
    const ok = await shareFile({ name, mime, base64: bytesToBase64(bytes) });
    if (!ok) hint("Couldn't share the file.");
    return;
  }
  try {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name, style: 'display:none' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (_) {
    hint("Couldn't save the file.");
  }
}

/* ---------- shared plan link ---------- */

/** Review a plan received through a share link, then add it in one go. */
export function openImportPlan(schedules) {
  const list = (schedules || []).filter(Boolean);
  if (!list.length) {
    hint('That plan link has no blocks.');
    return;
  }
  const existing = Store.schedules();
  const signature = (s) => [
    s.name,
    s.start,
    s.end,
    s.date || '',
    (s.days || []).slice().sort().join(','),
  ].join('|');
  const known = new Set(existing.map(signature));
  const fresh = list.filter((s) => !known.has(signature(s)));
  const duplicates = list.length - fresh.length;

  const whenText = (s) => {
    if (s.date) return dayLabel(s.date);
    const days = (s.days || [1, 2, 3, 4, 5, 6, 0]).slice().sort((a, b) => WEEK_ORDER.indexOf(a) - WEEK_ORDER.indexOf(b));
    const all = days.length === 7;
    return all ? 'Every day' : days.map((d) => WEEK_SHORT[d]).join(' ');
  };

  const addBtn = el('button', {
    class: 'btn btn-primary btn-block plan-save', type: 'button',
    disabled: !fresh.length,
  }, fresh.length ? `Add ${plural(fresh.length, 'block')}` : 'Already in your plan');

  addBtn.addEventListener('click', () => {
    if (!fresh.length) return;
    const snapshot = {
      schedules: Store.state.schedules.map((s) => ({ ...s })),
      blockSkips: (Store.state.blockSkips || []).map((r) => ({ ...r })),
    };
    let added = 0;
    for (const block of fresh) {
      const saved = Store.saveSchedule({
        ...block,
        id: undefined,
        remind: block.remind ?? Store.state.settings.remindDefault,
      });
      if (saved) added += 1;
    }
    closeSheet();
    hint(added ? `Added ${plural(added, 'block')}.` : 'Nothing could be added.', {
      action: added ? {
        label: 'Undo',
        run: () => {
          Store.set((st) => {
            st.schedules = snapshot.schedules;
            st.blockSkips = snapshot.blockSkips;
          });
          hint('Import undone.');
        },
      } : undefined,
    });
  });

  openSheet('Import shared plan', () => [
    el('p', { class: 'sheet-lede' },
      `This link carries ${plural(list.length, 'block')}. Review them before anything is added.`),
    el('div', { class: 'plan-shared-list' }, fresh.map((s) => el('div', { class: 'plan-shared-row' },
      el('span', { class: 'plan-review-time' }, `${toHM(s.start)} \u2014 ${toHM(s.end % 1440)}`),
      el('span', { class: 'plan-shared-main' },
        el('b', {}, s.name),
        el('span', {}, `${whenText(s)} \u00b7 ${KIND_LABEL[kindOf(s.kind)]}`)),
    ))),
    fresh.length ? null : el('p', { class: 'plan-pdfnote' }, 'Every block in this link is already in your plan.'),
    duplicates && fresh.length
      ? el('p', { class: 'plan-pdfnote' }, `${plural(duplicates, 'block')} already in your plan will be left alone.`)
      : null,
    el('div', { class: 'plan-sheet-foot' }, addBtn),
  ]);
}

/* ---------- import ---------- */

export function openImportPdf(selected) {
  openSheet('Import a PDF', () => {
    const input = el('input', {
      type: 'file', accept: '.pdf,application/pdf', style: 'display:none',
    });
    const choose = el('button', { class: 'btn btn-primary btn-block plan-save', type: 'button' },
      'Choose PDF');
    const status = el('p', { class: 'plan-pdfnote' }, 'PDF only · up to 5 MB.');
    const setStatus = (text, bad = false) => {
      status.textContent = text;
      status.classList.toggle('is-bad', bad);
    };

    choose.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      if (file.size > MAX_PDF_BYTES) {
        setStatus('That file is over 5 MB.', true);
        return;
      }
      choose.disabled = true;
      setStatus('Reading the PDF…');
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const fileText = new TextDecoder('latin1').decode(bytes);
        const locked = readPayload(fileText);
        if (locked) {
          openReview(parsedFromModel(locked.model), { fromPayload: true, selected });
          return;
        }
        const { runs } = await extractPdf(bytes);
        if (!runs.length) {
          setStatus('This PDF has no selectable text, so it can\'t be read. A scan needs to be exported as text first.', true);
          return;
        }
        const parsed = parseTimetable(runs);
        if (!parsed.days.length) {
          setStatus('No day-and-time grid was found. Lockin PDFs always import; other PDFs need weekday names and times.', true);
          return;
        }
        openReview(parsed, { fromPayload: false, selected });
      } catch (err) {
        if (err && err.message === 'no-deflate') {
          setStatus("This browser can't read PDF text. Update Android System WebView and try again.", true);
        } else {
          setStatus("That PDF couldn't be read.", true);
        }
        choose.disabled = false;
      }
    });

    return [
      el('p', { class: 'sheet-lede' },
        "Bring in a timetable from school or another app. You'll see what was found before anything is added."),
      choose,
      status,
      input,
      el('p', { class: 'plan-pdfnote' },
        'The week on screen is the week that changes. Days come from the file, dates do not.'),
    ];
  });
}

/** A Lockin payload → the shape the parser produces, so review has one input. */
function parsedFromModel(model) {
  return {
    days: (model.days || []).map((day) => ({
      weekday: parseKey(day.date).getDay(),
      date: day.date,
      blocks: (day.blocks || []).map((b) => ({ ...b })),
    })),
    warnings: [],
  };
}

/* ---------- review ---------- */

function openReview(parsed, { fromPayload, selected }) {
  const start = weekStartOf(selected);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  const parsedDays = parsed.days.filter((d) => (d.blocks || []).length);
  const keys = new Set();
  const allRows = [];
  for (const day of parsedDays) {
    for (const block of day.blocks) {
      const key = `${day.weekday}|${block.start}|${block.end}|${block.name}`;
      if (keys.has(key)) continue;
      keys.add(key);
      allRows.push({ key, weekday: day.weekday, block });
    }
  }
  allRows.sort((a, b) => (WEEK_ORDER.indexOf(a.weekday) - WEEK_ORDER.indexOf(b.weekday))
    || a.block.start - b.block.start || a.block.name.localeCompare(b.block.name));

  const picked = new Set(allRows.map((row) => row.key));
  let scope = fromPayload ? 'this' : 'week';

  const list = el('div', { class: 'plan-review' });
  const overlap = el('p', { class: 'plan-pdfnote' });
  const addBtn = el('button', { class: 'btn btn-primary btn-block plan-save', type: 'button' });
  const scopeNote = el('p', { class: 'plan-pdfnote' });
  const toggleRow = el('button', { class: 'plan-textbtn plan-review-all', type: 'button' }, 'Select none');

  const scopeButtons = ['week', 'this'].map((value) => {
    const btn = el('button', {
      class: 'plan-weekdays plan-review-scope-btn', type: 'button',
      'aria-pressed': String(scope === value),
    }, value === 'week' ? 'Every week' : 'This week');
    btn.addEventListener('click', () => {
      scope = value;
      scopeButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(['week', 'this'][i] === scope)));
      paint();
    });
    return btn;
  });

  function paint() {
    const filtered = {
      days: parsedDays.map((day) => ({
        ...day,
        blocks: day.blocks.filter((b) => picked.has(`${day.weekday}|${b.start}|${b.end}|${b.name}`)),
      })),
    };
    const mapped = mapImport(filtered, {
      weekStart: start, scope, schedules: Store.schedules(), isSkipped: skipCheck(), kindOf,
    });

    const rows = [];
    for (const weekday of WEEK_ORDER) {
      const dayRows = allRows.filter((row) => row.weekday === weekday);
      if (!dayRows.length) continue;
      rows.push(el('div', { class: 'plan-review-day' }, WEEK_LONG[weekday]));
      for (const row of dayRows) rows.push(reviewRow(row));
    }
    list.replaceChildren(...rows);

    toggleRow.textContent = picked.size === allRows.length ? 'Select none' : 'Select all';
    addBtn.textContent = mapped.blocks.length
      ? `Add ${plural(mapped.blocks.length, 'block')}`
      : 'Add blocks';
    addBtn.disabled = mapped.blocks.length === 0;

    scopeNote.textContent = scope === 'week'
      ? 'Adds a weekly block for each day, so it repeats every week.'
      : `Adds dated blocks for the week of ${rangeLabel(start, end)}.`;
    overlap.textContent = mapped.overlaps
      ? `${plural(mapped.overlaps, 'block')} overlap what is already planned.`
      : '';
    overlap.classList.toggle('is-warn', mapped.overlaps > 0);
    addBtn.dataset.blocks = JSON.stringify(mapped.blocks);
    addBtn.dataset.dupes = String(mapped.duplicates);
  }

  function reviewRow(row) {
    const on = picked.has(row.key);
    const btn = el('button', {
      class: `plan-review-row${on ? ' is-on' : ''}`, type: 'button',
      'aria-pressed': String(on),
    },
      el('span', { class: 'plan-review-check', 'aria-hidden': 'true', innerHTML: on ? svg('check', 12) : '' }),
      el('span', { class: 'plan-review-time' }, `${toHM(row.block.start)} – ${toHM(row.block.end % 1440)}`),
      el('span', { class: 'plan-review-name' }, row.block.name),
      el('span', { class: 'plan-review-kind' }, KIND_LABEL[kindOf(row.block.kind)]));
    btn.addEventListener('click', () => {
      if (picked.has(row.key)) picked.delete(row.key);
      else picked.add(row.key);
      paint();
    });
    return btn;
  }

  toggleRow.addEventListener('click', () => {
    if (picked.size === allRows.length) picked.clear();
    else allRows.forEach((row) => picked.add(row.key));
    paint();
  });

  addBtn.addEventListener('click', () => {
    const blocks = JSON.parse(addBtn.dataset.blocks || '[]');
    const dupes = Number(addBtn.dataset.dupes) || 0;
    if (!blocks.length) return;
    const snapshot = {
      schedules: Store.state.schedules.map((s) => ({ ...s })),
      blockSkips: (Store.state.blockSkips || []).map((r) => ({ ...r })),
    };
    let added = 0;
    for (const block of blocks) {
      const saved = Store.saveSchedule({ ...block, remind: Store.state.settings.remindDefault });
      if (saved) added += 1;
    }
    closeSheet();
    const skipped = blocks.length - added;
    const base = `Added ${plural(added, 'block')}.`;
    const addedText = skipped > 0
      ? `${base} ${plural(skipped, 'block')} could not be added.`
      : base;
    hint(dupes ? `${addedText} ${dupes} already in the plan.` : addedText, {
      action: {
        label: 'Undo',
        run: () => {
          Store.set((st) => {
            st.schedules = snapshot.schedules;
            st.blockSkips = snapshot.blockSkips;
          });
          hint('Import undone.');
        },
      },
    });
  });

  paint();

  const warnings = (parsed.warnings || []).filter((w) => w !== 'no-text');
  openSheet('Review import', () => [
    el('p', { class: 'sheet-lede' },
      `Found ${plural(allRows.length, 'block')} on ${plural(parsedDays.length, 'day')}. Untick anything you don't want.`),
    warnings.length ? el('p', { class: 'plan-pdfnote' }, 'Some lines in the file could not be read and were skipped.') : null,
    allRows.length > 6 ? el('div', { class: 'plan-review-head' }, toggleRow) : null,
    allRows.length ? list : el('p', { class: 'plan-pdfnote' }, 'Nothing readable was found in this PDF.'),
    el('div', { class: 'plan-review-scopes' }, scopeButtons[0], scopeButtons[1]),
    scopeNote,
    fromPayload ? el('p', { class: 'plan-pdfnote' },
      'A Lockin PDF is a picture of one week. Add it to this week, or choose Every week to repeat it.') : null,
    overlap,
    el('div', { class: 'plan-sheet-foot' }, addBtn),
  ]);
}
