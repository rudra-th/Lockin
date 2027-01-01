# Architecture

Lockin is one repository with four surfaces and one shared core. The web app
owns the study session; the extension is a peer in the same space; Android is a
shell around the same web UI, not a second UI; the desktop app is a Tauri 2
shell over the shared core with a Rust guard for OS-level blocking.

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

## Desktop app

`desktop/` is a Tauri 2 application for Windows: a Rust core in
`desktop/src-tauri/src/` and a no-bundler ES-module UI in `desktop/ui/`. The
UI is not a copy of the mobile shell: it has its own frameless window, left
rail, command palette (`Ctrl+K`), native splash window, animated focus stage
and a single local store (`localStorage` key `lockin.desktop.v1`).

- **Shared core on the desktop.** `tools/desktop-sync.mjs` copies the top-level
  modules of `app/shared/core/` into `desktop/ui/js/core/` (gitignored) before
  dev, build and checks. Schedule, limits, rules, ICS, and AI prompt/parse
  logic are the same code as web and Android.
- **Rust guard (`guard.rs`).** The UI computes policy from the shared core and
  pushes it with `set_guard_policy`. Rust owns a local PAC server and HTTP
  proxy on `127.0.0.1:17321` (preferred port; falls forward if busy) and points
  HKCU `AutoConfigURL` at the PAC while a rule is live, saving the previous
  value to `%LOCALAPPDATA%\\Lockin\\desktop-guard.json` and restoring it when
  blocking stops. Blocked HTTPS `CONNECT`s get `403`, blocked HTTP requests are
  redirected to the animated block page served by the proxy, and other traffic
  goes `DIRECT` through the PAC fallback. Rust meters per-site daily usage on a
  1-second ticker inside a 25-second activity window, resets at local midnight,
  kills listed processes on a 2-second `sysinfo` ticker when app blocking is on,
  and owns autostart through the HKCU Run key. If the app exits unexpectedly
  the registry restore is attempted from the saved file on next launch.
- **Windows and desktop integration (`main.rs`).** A 520x320 opaque
  splash window (`splash.html`, dark background color on the webview so no
  white corner bleed) paints first and calls `finish_splash`; the main 1440x920
  window stays hidden until then, with a 3.5-second Rust fallback. The tray has
  Open, Start 25-minute focus and Quit; closing hides to tray. Single instance
  focuses the running window. Global shortcuts are `Ctrl+Shift+L` (show) and
  `Ctrl+Shift+F` (show + emit `shortcut: focus`). Plugins: notification,
  single-instance, global-shortcut.
- **BYOK AI planning.** `desktop/ui/js/ai.js` stores provider settings in
  `localStorage` (`lockin.ai.v1`), reuses `core/plan-ai.js` for prompts,
  requests and reply parsing, and routes HTTPS requests through the Rust
  `ai_http` command in the packaged app (plain `fetch` in browser preview) so
  providers without CORS headers work. Only `https:` and localhost HTTP
  endpoints are allowed. Generated blocks are fitted around existing blocks
  with `fitBlocksToGaps` before preview and apply.
- **Drag planning and tactile layer.** The desktop Plan view module handles
  pointer drag-create, move across days and edge resize on the 15-minute grid,
  persisting through `saveBlock`. A palette toolbar (`.plan-palette`) lists
  starter brushes, brushes from the weekly plan and custom activities from
  `state.activities` (`paletteBrushes` in shared `core/palette.js`); dragging on
  empty grid space paints the active brush across every touched weekday,
  switching to Erase trims, clears or splits existing blocks per day (including
  cross-midnight blocks), and plain clicks open the new/edit block modal with
  the brush preset, name chips, duration and overlap warning. Custom activities
  live in the store as `{id, name, kind}` (`act_` ids) with add/remove/undo and
  sync only through the desktop slice (`DESKTOP_FIELDS` in `sync.js`); the
  phone's activities stay device-local. `desktop/ui/js/ui.js` adds a quiet Web Audio
  `tactile(kind)` tick layer with a delegated `pointerdown` listener in
  `main.js`, switchable via `settings.tactile`; the same layer exists on
  Android as `app/assets/js/tactile.js` and `settings.tactile`.
- **Motion budget and re-render.** Both apps rebuild a view's DOM on state
  changes, so entrance animations are gated to real route changes: desktop
  `renderAll()` puts `view-enter` on `#view` only when `route` changed (and
  clears it after ~1.1s), while the shared PWA's `Router.render()` sets a
  transient `data-nav-enter` on `<body>` for ~420ms and CSS selects
  `body[data-nav-enter='push']` instead of the persistent `data-nav`. Idle
  decorative animations are static (desktop ambient aurora and stage orbs have
  no blur/continuous drift, status dots and guard icons do not pulse), so the
  page does not redraw or hold the GPU busy while nothing is happening.
