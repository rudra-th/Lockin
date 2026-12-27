/* Lockin — post-session check-ins and searchable session notes.

   Pure helpers shared by the Focus done screen, Progress notes card and the
   self-check suite: one place decides what counts as a saved note, how a
   record maps to a note row and which rows match a search. */

export const PRODUCTIVE_LABEL = {
  yes: 'Productive',
  okay: 'Okay',
  no: 'Not productive',
};

/** Only sessions over 15 minutes get the optional 1-minute recall step. */
export function recallEligible(mins) {
  return Number(mins) >= 15;
}

/** A record appears in Progress notes when it has a check-in or a recall. */
export function noteEligible(s) {
  if (!s) return false;
  const c = s.checkin;
  return Boolean((c && (c.note || c.productive)) || s.recall);
}

/** Flatten one focus record into the row shown (and searched) in Progress. */
export function noteEntry(s, tasks = []) {
  const note = s?.checkin?.note || '';
  const recall = s?.recall || '';
  const productive = s?.checkin?.productive || '';
  const byId = new Map((tasks || []).map((t) => [t.id, t.title]));
  const taskLabel = (s?.taskIds || []).map((id) => byId.get(id)).filter(Boolean).join(', ');
  const label = s?.label || taskLabel;
  return {
    id: s?.id || '',
    label,
    note,
    recall,
    productive,
    search: `${label} ${note} ${recall}`.toLowerCase(),
  };
}

/** Keep note rows whose label, note or recall contains the query. */
export function filterNoteEntries(entries, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return entries.slice();
  return entries.filter((e) => e.search.includes(q));
}
