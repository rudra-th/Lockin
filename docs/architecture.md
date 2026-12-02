# Architecture

Lockin is one repository with three surfaces and one shared core. The web app
owns the study session; the extension is a peer in the same space; Android is a
shell around the same web UI, not a second UI.

```text
            app/shared/core/  (pure JS: time, day, space, merge,
               │               enforce, rules, schedule, limits, sync)
      ┌────────┼─────────────────────┐
      │        │                     │
   app/     extension/            android/
   web PWA  Chrome MV3            Capacitor shell
   sessions side panel + popup    exact alarms,
   tasks    blocking + time       usage access,
   schedule DNR from one engine   screen time, limits,
   alarms   space read + inbox    optional kiosk,
                                   Google sign-in (sync)
```

## Surfaces

| Surface | Owns | Does not own |
|---|---|---|
| **Web app** (`app/`) | Tasks, schedules, focus sessions and focus aggregation, daily targets and target-day streaks, Progress, the weekly share card, the daily target reminder, plan alarms (beta), the **Phone** tab's web explanation, You, the canonical day documents | Device-wide blocking, closed-app alarms, the browser's compiled rules |
| **Extension** (`extension/`) | Site list and per-site allowances, per-site manual blocks, short-video URL rules, Quiet CSS filters, active-Chrome-tab seconds, badge countdown, the same session's start/pause/end from the browser, DNR rules compiled from `enforce.js` | Tasks, streaks, focus aggregation, the app's private archive. It never writes `focusMin`. Quiet hides selectors only; it never reads page content. |
| **Android** (`android/`) | Plan alarms (beta), full-screen lock-screen alarms, notification Start/Skip actions, notification permission, usage access, per-app screen time, app blocking and per-app limits in Phone, the optional kiosk, the home-screen widget and Quick Settings tile, optional Google sign-in for cloud sync | A forked UI or a second data model. Blocking, limits, usage and kiosk config are device-local `SharedPreferences`, not part of the synced store. The widget and tile render a snapshot the app pushes, never their own numbers |

The app and the extension still cannot read each other's local storage. They
share one Firestore space instead: `spaces/{spaceId}` carries the live policy,
session, settings, profile and schedule; `spaces/{spaceId}/days/{YYYY-MM-DD}`
carries the day aggregates. Each surface writes only the slices it owns and
`merge.js` resolves conflicts per key. The extension has no Google account, so
it reads the space by its id and writes through a token-guarded inbox; the
signed-in app consumes that mailbox. Polling replaces realtime in the browser
because MV3 forbids remote code — see `extension/README.md` for the exact
intervals and limits.

## Shared core

`app/shared/core/` is dependency-free ES modules with no DOM, storage or network:

- `time.js` — date keys, clock formatting, day math, slot helpers.
- `day.js` — one day's focus, phone, band and browser record; monotonic
  `growDay`, `addWeb` (seconds are authoritative), `pruneDays`.
- `space.js` — the shared space shape, policy defaults, `normalizeDays`,
  migration from the old store.
- `space-sync.js` — Firestore-shaped values, per-slice stamps, diff, payloads
  and `adoptSpace` / `adoptFirst`.
- `merge.js` — per-key merge for policy, session, settings, days, collections.
- `enforce.js` — the one rule engine: manual block, schedule, session, limit,
  shorts; `liveSession` keeps a paused or stopwatch session blocking.
- `rules.js` — turns `shouldBlock()` answers into DNR redirect rules, applies
  the 1,000-rule budget and the five-minute pass.
- `goal.js` — daily targets, versioned goal history, target-day streaks.
- `session.js` — free-exit window, block-session length, pause windows.
- `notify.js` — when the daily reminder fires and what it says.
- `week.js` — the seven-day summary behind the share card.
- `schedule.js` — `HH:MM` parsing, spans, occurrences, next occurrence,
  reminder times, alarm events, day labels, input normalization.
- `limits.js` — daily-allowance math: minutes used, remaining, credited
  seconds, the reset key.
- `shorts.js` — the pure short-video matcher: YouTube Shorts, Instagram Reels,
  Facebook Reels and Snapchat Spotlight paths plus the runtime filter list.
- `cosmetics.js` — the Quiet registry: six families, the selectors each one
  hides, the CSS generator and the guard that refuses to hide a page root.
- `omnibox.js` — the `lock` grammar and the one-line hint, parsed pure so the
  worker only carries out the answer.