- **First-run walkthrough (`walkthrough.js`).** Five scenes (welcome/name and
  exam, daily target, starter week, system guard and starter blocklist, ready
  with an optional Google sign-in), a progress bar, skip button and `Esc`,
  replayable from Settings. Finishing writes the chosen profile, goal,
  schedule, sites and guard state through the store and sets
  `flags.onboarded`; a machine with existing data is marked onboarded silently.
  `main.js` suspends shortcuts, idle rerender and the guard tick while
  `body.walkthrough-open` is set. `?demo=1` skips it.
- **Google account (`auth.rs`, `cloud.js`).** `google_sign_in` binds a
  loopback listener on `localhost:0`, opens the system browser on a local page
  that runs the Firebase Google redirect flow, receives the credential at
  `/done` and returns `{idToken, refreshToken, expiresAt, user}`. The session
  lives in `localStorage` (`lockin.desktop.auth.v1`); `auth_refresh` swaps the
  refresh token at `securetoken.googleapis.com`. The desktop never loads the
  Firebase SDK; Firestore REST calls go through Rust `cloud_http` (methods
  GET/POST/PATCH/DELETE, bearer token injected in Rust). `cloud.js` exposes
  `signIn`, `signOut`, `currentUser`, `accountState`, `ensureToken`, and a
  typed-value codec with `getDoc`/`listDocs`/`setDoc`/`deleteDoc`/`commit`.
- **Conservative sync (`sync.js`).** Signed out, nothing touches the network.
  Signed in, a sync pass lists the user's private archive and merges
  document-by-document: profile, schedules, sessions (converted at the
  boundary between the desktop session shape and the phone's
  `{id,day,start,end,kind,secs,completed}` shape, with `deleted` tombstones
  for schedule removals) and a `desktop/main` slice; writes go in one commit.
  It also heartbeats `spaces/{uid}/devices/{deviceId}` and merges a desktop
  focus contribution into `spaces/{uid}/days/{date}` (`focusMin += desktop
  contribution`, `sessions += 1`), preserving the phone's `phoneMin`,
  `phoneApps`, `webMin`, `webSites` and every other field. Space policy,
  session, schedule and profile documents are never written. Sync runs on a
  debounce after store changes and on a slow poll, and pushes
  `lockin:desktop-sync` / `lockin:desktop-account` events that the Settings
  account card listens for.
- **Logo and icons.** `LOGO_MARK` in `icons.js` (dark gradient tile with a
  lime gradient ring, top bead and centre dot) is shared by the titlebar,
  walkthrough and About; `splash.html` draws the same ring/bead. All Windows
  icons (PNG set, Square*Logo, StoreLogo, multi-size `icon.ico`) are generated
  from one SVG by `tools/gen-desktop-icons.ps1`.

### Native desktop shell (`native/`)

Alongside the Tauri app, `native/` is a Cargo workspace for a no-WebView
Windows desktop app and the platform-independent core it shares with future
native clients (Android Compose over JNI later). The native shell now matches
the Tauri desktop feature set, including the launch splash and NSIS installer;
the Tauri build remains the desktop app shipped in the v4.0.0 release until the
next desktop release switches over, while the Android Compose client is still
to be ported.

- **`lockin-core`.** Pure Rust with no UI or OS dependencies: the data model
  and validation rules, day/session formatting, schedule and day math,
  activity palette and colours, focus-session state (timer, Pomodoro,
  stopwatch), stats, the guard rule engine (manual locks, schedules, focus
  sessions, allowances, blackout/app policy) and the camelCase JSON state
  shape of `lockin.store.v1` so exports and backups stay interchangeable. Unit
  tests live beside the modules
  (`cargo test --manifest-path native/Cargo.toml -p lockin-core`).
- **`lockin-desktop`.** eframe/egui 0.38 (glow backend) with a frameless
  custom-painted window, dark/lime theme and the same six views: Today (ring,
  guard, next up, momentum, plan, tasks), Focus (hold-to-start ring, task
  picker, Pomodoro, end-early), Plan (week grid with brush paint/erase,
  move/resize drag, block editor, activity dialog with undo), Blocking,
  Progress and Settings (targets, profile, appearance, data, reset), plus
  onboarding and toast. State persists to `%APPDATA%\Lockin\state.json` with
  atomic replace; unreadable files are copied aside before a fresh state
  starts. `--demo` seeds filled data and skips writes; `LOCKIN_SHOT=<png>`
  with `LOCKIN_VIEW`/`LOCKIN_DIALOG` captures headless QA screenshots and
  exits. The native guard (`guard.rs`) runs the local PAC + HTTP proxy on
  `127.0.0.1`, sets the per-user `AutoConfigURL` (restored on exit), meters
  listed sites, enforces blackout and stops watched apps from the shared
  policy; QA/dry runs keep the proxy in-memory. Settings includes Start with
  Windows.
