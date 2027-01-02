# Lockin

**A study clock that locks in.**
Plan recurring blocks, hold the ring to start, and only the minutes you actually sat there are counted. No feed, no streak shop, no motivational noise — just the next block, the hold, and the arithmetic.

[![check](https://github.com/rudra-th/Lockin/actions/workflows/check.yml/badge.svg?branch=main&style=flat-square)](https://github.com/rudra-th/Lockin/actions/workflows/check.yml)
[![Release](https://img.shields.io/github/v/release/rudra-th/Lockin?style=flat-square&color=17150f)](https://github.com/rudra-th/Lockin/releases/latest)
[![Live site](https://img.shields.io/badge/live-rudra--th.github.io%2FLockin-c6f24e?style=flat-square&labelColor=14161C)](https://rudra-th.github.io/Lockin)
[![Tests](https://img.shields.io/badge/tests-302%20passing-17150f?style=flat-square)](tools/run-tests.mjs)
[![License](https://img.shields.io/github/license/rudra-th/Lockin?style=flat-square&color=c6f24e)](LICENSE)

<p>
  <a href="https://rookieenough.github.io/Orion-Data/app/?id=lockin-study"><img src="docs/store/orion-badge.png" height="52" alt="Get it on Orion Store"></a>
  <a href="https://rudra-th.github.io/Lockin/downloads/lockin.apk"><img src="docs/store/apk-badge.png" height="52" alt="Download the Android APK"></a>
</p>

**[Open the app](https://rudra-th.github.io/Lockin/app/)** · **[Live trial](https://rudra-th.github.io/Lockin/app/?trial=1)** · **[Chrome extension](extension/)** · **[Releases](https://github.com/rudra-th/Lockin/releases)** · **[Privacy](docs/privacy.md)**

| Today | Plan |
|---|---|
| <img src="docs/store/shots/01-today.png" width="300" alt="Today: the exam countdown, today's focused minutes against the target, one Start, and the current block"> | <img src="docs/store/shots/02-plan.png" width="300" alt="Plan: the current block, the day's blocks in local time, and the task list"> |

---

## Why this exists

Most focus apps assume the problem is temptation, then sell you a garden or a streak to protect. Lockin assumes you already want to study, and makes everything else the harder choice.

So there is no shop, no ranking, no feed of other people's mornings. There is a plan you can trust, a session you have to hold to begin, and a daily target that never rewrites yesterday. The minutes are the whole product.

The web app and the browser extension share a version line. The Android shell follows once it ships.

---

## What it does

### Plan

Recurring local-time blocks with a 24-hour day ring, the next block as a one-line countdown, and the day's tasks in the same list. Each block has a name, a start and end (overnight is allowed), days of the week and an on/off switch. Today and Blocks are two views of one list, and the choice sticks.

Plan alarms are a beta extra in **You → Beta features** (off by default). Turn them on and every block start gets a notification and a tone, plus an optional reminder 5 minutes ahead (adjustable, 0–30). The Android build adds exact alarms while the app is closed, **Start session** and **Skip today** actions, and a lock-screen takeover — which can be turned off in **You → Plan** while the notification and sound still arrive.

### Focus

The clock is the page: one length, −/+ steppers that remember the last one, presets from 10 to 90 minutes, and a single **Start**.

- **One session row** states the current answer — *Timer · Gentle*, *Pomodoro · Room · 2 tasks* — and opens a sheet for the mode (Timer, Pomodoro, Stopwatch), the hold (Gentle or Room) and the day's tasks.
- **Pomodoro** is shaped as focus · break · cycles, so 25-5 and 50-10 are one tap and the whole chain is promised before it starts.
- **A 900 ms hold-the-ring** intention screen draws a real SVG ring, marks the press and the close with a haptic, and latches the Screen Wake Lock and notification permission in the same gesture.
- **The room** draws a circular progress ring around the clock, keeps the daily-target meter visible, and turns attached tasks into a checklist you can tick mid-session.
- **Ending is a 1.4-second hold** with no punishment and no confirm sheet. Inside the first 20 seconds the session is discarded; after that every minute stays yours as ended-early.
- **A session survives everything.** It is snapshotted on every change, and the clock is wall-clock math, not an interval loop. Reload, crash, close the tab: reopen and the time is still true.

### A card worth sharing

A 1:1 focus card rendered at 2× on the device — the day's minutes, the target ring, the last seven days, your name and an optional credit. The Android app hands the PNG straight to the system share sheet; the web uses the Web Share API with files, then falls back to a download. The week card is 4:5. Nothing is uploaded.

### Android, properly

- **App blocking** is optional and opt-in: a user-enabled accessibility service sees only which app came to the foreground, then covers the chosen ones during plan blocks and focus sessions with a full-screen overlay, the block name and one way out. It never reads screen content and fails open when it is off.
- **Per-app daily limits** use the same foreground signal to count minutes. Lockin, your launcher, Settings and the dialer are never blocked.
- **A kiosk Room** can hold the phone to Lockin and an allowlist during a session. With device-owner rights it is a real kiosk; without them Lockin uses screen pinning and says **Limited kiosk**. A deadline always releases it.
- **Screen time** lives in Phone, beside blocking, limits and the kiosk.
- **NFC tags** can start a session or open a screen: write `rudra-th.github.io/Lockin/actions/focus` (or `/stopwatch`, `/pomodoro`, `/open`) with any NFC app. The tag holds an https link, so a phone without Lockin still gets a page with the download.
- **Exact plan alarms** fire closed, locked, or after a reboot.

### Three widgets, Material You

All read-only, none asks for a permission, and none can start a session on its own.

| Widget | What it shows |
|---|---|
| **Today** | today's focused minutes over the daily target, with the next block |
| **Plan** | today's timetable, the current block lit, and what comes next |
| **Week** | seven days of focus time and how many hit target |

On Android 12+ every widget wears the wallpaper's Material You palette and the launcher's own widget corner radius; on older phones they follow the app's Appearance (look, accent and canvas). There is nothing to configure on the home screen.

The **Plan** widget adapts to its height: a tall cell lists the day with the current block lit, while a shorter one gives the block that matters the stage with the neighbouring blocks underneath. Rows follow the cell's height ? two in a short widget, up to eight in a tall one ? and the widget refreshes at block boundaries and each minute while a block is running. A **Quick Settings tile** opens Focus setup.

### Browser extension

A Chrome side panel that starts and ends the same session as the phone:

- blocks a list of sites for 25, 45 or 60 minutes, or one site for 25
- caps any site at a daily allowance from 10 minutes to 2 hours
- quits YouTube Shorts, Instagram Reels, Facebook Reels and Snapchat Spotlight on one toggle, on by default
- can make a feed boring instead of blocked: **Quiet** hides the home feed, Shorts shelf and recommendations rail on six sites while leaving search, a profile and one video alone

The blocked page says which rule caught it and when it lifts; the panel shows today's split and each allowance. No account, no timer of its own.

### First run and the daily reminder

The first run is a film of full-bleed scenes: your name, the target exam and its rough month, a daily study bar, the apps that steal the evening, and a recap that picks the hold and the length of the first session. The last scene asks only for the permissions those choices use, each with live status and *Skip for now*. Rerunnable from You.

One quiet daily notification (20:00 by default, adjustable) says how much is left of today's target. It fires only when there is a gap worth closing, and never counts a miss.

---

## Four surfaces, one repo

| Surface | What it is | Where |
|---|---|---|
| **Web app** | The whole study clock: tasks, Focus sessions, daily targets, Progress, the focus and week cards, and Phone's web explanation. Installable, offline. | `app/` → **[rudra-th.github.io/Lockin](https://rudra-th.github.io/Lockin/app/)** |
| **Desktop app** | Lockin for Windows in Tauri 2 + Rust: an immersive six-page shell with a launch splash, click-and-drag week planning, BYOK AI planning, real system-wide site and app blocking, tray, global shortcuts and tactile taps. A native Rust + egui shell in `native/` reaches full mobile parity over a shared core with a vertical side rail and single-column layout, ready for the next desktop release. | `desktop/` → `npm run desktop:build`; `native/` → `npm run native:build` |
| **Browser extension** | Blocking, per-site manual blocks, Quiet filters, daily limits and the same session from the side panel. No tasks, no streaks. | `extension/` → `npm run pack:extension` |
| **Android app** | The same UI in a Capacitor shell: plan alarms (beta), exact alarms, lock-screen alerts, Start/Skip actions, usage access, screen time, app blocking, per-app limits and the kiosk in Phone, three Material You widgets, a Quick Settings tile, `lockin://` action links and optional Google sign-in. | `android/` → `npm run android:build` |

The web app owns focus aggregation and the canonical day. The extension is a peer in the same space: it holds the policy, counts the active Chrome tab, and can start and end the same session. Quiet hides selectors with CSS only, so the browser never reads a page.

---

## Screens

| Home | Plan |
|---|---|
| <img src="docs/screenshots/home.png" width="260" alt="Home: days left, today's focus with one Start, and the next block"> | <img src="docs/screenshots/schedule.png" width="260" alt="Plan: the next block, today's blocks, and today and tomorrow tasks"> |
| **Focus** | **Phone** |
| <img src="docs/screenshots/focus.png" width="260" alt="Focus: the running room with its clock ring, daily-target meter and hold-to-end control"> | <img src="docs/screenshots/control.png" width="260" alt="Phone in the browser trial: the seven-day screen-time chart, and what Android adds"> |
| **You** | **Progress** |
| <img src="docs/screenshots/settings.png" width="260" alt="You: the profile card and seven rows — Appearance, Focus, Android, Beta features, Account, Data, About"> | <img src="docs/screenshots/progress.png" width="260" alt="Progress: target ring, all-time focus, 7-day bars and target-day heatmap"> |

---

## Releases

Every shipped version is tagged and published with a changelog and the signed APK:

**[github.com/rudra-th/Lockin/releases](https://github.com/rudra-th/Lockin/releases)**

**v3.5.2** makes **Plan with AI** think and plan the whole day again — but only when you ask for it: “plan my day around coaching 1–9, as an aspirant” fills the rest realistically (sleep, meals, travel, breaks, focused study blocks), while just mentioning a block or commitment like “coaching 1–9” or “study till 2pm” returns only that block with no random extras.

**v3.5.1** fixes the Gemini preset and adds **Fetch models** so you can pick a model your key can use, and keeps a key from following you to another provider.

**v3.5.0** adds **Plan with AI**: describe or speak your day, bring your own free-tier key (Gemini, OpenRouter, Groq or local Ollama), review the drafted blocks, then replace the day or fill its gaps — plus a calmer Plan page that no longer rebuilds every 30 seconds and a faster way to add blocks by hand.

**v3.4.0** gives the widgets a wardrobe and the plan a window: three themes per placed widget (Midnight, Lime, Paper), one shared configure screen for all six, a rebuilt Plan widget with Timeline and Focus styles that grows from two rows to eight, and a Plan switch that turns off the lock-screen takeover while the notification and tone still arrive.

**v3.3.1** made plan alerts actually ring on Android — the queue is armed at launch, after every plan edit, every ten minutes while the page lives, and on every pause; the receiver stays quiet while Lockin is on screen and rings whenever it is not.

**v3.3.0** added your own activities, a Plan screen you can paint from a PDF timetable, visible alerts, and the first Plan widget.

### Store listings

The Android build is listed on **[Orion Store](https://rookieenough.github.io/Orion-Data/app/?id=lockin-study)**, a free and open-source FOSS store that installs apps straight from their GitHub releases. Updates follow the tags here, so a new release reaches the listing without another submission.

Lockin ships outside Play, so Play Protect may warn on install: tap **More details**, then **Install anyway**. If that button is missing, turn off **Scan apps with Play Protect** for this install, then turn it back on.

---

## Docs

| Read this | For |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | Surfaces, shared core, schedule model, alarm semantics, sync design |
| [`docs/privacy.md`](docs/privacy.md) | What is stored, where, and what sync means |
| [`docs/permissions.md`](docs/permissions.md) | Every capability each surface asks for |
| [`docs/android.md`](docs/android.md) | Capacitor build, plan alarms, usage access, per-app limits, widgets, tile, kiosk, `lockin://` tags |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Setup, checks, release process, code rules |
| [`CHANGELOG.md`](CHANGELOG.md) | What shipped, version by version |
| [`SECURITY.md`](SECURITY.md) | Private vulnerability reporting and secret rules |

---

## Run it

```bash
git clone https://github.com/rudra-th/Lockin.git
cd Lockin
npm install
python serve.py        # → http://localhost:4173, serving app/
```

Any static file server works; the service worker needs a secure context, and `localhost` counts. To serve the repo root (docs, extension source), pass it explicitly: `python serve.py 4173 .`.

For the real test, open it on your phone on the same LAN and **Install** from the browser menu.

### Tests

```bash
npm test        # 337 pure-logic tests, no browser
npm run check   # JS/JSON/CSS/precache/version sanity
npm run lint    # ESLint over app and tools
```

`app/tests.html` runs the same pure logic against your actual browser. `npm run design:check` drives a headless Chrome/Edge over the app at 390 and 320 px and the landing page: the 12px type floor, 44px targets, no horizontal overflow, the walkthrough and the landing chart.

### Build the extension

```bash
npm run pack:extension
```

Open `chrome://extensions`, enable **Developer mode**, **Load unpacked**, pick `dist/extension`. The pack step copies the shared core, fonts and generated assets into the package. `npm run qa:extension` loads the packed folder in a real Chromium and checks the panel, popup, options, blocked page and a live DNR redirect. Prefer a file? Download the packed zip from **[rudra-th.github.io/Lockin/downloads/lockin-extension.zip](https://rudra-th.github.io/Lockin/downloads/lockin-extension.zip)**.

### Build the APK

```bash
npm run android:build      # sync app/ + gradlew assembleDebug
npm run android:icons      # regenerate launcher art (Windows)
```

Requires Android Studio (JDK 21) and SDK platform 36. `android/keystore.properties` (gitignored) points at the release keystore; without it the build still assembles, signed with the debug key. See [`docs/android.md`](docs/android.md) for the native bridge, permissions and signing.

### Build the desktop app

```bash
npm run desktop:dev        # sync the shared core, then launch in Tauri (hot window)
npm run desktop:build      # release exe + NSIS installer -> dist/Lockin-Desktop-4.0.0.exe, dist/Lockin-Setup-4.0.0.exe
```

Windows 10/11 with WebView2, Node and a Rust toolchain. `desktop/` is a Tauri 2 shell (`desktop/src-tauri/`) around a no-bundler ES-module UI (`desktop/ui/`). The shared core is copied into `desktop/ui/js/core/` by `tools/desktop-sync.mjs` before every dev/build run.

- **Immersive UI** — frameless titlebar, left rail (Today, Focus, Plan, Blocking, Progress, Settings), a soft ambient backdrop, a minimal native splash window on launch and a flash when a focus session starts. Open `desktop/ui/index.html` in a browser for a static preview, or add `?demo=1` for filled demo data.
- **System-wide blocking** — a local PAC + HTTP proxy on `127.0.0.1:17321`. HKCU `AutoConfigURL` points Windows at the PAC only while a guard rule is live, and the previous value is restored afterwards. HTTPS blocks return 403, HTTP blocks land on an animated block page with a live countdown. Per-site daily limits, total blackout and app blocking (a process watchdog) are enforced in Rust; the UI only pushes policy.
- **Plan** — a brush palette of starter activities, plan presets and your own custom activities (add, remove, undo); drag across the week to paint blocks on every touched day, switch to Erase to trim, clear or split existing ones, click an empty slot to add a block, click a block to edit it, drag a block to move it across days, drag either edge to resize (15-minute snapping, live ghost preview). Block editing adds name preset chips, a live duration badge and an overlap warning.
- **Plan with AI (BYOK)** — connect Gemini, OpenRouter, Groq, Ollama or any OpenAI-compatible endpoint with your own key. The key lives only in `localStorage` (`lockin.ai.v1`) and requests go straight to the provider (through Rust `ai_http` in the packaged app). Generated blocks are fitted around what is already planned and previewed before you add them to chosen weekdays.
- **Tactile taps and chime voices** — a barely-there Web Audio tick under controls (also on Android), switchable in Settings, plus Bell / Soft / Pulse chime voices.
- **Calendar export** — export the next 14 days of planned blocks as a standard `.ics` file, copy or download.
- **Desktop integration** — tray icon (Open, Start 25-minute focus, Quit), close-to-tray, single instance, `Ctrl+Shift+L` to show Lockin and `Ctrl+Shift+F` to show and start a focus session, plus native notifications.
- **Proper Windows installer** — `Lockin-Setup-4.0.0.exe` installs per-user, creates Start Menu and Apps & Features entries, and ships an uninstaller. `Lockin-Desktop-4.0.0.exe` remains the portable single-file build.
- **First-run walkthrough** — a five-scene, skippable setup (name and goal, daily target, starter week, guard and sites, ready) that opens once on a fresh install and can be replayed from Settings. Existing installs are left untouched.
- **Google account and sync** — optional “Continue with Google” opens the system browser for a loopback OAuth flow (`auth.rs`); the token never enters the webview. Signed in, the desktop mirrors its profile, schedules, sessions and desktop slice privately under `users/{uid}/…`, adds its focus minutes to the shared `spaces/{uid}/days/{date}` and heartbeats under `spaces/{uid}/devices/{deviceId}`. It never rewrites phone or extension data (tombs, last-writer-wins, add-only day merge). Signed out the app makes no network calls.

### Build the native desktop app

```bash
npm run native:build       # release exe + NSIS installer -> dist/Lockin-Native-4.1.0.exe, dist/Lockin-Setup-4.1.0.exe
```

`native/` is a Cargo workspace with no WebView: `lockin-core` is a platform-independent Rust core (model, schedule math, palette, focus sessions, stats, state JSON, guard rule engine) and `lockin-desktop` is an eframe/egui shell styled like the phone app rather than a desktop dashboard: a slim titlebar, a vertical left rail (Today, Focus, Plan, Blocking, Progress, Settings) and one centered scrolling column up to 820 px wide, with live look/accent/dim appearance settings, crisp ink cards, restrained shadows, 40+ vector icons, mono numerals, a `Ctrl K` command palette and 1–6 view shortcuts, motion, a four-scene full-window first-run walkthrough and synthesized tactile ticks/chimes honoring the sound settings. It covers onboarding, Today (exam countdown, hero focus card, timeline, tasks, recall notes, end-of-day debrief with replan), Focus (hold modes Gentle/Room, soundscapes brown/rain and recall notes), Plan (brush paint, erase, move, resize, block editor, daily minimums, copy/repeat/day tools, export), Phone/Blocking, Progress and Settings (profile, exam picker, daily minimums, appearance), and saves the same camelCase state shape to `%APPDATA%\Lockin\state.json` (atomic replace, corrupt files kept aside). The native guard runs a local PAC + HTTP proxy, sets the per-user `AutoConfigURL`, meters daily allowances, enforces blackout and stops watched apps; it is restored on exit and stays in-memory during QA screenshots (`LOCKIN_SHOT`/`LOCKIN_GUARD_DRY`). `--demo` runs with seeded data without saving; `cargo test --manifest-path native/Cargo.toml -p lockin-core` runs the core tests. The native shell also carries BYOK Plan with AI (key in `%APPDATA%\Lockin\ai.json`) and optional Google sign-in (same-tab loopback redirect in the system browser, with cancel/reopen controls in Settings) + two-layer sync through the Account card (session in `%APPDATA%\Lockin\auth.json`, sync metadata in `sync.json`; worker threads keep the UI responsive and nothing touches the network while signed out). It has an always-on-top frameless mini widget (today's ring, streak and live countdown or next block; click to open, drag to move, × to hide; persisted in `%APPDATA%\Lockin\desktop.json`), a tray icon (Open Lockin, Start 25-minute focus, Mini widget, Quit Lockin), close-to-tray, a single-instance guard, global shortcuts (`Ctrl+Shift+L` show, `Ctrl+Shift+F` show and start focus, `Ctrl+Shift+M` toggle the mini widget), native notifications for session breaks, completion and plan blocks, and a native launch splash matching `splash.html` (`LOCKIN_SPLASH`, `LOCKIN_NO_SPLASH` and `LOCKIN_REDUCED_MOTION` override it). `native:build` also produces a per-user NSIS installer (`dist/Lockin-Setup-4.1.0.exe`) that installs to `%LOCALAPPDATA%\Lockin`, adds Start Menu/Desktop shortcuts and an Apps & Features uninstall entry, closes a running Lockin, and leaves `%APPDATA%\Lockin` user data intact on uninstall; the exe embeds the Lockin icon and Windows version metadata. The v4.1.0 Windows release is this native shell; the v4.0.0 release and the Tauri build it shipped remain on the release page. QA captures: set `LOCKIN_SHOT=<png>` with `LOCKIN_VIEW=today|plan|focus|blocking|progress|settings` and optional `LOCKIN_DIALOG=activity|edit|reset|onboard`.

---

## Project layout

```
app/                      the web app — the Capacitor webDir
  index.html              shell + tab bar
  sw.js                   offline-first service worker (precache)
  assets/js/
    store.js              versioned localStorage store + session math
    views/                home · plan · focus · phone · progress · you · walkthrough
  shared/core/            pure logic shared by the web app and the extension
extension/                Chrome MV3: the browser half of the same space
desktop/                  Tauri 2 + Rust Windows app
  src-tauri/src/          main.rs (windows, tray, shortcuts, commands) and guard.rs (PAC + proxy, limits, app watchdog)
  ui/                     no-bundler ES-module UI: index.html, splash.html, css/, js/ (views, plan-ai-ui, ai, guard, native)
native/                   native Rust desktop workspace (no WebView)
  lockin-core/            platform-independent core: model, schedule, palette, sessions, stats, state JSON
  lockin-desktop/         eframe/egui Windows shell: app.rs, theme, widgets, store, views/ (six views + dialogs), guard.rs, ai.rs/ai_ui.rs, auth.rs/cloud.rs/sync.rs/account.rs
android/                  Capacitor 8 shell
  app/src/main/java/com/lockin/app/
    WidgetTheme.java      Material You tones and app-palette fallback
    WidgetStore.java      device-local snapshot and appearance
    LockinWidgetProvider.java  Today widget (focus, target, next block)
    TimetableWidgetProvider.java  Plan widget (timeline and focus)
    WeekWidgetProvider.java   Week widget (seven days and days on target)
    AlarmScheduler.java   wall-clock plan alarms
    AlarmReceiver.java    the notification and lock-screen alert
  app/src/main/res/xml/   widget size, preview and update metadata
docs/                     architecture, privacy, permissions, Android, store assets
tools/                    check, tests, design check, packing, version bump
site/                     the landing page
```

---

## Data and sync

One localStorage key: `lockin.store.v1`. Export or import a JSON backup from **You**; **Erase all data** is real and re-runs the opening film. Sessions store minutes, tasks and the ended-early flag — no subject list to maintain.

Signing in adds a second, shared record: `spaces/{uid}` holds the live session, policy, settings slices, profile and schedule, with one document per day under `spaces/{uid}/days`. Each surface writes only its own slice; merges are last-write-wins for edits, union-by-id for history, and tombstones for deletes. The browser extension posts snapshots to `inbox/{spaceId}/{sha256(extension key)}`; `firestore.rules` compares that hash with the paired key, so a leaked read code cannot change limits. Signed out, no Firebase code loads; offline, the store keeps working.

---

## Privacy

**Nothing leaves the device unless you ask it to.**

No telemetry, no ads, no account required. Plan alarms, usage stats, blocked apps and screen time stay in device-local storage. The accessibility service reads foreground package names only. Signing in with Google is optional and mirrors a copy into your own Firestore tree; **Delete cloud data** removes it. The full statement is in [`docs/privacy.md`](docs/privacy.md).

---

## Credits

- Typefaces: Inter, Geist Mono and Fraunces, all SIL Open Font License
- Built by [Rudra](https://github.com/rudra-th)

## License

[MIT](LICENSE) © 2026 Rudra Thorat. Use it, fork it, ship it; keep the notice.
