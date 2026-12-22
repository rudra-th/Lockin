/* Lockin — Plan with AI (pure).
   Everything here is deterministic: provider presets, the request shape for
   OpenAI-compatible chat endpoints, the prompt, and the parser that turns a
   model reply into blocks the plan grid can hold. No network, no DOM, no
   storage — the browser module (ai.js) and tests share this file. */

export const AI_SLOT = 15;
export const AI_DAY = 1440;

/* Presets are editable defaults, not a lock-in: any OpenAI-compatible
   endpoint can be used through Custom. */
export const AI_PROVIDERS = [
  {
    id: 'gemini',
    name: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-3.8-flash',
    keyHint: 'Free API key from Google AI Studio',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    keyHint: 'API key from OpenRouter (has free models)',
    keyUrl: 'https://openrouter.ai/keys',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'llama-3.3-70b-versatile',
    keyHint: 'Free API key from Groq Cloud',
    keyUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    baseUrl: 'http://localhost:11434/v1/chat/completions',
    model: 'llama3.2',
    keyHint: 'No key — runs on your own computer',
    keyUrl: '',
  },
  {
    id: 'custom',
    name: 'Custom',
    baseUrl: '',
    model: '',
    keyHint: 'Any OpenAI-compatible chat endpoint',
    keyUrl: '',
  },
];

export function aiProvider(id) {
  return AI_PROVIDERS.find((p) => p.id === id) || AI_PROVIDERS[0];
}

function isLocalUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol === 'http:') {
      return ['localhost', '127.0.0.1', '10.0.2.2', '::1', '[::1]'].includes(u.hostname);
    }
    return false;
  } catch (_) {
    return false;
  }
}

/** Only https endpoints, plus plain http on the machine itself. */
export function isAllowedAiUrl(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol === 'https:') return Boolean(u.hostname);
    return isLocalUrl(url);
  } catch (_) {
    return false;
  }
}

export function needsAiKey(url) {
  return !isLocalUrl(url);
}

/** Returns a short reason when the config cannot be used, else ''. */
export function aiConfigProblem(cfg) {
  if (!cfg || typeof cfg !== 'object') return 'Pick a provider first.';
  const url = String(cfg.baseUrl || '').trim();
  if (!url) return 'Add the endpoint address.';
  if (!isAllowedAiUrl(url)) return 'Use an https address (or a local http one).';
  if (!String(cfg.model || '').trim()) return 'Add a model name.';
  if (needsAiKey(url) && !String(cfg.apiKey || '').trim()) return 'Add your API key.';
  return '';
}

export const AI_SYSTEM_PROMPT = [
  'You are the day planner in Lockin, a study timer and planner for students.',
  'You turn a short request into one realistic, well-thought-out day of timed blocks.',
  'Reply with JSON only: no prose, no markdown, no explanations.',
  'Shape: {"blocks":[{"name":"Maths revision","start":"06:30","end":"07:30","kind":"study"}]}',
  'Hard rules for every block: 24-hour HH:MM times on 15-minute marks; end after',
  'start; no block may cross midnight (write late-night sleep as 23:00-24:00 and',
  'early sleep as 00:00-06:00); blocks sorted by start and never overlapping;',
  'name 28 characters or fewer; kind is study (focused study, revision, practice,',
  'classes), sleep, rest (meals, breaks, travel, free time, exercise) or other.',
  'Work out the intent before planning:',
  '1. Whole-day request: ONLY when the user explicitly asks you to plan their',
  'day, their whole day, a routine, a schedule, or the rest of the day (for',
  'example "plan my whole day", "plan my day around coaching 1-9", "plan the',
  'rest of today"). Then build the complete day from 00:00 to 24:00',
  'around every fixed time the user gave. Those commitments are anchors, never',
  'the whole answer. Plan like a thoughtful mentor for a student or exam',
  'aspirant: 6.5-8 hours of sleep, wake-up and getting ready, meals, travel time',
  'around coaching or school, focused study blocks in the preferred subjects',
  'with short breaks between them, a revision and practice/mock-test slot, some',
  'free time or exercise, and wind-down before bed. Fill the day with useful',
  'blocks, leave no unexplained gaps and avoid random filler; the result must',
  'read as a believable timetable that fits the user\'s own words, fixed times',
  'and preferences.',
  '2. Single-block request: the user only describes or asks for a block, a fixed',
  'commitment, a range or a cutoff WITHOUT asking you to plan the day (for',
  'example "coaching 1-9", "study from 2 to 4", "study till 2pm", "add lunch at',
  '1"). Then return ONLY that block and leave the rest of the day out; never add',
  'extra blocks they did not ask for.',
  'Never add a block the user did not ask for unless this is an explicit',
  'whole-day request. Do not invent random activities in either mode.',
  'Blocks already on the plan are fixed: keep them at their stated times in the',
  'returned day unless the user asks to change or remove them.',
  'If Preferred activities are listed, name study blocks after them. If Daily',
  'minimums are listed, the block totals must meet them.',
  'Before replying, silently check: every fixed time placed, no overlaps, times',
  'on 15-minute marks, no block crossing midnight, names short, kinds valid,',
  'valid JSON, and for a whole-day request no unexplained gaps.',
  'Example for a WHOLE-DAY request only: "Plan my whole day, including 1-9',
  'coaching as an aspirant" (1-9 pm = 13:00-21:00). A good answer, to adapt to',
  'the real request, is',
  '{"blocks":[{"name":"Sleep","start":"00:00","end":"06:00","kind":"sleep"},',
  '{"name":"Wake up","start":"06:00","end":"06:30","kind":"rest"},',
  '{"name":"Maths revision","start":"06:30","end":"07:30","kind":"study"},',
  '{"name":"Breakfast","start":"07:30","end":"08:00","kind":"rest"},',
  '{"name":"Physics self-study","start":"08:00","end":"10:00","kind":"study"},',
  '{"name":"Break","start":"10:00","end":"10:15","kind":"rest"},',
  '{"name":"Chemistry practice","start":"10:15","end":"12:15","kind":"study"},',
  '{"name":"Lunch","start":"12:15","end":"13:00","kind":"rest"},',
  '{"name":"Coaching","start":"13:00","end":"21:00","kind":"study"},',
  '{"name":"Dinner","start":"21:00","end":"21:30","kind":"rest"},',
  '{"name":"Night revision","start":"21:30","end":"22:30","kind":"study"},',
  '{"name":"Free time","start":"22:30","end":"23:00","kind":"rest"},',
  '{"name":"Sleep","start":"23:00","end":"24:00","kind":"sleep"}]}',
].join(' ');

