/* Lockin — feedback UI: the composer, the live feed cards and the owner inbox.

   Everything here is built from plain nodes (el/svg) so it inherits the app's
   look. The data lives in feedback.js. The same feed card renders inside the
   What's New sheet, in its own sheet when a feed item is the only news, and
   inside the Feedback section in You. */

import { Store } from './store.js';
import { Router } from './router.js';
import { el } from './util.js';
import { svg } from './icons.js';
import { openSheet, hint } from './ui.js';
import { accountState, signIn } from './account.js';
import { openExternal } from './native.js';
import { MAX_ANSWER, MAX_NAME, parseAction, votePercent, cleanName } from '../../shared/core/feed.js';
import {
  loadFeed, currentItems, nextUnseenItem, currentItem, isSeen, markSeen,
  markAnswered, answerOf, localVote, rememberVote, submitRequest, watchMyRequests,
  isOwner, castVote, fetchMyVote, fetchPollResults, fetchAllRequests,
} from './feedback.js';

const KICKER = { question: 'Question', poll: 'Poll', notice: 'Notice' };

function signedIn() {
  return Boolean(accountState()?.user?.uid);
}

function whenText(ms) {
  if (!ms) return '';
  const diff = Date.now() - Number(ms);
  if (!Number.isFinite(diff) || diff < 0) return '';
  if (diff < 60e3) return 'Just now';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)}m ago`;
  if (diff < 24 * 3600e3) return `${Math.floor(diff / 3600e3)}h ago`;
  const d = new Date(Number(ms));
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function friendlyError(err, fallback) {
  const code = String(err?.code || '').replace('firestore/', '').replace('auth/', '');
  if (code === 'permission-denied') return 'This account cannot send that right now.';
  if (code === 'unavailable' || code === 'network-request-failed') {
    return 'You appear to be offline. Try again when you reconnect.';
  }
  return fallback;
}

/* ---------- composer ---------- */

/**
 * The request form: textarea + counter, the "Share my name" tick with an
 * editable name box, and Send. Signed out it becomes a Google sign-in invite.
 * After sending it shows a short confirmation with "Send another".
 */
export function composerForm({ source = 'app', itemId = '', draft = '', onSent = null } = {}) {
  const host = el('div', { class: 'fb-composer' });
  let sending = false;
  let accListener = null;

  const unbindAcc = () => {
    if (accListener) {
      document.removeEventListener('lockin:account', accListener);
      accListener = null;
    }
  };

  function paintSent() {
    unbindAcc();
    host.classList.remove('is-anon');
    host.replaceChildren(el('div', { class: 'fb-sent' },
      el('span', { class: 'fb-sent-ico', innerHTML: svg('check', 18) }),
      el('div', { class: 'grow' },
        el('b', {}, 'Thanks — sent.'),
        el('p', {}, itemId
          ? 'Your answer is in. You can read it back in Your requests.'
          : 'We read every request. Yours is saved to your account.'),
        el('button', {
          class: 'fb-again', type: 'button',
          onclick: () => { paint(); },
        }, 'Send another'),
      ),
    ));
  }

  function paint() {
    unbindAcc();
    host.replaceChildren();

    if (!signedIn()) {
      const errBox = el('p', { class: 'fb-error', role: 'alert' });
      const st = accountState();
      const btn = el('button', {
        class: 'btn btn-primary btn-block', type: 'button',
        onclick: async () => {
          btn.disabled = true;
          btn.classList.add('is-busy');
          errBox.textContent = '';
          try { await signIn(); } catch (_) { /* reported through state below */ }
          if (!signedIn()) {
            btn.disabled = false;
            btn.classList.remove('is-busy');
            errBox.textContent = st.error || 'Could not sign in. Try again.';
          }
        },
      },
        el('span', { class: 'btn-ico', innerHTML: svg('google', 16) }),
        el('span', {}, st.signingIn ? 'Signing in…' : 'Sign in with Google'));
      host.append(el('div', { class: 'fb-signin' },
        el('p', { class: 'fb-note' },
          'Requests are tied to your account so we can follow up. Sign in with Google to send one.'),
        btn,
        errBox,
      ));
      accListener = () => { if (host.isConnected) paint(); else unbindAcc(); };
      document.addEventListener('lockin:account', accListener);
      return;
    }

    const ta = el('textarea', {
      class: 'fb-input', rows: 3, maxlength: MAX_ANSWER,
      placeholder: itemId ? 'Type your answer…' : 'Tell us what to change or add…',
      'aria-label': itemId ? 'Your answer' : 'Your request',
    });
    ta.value = draft;
    const count = el('span', { class: 'fb-count' }, `${ta.value.length} / ${MAX_ANSWER}`);
    const errBox = el('p', { class: 'fb-error', role: 'alert' });

    const defaultName = cleanName(Store.state?.profile?.name || accountState()?.user?.name || '');
    const check = el('input', { type: 'checkbox', class: 'fb-check' });
    check.checked = true;
    const name = el('input', {
      type: 'text', class: 'fb-name', maxlength: MAX_NAME, autocomplete: 'off',
      placeholder: 'Your name', 'aria-label': 'Name shown with your request',
    });
    name.value = defaultName;

    const syncName = () => {
      const on = check.checked;
      name.disabled = !on;
      name.placeholder = on ? 'Your name' : 'Anonymous';
      host.classList.toggle('is-anon', !on);
    };
    check.addEventListener('change', syncName);

    const send = el('button', { class: 'btn btn-primary btn-block fb-send', type: 'button' },
      el('span', { class: 'btn-ico', innerHTML: svg('send', 16) }),
      el('span', {}, itemId ? 'Send answer' : 'Send request'));

    const update = () => {
      count.textContent = `${ta.value.length} / ${MAX_ANSWER}`;
      send.disabled = sending || ta.value.trim().length < 2;
    };
    ta.addEventListener('input', () => { errBox.textContent = ''; update(); });

    send.addEventListener('click', async () => {
      if (sending || ta.value.trim().length < 2) return;
      sending = true;
      errBox.textContent = '';
      send.classList.add('is-busy');
      update();
      try {
        const res = await submitRequest({
          text: ta.value,
          shareName: check.checked,
          name: name.value,
          source,
          itemId,
        });
        sending = false;
        if (itemId && res?.id) markAnswered(itemId, res.id);
        paintSent();
        document.dispatchEvent(new CustomEvent('lockin:requests'));
        if (typeof onSent === 'function') onSent(res);
      } catch (err) {
        sending = false;
        send.classList.remove('is-busy');
        if (err?.code === 'signed-out') {
          paint();
          return;
        }
        errBox.textContent = err?.code === 'invalid'
          ? err.message
          : friendlyError(err, err?.message || 'Could not send. Check your connection and try again.');
        update();
      }
    });

    host.append(
      el('div', { class: 'fb-field' }, ta, count),
      el('div', { class: 'fb-share-row' },
        el('label', { class: 'fb-share' }, check, el('span', {}, 'Share my name')),
        name,
      ),
      errBox,
      send,
    );
    syncName();
    update();
    return host;
  }

  paint();
  return host;
}

/** Open the composer in its own sheet (from a feed question or a notice). */
export function openComposerSheet({ draft = '', itemId = '', source = 'app', prompt = '' } = {}) {
  openSheet(itemId ? 'Your answer' : 'Share an idea', () => el('div', { class: 'fb-sheet' },
    prompt ? el('p', { class: 'sheet-lede fb-sheet-prompt' }, prompt) : null,
    composerForm({ source, itemId, draft }),
  ));
}

/* ---------- feed cards ---------- */

function questionBlock(item) {
  const box = el('div', { class: 'fb-actions' });
  const answered = Boolean(answerOf(item.id));
  if (answered) {
    box.append(el('p', { class: 'fb-done' }, el('span', { class: 'fb-done-ico', innerHTML: svg('check', 13) }), 'Your answer is in.'));
  }
  box.append(el('button', {
    class: answered ? 'btn btn-subtle btn-block' : 'btn btn-primary btn-block',
    type: 'button',
    onclick: () => openComposerSheet({
      itemId: item.id, source: 'feed', prompt: `Re: ${item.title}`,
    }),
  },
    el('span', { class: 'btn-ico', innerHTML: svg('pencil', 16) }),
    el('span', {}, answered ? 'Send another answer' : 'Share your answer')));
  return box;
}

function pollBlock(item) {
  const box = el('div', { class: 'fb-poll' });
  const options = item.options || [];
  let picked = localVote(item.id);
  let voted = picked != null;
  let counts = new Array(options.length).fill(0);
  let total = 0;
  let busy = false;
  const errBox = el('p', { class: 'fb-error', role: 'alert' });

  const paint = () => {
    box.replaceChildren();
    options.forEach((label, i) => {
      const pct = votePercent(counts[i], total);
      box.append(el('button', {
        class: `fb-opt${picked === i ? ' is-picked' : ''}`,
        type: 'button',
        'aria-pressed': picked === i ? 'true' : 'false',
        onclick: () => vote(i),
      },
        el('span', { class: 'fb-opt-bar', style: `width:${voted ? pct : 0}%` }),
        el('span', { class: 'fb-opt-label' }, label),
        voted ? el('span', { class: 'fb-opt-pct' }, `${pct}%`) : null,
        picked === i ? el('span', { class: 'fb-opt-check', innerHTML: svg('check', 14) }) : null,
      ));
    });
    box.append(
      el('p', { class: 'fb-poll-foot' }, voted
        ? `${total} vote${total === 1 ? '' : 's'} · tap another option to change yours`
        : 'One vote per account. Tap an option to vote.'),
      errBox,
    );
  };

  async function refresh() {
    const res = await fetchPollResults(item.id, options.length);
    counts = res.counts;
    total = res.total;
    paint();
  }

  async function vote(i) {
    if (busy) return;
    if (!signedIn()) {
      busy = true;
      try { await signIn(); } catch (_) { /* not signed in */ }
      busy = false;
      if (!signedIn()) {
        hint('Sign in to vote in the poll');
        return;
      }
    }
    busy = true;
    errBox.textContent = '';
    try {
      const uid = accountState().user.uid;
      await castVote(item.id, uid, i);
      picked = i;
      voted = true;
      markSeen(item.id);
      busy = false;
      paint();
      await refresh();
    } catch (err) {
      busy = false;
      errBox.textContent = friendlyError(err, 'Could not save your vote. Try again.');
    }
  }

  paint();
  (async () => {
    if (signedIn()) {
      const uid = accountState().user.uid;
      const mine = await fetchMyVote(item.id, uid);
      if (mine != null) {
        picked = mine;
        voted = true;
        rememberVote(item.id, mine);
      }
    }
    if (voted) await refresh();
    else paint();
  })().catch(() => {});
  return box;
}

function noticeBlock(item, onDone, sheet) {
  const action = parseAction(item.cta?.action);
  if (!action) return null;
  return el('div', { class: 'fb-actions' }, el('button', {
    class: 'btn btn-primary btn-block', type: 'button',
    onclick: () => {
      if (action.kind === 'route') {
        if (sheet && onDone) onDone();
        Router.go(action.href);
      } else {
        if (sheet && onDone) onDone();
        openExternal(action.href);
      }
    },
  },
    el('span', { class: 'btn-ico', innerHTML: svg(action.kind === 'url' ? 'share' : 'chevR', 16) }),
    el('span', {}, item.cta?.label || 'Open')));
}

/** One feed item as a card. Works in the What's New sheet and standalone. */
export function feedItemCard(item, { onDone = null, sheet = false } = {}) {
  const wrap = el('article', { class: `fb-item fb-item-${item.type}` });
  wrap.append(
    el('div', { class: 'fb-kicker' },
      el('span', { class: 'fb-kicker-dot' }),
      el('span', {}, KICKER[item.type] || 'Notice')),
    el('h4', { class: 'fb-title' }, item.title),
  );
  if (item.body) wrap.append(el('p', { class: 'fb-body' }, item.body));
  const tail = item.type === 'poll' ? pollBlock(item)
    : item.type === 'question' ? questionBlock(item)
      : noticeBlock(item, onDone, sheet);
  if (tail) wrap.append(tail);
  return wrap;
}

/**
 * Fill a slot inside another sheet (the What's New sheet) with the first
 * unseen live item, rules-style divider included. Leaves the slot empty when
 * there is nothing to ask.
 */
export async function attachFeedCard(slot) {
  if (!slot) return null;
  const feed = await loadFeed().catch(() => null);
  if (!slot.isConnected) return null;
  const item = currentItems(feed).find((entry) => !isSeen(entry.id));
  if (!item) return null;
  slot.replaceChildren(el('div', { class: 'fb-attached' },
    el('div', { class: 'fb-divider' }),
    feedItemCard(item, { sheet: true })));
  markSeen(item.id);
  return item;
}

/** Show one feed item on its own sheet. Marks it seen as soon as it opens. */
export function openFeedItemSheet(item, { mark = true } = {}) {
  if (!item) return;
  if (mark) markSeen(item.id);
  openSheet(KICKER[item.type] || 'Lockin', (close) => [
    feedItemCard(item, { sheet: true, onDone: close }),
    el('div', { class: 'btn-stack fb-sheet-stack' },
      el('button', { class: 'btn btn-subtle btn-block', type: 'button', onclick: close }, 'Later')),
  ]);
}

/** A row for the Updates card that opens the current question or poll. */
export function feedTeaser() {
  const slot = el('div', { class: 'fb-teaser' });
  (async () => {
    const item = await currentItem();
    if (!item || !slot.isConnected) return;
    const label = item.type === 'poll' ? 'Open poll'
      : item.type === 'question' ? 'Answer the question' : 'Read the notice';
    slot.replaceChildren(el('button', {
      class: 'fb-teaser-btn', type: 'button',
      onclick: () => openFeedItemSheet(item),
    },
      el('span', { class: 'fb-teaser-ico', innerHTML: svg('message', 18) }),
      el('span', { class: 'fb-teaser-txt' }, el('small', {}, label), el('b', {}, item.title)),
      el('span', { class: 'fb-teaser-go', innerHTML: svg('chevR', 16) }),
    ));
  })().catch(() => {});
  return slot;
}

/* ---------- the quiet watcher ---------- */

const RETRY_BUSY = 20 * 1000;

function feedBusy() {
  const phase = Store.state?.session?.phase;
  if (['running', 'break', 'paused'].includes(phase)) return true;
  if (location.hash.startsWith('#/start')) return true;
  return Boolean(document.querySelector('.sheet'));
}

/**
 * Start on boot beside the update watch: after the first screens have settled,
 * if there is a live item this account has not met and the room is free, open
 * it. Never stacks on a running session or another sheet — waits for a gap.
 */
export async function startFeedWatch() {
  await new Promise((resolve) => { setTimeout(resolve, 3200); });
  let stopped = false;

  const attempt = async () => {
    if (stopped || feedBusy()) return false;
    const item = await nextUnseenItem().catch(() => null);
    if (!item) return true;
    if (feedBusy()) return false;
    openFeedItemSheet(item);
    return true;
  };

  const tick = async () => {
    const settled = await attempt().catch(() => false);
    if (!settled && !stopped) setTimeout(tick, RETRY_BUSY);
  };
  tick();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || feedBusy()) return;
    loadFeed({ force: true })
      .then(() => attempt())
      .catch(() => {});
  });
  void stopped;
}

/* ---------- the Feedback section in You ---------- */

/**
 * Cards for You → Feedback: the composer, this account's requests, and — only
 * for the owner — the inbox with every request and the live poll tallies.
 * `onCleanup` is settings.js's unmount hook; listeners are released there.
 */
export function feedbackSection(onCleanup = () => {}) {
  const nodes = [];

  nodes.push(el('div', { class: 'card fb-card' },
    el('h2', {}, 'Share an idea'),
    el('p', { class: 'muted fb-card-lede' },
      'Ask for a feature, flag a bug, or tell us what feels off. Every request is tied to your account.'),
    composerForm({ source: 'app' }),
  ));

  const listBox = el('div', { class: 'fb-list' });
  nodes.push(el('div', { class: 'card fb-card' },
    el('h2', {}, 'Your requests'),
    listBox,
  ));

  const inboxCard = el('div', { class: 'card fb-card fb-inbox', hidden: true });
  nodes.push(inboxCard);

  /* --- Your requests --- */
  let unsub = null;
  let token = 0;

  const renderOwn = (items) => {
    if (!items.length) {
      listBox.replaceChildren(el('p', { class: 'fb-empty' },
        'Nothing sent yet. Your requests will appear here.'));
      return;
    }
    listBox.replaceChildren(...items.map((r) => el('div', { class: 'fb-req' },
      el('p', { class: 'fb-req-text' }, r.text),
      el('div', { class: 'fb-req-meta' },
        el('span', {}, r.name ? `As ${r.name}` : 'As Anonymous'),
        el('span', { class: 'fb-dot' }, '·'),
        el('span', {}, whenText(r.createdAt)),
        r.itemId ? el('span', { class: 'fb-dot' }, '·') : null,
        r.itemId ? el('span', {}, 'Answer to a question') : null,
      ),
    )));
  };

  const bindOwn = () => {
    if (unsub) { unsub(); unsub = null; }
    const mine = ++token;
    const user = accountState()?.user;
    if (!user?.uid) {
      listBox.replaceChildren(el('p', { class: 'fb-empty' },
        'Sign in above to send a request and follow it here.'));
      return;
    }
    listBox.replaceChildren(el('p', { class: 'fb-empty' }, 'Loading…'));
    watchMyRequests(user.uid, (items) => {
      if (mine === token) renderOwn(items);
    }, () => {
      if (mine === token) {
        listBox.replaceChildren(el('p', { class: 'fb-empty' },
          'Could not load your requests right now.'));
      }
    }).then((off) => {
      if (mine === token) unsub = off;
      else off?.();
    });
  };

  /* --- Owner inbox --- */
  const renderInbox = async () => {
    inboxCard.replaceChildren(el('h2', {}, 'Inbox'), el('p', { class: 'fb-empty' }, 'Loading…'));
    let items;
    let polls;
    try {
      const feed = await loadFeed({ force: true });
      items = await fetchAllRequests();
      polls = currentItems(feed).filter((entry) => entry.type === 'poll');
    } catch (_) {
      inboxCard.replaceChildren(el('h2', {}, 'Inbox'), el('p', { class: 'fb-empty' },
        'Could not load the inbox right now.'));
      return;
    }

    const refreshBtn = el('button', {
      class: 'fb-inbox-refresh', type: 'button', 'aria-label': 'Refresh inbox',
      onclick: () => { renderInbox(); },
    }, svg('refresh', 15));

    const head = el('div', { class: 'fb-card-head' },
      el('div', { class: 'grow' }, el('h2', {}, 'Inbox'), el('p', { class: 'fb-owner-note' }, 'Only you can see this.')),
      refreshBtn);

    const parts = [head];

    parts.push(el('h3', { class: 'fb-sub' }, `Requests · ${items.length}`));
    if (!items.length) {
      parts.push(el('p', { class: 'fb-empty' }, 'No requests yet. They will show up here the moment someone sends one.'));
    } else {
      parts.push(el('div', { class: 'fb-inbox-list' }, items.map((r) => el('div', { class: 'fb-inbox-item' },
        el('div', { class: 'fb-inbox-top' },
          el('b', { class: 'fb-inbox-name' }, r.name || 'Anonymous'),
          el('span', { class: 'fb-inbox-when' }, whenText(r.createdAt)),
        ),
        el('p', { class: 'fb-inbox-contact' }, [r.email, r.platform, r.version ? `v${r.version}` : ''].filter(Boolean).join(' · ')),
        el('p', { class: 'fb-inbox-text' }, r.text),
        r.itemId ? el('p', { class: 'fb-inbox-src' }, `Answer to feed question “${r.itemId}”`) : null,
      ))));
    }

    if (polls.length) {
      parts.push(el('h3', { class: 'fb-sub' }, 'Poll results'));
      for (const poll of polls) {
        const res = await fetchPollResults(poll.id, poll.options.length);
        parts.push(el('div', { class: 'fb-tally' },
          el('div', { class: 'fb-tally-head' },
            el('b', {}, poll.title),
            el('span', {}, `${res.total} vote${res.total === 1 ? '' : 's'}`)),
          poll.options.map((label, i) => {
            const pct = votePercent(res.counts[i], res.total);
            return el('div', { class: 'fb-tally-row' },
              el('span', { class: 'fb-tally-bar', style: `width:${pct}%` }),
              el('span', { class: 'fb-tally-label' }, label),
              el('span', { class: 'fb-tally-val' }, `${pct}% · ${res.counts[i]}`),
            );
          }),
        ));
      }
    }
    inboxCard.replaceChildren(...parts);
  };

  let ownerLoaded = false;
  const checkOwner = () => {
    isOwner().then((owner) => {
      if (!owner) {
        inboxCard.remove();
        return;
      }
      if (!ownerLoaded) {
        ownerLoaded = true;
        inboxCard.hidden = false;
        renderInbox();
      }
    }).catch(() => {});
  };

  const onAcc = () => {
    bindOwn();
    if (!ownerLoaded) checkOwner();
  };
  const onReq = () => { bindOwn(); if (ownerLoaded) renderInbox(); };
  document.addEventListener('lockin:account', onAcc);
  document.addEventListener('lockin:requests', onReq);
  onCleanup(() => {
    document.removeEventListener('lockin:account', onAcc);
    document.removeEventListener('lockin:requests', onReq);
    if (unsub) { unsub(); unsub = null; }
    token += 1;
  });

  bindOwn();
  checkOwner();
  return nodes;
}
