/* Lockin desktop — BYOK plan-with-AI modal and provider setup. */

import {
  state, KINDS, weekKeys, parseDay, saveBlock,
} from './store.js';
import { occurrencesBetween, DAYS } from './core/schedule.js';
import { dateKey } from './core/time.js';
import {
  AI_PROVIDERS, aiProvider, aiConfigProblem, preferModel,
  loadAiConfig, saveAiConfig, clearAiKey, listModels, requestPlan,
} from './ai.js';
import { buildPlanPrompt, blocksToDrafts, fitBlocksToGaps } from './core/plan-ai.js';
import { openModal, toast, esc, tactile } from './ui.js';
import { invoke } from './native.js';
import { icon } from './icons.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
let listId = 0;

function clockOf(value) {
  if (typeof value === 'number') {
    const m = Math.max(0, Math.min(1439, Math.round(value)));
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
  return String(value || '');
}

function configHtml(cfg) {
  listId += 1;
  const id = `ai-models-${listId}`;
  return `<div class="ai-config" data-ai-config>
    <div class="field-row">
      <div class="field"><label class="field-label" for="${id}-provider"><span>Provider</span></label>
        <select class="select" id="${id}-provider" data-ai-provider>
          ${AI_PROVIDERS.map((p) => `<option value="${esc(p.id)}" ${p.id === cfg.provider ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label class="field-label" for="${id}-model"><span>Model</span></label>
        <div class="ai-model-row">
          <input class="input" id="${id}-model" list="${id}" data-ai-model value="${esc(cfg.model)}" placeholder="model name" spellcheck="false" autocomplete="off">
          <button type="button" class="btn ghost sm" data-ai-fetch>${icon('refresh', 14)} Fetch</button>
        </div>
        <datalist id="${id}"></datalist>
      </div>
    </div>
    <div class="field"><label class="field-label" for="${id}-base"><span>Endpoint</span></label>
      <input class="input tnum" id="${id}-base" data-ai-base value="${esc(cfg.baseUrl)}" placeholder="https://…" spellcheck="false" autocomplete="off">
    </div>
    <div class="field"><label class="field-label" for="${id}-key"><span>API key <a class="link ai-keylink" data-ai-keylink href="#" target="_blank" rel="noopener">Get a key ↗</a></span></label>
      <input class="input" id="${id}-key" type="password" data-ai-key value="${esc(cfg.apiKey)}" placeholder="Stored only on this machine" spellcheck="false" autocomplete="off">
    </div>
    <p class="form-note" data-ai-keyhint></p>
  </div>`;
}

function readConfig(wrap) {
  return {
    provider: wrap.querySelector('[data-ai-provider]').value,
    baseUrl: wrap.querySelector('[data-ai-base]').value.trim(),
    model: wrap.querySelector('[data-ai-model]').value.trim(),
    apiKey: wrap.querySelector('[data-ai-key]').value.trim(),
  };
}

function wireConfig(wrap, setStatus) {
  const providerEl = wrap.querySelector('[data-ai-provider]');
  const baseEl = wrap.querySelector('[data-ai-base]');
  const modelEl = wrap.querySelector('[data-ai-model]');
  const hintEl = wrap.querySelector('[data-ai-keyhint]');
  const linkEl = wrap.querySelector('[data-ai-keylink]');
  const listEl = wrap.querySelector('datalist');
  const fetchBtn = wrap.querySelector('[data-ai-fetch]');

  const syncHint = () => {
    const p = aiProvider(providerEl.value) || {};
    hintEl.textContent = p.keyHint || (providerEl.value === 'custom' ? 'Any OpenAI-compatible chat completions endpoint.' : '');
    if (p.keyUrl) {
      linkEl.hidden = false;
      linkEl.dataset.url = p.keyUrl;
    } else {
      linkEl.hidden = true;
    }
  };
  syncHint();

  providerEl.addEventListener('change', () => {
    const p = aiProvider(providerEl.value) || {};
    baseEl.value = p.baseUrl || '';
    modelEl.value = p.model || '';
    syncHint();
    if (setStatus) setStatus('');
  });

  linkEl.addEventListener('click', (event) => {
    const url = linkEl.dataset.url;
    if (!url) return;
    event.preventDefault();
    if (window.__TAURI__) invoke('open_url', { url });
    else window.open(url, '_blank', 'noopener');
  });

  fetchBtn.addEventListener('click', async () => {
    const cfg = readConfig(wrap);
    const problem = aiConfigProblem(cfg);
    if (problem) {
      if (setStatus) setStatus(problem, true);
      return;
    }
    fetchBtn.disabled = true;
    fetchBtn.classList.add('is-busy');
    if (setStatus) setStatus('Fetching models…');
    try {
      const models = await listModels(cfg);
      listEl.innerHTML = models.map((m) => `<option value="${esc(m)}"></option>`).join('');
      const picked = preferModel(models, cfg.model, cfg.provider);
      if (picked) modelEl.value = picked;
      if (setStatus) setStatus(`Found ${models.length} model${models.length === 1 ? '' : 's'} — pick one from the list.`);
      tactile('snap');
    } catch (err) {
      if (setStatus) setStatus(err.message || 'Could not fetch models.', true);
    } finally {
      fetchBtn.disabled = false;
      fetchBtn.classList.remove('is-busy');
    }
  });
}

/** Provider + key setup, opened from Settings. */
export function openAiSetupModal() {
  const cfg = loadAiConfig();
  openModal({
    title: 'AI provider',
    eyebrow: 'Bring your own key',
    width: 600,
    body: `<p class="modal-lead">Connect a provider you already use (or a free key) and Lockin can draft a day plan in Plan → Plan with AI. Your key stays on this device and is sent only to the provider you choose.</p>
      ${configHtml(cfg)}
      <p class="form-note" data-ai-msg></p>`,
    footer: `<button class="btn ghost" data-ai-clear>${icon('trash', 15)} Remove key</button><span class="spacer"></span>
      <button class="btn ghost" data-modal-close>Close</button>
      <button class="btn primary" data-ai-savebtn>${icon('check', 16)} Save provider</button>`,
    onMount(wrap, api) {
      const msg = wrap.querySelector('[data-ai-msg]');
      const setStatus = (text, bad = false) => {
        msg.textContent = text || '';
        msg.classList.toggle('is-bad', Boolean(bad));
      };
      wireConfig(wrap, setStatus);
      wrap.querySelector('[data-ai-savebtn]').addEventListener('click', () => {
        const next = readConfig(wrap);
        const problem = aiConfigProblem(next);
        if (problem) { setStatus(problem, true); return; }
        saveAiConfig(next);
        setStatus('Saved on this device.');
        toast('AI provider saved', 'good');
        tactile('snap');
      });
      wrap.querySelector('[data-ai-clear]').addEventListener('click', () => {
        clearAiKey();
        wrap.querySelector('[data-ai-key]').value = '';
        setStatus('Key removed from this device.');
      });
      wrap.querySelector('[data-ai-key]').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') api.close();
      });
    },
  });
}

function chipsHtml(selected) {
  return DAY_ORDER.map((d) => `<label class="day-chip ${selected.includes(d) ? 'on' : ''}">
    <input type="checkbox" name="ai-days" value="${d}" ${selected.includes(d) ? 'checked' : ''}><span>${DAYS[d]}</span>
  </label>`).join('');
}

function existingOn(day) {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const occs = occurrencesBetween(state().schedules || [], dayStart, dayEnd);
  return occs
    .filter((o) => o.end > dayStart && o.start < dayEnd)
    .map((o) => {
      const a = Math.max(o.start.getTime(), dayStart.getTime());
      const b = Math.min(o.end.getTime(), dayEnd.getTime());
      return {
        name: o.schedule.name,
        kind: o.schedule.kind || 'other',
        start: Math.round((a - dayStart.getTime()) / 60000),
        end: Math.round((b - dayStart.getTime()) / 60000),
      };
    })
    .filter((b) => b.end > b.start);
}

function previewHtml(blocks) {
  return `<div class="ai-result-head"><span>${icon('sparkle', 15)} Proposed plan</span><span class="ai-count">${blocks.length} block${blocks.length === 1 ? '' : 's'}</span></div>
    <ul class="ai-list">${blocks.map((b) => {
      const kind = KINDS[b.kind] ? b.kind : 'other';
      return `<li class="ai-item" style="--kc:${KINDS[kind].color}">
        <span class="ai-dot"></span>
        <span class="ai-time tnum">${esc(clockOf(b.start))}–${esc(clockOf(b.end))}</span>
        <span class="ai-name">${esc(b.name)}</span>
        <span class="ai-kind">${esc(KINDS[kind].label)}</span>
      </li>`;
    }).join('')}</ul>`;
}

/** Plan with AI: describe the day, preview blocks, add them to the week. */
export function openAiPlanModal(ctx, { weekOffset = 0 } = {}) {
  const dates = weekKeys(weekOffset).map(parseDay);
  const todayIdx = dates.findIndex((d) => dateKey(d) === dateKey(new Date()));
  const cfg = loadAiConfig();
  const problem = aiConfigProblem(cfg);
  const dayOptions = dates.map((d, i) => `<option value="${i}" ${i === (todayIdx >= 0 ? todayIdx : 0) ? 'selected' : ''}>${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}</option>`).join('');
  const startDay = dates[todayIdx >= 0 ? todayIdx : 0].getDay();

  openModal({
    title: 'Plan with AI',
    eyebrow: 'Bring your own key',
    width: 620,
    body: `<form class="form ai-form" data-ai-form autocomplete="off">
      <div class="field-row">
        <div class="field"><label class="field-label" for="ai-day"><span>Day to plan</span></label>
          <select class="select" id="ai-day" data-ai-day>${dayOptions}</select>
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="ai-desc"><span>What should the day look like?</span></label>
        <textarea class="textarea" id="ai-desc" data-ai-desc rows="4" maxlength="700" placeholder="e.g. Plan my day around coaching 5–7pm. Four hours of physics, a real lunch break, and asleep by 11."></textarea>
      </div>
      <div class="field">
        <span class="field-label"><span>Add blocks to</span><span class="day-quick"><button type="button" class="link" data-ai-days-quick="none">Clear</button></span></span>
        <div class="day-chips" data-ai-days>${chipsHtml([startDay])}</div>
      </div>
      <details class="ai-config-details" data-ai-details ${problem ? 'open' : ''}>
        <summary>${icon('settings', 14)} Provider &amp; key</summary>
        ${configHtml(cfg)}
        <p class="form-note">Saved automatically on this device when you generate.</p>
      </details>
      <p class="form-error ai-status" data-ai-msg hidden></p>
      <div class="ai-result" data-ai-result hidden></div>
    </form>`,
    footer: `<button class="btn ghost" data-modal-close>Cancel</button>
      <button class="btn ghost" data-ai-go>${icon('sparkle', 16)} Generate plan</button>
      <button class="btn primary" data-ai-apply disabled>${icon('plus', 16)} Add blocks</button>`,
    onMount(wrap, api) {
      const msg = wrap.querySelector('[data-ai-msg]');
      const resultEl = wrap.querySelector('[data-ai-result]');
      const goBtn = wrap.querySelector('[data-ai-go]');
      const applyBtn = wrap.querySelector('[data-ai-apply]');
      const daySel = wrap.querySelector('[data-ai-day]');
      const descEl = wrap.querySelector('[data-ai-desc]');
      const details = wrap.querySelector('[data-ai-details]');
      let blocks = [];
      let rawBlocks = [];

      const setStatus = (text, bad = false) => {
        msg.hidden = !text;
        msg.textContent = text || '';
        msg.classList.toggle('is-bad', Boolean(bad) && !/^Found/.test(text || ''));
      };

      wireConfig(wrap, setStatus);

      const selectedDays = () => [...wrap.querySelectorAll('input[name="ai-days"]:checked')].map((b) => Number(b.value));
      const updateApplyLabel = () => {
        if (!blocks.length) {
          applyBtn.disabled = true;
          applyBtn.innerHTML = `${icon('plus', 16)} Add blocks`;
          return;
        }
        const nDays = selectedDays().length || 1;
        applyBtn.disabled = false;
        applyBtn.innerHTML = `${icon('plus', 16)} Add ${blocks.length} block${blocks.length === 1 ? '' : 's'} · ${nDays} day${nDays === 1 ? '' : 's'}`;
      };
      const fittedFor = (day) => fitBlocksToGaps(rawBlocks, existingOn(day));
      const dayLabel = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
      const showPreview = (d) => {
        resultEl.innerHTML = previewHtml(blocks);
        resultEl.hidden = false;
        updateApplyLabel();
        const unchanged = rawBlocks.length === blocks.length && rawBlocks.every((b, i) => b.start === blocks[i].start
          && b.end === blocks[i].end && b.name === blocks[i].name && (b.kind || 'other') === (blocks[i].kind || 'other'));
        setStatus(`Drafted for ${dayLabel(d)}.${unchanged ? '' : ' Fitted around your existing blocks.'} Review it, then add to your week.`);
        details.open = false;
        resultEl.scrollIntoView({ block: 'nearest' });
      };
      const setChips = (days) => {
        wrap.querySelectorAll('input[name="ai-days"]').forEach((box) => {
          box.checked = days.includes(Number(box.value));
          box.closest('.day-chip').classList.toggle('on', box.checked);
        });
        updateApplyLabel();
      };

      wrap.querySelectorAll('input[name="ai-days"]').forEach((box) => box.addEventListener('change', () => {
        box.closest('.day-chip').classList.toggle('on', box.checked);
        updateApplyLabel();
      }));
      wrap.querySelector('[data-ai-days-quick]')?.addEventListener('click', () => setChips([]));
      daySel.addEventListener('change', () => {
        const d = dates[Number(daySel.value)];
        setChips([d.getDay()]);
        if (rawBlocks.length) {
          blocks = fittedFor(d);
          if (blocks.length) showPreview(d);
          else {
            blocks = [];
            resultEl.hidden = true;
            updateApplyLabel();
            setStatus(`No free time for those blocks on ${dayLabel(d)}. Pick another day or clear some blocks first.`, true);
          }
          return;
        }
        setStatus('');
      });
      descEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          goBtn.click();
        }
      });

      goBtn.addEventListener('click', async () => {
        const config = readConfig(wrap);
        saveAiConfig(config);
        const cfgProblem = aiConfigProblem(config);
        if (cfgProblem) {
          details.open = true;
          setStatus(cfgProblem, true);
          return;
        }
        const description = descEl.value.trim();
        if (!description) {
          setStatus('Describe the day you want first.', true);
          descEl.focus();
          return;
        }
        const days = selectedDays();
        if (!days.length) {
          setStatus('Pick at least one day to add the plan to.', true);
          return;
        }
        const day = dates[Number(daySel.value)];
        const now = new Date();
        const isToday = dateKey(day) === dateKey(now);
        const prompt = buildPlanPrompt({
          dayLabel: `${DAYS[day.getDay()]} ${day.getDate()} ${MONTHS[day.getMonth()]}`,
          date: dateKey(day),
          nowLabel: isToday ? `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` : '',
          description,
          existing: existingOn(day),
        });
        setStatus('');
        goBtn.disabled = true;
        goBtn.classList.add('is-busy');
        goBtn.innerHTML = `${icon('sparkle', 16)} Planning…`;
        applyBtn.disabled = true;
        resultEl.hidden = true;
        tactile('press');
        try {
          const res = await requestPlan(config, prompt);
          rawBlocks = res.blocks || [];
          const nextDay = dates[Number(daySel.value)];
          blocks = fittedFor(nextDay);
          if (!blocks.length) {
            resultEl.hidden = true;
            updateApplyLabel();
            setStatus(`No free time for those blocks on ${dayLabel(nextDay)}. Try a shorter ask or clear some blocks first.`, true);
            tactile('knock');
            return;
          }
          showPreview(nextDay);
          tactile('snap');
        } catch (err) {
          setStatus(err.message || 'The provider could not plan this day.', true);
          tactile('knock');
        } finally {
          goBtn.disabled = false;
          goBtn.classList.remove('is-busy');
          goBtn.innerHTML = `${icon('sparkle', 16)} Generate plan`;
        }
      });

      applyBtn.addEventListener('click', () => {
        const days = selectedDays();
        if (!days.length) {
          setStatus('Pick at least one day to add the plan to.', true);
          return;
        }
        if (!blocks.length || !rawBlocks.length) return;
        let added = 0;
        for (const d of days) {
          const date = dates.find((x) => x.getDay() === d);
          if (!date) continue;
          const fitted = fittedFor(date);
          if (!fitted.length) continue;
          const drafts = blocksToDrafts(fitted, 5);
          for (const draft of drafts) {
            const saved = saveBlock({
              name: draft.name,
              start: clockOf(draft.start),
              end: clockOf(draft.end),
              days: [d],
              kind: draft.kind,
              enabled: true,
              alarm: draft.alarm !== false,
              endAlert: false,
              remind: draft.remind,
              lock: draft.lock || 'off',
            });
            if (saved) added += 1;
          }
        }
        if (!added) {
          setStatus('No free time for those blocks on the selected days. Pick another day or clear some blocks first.', true);
          tactile('knock');
          return;
        }
        api.close();
        tactile('snap');
        toast(`${added} block${added === 1 ? '' : 's'} added to the week`, 'good');
        ctx.rerender?.();
      });
    },
  });
}