function clock(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Prompt text sent as the user message. */
export function buildPlanPrompt(ctx = {}) {
  const lines = [];
  lines.push(`Day: ${ctx.dayLabel || ctx.date || 'today'} (${ctx.date || ''})`);
  if (ctx.nowLabel) lines.push(`Current time: ${ctx.nowLabel}`);
  lines.push(`What the user wants: ${String(ctx.description || '').trim()}`);
  const existing = blocksForPrompt(Array.isArray(ctx.existing) ? ctx.existing : []);
  if (existing.length) {
    lines.push('Already on the plan (keep these times unless the user asks to change them):');
    for (const b of existing) {
      lines.push(`- ${b.start}–${b.end} ${b.name} (${b.kind || 'other'})`);
    }
  } else {
    lines.push('The day is empty.');
  }
  const acts = Array.isArray(ctx.activities) ? ctx.activities.slice(0, 12) : [];
  if (acts.length) {
    lines.push(`Preferred activities: ${acts.map((a) => (a.kind ? `${a.name} (${a.kind})` : a.name)).join(', ')}`);
  }
  const min = ctx.minimums;
  if (min?.on) {
    lines.push(`Daily minimums (your block totals must meet these): sleep ${Math.round((Number(min.sleep) || 0) / 60 * 10) / 10}h, study ${Math.round((Number(min.study) || 0) / 60 * 10) / 10}h.`);
  }
  lines.push('Return the JSON for this request.');
  return lines.join('\n');
}

/** Build the URL, headers and body for an OpenAI-compatible chat endpoint. */
export function buildAiRequest(cfg, prompt) {
  const url = String(cfg.baseUrl || '').trim();
  const headers = { 'Content-Type': 'application/json' };
  const key = String(cfg.apiKey || '').trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  const body = JSON.stringify({
    model: String(cfg.model || '').trim(),
    messages: [
      { role: 'system', content: AI_SYSTEM_PROMPT },
      { role: 'user', content: String(prompt || '') },
    ],
    temperature: 0.2,
    stream: false,
  });
  return { url, headers, body };
}

/**
 * GET request that lists the models this key can use. Gemini's native
 * /models endpoint is used for Gemini (its OpenAI layer does not always list
 * models); every other provider uses the OpenAI-compatible /models route.
 */
export function modelsRequest(cfg, native = false) {
  const base = String(cfg?.baseUrl || '').trim().replace(/\/+$/, '');
  const key = String(cfg?.apiKey || '').trim();
  const headers = {};
  const gemini = cfg?.provider === 'gemini'
    || /^https:\/\/generativelanguage\.googleapis\.com\//i.test(base);
  let root = base.replace(/\/chat\/completions$/i, '');
  if (gemini && native) {
    /* Native fallback for keys that only work on the v1beta surface. */
    root = root.replace(/\/openai$/i, '');
    if (key) headers['x-goog-api-key'] = key;
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  const url = root ? `${root}/models` : '';
  return { url, headers };
}

/** Pick a sensible model from a fetched list, keeping the current one when valid. */
export function preferModel(models, current, providerId) {
  const list = Array.isArray(models) ? models : [];
  if (!list.length) return '';
  if (current && list.includes(current)) return current;
  const usable = list.filter((id) => !/(embedding|imagen|veo|aqa|learnlm|whisper|tts|dall-e|moderation)/i.test(id));
  const pick = (re) => usable.find((id) => re.test(id) && !/(preview|exp|image|vision|guard|audio)/i.test(id));
  if (providerId === 'gemini') return pick(/gemini.*flash/i) || pick(/gemini/i) || usable[0] || list[0];
  if (providerId === 'openrouter') return usable.find((id) => /:free$/i.test(id) && !/vision|embed/i.test(id)) || usable[0] || list[0];
  if (providerId === 'groq') return pick(/llama/i) || pick(/gpt-oss/i) || usable[0] || list[0];
  return usable[0] || list[0];
}

/** Model ids from either OpenAI `{ data: [{ id }] }` or Gemini `{ models: [...] }`. */
export function parseModelsReply(data) {
  const out = [];
  if (Array.isArray(data?.data)) {
    for (const m of data.data) {
      if (typeof m?.id === 'string' && m.id.trim()) out.push(m.id.trim());
    }
  }
  if (Array.isArray(data?.models)) {
    for (const m of data.models) {
      const methods = m?.supportedGenerationMethods;
      if (Array.isArray(methods) && !methods.includes('generateContent')) continue;
      const id = String(m?.name || m?.id || '').trim().replace(/^models\//, '');
      if (id) out.push(id);
    }
  }
  return [...new Set(out)]
    .filter((id) => !/(embedding|imagen|veo|aqa|learnlm)/i.test(id))
    .sort();
}

/** Pull the assistant text out of common chat-completions replies. */
export function extractAiText(data) {
  if (!data || typeof data !== 'object') return '';
  const choice = data.choices?.[0];
  if (choice) {
    const content = choice.message?.content ?? choice.text ?? '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
    }
  }
  if (typeof data.message?.content === 'string') return data.message.content;
  const part = data.candidates?.[0]?.content?.parts;
  if (Array.isArray(part)) return part.map((p) => p?.text || '').join('');
  return '';
}

function parseClock(value) {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) return null;
  if (h === 24 && min === 0) return AI_DAY;
  if (h > 23) return null;
  return h * 60 + min;
}

function cleanKind(value) {
  const k = String(value || '').trim().toLowerCase();
  if (k === 'study' || k === 'sleep' || k === 'rest' || k === 'other') return k;
  if (/(sleep|nap|bed|rest night)/.test(k)) return 'sleep';
  if (/(break|meal|lunch|dinner|breakfast|rest|free|relax|walk|gym|exercise|workout)/.test(k)) return 'rest';
  if (/(study|learn|read|revise|homework|practice|class|lecture|focus|work)/.test(k)) return 'study';
  return 'other';
}

const FALLBACK_NAME = { study: 'Study', sleep: 'Sleep', rest: 'Break', other: 'Block' };

function snapStart(min) {
  return Math.max(0, Math.min(AI_DAY - AI_SLOT, Math.round(min / AI_SLOT) * AI_SLOT));
}
function snapEnd(min) {
  return Math.max(AI_SLOT, Math.min(AI_DAY, Math.ceil(min / AI_SLOT) * AI_SLOT));
}

/**
 * Parse a model reply into clean blocks in minutes:
 * [{ name, start, end, kind }] sorted, snapped to 15 minutes, no overlaps.
 * Returns [] when the reply holds nothing usable.
 */
export function parsePlanReply(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const candidates = [];
  for (const m of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(m[1].trim());
  candidates.push(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
  /* Balanced {...} / [...] slices, so braces or brackets in surrounding prose
     cannot swallow the real plan. */
  for (let i = 0; i < raw.length; i += 1) {
    const open = raw[i];
    if (open !== '{' && open !== '[') continue;
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < raw.length; j += 1) {
      const ch = raw[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') {
        inStr = true;
      } else if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          candidates.push(raw.slice(i, j + 1));
          i = j;
          break;
        }
      }
    }
  }
  let parsed = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const p = JSON.parse(candidate);
      if (p && typeof p === 'object') { parsed = p; break; }
    } catch (_) { /* try the next shape */ }
  }
  if (!parsed) return [];

  let list = null;
  if (Array.isArray(parsed)) list = parsed;
  else if (Array.isArray(parsed.blocks)) list = parsed.blocks;
  else if (Array.isArray(parsed.plan)) list = parsed.plan;
  else if (parsed.blocks && typeof parsed.blocks === 'object') list = Object.values(parsed.blocks);
  if (!Array.isArray(list)) return [];

  const blocks = [];
  for (const item of list.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const startRaw = parseClock(item.start ?? item.from ?? item.begin);
    let endRaw = parseClock(item.end ?? item.to ?? item.finish);
    if (startRaw == null || endRaw == null) continue;
    if (startRaw >= AI_DAY) continue;
    /* "00:00" as an end means midnight, not the start of the day. */
    if (endRaw === 0 && startRaw > 0) endRaw = AI_DAY;
    if (endRaw <= startRaw) continue;
    const start = snapStart(startRaw);
    const end = snapEnd(endRaw);
    if (end - start < AI_SLOT) continue;
    const kind = cleanKind(item.kind ?? item.type ?? item.category);
    const name = String(item.name ?? item.title ?? item.label ?? '').trim().slice(0, 32) || FALLBACK_NAME[kind];
    blocks.push({ name, start, end, kind });
  }
  blocks.sort((a, b) => a.start - b.start || a.end - b.end);

  /* Drop overlaps by trimming the later block's start; drop it when empty. */
  const out = [];
  let prevEnd = 0;
  for (const b of blocks) {
    const start = Math.max(b.start, prevEnd);
    if (b.end - start < AI_SLOT) continue;
    out.push({ ...b, start, end: Math.max(start + AI_SLOT, b.end) });
    prevEnd = out[out.length - 1].end;
  }
  return out;
}

