/* Lockin — the facts a one-day plan poster carries. Pure so the day share
   image and the self-check suite read the same date, total and block list. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export function formatDuration(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function posterMeta(model) {
  const day = model?.days?.[0] || { date: '', weekday: 0, blocks: [] };
  const date = day.date ? new Date(`${day.date}T12:00:00`) : null;
  const valid = Boolean(date && !Number.isNaN(date.getTime()));
  const blocks = (day.blocks || []).slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const study = blocks
    .filter((b) => (b.kind || 'other') === 'study')
    .reduce((n, b) => n + (b.end - b.start), 0);
  const month = valid ? (MONTHS[date.getMonth()] || '') : '';
  return {
    date: day.date || '',
    weekday: day.date ? (SHORT[day.weekday] || 'DAY') : 'DAY',
    month,
    dayOfMonth: valid ? date.getDate() : '',
    year: valid ? date.getFullYear() : '',
    dateLine: valid ? `${date.getDate()} ${month} ${date.getFullYear()}` : '',
    study,
    studyLabel: formatDuration(study),
    blocks,
    blockLabel: `${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}`,
  };
}
