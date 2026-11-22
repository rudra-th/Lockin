# Lockin — the browser half

The extension is a peer of the phone, not a widget beside it. It starts and
ends the same focus session, holds the same policy, measures the browser's
share of the day, and reads and writes the one space the app publishes.

## Build and load

```bash
node tools/pack-extension.mjs
```

Then open `chrome://extensions`, turn on **Developer mode**, choose **Load
unpacked**, and pick `dist/extension`.

Load `dist/extension`, not `extension/`. The source imports the shared core
from `app/shared/core/`, and Chrome only resolves imports inside the packed
folder — the pack script copies it in as `core/`. It also copies the three UI
fonts, the generated `ui/tokens.css` and the generated `cosmetics/*.css`.

Chrome 114+ opens the **side panel**. Chrome 110–113 keeps the compact popup;
both render the same bands from `ui/bands.js`.

## What it stores

One `chrome.storage.local` key: `lockin.ext.v2`.

```js
{
  v: 2,
  deviceId: 'k3…', deviceName: 'Chrome',
  theme: 'dark' | 'dim',
  pair: { code, extKey, spaceId, mode, lastSyncAt, lastError, summary },
  policy: { updatedAt, sites, shorts, block },
  session: { id, by, phase, cfg, startedAt, plannedEnd, … } | null,
  schedule: [{ id, name, start, end, days, enabled }],
  settings: { ui, focus },          // the phone's slices, merged
  strict: false,
  quiet: { youtube: false, instagram: false, x: false, reddit: false, facebook: false, tiktok: false },
  quietState: { count, at, error }, // registered CSS filters, never page data
  study: { youtube: false, floorMin: 4, channels: ['@…'] },
  studyState: { on, at, error },    // whether study/youtube.js is registered
  days: { '2026-11-22': { focusMin, webMin, webSites, phoneMin, … } },
  usage: { '2026-11-22': { 'youtube.com': 3120 } },   // seconds measured here
  active: { [windowId]: { host, since } },
  passes: { 'youtube.com': 1730000000000 },
  ceremony: { holdMs: 1500, delayMs: 10000, reason: false },
  reasons: [{ at, text }],          // last three, this browser only
  rules: { count, total, clipped, byReason, error, at },
  devices: [{ id, kind, name, appVersion, lastSeen }]
}
```

The first load migrates the 1.28 keys (`lockin.ext`, `lockin.cloud`) and then
leaves them alone. `lockin.ext.v2` is the only key the worker writes.

## The space

| Path | Direction | Contains |
|---|---|---|
| `public/{pairCode}` | read | today's summary and the `spaceId` |
| `spaces/{spaceId}` | read | session, policy, settings, profile, schedule |
| `spaces/{spaceId}/days/{YYYY-MM-DD}` | read | one day aggregate |
| `spaces/{spaceId}/devices/{id}` | read | who has joined |
| `inbox/{spaceId}/tokens/{sha256(extKey)}` | write | this browser's snapshot |

The extension has no Google session, so it never writes the space directly.
It posts a snapshot to the inbox; the signed-in app consumes the mailbox,
merges the policy and session, folds browser days into the canonical day
docs, registers the browser, and deletes the inbox document. The pairing code
reads; the extension key writes. A leaked code can see numbers, not change
them.

There is no remote Firebase SDK in MV3 (remote code is forbidden), so sync is
**polling**, not WebSocket realtime: the space is read about every 30 seconds,
days and devices about every 5 minutes, and a browser change is published
within a minute. Opening the panel asks the worker for a fresh snapshot, so
the common case feels immediate.

The app owns focus aggregation. An ended browser session is appended by the
app as a normal focus row with its exact `secs`, deduped by session id, so a
browser round lands in the same day as a phone round. The extension never
writes `focusMin`.

## What it does

- **Starts the same session.** 25 minutes from the panel, or 25/45/60 from
  options. The phone sees it through the space.
- **Blocks by the one engine.** `enforce.js` decides manual block, schedule,
  session, daily limit and short feeds, in that order. The DNR compiler turns
  its answers into redirect rules; the worker owns the single
  `updateDynamicRules` call.
- **Hides the feed, keeps the tool.** The shorts toggle covers YouTube
  Shorts, Instagram Reels, Facebook Reels and Snapchat Spotlight at the path
  level. **Quiet** goes further: six families, each switched on separately,
  hide the home feed, the Shorts shelf, the watch rail, the Explore and Reels
  links, the aggregate subreddits or the For You feed while leaving search, a
  profile, one video, DMs and a specific subreddit alone.
