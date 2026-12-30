/* Lockin desktop — BYOK AI settings and one plan request.
   The key lives only on this machine (localStorage `lockin.ai.v1`), never in
   the synced Store and never sent anywhere except the chosen provider. In the
   packaged app requests go through Rust (no CORS); in the browser preview they
   use fetch directly. */

import { invoke, isNative } from './native.js';
import {
  AI_PROVIDERS, aiProvider, aiConfigProblem, preferModel, buildAiRequest,
  extractAiText, parsePlanReply, aiErrorText, modelsRequest, parseModelsReply,
  isAllowedAiUrl, needsAiKey,
} from './core/plan-ai.js';

export { AI_PROVIDERS, aiProvider, aiConfigProblem, preferModel };

const KEY = 'lockin.ai.v1';

function defaults() {
  const p = aiProvider('gemini');
  return { provider: p.id, baseUrl: p.baseUrl, model: p.model, apiKey: '' };
}

export function loadAiConfig() {
  const base = defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw || typeof raw !== 'object') return base;
    return {
      provider: AI_PROVIDERS.some((p) => p.id === raw.provider) ? raw.provider : base.provider,
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : base.baseUrl,
      model: typeof raw.model === 'string' ? raw.model : base.model,
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
    };
  } catch (_) {
    return base;
  }
}

export function saveAiConfig(cfg) {
  const clean = {
    provider: String(cfg?.provider || 'gemini'),
    baseUrl: String(cfg?.baseUrl || '').trim(),
    model: String(cfg?.model || '').trim(),
    apiKey: String(cfg?.apiKey || '').trim(),
  };
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch (_) { /* private mode: keep in memory */ }
  return clean;
}

export function clearAiKey() {
  const cfg = loadAiConfig();
  return saveAiConfig({ ...cfg, apiKey: '' });
}

async function request({ method, url, headers, body }, timeoutMs = 90000) {
  if (isNative) {
    const res = await invoke('ai_http', { method, url, headers, body: body ?? null });
    if (!res) throw new Error('The desktop bridge did not answer.');
    return { ok: Boolean(res.ok), status: Number(res.status) || 0, body: String(res.body || '') };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? body : undefined,
      signal: ctrl.signal,
    });
    return { ok: r.ok, status: r.status, body: await r.text() };
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('The provider took too long to answer.', { cause: err });
    throw new Error('Could not reach the provider. Check the address and your connection — some providers block browser requests, so try another provider or use the desktop app.', { cause: err });
  } finally {
    clearTimeout(timer);
  }
}

/** List the models the configured endpoint/key can use. */
export async function listModels(cfg) {
  const primary = modelsRequest(cfg);
  if (!primary.url || !isAllowedAiUrl(primary.url)) throw new Error('Add the endpoint address first.');
  if (needsAiKey(cfg?.baseUrl) && !String(cfg?.apiKey || '').trim()) {
    throw new Error('Add your API key first.');
  }
  const attempts = [primary];
  if (cfg?.provider === 'gemini' || /generativelanguage\.googleapis\.com/i.test(String(cfg?.baseUrl || ''))) {
    const nativeReq = modelsRequest(cfg, true);
    if (nativeReq.url && nativeReq.url !== primary.url) attempts.push(nativeReq);
  }
  let data = null;
  let lastStatus = 0;
  let lastBody = '';
  for (let i = 0; i < attempts.length; i += 1) {
    let res;
    try {
      res = await request({ method: 'GET', url: attempts[i].url, headers: attempts[i].headers });
    } catch (err) {
      if (i === 0 && attempts.length > 1) continue;
      throw new Error(`Could not list models. ${err.message}`, { cause: err });
    }
    if (res.ok) {
      try {
        const parsed = JSON.parse(res.body);
        if (parsed && typeof parsed === 'object') { data = parsed; break; }
      } catch (_) { /* try the next shape */ }
    } else {
      lastStatus = res.status;
      lastBody = res.body;
      const canFallback = i + 1 < attempts.length && (res.status === 404 || res.status === 401 || res.status === 400);
      if (!canFallback) throw new Error(aiErrorText(res.status, res.body));
    }
  }
  if (!data) {
    if (lastBody) throw new Error(aiErrorText(lastStatus, lastBody));
    throw new Error('The provider sent an unreadable model list.');
  }
  const models = parseModelsReply(data);
  if (!models.length) throw new Error('No models came back for this key.');
  return models;
}

/**
 * Ask the configured provider for a day plan.
 * Returns { blocks, raw } or throws an Error with a readable message.
 */
export async function requestPlan(cfg, prompt) {
  const problem = aiConfigProblem(cfg);
  if (problem) throw new Error(problem);
  const req = buildAiRequest(cfg, prompt);
  let status;
  let body;
  try {
    const res = await request({ method: 'POST', url: req.url, headers: req.headers, body: req.body });
    status = res.status;
    body = res.body;
    if (!res.ok) throw new Error(aiErrorText(status, body));
  } catch (err) {
    if (err instanceof Error && err.message && !/fetch|network|failed/i.test(err.message) && status) throw err;
    throw err;
  }
  let data;
  try { data = JSON.parse(body); } catch (err) {
    throw new Error('The provider sent an unreadable reply.', { cause: err });
  }
  const text = extractAiText(data);
  const blocks = parsePlanReply(text);
  if (!blocks.length) throw new Error('The model did not return usable blocks. Try rephrasing your day.');
  return { blocks, raw: text };
}