/** Remove the parts of proposed blocks that collide with busy intervals. */
export function fitBlocksToGaps(blocks, busy) {
  const taken = (Array.isArray(busy) ? busy : [])
    .filter((b) => b && b.end > b.start)
    .map((b) => ({ start: b.start, end: b.end }))
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const block of Array.isArray(blocks) ? blocks : []) {
    let segs = [{ start: block.start, end: block.end }];
    for (const b of taken) {
      const next = [];
      for (const s of segs) {
        if (b.end <= s.start || b.start >= s.end) { next.push(s); continue; }
        if (b.start > s.start) next.push({ start: s.start, end: b.start });
        if (b.end < s.end) next.push({ start: b.end, end: s.end });
      }
      segs = next;
    }
    for (const s of segs) {
      if (s.end - s.start >= AI_SLOT) out.push({ ...block, start: s.start, end: s.end });
    }
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end);
  return out;
}

/** Blocks in the draft shape `planDayCommit` accepts. */
export function blocksToDrafts(blocks, remind = 0) {
  return (Array.isArray(blocks) ? blocks : []).map((b, i) => ({
    key: `ai-${i}`,
    origin: 'new',
    scheduleId: null,
    name: b.name,
    kind: b.kind || 'other',
    start: b.start,
    end: b.end,
    alarm: true,
    endAlert: true,
    remind: Math.max(0, Number(remind) || 0),
    lock: 'off',
    replaces: null,
  }));
}