- **BYOK AI (`ai.rs`, `ai_ui.rs`, `lockin-core::plan_ai`).** The pure port in
  `plan_ai.rs` builds prompts, parses provider replies (OpenAI-compatible chat
  completions and Gemini generateContent) and fits proposed blocks to an
  activity list. The desktop config UI validates the provider/key/model, lists
  models and saves the key to `%APPDATA%\Lockin\ai.json` (never synced).
  Generate and model-fetch requests run on worker threads and return over
  channels; the Plan dialog previews drafted blocks, refits them around
  existing blocks on the chosen day and adds them to selected weekdays.
- **Account and sync (`auth.rs`, `cloud.rs`, `sync.rs`, `account.rs`).**
  Sign-in opens the system browser for the same Firebase Google loopback flow
  as the Tauri app and stores the session in `%APPDATA%\Lockin\auth.json`;
  tokens refresh through `securetoken.googleapis.com` and Firestore REST is
  restricted to `firestore.googleapis.com`. `sync.rs` mirrors the Tauri
  two-layer engine: private archive `users/{uid}` with shadow/last-writer-wins
  merge and schedule tombstones, append-only sessions capped at 800, and the
  live space `spaces/{uid}` device heartbeat plus add-only focus-day merge
  (never rewriting plan/policy/session docs). `account.rs` owns the worker
  threads, 60s poll, 2.5s debounced push after local edits, queued re-sync,
  and stale-result protection: if local edits landed while a sync was in
  flight the returned state is not applied and another sync is queued.
  Sign-out clears local account state only and signs out automatically on
  "session expired"/"sign in again" errors; signed out, no request is made.
- **Desktop shell integration (`shell.rs`).** A tray icon (Open Lockin,
  Start 25-minute focus, Quit Lockin; left click opens), close-to-tray, a
  single-instance guard (second launch forwards a show request to the running
  window over a loopback socket), global shortcuts (`Ctrl+Shift+L` show,
  `Ctrl+Shift+F` show and start a quick focus session with the last setup)
  and native notifications for breaks, session completion and plan block
  starts/heads-up reminders (gated by the Desktop notifications setting).
  Tray and shortcut callbacks arrive on background threads and wake egui over
  a channel; headless QA runs skip the tray, hotkeys and instance guard. The
  guard and session timer keep running while the window is hidden.
- **Launch splash (`splash.rs`).** The native rendering of `splash.html`:
  a frameless 520x320 centered always-on-top window with the dark top gradient,
  radial lime glow, ring mark, tracked LOCKIN wordmark, tagline, 148x3
  gradient loading bar and `v4.0.0 · windows` label. It uses the same
  cubic-bezier easing curves (fade-in 0.24s, bar 1.12s), loads Segoe UI and
  Consolas from `%WINDIR%\Fonts` with egui fallbacks, finishes automatically at
  1.25s or on any key/click after 180ms, and then resizes the viewport
  (`enter_main`) to the 1280x820 resizable shell centered on the monitor.
  `LOCKIN_SPLASH` forces it for captures, `LOCKIN_NO_SPLASH` skips it,
  `LOCKIN_REDUCED_MOTION=1` disables the animation.
- **Installer and exe resources (`native/installer.nsi`, `build.rs`,
  `lockin.rc`).** `npm run native:build` passes the release exe, version, icon
  and estimated size to `makensis` and writes `dist/Lockin-Setup-<version>.exe`:
  a per-user install to `%LOCALAPPDATA%\Lockin` with an optional desktop
  shortcut, Start Menu entry, Apps & Features entry under
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Lockin`, and an
  uninstaller that closes a running Lockin, removes installed files and
  shortcuts and registry keys, and leaves `%APPDATA%\Lockin` user data intact.
  The installer also closes a running Lockin before overwriting files.
  `lockin.rc` embeds the Lockin icon and `4.0.0.0` version metadata into
  `lockin-desktop.exe` via `embed-resource` in `build.rs`.
- **Scope not yet ported.** The Android Compose client over JNI (and the
  desktop release-pipeline switch from Tauri to native) is next.

## Build and check

- Web: no build step. `python serve.py` serves `app/`.
- Extension: `node tools/pack-extension.mjs` stages `dist/extension`.
- Android: `npm run android:sync`, then Gradle.
- Desktop: `npm run desktop:dev` (sync core + Tauri dev) and
  `npm run desktop:build` (`tools/desktop-build.mjs`: sync core, release cargo
  build, copy exe to `dist/Lockin-Desktop-<version>.exe`, then run the pinned
  Tauri CLI NSIS bundler and copy the per-user setup to
  `dist/Lockin-Setup-<version>.exe`; `tauri.conf.json` targets `nsis` with
  `installMode: currentUser`).
- Native desktop: `npm run native:build` (`tools/native-build.mjs`: release
  Cargo build of `lockin-desktop`, copied to
  `dist/Lockin-Native-<version>.exe`, then NSIS `makensis` builds the per-user
  installer to `dist/Lockin-Setup-<version>.exe`).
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