- **Study only.** A switch in options registers one content script for YouTube.
  Shorts, the home feed, comments and the watch rail are hidden; a watch page
  opens only when its channel is on the editable list and the video is at least
  the floor length (four minutes by default). The script reads the path, a
  channel link and the player duration, never a title, comment or input. An
  unreadable channel or duration fails open.
- **Block one site.** The context menu, `Alt+Shift+B` and the blocked page's
  25-minute block stamp `until` on that host only. `lock off` in the address bar
  releases the global block and every per-site block together.
- **One line in the address bar.** `lock yt 25`, `lock reddit.com`, `lock off`,
  `lock focus 45`. Aliases cover the six families; a pasted URL becomes its
  host; the default is 25 minutes.
- **Keyboard.** `Ctrl+Shift+L` panel, `Alt+Shift+B` block this site,
  `Alt+Shift+F` start a focus. The context menu starts a session too.
- **Holds to end.** Ending a session is a 1.4-second hold, byte-identical to
  the app. Keyboard users get a double-Enter confirmation. Strict sessions
  can only be ended on the phone.
- **Passes for five minutes.** The blocked page offers `let me through · 5
  min`; the pass expires itself and is logged in the panel's site row. A
  strict session has no pass.
- **Friction before release.** Ending a manual block asks for a hold (1.5 s by
  default), a 10-second cooling-off and — if you switch it on — one line saying
  why. The last three reasons stay in this browser. A strict session shows the
  sheet but cannot release: only the phone can end it.
- **Says what it sees.** `trust/index.html` is the plain-language list: the
  hostname and the time, never page text, input, history or other tabs. The
  manifest is `incognito: not_allowed`, so private windows are out of scope
  rather than silently unblocked.
- **Shows the day.** Focus, browser and phone on one split bar, plus a
  24-hour day line of schedule blocks and a now tick.

## Daily limits and the badge

The stepper in options sets an allowance in minutes (`0` is off, then steps of
15 up to 240). Usage is measured in seconds, so a limit is compared exactly.

- Spent is computed, never stored. At local midnight the day key rolls over.
- An unchecked site is never redirected, including its short feeds.
- The badge shows the live session or manual block countdown; otherwise the
  goal percentage when the summary carries one, otherwise nothing.
- The limit is a study aid, not a lock: the phone can change it, and a
  five-minute pass releases the host.

## Honest limits

- It counts the **active tab in Chrome only** — not other browsers, not apps
  on the phone, not a second Chrome profile.
- Pixel-level in-page navigation is sampled on tab/window changes and a
  30-second alarm, so a count can be off by up to half a minute.
- Cross-device arrival is polling: expect up to ~30 seconds, not two. The
  panel's manual refresh and focus event are the fast path.
- Blocking is `declarativeNetRequest` on whole domains and known short-video
  paths, top-level navigations. Embedded players inside an allowed page are
  not covered.
- Quiet filters are CSS: they hide selectors, they do not remove the data
  behind them. A feed rendered into a shadow root or an iframe is not covered,
  and a selector that no longer matches hides nothing. The registry says the
  day it was last reviewed; options links to a prefilled issue.
- Study-only is a list, not a classifier: an unlisted educational channel is
  gated, and a listed channel's off-topic video is allowed. It runs on YouTube
  in this browser only; it cannot see the YouTube app or another browser. A
  channel link or duration that is not ready fails open. YouTube can rename its
  markup, so the selectors carry a review date.
- The block deadline is local time. Changing the system clock can move it.
- "Remove" on the phone drops the device row; the browser rejoins on its next
  sync. Rotating the pairing code is the real cut and also rotates the key.

The Android app is the surface that can see apps and hold a device-wide block.
This extension is deliberately smaller than that.

## Checks

```powershell
npm run cosmetics        # regenerate extension/cosmetics/*.css from the registry
npm run pack:extension   # dist/extension + dist/lockin-extension-v<version>.zip
npm run check            # parse, imports, exports, manifest, token + filter drift
npm run qa:extension     # real Chromium: panel, popup, options, blocked, DNR
```

`qa:extension` launches headless Chromium with the packed folder loaded and
asserts four things a static checker cannot: the worker starts, every surface
renders at panel/popup/options widths, no text drops under 12 px or control
under 44 px, and an armed site actually redirects to the blocked page. It
needs a Chromium that still honours `--load-extension` — branded Chrome 137+
ignores it — so it looks in the Playwright cache first; set `LOCKIN_CHROME` to
override. Screenshots land in `.qa-ext/`.
