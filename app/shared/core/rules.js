/* Lockin shared core — turn a space into declarativeNetRequest rules.
 *
 * The extension used to build its own rules inline, which is how "the phone
 * says blocked and the browser disagrees" happened. This module asks the same
 * `shouldBlock()` every other surface asks, then flattens the answers into the
 * shape DNR wants.
 *
 * The compiler is pure: it returns specs, never touches `chrome`. The worker
 * owns the one `updateDynamicRules` call, the budget and the error copy.
 *
 * A rule is only ever a redirect to the blocked page. The page recomputes its
 * own reason from storage, so a stale rule can show "released" instead of a
 * countdown to a block that already ended.
 */

import { shouldBlock } from './enforce.js';
import { normalizeHost } from './limits.js';
import { SHORTS_SURFACES } from './shorts.js';
import { policySites } from './space.js';

/** Stop compiling here. Chrome's documented dynamic-rule floor is 5,000; a
    1,000-rule list is already far past what a person can curate. */
export const RULE_BUDGET = 1000;

/** Higher wins when two rules match the same URL. */
export const RULE_PRIORITY = Object.freeze({
  block: 5,
  schedule: 4,
  session: 3,
  limit: 2,
  shorts: 1,
});

/** The extension page a rule redirects to. A path, not a URL. */
export function blockedPath(host, reason, page = 'blocked/index.html') {
  return `/${page}?d=${encodeURIComponent(host)}&why=${encodeURIComponent(reason)}`;
}

/**
 * `passes` is `{ host: untilMs }` for the five-minute pass. A pass removes
 * every rule for the host (whole-site and shorts) until it expires; the tick
 * recompiles, so a pass cannot outlive its minute.
 */
export function compileRules({
  policy = null,
  session = null,
  schedule = [],
  usage = null,
  now = Date.now(),
  passes = {},
  study = null,
  budget = RULE_BUDGET,
  page = 'blocked/index.html',
} = {}) {
  const at = Number(now) || Date.now();
  const listed = policySites(policy);
  const studyShorts = study?.youtube === true;
  const passUntil = (host) => {
    const clean = normalizeHost(host);
    for (const [raw, until] of Object.entries(passes && typeof passes === 'object' ? passes : {})) {
      if (Number(until) <= at) continue;
      const other = normalizeHost(raw);
      if (!other) continue;
      if (clean === other || clean.endsWith(`.${other}`) || other.endsWith(`.${clean}`)) return true;
    }
    return false;
  };

  const specs = [];
  const seenFilters = new Set();
  const push = (host, urlFilter, reason, until) => {
    if (seenFilters.has(urlFilter)) return;
    seenFilters.add(urlFilter);
    specs.push({
      id: specs.length + 1,
      host,
      urlFilter,
      priority: RULE_PRIORITY[reason] || 1,
      reason,
      until: Number(until) || 0,
      path: blockedPath(host, reason, page),
    });
  };

  for (const host of listed) {
    if (passUntil(host)) continue;
    const verdict = shouldBlock({ host, now: at, policy, session, schedule, usage });
    if (verdict.blocked) push(host, `||${host}^`, verdict.reason, verdict.until);
  }

  /* Short feeds are path rules. They are evaluated through the same engine,
     so an unchecked site stays unchecked, a session reason outranks `shorts`
     and a pass covers the feed too. Study-only overrides the general shorts
     toggle for YouTube: a Short is never study, and a pass does not unlock it. */
  for (const surface of SHORTS_SURFACES) {
    if (passUntil(surface.host) && !studyShorts) continue;
    for (const path of surface.paths) {
      const verdict = shouldBlock({
        url: `https://${surface.host}${path}/lockin-probe`,
        now: at,
        policy,
        session,
        schedule,
        usage,
      });
      const forced = studyShorts && surface.host === 'youtube.com';
      if (!forced && (!verdict.blocked || verdict.reason !== 'shorts')) continue;
      push(surface.host, `||${surface.host}${path}`, 'shorts', 0);
    }
  }

  const total = specs.length;
  const rules = total > budget ? specs.slice(0, budget) : specs;
  const byReason = {};
  for (const rule of rules) byReason[rule.reason] = (byReason[rule.reason] || 0) + 1;

  return {
    rules,
    total,
    count: rules.length,
    clipped: total > rules.length,
    budget,
    byReason,
  };
}

/** The DNR shape for one spec. Kept here so every surface agrees. */
export function dnrRule(spec) {
  return {
    id: spec.id,
    priority: spec.priority,
    action: { type: 'redirect', redirect: { extensionPath: spec.path } },
    condition: { urlFilter: spec.urlFilter, resourceTypes: ['main_frame'] },
  };
}