- `sync.js` — stable diffing, last-write-wins and append merges, tombstones,
  pull cursors for the private archive.
- `auth-errors.js` — one calm sentence for every Google sign-in failure code,
  including native `DEVELOPER_ERROR` and cancellations that should stay silent.

`app/assets/js/util.js` re-exports the core so views import one module. The
extension pack copies `app/shared/core/` into `dist/extension/core/`; Chrome
cannot resolve imports outside an extension folder. Android gets the same files
through Capacitor's `webDir: "app"`.

## Schedule model

```js
{
  id: 'sch_…',
  name: 'Morning deep work',
  start: '06:30',        // local time, 24-hour
  end: '08:00',          // end < start crosses midnight
  days: [1, 2, 3, 4, 5], // 0 = Sunday
  enabled: true,
  alarm: true,
  remind: 5,             // minutes before; 0 = off
  createdAt: 1790000000000
}
```

`occurrenceOn(schedule, date)` builds concrete local `Date` objects. A block is
one occurrence per selected day, even when it crosses midnight. `eventsBetween`
emits `remind` and `start` events for a window; the web engine and the Android
bridge both read it.

Skipping an occurrence writes `{ scheduleId, day }` to `settings.blockSkips`.
The row stays in the day list, but `nextOccurrence` hides it from the hero and
the alarm payload carries the same identity so **Skip today** means the same
thing on the lock screen.

### Foreground alarms (web, beta)

Plan alarms are a beta feature (`You -> Beta features`), off by default. The
engine lives in `app/assets/js/beta/alarms.js` and is imported on demand by
`beta/index.js`, so a build with the switch off never parses it.

Once on, it ticks every 15 seconds with a four-minute lookback. It dedupes fired
events in `sessionStorage`, plays a generated Web Audio chime, vibrates after the
first user gesture, sends a system notification when permission is granted, and
shows a full-screen alarm or a reminder toast with **Start session** and **Skip
today**.

The daily target reminder is a separate, always-on feature in
`app/assets/js/nudge.js`: one check a day after `settings.nudgeAt`, the last
nudged day in `lockin.nudge.v1`, and only while minutes are still missing.

Honest limit: a web page cannot ring while it is closed. The UI says so. Android
adds `AlarmManager` exact alarms for that case, and only while the beta is on.

### Native alarms (Android)

The Capacitor shell exposes a small `LockinNative` plugin. `app/assets/js/native.js`
computes the next fourteen days of events from `eventsBetween`, sends them to
the plugin, and the plugin schedules exact alarms. A boot receiver re-seeds them
after a reboot. If exact-alarm permission is denied, the plugin falls back to an
inexact alarm and reports that to the UI.

Each alarm payload carries `scheduleId`, `day`, `name`, `start` and `end`. The
notification and the full-screen alarm expose **Start session** and **Skip
today**; both write to a small `AlarmActions` mailbox. The web bridge drains it
on boot and on resume, so a skip tapped while the app was closed still hides
that occurrence.

The handoff is deliberate: while the app is in the foreground the web engine
owns the ring; when it goes to the background the bridge seeds the native
window; on return the window is cancelled. That avoids a double ring and keeps
the web build's honest limit intact.

## Data

One web key: `lockin.store.v1`. Store migrations are additive and run on load.
Export/import is manual JSON from You.

The extension has one key, `lockin.ext.v2`. The first load migrates the 1.28
keys (`lockin.ext`, `lockin.cloud`) and then leaves them alone;
`lockin.device.v2` holds the stable device id across a state reset. Details in
`extension/README.md`.

Sync adds two device-local keys outside the store — `lockin.sync.v1` (shadow
snapshot + pull cursor) and `lockin.sync.on` (the user asked for the cloud) — so
the store never contains sync-of-sync bookkeeping. A paired browser has no
account, so its credential lives only in the extension state.

Android keeps its device-control state in native `SharedPreferences`
(`lockin_blocking`): the block switch and package list, push windows, per-app
daily allowances, two days of foreground-time buckets, and the kiosk flags.
That is deliberately outside the synced store and the device's own data is
never uploaded. Lockin's own package and every installed home screen are
filtered out of every usage total and row before it reaches the store.

## Cloud model

Two trees serve different jobs.

**The private archive** (`users/{uid}/…`) is history, mirrored by the sync
engine and locked to the Google account:

