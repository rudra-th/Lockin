/* A tolerant timetable parser: agenda rows ("Monday 15/12", "09:00 - 10:00
   Maths") and week grids (day columns, time rows). Dates are display-only;
   the caller maps everything into the visible week. */

const DAY_TOKENS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const RANGE_RE = /(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s*(?:-|–|—|to|until)\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)/i;
const TIME_ONLY_RE = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i;
const DURATION_RE = /^\d+h(\s\d+m)?$/i;

function parseTime(raw) {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i.exec(String(raw).trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const mer = (m[3] || '').toLowerCase();
  if (min > 59) return null;
  if (mer) {
    if (h < 1 || h > 12) return null;
    if (mer === 'pm' && h !== 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
  }
  if (h > 23) return null;
  return h * 60 + min;
}

function hasMeridian(raw) {
  return /\b(am|pm)\b/i.test(String(raw));
}

function parseRange(line) {
  const m = RANGE_RE.exec(line);
  if (!m) return null;
  let start = parseTime(m[1]);
  let end = parseTime(m[2]);
  if (start == null || end == null) return null;
  if (end <= start) {
    /* "1:00 pm – 3:00" means the end is on the 24-hour clock too. A range with
       no meridian at all ("10:00 – 09:00") is nonsense; shifting it by twelve
       hours used to invent a nine-hour block and an overlap. */
    const mixed = hasMeridian(m[1]) !== hasMeridian(m[2]);
    if (!mixed || end + 720 > 1440) return null;
    end += 720;
  }
  return { start, end, text: m[0] };
}

function cleanName(raw) {
  return raw.replace(/[•·\-–—*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function headerFor(line) {
  const text = line.text.trim();
  if (text.length > 32) return null;
  const day = /^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i.exec(text);
  if (!day) return null;
  let rest = text.slice(day[0].length)
    .replace(/^\s*\d{1,2}([/.-]\d{1,2}([/.-]\d{2,4})?)?/, '')
    .replace(/\bTODAY\b/i, '')
    .trim();
  if (rest.replace(/\s/g, '').length > 4) return null;
  return { weekday: DAY_TOKENS[day[1].toLowerCase()], x: (line.x0 + line.x1) / 2, y: line.y, page: line.page };
}

function groupLines(runs) {
  const pages = new Map();
  for (const run of runs) {
    if (!run || !run.text || !String(run.text).trim()) continue;
    if (!pages.has(run.page)) pages.set(run.page, []);
    pages.get(run.page).push(run);
  }
  const lines = [];
  for (const [page, list] of pages) {
    const sorted = [...list].sort((a, b) => b.y - a.y || a.x - b.x);
    let current = null;
    for (const run of sorted) {
      if (current && Math.abs(current.y - run.y) <= 1.5) current.runs.push(run);
      else {
        current = { page, y: run.y, runs: [run] };
        lines.push(current);
      }
    }
  }
  for (const line of lines) {
    line.runs.sort((a, b) => a.x - b.x);
    let text = '';
    let lastEnd = null;
    for (const run of line.runs) {
      const size = Number(run.size) || 10;
      const width = String(run.text).length * size * 0.5;
      if (text && lastEnd != null && run.x - lastEnd > 0.25 * Math.max(size, 6)) text += ' ';
      text += String(run.text);
      lastEnd = run.x + width;
    }
    line.text = text.replace(/\s+/g, ' ').trim();
    line.x0 = line.runs[0].x;
    line.x1 = lastEnd ?? line.runs[0].x;
  }
  lines.sort((a, b) => a.page - b.page || b.y - a.y || a.x0 - b.x0);
  return lines;
}

function mergeBlocks(blocks) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const block of sorted) {
    const last = out[out.length - 1];
    if (last && last.name.toLowerCase() === block.name.toLowerCase()
      && last.end === block.start && last.end - last.start + (block.end - block.start) <= 720) {
      last.end = block.end;
    } else {
      out.push({ ...block });
    }
  }
  const seen = new Set();
  return out.filter((block) => {
    if (block.end - block.start > 720 || block.start < 0 || block.end > 1440 || block.start >= block.end) return false;
    const key = `${block.name.toLowerCase()}|${block.start}|${block.end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseTimetable(runs) {
  const warnings = [];
  const lines = groupLines(Array.isArray(runs) ? runs : []);
  const headers = [];
  const timeRows = [];
  const headerLine = new Map();

  /* A week grid puts several day labels on one baseline; the line grouper
     joins them into "MON TUE WED". Read each run on its own before falling
     back to the whole line. */
  for (const line of lines) {
    if (line.runs.length > 1) {
      for (const r of line.runs) {
        const size = Number(r.size) || 10;
        const header = headerFor({
          text: r.text,
          x0: r.x,
          x1: r.x + String(r.text).length * size * 0.5,
          y: line.y,
          page: line.page,
        });
        if (header) {
          headers.push(header);
          headerLine.set(line, header.weekday);
        }
      }
      if (headerLine.has(line)) continue;
    }
    const header = headerFor(line);
    if (header) {
      headers.push(header);
      headerLine.set(line, header.weekday);
      continue;
    }
    const only = TIME_ONLY_RE.exec(line.text.trim());
    if (only) {
      const min = parseTime(line.text.trim());
      if (min != null) timeRows.push({ page: line.page, y: line.y, minutes: min, x: line.x0 });
    }
  }
  if (!headers.length) warnings.push('no-days');
  if (!timeRows.length && !lines.some((l) => RANGE_RE.test(l.text))) warnings.push('no-times');

  const grid = timeRows.length > 0 && headers.length >= 2;
  const days = new Map();

  function dayFor(weekday) {
    if (!days.has(weekday)) days.set(weekday, []);
    return days.get(weekday);
  }

  if (grid) {
    for (const page of [...new Set(headers.map((h) => h.page))]) {
      const pageHeaders = headers.filter((h) => h.page === page);
      const usable = timeRows.filter((row) => row.page === page);
      const columns = pageHeaders.map((h) => h.x);
      const columnOf = (cx) => {
        let best = 0;
        let bestGap = Infinity;
        columns.forEach((colX, i) => {
          const gap = Math.abs(colX - cx);
          if (gap < bestGap) { bestGap = gap; best = i; }
        });
        return best;
      };
      for (const line of lines) {
        if (line.page !== page) continue;
        if (headerLine.has(line)) continue;
        if (TIME_ONLY_RE.test(line.text.trim())) continue;

        /* One baseline can hold several cells. Put each run in its column,
           then join the runs that landed together into one cell name. */
        const cells = new Map();
        const pieces = line.runs.length
          ? line.runs
          : [{ x: line.x0, text: line.text, size: line.runs[0]?.size }];
        for (const piece of pieces) {
          const size = Number(piece.size) || 10;
          const width = String(piece.text).length * size * 0.5;
          const column = columnOf(piece.x + width / 2);
          const cell = cells.get(column);
          if (cell) {
            cell.text += ` ${piece.text}`;
            cell.x1 = piece.x + width;
          } else {
            cells.set(column, { text: String(piece.text), x0: piece.x, x1: piece.x + width });
          }
        }

        for (const [column, cell] of cells) {
          const range = parseRange(cell.text);
          let name = cleanName(cell.text);
          if (range) name = cleanName(cell.text.replace(range.text, ''));
          if (!name || DURATION_RE.test(name)) continue;
          if (name.length > 40) name = name.slice(0, 40);

          const chosen = pageHeaders[column] || pageHeaders[0];
          const rowsForLine = usable.length ? usable : timeRows;
          const above = rowsForLine.filter((row) => row.y >= line.y - 2)
            .sort((a, b) => a.y - b.y);
          const row = above[0] || [...rowsForLine].sort((a, b) => Math.abs(a.y - line.y) - Math.abs(b.y - line.y))[0];
          if (!row) continue;
          let start = row.minutes;
          let end;
          if (range) {
            start = range.start;
            end = range.end;
          } else {
            const below = rowsForLine.filter((r) => r.y < line.y).sort((a, b) => b.y - a.y)[0];
            end = below ? below.minutes : start + 60;
          }
          if (end <= start) end = start + 60;
          dayFor(chosen.weekday).push({ name, start, end });
        }
      }
    }
  } else {
    let weekday = null;
    for (const line of lines) {
      if (headerLine.has(line)) { weekday = headerLine.get(line); continue; }
      if (weekday == null) continue;
      const range = parseRange(line.text);
      if (!range) continue;
      const name = cleanName(line.text.replace(range.text, ''));
      if (!name || DURATION_RE.test(name) || TIME_ONLY_RE.test(name)) continue;
      dayFor(weekday).push({ name, start: range.start, end: range.end });
    }
  }

  let total = 0;
  const out = [];
  for (const weekday of [1, 2, 3, 4, 5, 6, 0]) {
    const blocks = days.get(weekday);
    if (!blocks || !blocks.length) continue;
    const cleaned = mergeBlocks(blocks);
    if (!cleaned.length) continue;
    total += cleaned.length;
    if (total > 200) {
      warnings.push('too-many');
      const keep = cleaned.slice(0, Math.max(0, 200 - (total - cleaned.length)));
      if (keep.length) out.push({ weekday, blocks: keep });
      break;
    }
    out.push({ weekday, blocks: cleaned });
  }

  return { days: out, warnings };
}
