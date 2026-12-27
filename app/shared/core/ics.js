/* Lockin core — pure iCalendar export (RFC 5545).
   Turns a pdfModel (one day or one week) into a real .ics file any calendar
   app can import. No DOM, no storage, no dependencies. */

const pad = (n) => String(n).padStart(2, '0');

/** Escape TEXT values per RFC 5545: backslash, semicolon, comma, newline. */
export function icsEscape(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/** Date -> UTC "YYYYMMDDTHHMMSSZ". */
export function icsStamp(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '19700101T000000Z';
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
    + `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** Fold a content line at 75 octets, continuation lines start with a space. */
export function icsFold(line) {
  const out = [];
  let current = '';
  let bytes = 0;
  for (const ch of String(line)) {
    const size = new TextEncoder().encode(ch).length;
    if (bytes + size > 74 && current) {
      out.push(current);
      current = ` ${ch}`;
      bytes = 1 + size;
    } else {
      current += ch;
      bytes += size;
    }
  }
  out.push(current);
  return out.join('\r\n');
}

function shortHash(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** Build the calendar text from concrete events. */
export function buildIcs({ events = [], calendarName = 'Lockin plan', now = new Date() } = {}) {
  const stamp = icsStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Lockin//Plan//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    icsFold(`X-WR-CALNAME:${icsEscape(calendarName)}`),
  ];
  for (const ev of events) {
    if (!ev || !(ev.start instanceof Date) || !(ev.end instanceof Date)) continue;
    if (ev.end <= ev.start) continue;
    const key = `${ev.date || ''}|${ev.summary || ''}|${ev.start.getTime()}`;
    lines.push(
      'BEGIN:VEVENT',
      icsFold(`UID:${ev.uid || `${shortHash(key)}-${ev.start.getTime()}@lockin.surge.sh`}`),
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsStamp(ev.start)}`,
      `DTEND:${icsStamp(ev.end)}`,
      icsFold(`SUMMARY:${icsEscape(ev.summary || 'Study block')}`),
      ...(ev.description ? [icsFold(`DESCRIPTION:${icsEscape(ev.description)}`)] : []),
      ...(ev.location ? [icsFold(`LOCATION:${icsEscape(ev.location)}`)] : []),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

const KIND_TEXT = {
  study: 'Study block',
  sleep: 'Sleep',
  rest: 'Rest',
  other: 'Other',
};

function dateAt(dateKey, minutes) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, minutes || 0, 0, 0);
}

/** Flatten a pdfModel's days/blocks into calendar events. */
export function eventsFromModel(model) {
  const events = [];
  for (const day of model?.days || []) {
    for (const block of day.blocks || []) {
      const start = dateAt(day.date, Number(block.start) || 0);
      const end = dateAt(day.date, Number(block.end) || 0);
      if (end <= start) continue;
      events.push({
        date: day.date,
        uid: `lockin-${day.date}-${block.start}-${block.end}-${shortHash(`${block.name}|${day.date}`)}@lockin.surge.sh`,
        start,
        end,
        summary: block.name || 'Study block',
        description: KIND_TEXT[block.kind] || 'Planned block',
      });
    }
  }
  return events.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function icsFileName(model) {
  if (model?.scope === 'day' && model.selected) return `lockin-day-${model.selected}.ics`;
  return `lockin-week-${model?.weekStart || 'plan'}.ics`;
}

export function icsFromModel(model, { now = new Date(), calendarName } = {}) {
  const events = eventsFromModel(model);
  const name = calendarName || (model?.scope === 'day' ? 'Lockin day' : 'Lockin week');
  return { events, text: buildIcs({ events, calendarName: name, now }), name: icsFileName(model) };
}