| Path | Merge rule |
|---|---|
| `users/{uid}/profile/main`, `settings/{ui,focus,pair}` | Last-write-wins per slice on `updatedAt`; identical content never churns |
| `users/{uid}/schedules/{id}`, `tasks/{id}` | LWW per doc; a delete writes a `{deleted:true}` tombstone and removes the local copy; a newer local edit survives an older tombstone |
| `users/{uid}/sessions/{id}` | Append-only union by id — history is immutable |
| `users/{uid}/screenTime/{day}` | LWW per day; usage rows move with the day they measured |

The old `users/{uid}/slips` collection is deleted once per account on the first
v1.14 sync. It is not archived and nothing reads it.

**The live space** (`spaces/{spaceId}/…`) is the present, shared by the phone
and the browser. `spaceId` is the uid when signed in, otherwise the pairing
code:

| Path | Contains | Written by |
|---|---|---|
| `spaces/{id}` | `v`, `session`, `policy`, `settings{ui,focus}`, `profile` (no email), `schedule`, `updatedAt` | the app; the browser's inbox arrives through the app |
| `spaces/{id}/days/{YYYY-MM-DD}` | one day's focus, phone, band and browser aggregates | either surface, monotonic per field |
| `spaces/{id}/devices/{id}` | kind, name, app version, last seen | the owner and the app's inbox consumer |
| `spaces/{id}/private/pair` | SHA-256 of the extension key | owner only; never readable by the browser |
| `inbox/{id}/tokens/{sha256(key)}` | the browser's snapshot | the extension, then deleted by the app |

`merge.js` decides conflicts per key, not per document: policy maps merge per
site with their own stamps, the session is owned by its `by` device and the
newest heartbeat, days only grow, and a tombstone only wins when it is newer.
`adoptSpace` stamps local dirty slices before merging, so an unpushed edit is
never silently discarded; `shadow` always means “what the cloud has”.

The extension never writes `spaces/{id}`. It polls `public/{code}` for the
summary, reads the space and its days/devices, and posts a snapshot to the
token-guarded inbox. The signed-in app consumes the mailbox, merges the policy
and session, folds browser days into the canonical day docs, registers the
browser as a device, appends an ended browser session to the store as a focus
row with its exact seconds, and deletes the inbox document. Focus aggregation
therefore stays in one place.

`updatedAt` at the top level of the space and its settings slices is a Firestore
server timestamp. Nested maps and arrays cannot carry a server timestamp inside
an array, so policy entries and schedule rows use client milliseconds floored
at `max(shadow)+1`. A tie goes to the cloud copy.

The private archive still syncs by polling (boot, tab focus, `online`, a
debounced `lockin:changed`, and the manual **Sync now**), because it is a
mirror. The live space uses `onSnapshot` in the app for immediate arrival.
Auth lives in `app/assets/js/account.js`: `signInWithPopup` on the web (redirect
fallback), the `@capacitor-firebase/authentication` native sheet on Android
feeding `signInWithCredential`, and a lazy Firebase SDK loaded from the pinned
CDN in `app/assets/js/firebase.js`. Signed out, no Firebase code loads at all.
Failures are translated by `core/auth-errors.js`; cancellations stay silent, and
native sign-in retries the legacy Google flow once when Credential Manager
cannot complete. Sync failure is always quiet and never blocks the app.

Firestore rules (`firestore.rules`) make the private tree owner-only, the
public summary read-any, and the space read-by-id (a code can see numbers, not
change them). Only a browser whose key hash matches `private/pair.extTokenHash`
can create or update an inbox document. Deploy with
`firebase deploy --only firestore:rules`; `.firebaserc` pins the project.

## Build and check

- Web: no build step. `python serve.py` serves `app/`.
- Extension: `node tools/pack-extension.mjs` stages `dist/extension`.
- Android: `npm run android:sync`, then Gradle.
- `npm run check`: JS parse, JSON, CSS braces, SW precache, version agreement,
  stale Plan references and extension manifest.
- `app/tests.html`: pure-logic asserts in a real browser.

## Design rules

1. One accent, one job: lime means a primary action or live data.
2. Serif for moments, mono for every figure, sans for the working text.
3. Flat surfaces and honest borders; no decorative gradients that carry no
   information.
4. No claim the platform cannot keep. The limits are part of the product.
5. The web app has no build step or framework; the only third-party code is
   the Firebase SDK, lazy-loaded from a pinned CDN when the user signs in.
   Native capability goes through a bridge, never a forked screen.
