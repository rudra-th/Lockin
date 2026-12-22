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
    model: 'gemini-2.5-flash',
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
  'You plan a single day for a student using Lockin, a study planner.',
  'Reply with JSON only, no prose and no markdown. Shape:',
  '{"blocks":[{"name":"short label","start":"HH:MM","end":"HH:MM","kind":"study|sleep|rest|other"}]}',
  'Rules: 24-hour times; start and end on 15-minute marks; end after start;',
  'blocks sorted by start and never overlapping; keep the day realistic with',
  'breaks; kind is study for focused work, sleep for sleep, rest for meals,',
  'breaks or free time, other for anything else; names at most 28 characters.',
  'Keep blocks that the user already has unless they ask to change them.',
  'Use the user\'s own words and honour their fixed times and preferences.',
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
    lines.push('Already on the plan:');
    for (const b of existing) {
      lines.push(`- ${b.start}–${b.end} ${b.name} (${b.kind || 'other'})`);
    }
  } else {
    lines.push('The day is empty.');
  }
  const acts = Array.isArray(ctx.activities) ? ctx.activities.slice(0, 12) : [];
  if (acts.length) {
    lines.push(`Preferred activities: ${acts.map((a) => a.name).join(', ')}`);
  }
  const min = ctx.minimums;
  if (min?.on) {
    lines.push(`Daily minimums: sleep ${Math.round((Number(min.sleep) || 0) / 60 * 10) / 10}h, study ${Math.round((Number(min.study) || 0) / 60 * 10) / 10}h.`);
  }
  lines.push('Plan the day and return the JSON.');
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
  if (/(break|meal|lunch|dinner|breakfast|rest|free|relax|walk|gym|exercise)/.test(k)) return 'rest';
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
  let raw = String(text || '').trim();
  if (!raw) return [];
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    const obj = raw.match(/\{[\s\S]*\}/);
    const arr = raw.match(/\[[\s\S]*\]/);
    for (const candidate of [obj?.[0], arr?.[0]]) {
      if (!candidate) continue;
      try { parsed = JSON.parse(candidate); break; } catch (_) { /* try the next shape */ }
    }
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
    const endRaw = parseClock(item.end ?? item.to ?? item.finish);
    if (startRaw == null || endRaw == null) continue;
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
    detail = data?.error?.message || data?.message || data?.error || '';
  } catch (_) {
    detail = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (status === 401 || status === 403) return 'The provider rejected the key. Check it in AI setup.';
  if (status === 404) return 'The endpoint or model was not found. Check the model name in AI setup.';
  if (status === 429) return 'The provider is rate-limiting this key. Try again in a minute.';
  if (status >= 500) return 'The provider had a server error. Try again shortly.';
  if (status === 0) return detail || 'Could not reach the provider. Check the connection.';
  return detail ? `The provider said: ${String(detail).slice(0, 180)}` : `The provider refused the request (${status}).`;
}
