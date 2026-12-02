# Lockin — a study clock that locks in

[![check](https://github.com/rudra-th/Lockin/actions/workflows/check.yml/badge.svg)](https://github.com/rudra-th/Lockin/actions/workflows/check.yml)
[![release](https://img.shields.io/github/v/release/rudra-th/Lockin?display_name=tag)](https://github.com/rudra-th/Lockin/releases)
[![web](https://img.shields.io/badge/web-lockin.surge.sh-9dff4a)](https://lockin.surge.sh)

**[lockin.surge.sh](https://lockin.surge.sh)** · **[Open the live trial](https://lockin.surge.sh/app/?trial=1)**

A study-first focus app for people who are tired of being cheered at. Plan recurring blocks, start a wake-locked **focus session**, and watch a daily target fill with minutes that actually happened. Then share the card — a real one, drawn on your phone.

No feed, no streak shop, no motivational noise. Just the next block, the hold, and the arithmetic.

The marketing home lives at [`site/`](site/) and the product lives at
[`app/`](app/); downloads are served from the same domain at
[lockin.surge.sh/downloads/](https://lockin.surge.sh/downloads/). The browser
trial runs the real app at [`/app/?trial=1`](https://lockin.surge.sh/app/?trial=1)
on a local **Test Account** with a seeded demo week.

Vanilla JavaScript. No build step, no framework. Everything lives in your browser's localStorage — and an optional Google account can mirror a copy to your own private cloud.

## The premise

The other focus apps block apps or grow trees. Lockin is doing a different job: **it assumes you want to study, and makes everything else the harder choice.**

| | Lockin's deal |
|---|---|
| Plan | Recurring blocks and today's tasks. Plan alarms and their reminder are a beta extra in You |
| Focus | A full-screen room with the screen awake, a hold-to-begin ring, and a hold-to-end control. One session row holds the mode, the hold and the tasks. Stopping is always allowed; the minutes before it stay yours |
| Measures | A **daily target** that days are measured against. Change it today and yesterday keeps the bar it was measured against — no retroactive rewriting |
| Remembers | A day counts when its focused minutes reach that day's target. The streak is made of target days, and the weekly card shares the last seven of them |

One honest limit, stated plainly in-app: **a web app cannot block other apps on your phone** — nothing on the web can. The Android build can, with an optional accessibility service that sees only which app came to the front: pick the apps, cap their daily minutes, and they are covered during plan blocks and focus sessions. Turn on the optional device-owner **kiosk** and a session can hold the phone to Lockin and an allowlist — with a deadline that always releases it. It is off until you enable it, fails open when it is off, and never reads screen content. On the web, the session is the boundary: a full-bleed screen, wake lock, a daily-target meter you cannot hide from, and a clock that tells the truth.

## What's inside

- **Plan** — recurring local-time blocks with a 24-hour day ring, a one-line “next block” countdown, and the day's tasks. One **Add** button and one empty state; Today and Blocks are two views of the same list, and the choice sticks while you move around the app. Each block has a name, start and end (overnight allowed), days of the week and an on/off switch. Plan alarms are a beta feature (You → Beta features, off by default): once on, a block also gets an alarm at the start and an adjustable reminder (5 minutes by default, 0–30). The alarm rings in-app, chimes, vibrates and sends a system notification while Lockin is open; the Android build adds exact alarms for when it is closed, **Start session** and **Skip today** actions, and a lock-screen alarm when Android allows it.
- **Focus** — the clock is the page: one length readout with −/+ steppers that remembers your last length, preset lengths (10–90 min), and one **Start**. Everything else is a single **Session** row that states the current answer — *Timer · Gentle*, *Pomodoro · Room · 2 tasks* — and opens a sheet for the mode (Timer/Pomodoro/Stopwatch), the hold (Gentle/Room) and the day's tasks. Pomodoro is shaped as focus · break · cycles, so 25-5 and 50-10 are one tap and the whole chain is promised before it starts. A 900 ms hold-the-ring intention screen draws a real SVG ring and marks the press and the close with a haptic (it also latches Screen Wake Lock + notification permission in one gesture); the running room draws a circular progress ring around the clock (a breathing ring for the open-ended stopwatch), keeps the app identity and a live **daily-target meter** (banked today + this session) on screen, and turns attached tasks into a checklist you can tick mid-session; a start, a banked round, a finished break and an ending each get a short voice from the same chime engine as alarms, muted by the alarm-sound switch; during an Android kiosk session, a dock offers the allowed apps and says **Screen pinned** when the phone has no device owner; ending is a 1.4-second hold with no punishment and no confirm sheet — inside the first 20 seconds the session is discarded, after that every minute stays yours as ended-early. A finished session gets a small confetti burst and a direct route to Progress.
- **A focus card worth sharing** — a 1:1 card rendered at 2× on the device: the day's minutes, the target ring, the last seven days, your name, and an optional credit. The Android app hands the PNG straight to the system share sheet through a native bridge; the web uses the Web Share API with files, then falls back to a download and a copied caption. The week card is 4:5. Nothing is uploaded.
- **Session survives everything** — a running session is snapshotted to storage on every change; close the tab, crash, reload — reopen and the clock is still true (wall-clock math, not setInterval accumulation).
- **You, in one list** — a profile card, then seven rows: **Appearance** (dark or dim — there is no white theme), **Focus** (daily target, add focus time by hand, Pomodoro, the daily reminder, screen wake), **Android** (notifications, every permission and the home-screen widgets, each with live status), **Beta features** (plan alarms, off by default), **Account** (Google sign-in and cloud sync), **Data** (export, import, erase) and **About**. One line per row, and each screen is one tap away with a deep link (`#/settings?section=focus`).
- **Progress, on its own page** — today's target ring and streak, all-time totals, a 7-day bar chart with each day's target line, task completion, a weekday-aligned 13-week target-day heatmap, recent sessions and a shareable weekly card. It is one tap from the note line on Home and from the end of a session, and old `#/stats` links land there too.
- **The room has no punishments** — every session opens the intention screen and starts on a hold. Ending is a hold too, and it always works; early minutes are kept, never logged against you. The daily target is the only judge, and it is versioned so a new target never rewrites an old day.
- **Daily reminder** — one quiet notification a day (20:00 by default, adjustable) that says how much is left of today's target. It only fires while there is a gap worth closing, and it never counts a miss or repeats itself in-app. Reminders before plan blocks carry the same target line.
- **First-run film** — five full-bleed scenes on the web, six on Android: your name, the target exam (JEE, NEET, Boards, MHT-CET and more, or type your own) and its rough month in one scene, a daily study bar, the apps that steal the evening (Android only, with the YouTube study-library switch beside them), and a recap that picks the hold and the length of the first session. The last scene asks for the permissions those choices use — notifications and app blocking — each with live status, a link to its system setting, and *Skip for now*. Plan alarms, usage access and full-screen alarms wait behind You → Beta features and You → Android until a feature needs them. The tour ends by starting a real session. No account scene, no demo, no seeded plan. Rerunnable from You.
- **Home, in one glance** — days left until your exam (warm inside 30 days, a prompt once it passes), today's focused minutes with the page's one **Start**, and the next block with a live "in 3h 12m". The week and its share card are one tap away behind **Progress ›**. Nothing else.
- **Phone** — the phone side in one place: today's screen time, a master blocking switch with a searchable app picker, one-tap presets for the usual time sinks, per-app daily allowances with live usage bars, the kiosk with its allowlist and honestly-labelled pinning fallback, and the screen-time widget. Each section is its own page with a back row.
- **Four home-screen widgets and a Quick Settings tile** — Android extras, all read-only. **Today** shows today's minutes against the daily target, **Exam** counts down to the date in the app, **Next block** names the next planned block and its start time, and **This week** shows seven days plus how many hit target. The tile opens Focus setup. None can start a session on its own, and none asks for a permission.
- **Browser extension** - a side panel that starts and ends the same session as the phone, blocks a list of sites for 25/45/60 minutes or one site for 25, caps any site at a daily allowance (10 min-2 h), cuts YouTube Shorts, Instagram Reels, Facebook Reels and Snapchat Spotlight on a toggle that is on by default, and can make a feed boring instead of blocked: **Quiet** hides the home feed, Shorts shelf and recommendations rail on six sites while leaving search, a profile and one video alone. The blocked page says which rule caught it and when it lifts; the panel shows today's split and each allowance. Chrome only, no account, no timer of its own.
- **NFC tags that start a session** — write `lockin.surge.sh/actions/stopwatch` (or `/actions/focus`, `/actions/pomodoro`, `/actions/open`) with any NFC app and a scan lands in the Android app with the session already running. The tag holds the https link so a phone without Lockin still gets a page with the length picker, a hand-off button and a download; the page then calls `lockin://`. A tag can also carry the choice — `/actions/focus?min=25`, `/actions/open?to=schedule` — and the full list is at `/actions/`. No `NFC` permission, no reader screen, and a link can start a session or open a screen but never end or delete anything. A live session is never replaced, and a room still asks for the hold.
- **Android app blocking** — pick apps in Phone; a user-enabled accessibility service covers them during plan blocks and running/paused focus sessions with a full-screen overlay, the block name, a live countdown and one way out: **Leave this app**. Per-app limits use the same foreground signal to count minutes, never page content. The service receives one event type and no screen content, the list stays on the device, and everything fails open when the service is off. A break is free time; Lockin, your launcher, Settings and the dialer are never blocked.
- **Offline-first PWA** — installable, service-worker precache of the entire shell, works with airplane mode on.
- **Optional cloud sync** — sign in with Google on the web (popup) or Android (native sheet) and your tasks, schedules, sessions, target history and screen time mirror to your own Firestore tree. Local-first by design: signed out, no Firebase code loads; offline, the store keeps working and sync retries; signing out never touches local data. Last-write-wins for edits, union-by-id for history, tombstones for deletes — and **Delete cloud data** is real.

## Three surfaces, one repo

| Surface | What it is | Where |
|---|---|---|
| **Web app** | The whole study clock: tasks, Focus sessions, daily targets, Progress, the focus and week cards, and Phone's web explanation. Installable, offline. | `app/` → **[lockin.surge.sh](https://lockin.surge.sh)** |
| **Browser extension** | Blocking, per-site manual blocks, Quiet filters, per-site daily limits and screen time, and the same session from the side panel. No tasks, no streaks. | `extension/` → `npm run pack:extension` |
| **Android app** | The same UI in a Capacitor shell: plan alarms (beta), full-screen lock-screen alarms, Start/Skip actions, notification permission, usage access, screen time, app blocking, per-app limits and the kiosk in Phone, a home-screen widget, a Quick Settings tile, `lockin://` action links for NFC tags, and optional Google sign-in for sync. | `android/` → `npm run android:build` |

The web app owns focus aggregation and the canonical day. The extension is a
peer in the same space: it holds the policy, counts the active Chrome tab, and
can start and end the same session. Quiet hides selectors with CSS only, so the
browser never reads a page. Its own README has the intervals and the limits.

## Screens

| Home | Plan |
|---|---|
| <img src="docs/screenshots/home.png" width="260" alt="Home: days left, today's focus with one Start, and the next block"> | <img src="docs/screenshots/schedule.png" width="260" alt="Plan: the next block, today's blocks, and today and tomorrow tasks"> |
| **Focus** | **Phone** |
| <img src="docs/screenshots/focus.png" width="260" alt="Focus: the running room with its clock ring, daily-target meter and hold-to-end control"> | <img src="docs/screenshots/control.png" width="260" alt="Phone in the browser trial: the seven-day screen-time chart, and what Android adds"> |
| **You** | **Progress** |
| <img src="docs/screenshots/settings.png" width="260" alt="You: the profile card and six rows — Appearance, Focus, Android, Account, Data, About"> | <img src="docs/screenshots/progress.png" width="260" alt="Progress: target ring, all-time focus, 7-day bars and target-day heatmap"> |

## Docs

| Read this | For |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | Surfaces, shared core, schedule model, alarm semantics, sync design |
| [`docs/privacy.md`](docs/privacy.md) | What is stored, where, and what sync will mean |
| [`docs/permissions.md`](docs/permissions.md) | Every capability each surface asks for |
| [`docs/android.md`](docs/android.md) | Capacitor build, plan alarms (beta), usage access, per-app limits, widget, tile, optional kiosk, `lockin://` tags |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, checks, release process, code rules |
| [`CHANGELOG.md`](CHANGELOG.md) | What shipped, version by version |
| [`SECURITY.md`](SECURITY.md) | Private vulnerability reporting and secret rules |

## Run it

```bash
npm install            # tooling + Capacitor
python serve.py        # → http://localhost:4173, serving app/
npm run check          # JS/JSON/CSS/precache/version sanity
```

Any static file server works; the service worker needs a secure context, and `localhost` counts. To serve the repo root instead (docs, extension source), pass it explicitly: `python serve.py 4173 .`.

For the real test, open it on your phone (same LAN, via `python serve.py <port>` + your machine's IP) and **Install** from the browser menu.

### Extension

```bash
node tools/pack-extension.mjs
```

Open `chrome://extensions`, enable **Developer mode**, **Load unpacked**, pick `dist/extension`. The pack step copies the shared core, the UI fonts, the generated tokens and the generated Quiet filters into the package; Chrome does not resolve imports outside an extension folder. `npm run qa:extension` loads the packed folder in a real Chromium and checks the panel, popup, options, blocked page and a live DNR redirect.

Don't want to build it? Download the packed zip from
**[lockin.surge.sh/downloads/lockin-extension.zip](https://lockin.surge.sh/downloads/lockin-extension.zip)**
and unzip it first.

## Android

```bash
npm run android:build      # sync app/ + gradlew assembleDebug
npm run android:icons      # regenerate launcher art (Windows, System.Drawing)
```

Requires Android Studio (JDK 21) and SDK platform 36. See
[`docs/android.md`](docs/android.md) for the native bridge, permissions and
release signing. The debug APK is not committed; build it locally or download
the signed release from
**[lockin.surge.sh/downloads/lockin.apk](https://lockin.surge.sh/downloads/lockin.apk)**
(the latest build is also on the GitHub release page).

App blocking is opt-in: **Phone** opens the system accessibility screen, then
the master switch, the app picker and the distraction presets do the rest. The
service reads foreground package names only, keeps the list and usage counters
in device-local storage, and never reads screen content. Per-app limits count
foreground minutes while it is on. The kiosk can go further with a one-time
device-owner command; without it, Lockin uses screen pinning and says
**Limited kiosk**. It is a focus aid, not a lock — Android lets you turn it off,
and Lockin says so plainly.

## Self-check

`tests.html` runs the pure-logic asserts (task storage, session minutes, daily-target maths, goal history, the 20-second free stop, block-session length, nudge rules, the weekly summary, schedule occurrences, skip-aware alarms and alarm events) against your actual browser. `npm run check` covers the repository-level checks that do not need a browser; `npm run qa:extension` loads the packed extension in a real Chromium and checks the panel, popup, options and blocked page plus a live DNR redirect.

`npm run design:check` drives a headless browser over the app at 390/320 and the landing page: the 12px type floor, 44px targets, no horizontal overflow, the walkthrough, the beta section, and the landing chart/hero/story. It starts the first browser it can (Chrome, Edge or Chromium; set `CHROME_PATH` or `EDGE_PATH` to choose one) and reports the last lines a browser printed when none starts, so a hosted runner failure is diagnosable. `--require-browser` turns a missing browser into a failure instead of a skip, and `DESIGN_CPU_THROTTLE=6` reproduces a slow CI runner locally.

## Structure

```
package.json            scripts: check, test, pack:extension, pack:site, qa:extension, android:sync/build
capacitor.config.json   appId com.lockin.app · webDir app/
firestore.rules         the deployable cloud lock
firebase.json           points the CLI at firestore.rules
.firebaserc             default project for a rules deploy
app/                    the web app — the Capacitor webDir
  index.html            shell + tab bar
  manifest.webmanifest  PWA identity
  sw.js                 offline-first service worker
  favicon.svg           brand glyph source
  assets/
    css/app.css         whole design system (tokens → components)
    js/
      store.js          versioned localStorage store + session math
      exams.js          exam catalogue + rough-date math
      util.js           DOM helpers, re-exporting the pure core
      router.js         hash router
      ui.js             shared sheet, hint and daily-goal meter widgets
      install.js        beforeinstallprompt plumbing
      tasks.js          shared task row / add-form / list controls
      controls.js       shared settings row, toggle and stepper
      nudge.js          daily target reminder, separate from plan alarms
      beta/alarms.js    plan alarm engine, chime, overlay, reminder toast
      beta/index.js     the beta switch that loads the alarm engine on demand
      firebase.js       lazy Firebase SDK loader (pinned CDN, memoized)
      account.js        Google sign-in, session restore, sign-out
      sync.js           cloud sync engine: pull, merge, push, cursors
      space.js          realtime shared space: subscription, publish, devices
      pairing.js        pairing code + extension write key (SHA-256)
      share.js          canvas focus card + week card, native/web sharing
      app.js            bootstrap: theme, routes, live-session resume
      icons.js          inline SVG set
      views/            home · schedule (Plan) · focus · control (Phone) · stats (Progress) · settings (You) · walkthrough
  shared/core/          pure, no DOM, no storage — shared by every surface
    time.js             date keys, clock formatting, day math
    goal.js             daily targets, goal history, target-day streaks
    session.js          free-exit window, block-session length
    notify.js           daily nudge and reminder copy
    week.js             seven-day summary for the share card
    schedule.js         recurring block math, occurrences, alarm events
    limits.js           daily-allowance math
    shorts.js           short-video URL matcher for the extension
    auth-errors.js      Google sign-in error copy and cancel detection
    sync.js             diff, LWW/append merges, tombstones, cursors
    day.js              one day's focus, phone, band and browser record
    space.js            the shared space shape + migration from old stores
    space-sync.js       diff, stamp, payload and adopt for the wire
    merge.js            per-slice merge: policy, session, settings, days
    enforce.js          the one rule engine every surface asks
  tests.html            pure-logic asserts
extension/              Chrome: the browser half of the same space
  manifest.json         MV3: storage · alarms · tabs · idle · menus · side panel · DNR
  background.js         the single writer: measure, merge, publish, compile rules
  rest.js               Firestore over REST (MV3 cannot load the remote SDK)
  sidepanel/            the full surface
  popup/                compact fallback for Chrome 110–113
  blocked/              where a blocked site lands
  options/              policy, schedule, pairing, diagnostics
  ui/                   bands, ring, hold, day line, tokens from design.css
  README.md             build, load, honest limits
android/                Capacitor 8 shell + LockinNative bridge
  app/src/main/         manifest, MainActivity, alarms, usage access, widget, QS tile
  variables.gradle      SDK 36, minSdk 24, AndroidX versions
tools/
  check.mjs             repo check: parse, JSON, CSS, precache, versions
  precache.mjs          regenerates the service worker's PRECACHE from the tree
  release-doctor.mjs    checks the keystore, google-services.json, the five secrets
  design-check.mjs      headless browser: 12px type, 44px targets, no overflow
  pack-extension.mjs    stages dist/extension (copies app/shared/core + fonts)
  pack-site.mjs         stages dist/site for Surge
  gen-icons.ps1         regenerates the PWA icon set (GDI+, no deps)
  gen-extension-icons.ps1
.github/                check and release workflows, issue forms, PR template
docs/                   architecture, privacy, permissions, Android, releases
serve.py                dev server (defaults to app/, no-store headers)
```

## Data

One localStorage key: `lockin.store.v1`. Export/import a JSON backup from You; "Erase all data" is real and re-runs the opening film. Sessions store minutes, tasks and the ended-early flag — no subject list to maintain.

Signing in adds a second, shared record: `spaces/{uid}` holds the live session, policy, settings slices, profile and schedule, and one document per day under `spaces/{uid}/days`. Each surface writes only its own slice; `merge.js` resolves conflicts per key, with server timestamps and a device heartbeat. The old `users/{uid}` tree remains for one release as the archive (session rows, the Google address and the full history) while the space becomes the surface every device and the extension reads.

## Cloud rules

`firestore.rules` is the lock. It keeps `users/{uid}/**` owner-only, pins every public summary to the account that published it, and lets a paired browser read the space while writes stay with the owner. The extension posts browser snapshots to `inbox/{spaceId}/{sha256(extension key)}`; the rule compares that id with the hash at `spaces/{spaceId}/private/pair`, so a leaked read code cannot change limits. Deploy with `firebase deploy --only firestore:rules`, or paste the file into Firebase Console → Firestore → Rules. Until the rules are live, the space reports `denied` and You says so.

Signing in adds `lockin.sync.v1` (shadow + pull cursor) and `lockin.sync.on` (the signed-in flag). The cloud copy is a per-entity Firestore tree under `users/{uid}/` — profile and settings as single docs, schedules and tasks with tombstones, sessions and screen time append/merge by their own rules. Signing out never deletes local data, and **Delete cloud data** removes the remote copy.

## Status

**v2.2.2** is live at **[lockin.surge.sh](https://lockin.surge.sh)**. The same release, with less on every page: settings rows are a title and a switch (the Android card's six permission paragraphs are one line each), the You and Phone hubs are one-line rows, Home drops the date eyebrow and the next-block kicker, Plan drops the block count and the per-row **Done** pills, Phone drops its **Most used** preview, and the in-app daily-target toast is gone — the system notification still arrives once a day, now under **Daily reminder**. **v2.2.1** was a pass over every screen: Home fills the phone instead of collapsing into its top third; Focus has one centre and a real **Not yet**; the block editor reads time the way its labels do (`930` becomes `09:30` whatever the phone's locale), and day sets compress to **Mon–Sat**; the undo pill leaves with the session; a zero-minute day is a line, not a gap. **v2.2.0** made one surface per job, one name per thing: **Plan** replaces the Schedule screen (one **Add**, one empty state, Today and Blocks as two views of the same list, and the next block as a one-line countdown); **Focus** is just the clock — the length, the presets and one **Start**, with the mode, the hold and the tasks folded into one **Session** row that opens a sheet; **Phone** gathers screen time beside blocking, limits, the kiosk and the widget; and **You** is a six-row list, with the daily target and permissions behind **Focus** and **Android**. Home keeps the greeting, the exam, one number with one **Start** and the next block, with **Progress ›** on the note line as the route to the week. **v2.1.0** rebuilt the first run as six scenes; **v2.0.0** added the study-only YouTube surface; **v1.18.0** made Home fit every phone; **v1.17.3** held every label to 12px and every control to 44px; **v1.15.1** added share cards drawn on the phone; **v1.14** replaced the old day rule with a **daily target**.

## License

[MIT](LICENSE) © 2026 Rudra Thorat. Use it, fork it, ship it; keep the notice.