/** Blocks in the shape `buildPlanPrompt` prints. */
export function blocksForPrompt(blocks) {
  return (Array.isArray(blocks) ? blocks : []).map((b) => ({
    name: b.name || 'Block',
    kind: b.kind || 'other',
    start: typeof b.start === 'number' ? clock(b.start) : String(b.start),
    end: typeof b.end === 'number' ? clock(b.end) : String(b.end),
  }));
}

/** Friendly message for a failed provider call. */
export function aiErrorText(status, body) {
  const text = String(body || '').slice(0, 500);
  let detail;
  try {
    const data = JSON.parse(text);
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    detail = str(data?.error?.message) || str(data?.message) || str(data?.error) || '';
  } catch (_) {
    detail = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (status === 401 || status === 403) return 'The provider rejected the key. Check it in AI setup.';
  if (status === 404) return 'The endpoint or model was not found. Tap Fetch models in AI setup, or check the endpoint and model name.';
  if (status === 429) return 'The provider is rate-limiting this key. Try again in a minute.';
  if (status >= 500) return 'The provider had a server error. Try again shortly.';
  if (status === 0) return detail || 'Could not reach the provider. Check the connection.';
  return detail ? `The provider said: ${String(detail).slice(0, 180)}` : `The provider refused the request (${status}).`;
}
