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
fonts and the generated `ui/tokens.css`.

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
  days: { '2026-11-22': { focusMin, webMin, webSites, phoneMin, … } },
  usage: { '2026-11-22': { 'youtube.com': 3120 } },   // seconds measured here
  active: { [windowId]: { host, since } },
  passes: { 'youtube.com': 1730000000000 },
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
  level.
- **Holds to end.** Ending a session is a 1.4-second hold, byte-identical to
  the app. Keyboard users get a double-Enter confirmation. Strict sessions
  can only be ended on the phone.
- **Passes for five minutes.** The blocked page offers `let me through · 5
  min`; the pass expires itself and is logged in the panel's site row. A
  strict session has no pass.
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
- The block deadline is local time. Changing the system clock can move it.
- "Remove" on the phone drops the device row; the browser rejoins on its next
  sync. Rotating the pairing code is the real cut and also rotates the key.

The Android app is the surface that can see apps and hold a device-wide block.
This extension is deliberately smaller than that.

## Checks

```powershell
npm run pack:extension   # dist/extension + dist/lockin-extension-v<version>.zip
npm run check            # parse, imports, exports, manifest, token drift
npm run qa:extension     # real Chromium: panel, popup, options, blocked, DNR
```

`qa:extension` launches headless Chromium with the packed folder loaded and
asserts four things a static checker cannot: the worker starts, every surface
renders at panel/popup/options widths, no text drops under 12 px or control
under 44 px, and an armed site actually redirects to the blocked page. It
needs a Chromium that still honours `--load-extension` — branded Chrome 137+
ignores it — so it looks in the Playwright cache first; set `LOCKIN_CHROME` to
override. Screenshots land in `.qa-ext/`.
