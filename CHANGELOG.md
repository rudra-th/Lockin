# Changelog

All notable changes to Lockin. The web app and extension share a version line;
the Android shell follows once it ships.


## 4.3.0 - 2027-01-02

### Native Windows desktop, published

- **Lockin for Windows ships with the release.** Every release now builds and
  attaches two desktop downloads: `Lockin-Setup-<version>.exe` (per-user NSIS
  installer) and `Lockin-Native-<version>.exe` (portable executable). Both are
  also served from the website's download page.
- **The full native app.** Six views — Today, Focus, Plan, Blocking, Progress
  and Settings — run on the shared Rust core with the paint/erase/move/resize
  week planner, a launch splash and onboarding.
- **Desktop-only tools.** An always-on-top mini widget (`Ctrl+Shift+M`), a
  system-wide PAC + HTTP proxy guard with site metering, block page and app
  watchdog, per-site allowances, blackout and schedule/focus rules.
- **Your keys, your cloud.** Bring-your-own-key Plan with AI works with
  Gemini, OpenRouter, Groq, Ollama or any OpenAI-compatible endpoint, and
  optional Google sign-in syncs tasks, schedule, sessions and settings to your
  own private space.
- **Native shell integration.** Tray menu (open, 25-minute focus, quit),
  close-to-tray, single instance, global shortcuts `Ctrl+Shift+L` /
  `Ctrl+Shift+F`, native notifications and Start with Windows.

### A website that shows the whole app

- **Remade landing page.** The site now walks through every real feature
  instead of a handful: recurring planning and tasks, Timer / Pomodoro /
  Stopwatch with the hold ring and Room, offline soundscapes, session
  check-ins and recall, share cards, golden hours, wrapped recaps and plan
  vs reality, Progress, all nine Android widgets, app blocking and limits,
  screen time, kiosk, exact alarms, Quick Settings and NFC presets, the
  updated walkthrough, Chrome/Edge blocking and Quiet filters, desktop, and
  optional Google sync.
- **Windows download card.** The landing and downloads pages offer the
  desktop installer and portable build beside the Android APK and browser
  extension, with live version and size from the pack step.
- **Current copy everywhere.** Removed the microphone voice-planning claim,
  documented keyboard dictation and curated NFC presets, and refreshed the
  FAQ for desktop, browser and Android.

## 4.2.0 - 2027-01-02

### A walkthrough that sets everything up

- **Every setting, one guided film.** After the exam and plan steps, `/start`
  now walks through appearance (look, accent, canvas), study focus, Pomodoro
  rhythm, plan alerts with a live tone preview, bedtime and night minimums,
  the Android handset extras, optional account and sync, and your data tools.
- **Recommended choices applied for you.** Nothing needs to be typed or
  chosen to finish: sensible defaults are live from the first scene and saved
  as you go, so skipping early still leaves a fully configured app. Replays
  load your current settings and never reset them.
- **Richer scenes and motion.** Live look previews, a conic Pomodoro ring,
  animated alert waveform, day bars, cloud sync diagram and a finale that
  lists every choice before opening your plan.
- **Android live state.** The handset and alert scenes show real permission
  status, open the right settings screen, let you test an alert, and preview
  the curated NFC presets and Study-only YouTube.

### Better voice typing and NFC tags

- **Keyboard dictation in Plan with AI.** The fragile in-app recogniser and
  microphone permission are gone. The prompt is a normal text field; a
  "Dictate" button focuses it and points you to your keyboard's mic.
- **Curated NFC presets, no typing.** Writing a tag now offers ready actions —
  Focus 25/50/90, Pomodoro, Stopwatch, open Plan/Focus/Settings/Home, your
  plan link and the website — written as proper URI records on Android.

### 44px touch targets everywhere

- Real 44px hit boxes for switches, focus steppers, task ticks and delete,
  Progress chips, the exam line and Progress link, Plan with AI, and full-
  width week charts and Plan strips at 320px so every control passes the
  design floor audit.

## 4.1.0 - 2027-01-02

### Feedback, requests and the update sheet

- **Tell us what to build next.** You → Feedback opens a composer for ideas,
  bugs and requests: a written note, an optional "Share my name" tick
  (prefilled from your profile, off means anonymous while the request stays
  linked to your account), and a live list of what you have sent.
- **One feed for everyone.** A public `feed.json` powers the What's New sheet
  and the feed question "What should Lockin build next?", with one-tap
  answers, live result bars, and vote/ask cards backed by Firestore
  (`requests/{id}`, `polls/{pollId}/votes/{uid}`). Security rules only let you
  write your own votes and requests; deleting stays with the owner.
- **A private inbox for the owner.** Signed in as the owner, You → Feedback
  adds an Inbox of every request with device, platform, app version and name
  choice. A Cloudflare Worker (`workers/bridge`) mirrors new requests to
  Telegram as a notify-only ping; no secrets live in the app or this repo.

### Android: nine widgets, real previews and an in-app gallery

- **Restored and expanded.** Today, Plan and Streak & week now sit beside the
  returning Exam countdown, Next block and Screen time, plus three new
  widgets: Focus now (live countdown with start/pause), Today's tasks (tick
  tasks off from the home screen) and Quick actions (start focus, stopwatch,
  break and more). All nine share the Material You-aware surface, rounded
  corners and live refresh.
- **Proper previews.** Every widget has a dedicated preview layout so the
  launcher preview matches what you get, and You → Android → Home screen
  widgets is a gallery of scaled live previews with a single Add button per
  widget that pins it straight to the home screen.
- **Everyday tasks from the widget.** The Tasks widget reads the same cleaned
  task list as the app, marks done in place, and refreshes on the next tick.

### Plan: add tasks without hunting for the field

- **Always-there "+ Add task" row.** The Plan day list ends with a quiet
  "+ Add task" row that opens a composer (title, day picker for the next
  seven days, up to 12 optional steps, Add task or Add another). The composer
  also opens from `/schedule?add=task`, and tasks appear in the chosen day
  immediately with the same sync path as before.

### Native desktop: shared Rust core and egui shell

- **Shared Rust core (`native/lockin-core`).** Platform-independent model,
  schedule math, palette, focus-session logic, stats and state JSON, with
  unit tests. Intended as the one core behind the native Windows app and the
  later Compose/JNI Android app.
- **Native Windows shell (`native/lockin-desktop`).** A no-WebView
  eframe/egui app with all six views (Today, Focus, Plan, Blocking, Progress,
  Settings), onboarding, the Plan paint/erase/move/resize editor and dialogs.
  State is saved atomically to `%APPDATA%\Lockin\state.json` in the existing
  camelCase shape. Build with `npm run native:build` →
  `dist/Lockin-Native-4.1.0.exe` and `dist/Lockin-Setup-4.1.0.exe`.
- **Always-on-top mini widget.** A frameless, transparent card floats above
  other windows with today's progress ring, streak pill, and either the live
  focus countdown (focus, break, paused, stopwatch) or the next scheduled
  block with a relative countdown. Click it to open Lockin (Focus when a
  session is live, Today otherwise), drag to move it (position remembered in
  `%APPDATA%\Lockin\desktop.json`), or close it with the ×. Show or hide it
  from Settings → Desktop behaviour, the tray menu's Mini widget check item,
  or `Ctrl+Shift+M`; it is on by default.
- **Native desktop guard.** The one rule engine now lives in
  `lockin-core::enforce` (manual locks, schedule occurrences including
  overnight blocks, focus/session blocks with paused/stopwatch behavior,
  daily allowances, blackout and app-watchdog policy). `lockin-desktop`
  enforces it with a local PAC + HTTP proxy (`127.0.0.1`), a per-user
  `HKCU` `AutoConfigURL` that is restored on exit, site metering, a block
  page and app watchdog. The Blocking page shows live proxy state and usage;
  Settings gains a **Start with Windows** toggle. Headless QA
  (`LOCKIN_SHOT`) and `LOCKIN_GUARD_DRY` keep the proxy in-memory only.
- **Native desktop BYOK AI.** "Plan with AI" drafts blocks from a described day
  around existing commitments, with provider setup (Gemini, OpenRouter, Groq,
  Ollama or any OpenAI-compatible endpoint), model fetch, preview and fitting
  into free gaps. The key stays in `%APPDATA%\Lockin\ai.json` and requests run
  on worker threads, never touching the UI thread.
- **Native desktop Google account and sync.** Optional loopback Google
  sign-in (`%APPDATA%\Lockin\auth.json`), the same private-archive plus live
  space two-layer sync with tombstones, shadow, last-writer-wins merge and
  add-only focus-day totals, and an Account card in Settings (identity, sync
  status, devices, Sync now, Sign out). All network work runs on worker
  threads; signed out, the app makes no network calls. Docs and unit tests
  cover the Firestore codec, canonical sessions, day merge and projections.
- **Native desktop shell integration.** A tray icon with Open Lockin, Start
  25-minute focus and Quit Lockin, close-to-tray, a single-instance guard that
  surfaces the running window, and global shortcuts (`Ctrl+Shift+L` to show
  Lockin, `Ctrl+Shift+F` to show and start a focus session with the last
  setup). Native notifications cover focus-round/break/session transitions and
  plan block starts and heads-up reminders, following the Desktop
  notifications toggle; tray and shortcut callbacks wake egui over a channel
  and the guard keeps running while hidden.
- **Native desktop launch splash and installer.** The launch splash mirrors
  `splash.html` natively: a frameless 520×320 centered always-on-top window
  with the lime glow, ring mark, LOCKIN wordmark, tagline, gradient loading
  bar and `V4.0.0 · WINDOWS` label, fading in and animating with the same
  cubic-bezier curves before resizing into the main shell. Any key or click
  skips it after 180 ms, it finishes automatically at 1.25 s, and
  `LOCKIN_SPLASH`, `LOCKIN_NO_SPLASH` and `LOCKIN_REDUCED_MOTION` control QA
  and accessibility. `npm run native:build` also compiles a per-user NSIS
  installer (`dist/Lockin-Setup-4.1.0.exe`): `%LOCALAPPDATA%\Lockin` install,
  Start Menu entry, optional Desktop shortcut, Apps & Features uninstall
  entry and uninstaller, closes a running Lockin before install/uninstall, and
  removes the install directory while leaving user data in
  `%APPDATA%\Lockin`. The exe embeds the Lockin icon and Windows version
  metadata (`lockin.rc` via `build.rs`).
- **Native desktop glow redesign, walkthrough and sound.** The native windows
  now follow the mobile visual language: layered ink cards with glass hairlines
  and corner glows, a pulsing live-guard card, glowing rings and week bars,
  press-scale buttons, animated switches/chips and view transitions. A new
  four-scene full-window walkthrough (Welcome, Aim, Daily bar, Ready) replaces
  the old modal and can be replayed from Settings. Synthesized 48 kHz audio
  adds tactile ticks and Bell/Soft/Pulse chimes honoring the Tactile, Chimes
  and Chime voice settings (silent in headless/demo captures).
- **Native desktop webview-parity redesign.** The egui shell now mirrors the
  Tauri webview's design language: crisp 1 px-bordered ink cards with tinted
  accents and one soft shadow (no radial washes or heavy halos), mono kickers
  and numerals, 40+ named vector icons, a calmer command palette (`Ctrl K`)
  with 1–6 view shortcuts, a 220 px rail with a guard card and profile card,
  and a subtler three-blob aurora over a faint 72 px grid. All
  six views were rebuilt around the webview layout: Today's giant minutes and
  ring hero with momentum and next-up cards, Focus segmented modes and hold
  ring, Plan stat cards and palette brushes with a sticky day header,
  Blocking's radar hero with letter-mark site/app rows, Progress stat cards,
  goal ring, week bars and heatmap, and Settings' grouped icon rows, shortcuts
  grid and account card. Buttons, switches, rings and the walkthrough drop
  their bloom, keeping motion and sound intact.
- **Native desktop Google sign-in fix.** The loopback page now uses a same-tab
  redirect with a live retry state instead of a popup that could be blocked;
  the local server binds `127.0.0.1` and handles concurrent connections, the
  browser launches through `ShellExecuteW`, and Settings shows **Open browser
  again** and **Cancel** while sign-in is pending.
- **Native desktop mobile-parity redesign.** The native shell now follows the
  phone UI instead of a desktop dashboard: a slim titlebar, a vertical left rail
  (Today, Focus, Plan, Blocking, Progress, Settings) and one centered scrolling
  column up to 820 px wide, with live appearance controls for look (Study, Warm, Nocturne,
  Momentum), accent (lime, brass, violet, amber, cyan, rose) and dim. Parity
  features land across the app: the exam catalogue with a Today countdown;
  Focus soundscapes (brown noise and rain, synthesized offline and gated by the
  sound setting), Gentle/Room hold modes, and optional session recall notes on
  sessions over 15 minutes; an end-of-day debrief card with mood, note, plan
  tomorrow and replan; daily minimums in Plan and Settings; and Plan day tools
  to copy, repeat weekly, repeat every day, copy the summary, export JSON and
  undo. Phone keeps its guard, sites, allowances, blackout, app watchdog and
  screen-time controls in the same single-column layout, Progress joins the
  stack, and recall notes show in the session log. Core tests grow to 41 and
  desktop tests to 22.
- **Native desktop replaces Tauri.** The v4.1.0 Windows download is the
  no-WebView Rust shell (`Lockin-Native-4.1.0.exe` / `Lockin-Setup-4.1.0.exe`);
  the v4.0.0 release and its Tauri build remain available on the release page.

## 4.0.0 - 2026-12-30

### Desktop: walkthrough, redesign, Google account and cross-device sync

- **First-run walkthrough.** A five-scene overlay (welcome and name/goal,
  daily target, starter week, guard and starter blocklist, ready) with a
  progress bar, skip and `Esc`. It opens once on a fresh install, never
  interrupts an existing record, and can be replayed from Settings.
- **A bolder mark.** The logo is now a dark gradient tile with a thicker lime
  gradient ring and top bead; the same mark is used in the titlebar,
  walkthrough, About and splash, and every Windows icon (PNG set, Square
  logos, StoreLogo, multi-size `.ico`) is regenerated from a script.
- **Optional Google sign-in.** “Continue with Google” runs the Firebase Google
  redirect flow in the system browser against a `localhost` loopback served by
  Rust; the token never touches the webview and Firestore requests are proxied
  through Rust. The account card in Settings shows the signed-in identity,
  sync state, known devices and sign-out.
- **Conservative phone/extension sync.** Signed in, the desktop mirrors its
  private profile, schedules, sessions and desktop slice under
  `users/{uid}/…`, heartbeats as a device under `spaces/{uid}/devices/`, and
  adds its focus minutes to the shared `spaces/{uid}/days/{date}` without ever
  overwriting the phone's totals, apps or limits. Schedule removals become
  tombstones, never hard deletes; sign-out leaves local data untouched; signed
  out the desktop makes no network calls.

### The desktop app (Windows, Tauri 2 + Rust)

- **A real desktop surface.** A frameless Tauri 2 window with its own left
  rail (Today, Focus, Plan, Blocking, Progress, Settings), command palette
  (`Ctrl+K`), soft ambient backdrop, native launch splash and a flash
  when a focus session starts. Everything stays local in one store
  (`lockin.desktop.v1`).
- **System-wide blocking that holds.** A local PAC + HTTP proxy on
  `127.0.0.1:17321` is pointed at by HKCU `AutoConfigURL` while a focus
  session, plan block, manual block or schedule is live, and the previous value
  is restored afterwards. Blocked HTTPS hosts get 403, blocked HTTP lands on an
  animated block page with a live countdown; per-site daily limits, total
  blackout and app blocking through a Rust process watchdog are enforced in the
  backend. Tray icon, close-to-tray, single instance, native notifications,
  autostart and global shortcuts (`Ctrl+Shift+L`, `Ctrl+Shift+F`).
- **Click-and-drag week planning.** Draw a block by dragging across empty
  space in the Plan grid, drag a block to move it (even across days), drag
  either edge to resize, all snapped to 15 minutes with a live ghost preview.
- **Brush presets, paint and erase.** The desktop Plan grid gains a brush
  palette of starter activities and your own custom activity presets (add,
  remove, undo; synced in the desktop slice only). Pick a brush and drag
  across one or several weekday columns to paint blocks on every touched day,
  or switch to Erase to trim, clear or split them; clicking an empty slot
  opens a new block pre-filled from the active brush, and clicking a block
  opens it for editing even in erase mode. The block editor adds name preset
  chips, a live duration badge and an overlap warning.
- **Plan with AI, bring your own key.** Gemini, OpenRouter, Groq, Ollama or any
  OpenAI-compatible endpoint. The key never leaves the machine except to the
  provider you choose; requests go through Rust (`ai_http`) so CORS is not a
  problem. Proposed blocks are fitted around your existing blocks, previewed,
  and added to whichever weekdays you pick.
- **Tactile taps and chime voices.** A barely-there Web Audio tick under
  buttons, chips, toggles and drags across the desktop app and Android, with a
  switch in Settings, plus Bell / Soft / Pulse chime voices.
- **Calendar export.** Export the next 14 days of planned blocks as a standard
  `.ics` calendar file, copy it or download it, from Settings.

### Fixes

- **No loading blink on every tap.** Changing a plan, toggling a task or
  pressing any button re-rendered the view and replayed its entrance animation.
  Entrance animations now run only on a real route change, on both the desktop
  app and Android, so in-place updates stay still.
- **Quieter GPU.** The desktop ambient backdrop and focus-stage orbs are now
  static, and idle blinking/pulsing decorations no longer animate; the app
  sits idle instead of redrawing continuously and spinning up fans.
- **A proper Windows installer.** `npm run desktop:build` now produces
  `dist/Lockin-Setup-4.0.0.exe` through the Tauri NSIS bundler alongside the
  portable exe. The installer adds a Start Menu entry, an Apps & Features
  listing and an uninstaller for the current user, so Lockin can be removed
  and updated like any other app.
- **A quieter splash.** The launch window is now an opaque dark panel with no
  rounded transparent corners, so the white corner bleed is gone. Its
  animation was cut down to a single opacity fade and one short transform
  progress bar; blurred sweeps, spinning rings, staggered letters and pulses
  were removed, and the splash closes sooner.

### The full-circle release: see your rhythm, close the day, share the plan

- **A shorter plan setup.** The walkthrough's plan step now asks only which
  days you study, when you start, how long for, and whether to connect AI —
  no sleep, wake-up or minimum questions. Connecting AI happens in the same
  step, with provider, key, model and endpoint fields shown only when chosen.
- **Voice planning inside Lockin.** Talking to Plan with AI opens a matching
  in-app voice sheet with a live transcript, a level indicator, Stop and
  Cancel, instead of the system speech dialog. Android asks for microphone
  permission only when Speak is tapped; voice input stays Android-only.
- **No double-booking.** The block editor refuses overlaps on every day a
  block runs — including across midnight — and names the block in the way.
  Plan cards and blocks are more solid and readable, and a finished plan
  never puts two things at one time.
- **Golden hours.** Progress draws a 24-hour heatmap of when you actually
  focus, names your sharpest hour and ranks the top three, so you can plan
  hard work where your attention already lands.
- **Plan vs reality.** A seven-day card compares what you painted on the plan
  with the minutes you really focused; 80% of a planned day counts as kept,
  and days with no plan are shown honestly as extra.
- **Month wrapped.** A monthly recap card plus a designed 4:5 share image,
  drawn on device and never uploaded, with total focus, days on target,
  active days, sharpest hour, top finished task and month-over-month change.
- **End-of-day debrief.** Home offers a short close-out after a focused day:
  how it felt, one line worth remembering, and a one-tap replan of tomorrow.
  Debriefs stay on this device and are kept for 90 days.
- **Shareable plan links and calendar files.** Save or share the plan sheet
  now copies a compact link that opens in Lockin for review before importing,
  and exports any day or week as a standard `.ics` calendar file.
- **Plain JSON export.** Settings can save a readable JSON copy of your
  profile, plan, tasks, sessions and debriefs alongside the full backup.
- **NFC tags in the app.** NFC-capable Android phones can write a tag from
  Settings with a plan link, focus room or any text; tap it to open Lockin.
- **Quick Settings tile and live timer.** The tile now starts and stops a
  session, and a running or paused session mirrors an ongoing chronometer
  notification on the lock screen with pause and stop actions.

### Three widgets, Material You

- **Three home-screen widgets.** Today, Plan and Week replace the six-widget
  family; the standalone Exam, Next block and Screen time widgets are gone,
  along with their home-screen configure sheet and the Phone widget card.
  Pinning lives in You ? Android ? Home screen.
- **Material You colors.** On Android 12+ every widget takes the wallpaper's
  dynamic palette for its surface, ink, accent, progress and block hues;
  older phones follow the app's look and accent.
- **Android 12+ corners.** Widget backgrounds, the Plan widget's current-block
  panel and progress capsules use the system widget radius
  (`system_app_widget_background_radius` and inner radius), matching the
  launcher's own shape.

## 3.6.0 - 2026-12-29

### The finished-product release: quieter surfaces, sharper Focus

- **A calmer, more tactile app.** A new finishing layer sharpens depth,
  press feedback, hover states and view entrances across Home, Plan, Focus,
  Progress, Control and Settings without touching the four looks or the type
  scale.
- **Focus is two choices, not five.** Timer and Stopwatch sit up front;
  Pomodoro is a switch inside Timer. The setup fits short phones cleanly and
  keeps the Start action in thumb reach.
- **Soundscapes, offline.** Brown noise and rain are generated on device with
  Web Audio — no files, no network — and follow the session: fade in on start,
  pause in a break, fade out when you finish.
- **Remember the session.** Give a session an optional label before starting.
  Afterwards, check in: Was it productive? What did you study? Do you
  remember it? Sessions over 15 minutes can add a one-minute recall. Every
  saved note and recall is searchable in Progress.
- **A day plan made for one day.** Save or share any single day as a designed
  one-page A4 PDF timeline or a 4:5 share image, separate from the weekly
  timetable PDF.
- **Six widgets, one family.** Rounder cards with vertical gradients for each
  look, a capsule progress bar, and an automatic accent tint on Android 12+.
  Widgets sync your app's look, accent and canvas with no configuration screen
  — the Plan widget adapts between timeline and focus by its size.
- **Landing and extension polish.** The site describes the new Focus flow, day
  exports and self-syncing widgets, with steadier press feedback; the compact
  extension popup matches the app's ink surface.

## 3.5.2 - 2026-12-22

### Plan with AI thinks and plans the whole day again

- **Whole-day requests get a whole day.** Ask it to plan your day (including
  fixed commitments like “coaching 1–9”, or “as an aspirant”) and it now builds
  the complete day around that anchor — sleep, wake-up, meals, travel, breaks
  and focused study/revision blocks — instead of returning only the anchor
  block. This reverses the 3.5.1 rule that limited drafts to only what was
  named.
- **Smarter prompt.** The planner now follows an explicit whole-day checklist
  (fixed anchors → sleep and wake-up → meals and travel → focused study in the
  preferred subjects with breaks → revision/practice → free time → wind-down),
  knows a block cannot cross midnight, keeps existing blocks fixed, meets daily
  minimums, and has a worked full-day example to copy the structure from.
- **Rest-of-day planning only when asked.** Merely mentioning a commitment or
  a single block or cutoff (“coaching 1–9”, “study till 2pm”, “study from 2 to
  4”) without asking to plan the day returns only that block and adds nothing
  else. Whole-day planning happens only when the user explicitly asks for it
  (“plan my whole day”, “plan my day around coaching 1–9”, “plan the rest of
  today”). The prompt also forbids inventing random activities in either mode.
  **Fill empty gaps** keeps the blocks already on the plan.

## 3.5.1 - 2026-12-22

### Plan with AI: pick your model, and only plan what you asked

- **The Gemini default was retired.** The preset now uses a current model, and
  **Fetch models** lists what your key can actually use so you can pick one
  from a menu instead of guessing a name. The same button works for OpenRouter,
  Groq, Ollama and custom endpoints.
- **A key never follows you to another provider.** Switching provider chips
  clears the saved key so a Gemini key cannot be sent to OpenRouter or a custom
  address.
- **Short requests stay short.** Asking for “study till 2pm” now drafts only
  that study block; the rest of the day is left empty instead of being filled
  with invented meals, breaks and sleep.
- **Smaller fixes:** clearer 404 text, midnight-end blocks parse correctly,
  voice cancel no longer shows an error, local Ollama works on Android, and
  erasing all data also removes the saved AI key.

## 3.5.0 - 2026-12-22

### Plan with AI, and a Plan page that is easier by hand

**Plan with AI** drafts a day from a sentence you type or speak, then hands
you the blocks to review before anything is saved.

- **A visible Plan with AI button** on the Plan page opens a sheet where you
  describe your day, pick an example, or tap **Speak** on Android to dictate.
  The draft comes back as timed blocks with kinds you can remove one by one.
- **Bring your own key.** Presets for Google Gemini, OpenRouter, Groq, local
  Ollama and any custom OpenAI-compatible endpoint. The key is stored only on
  this device (`lockin.ai.v1`), never synced, and nothing is sent until you
  tap **Draft my day**. Android requests go through the native bridge so
  browser CORS does not block them.
- **You stay in control.** If the day already has blocks, choose **Replace
  day** or **Fill empty gaps**; applying is one tap and can be undone. Errors
  keep your text and never write a partial plan.
- **Privacy doc updated** to describe the opt-in request and local key.

### Plan page fixes and manual planning

- **The page no longer rebuilds every 30 seconds.** The clock now just moves
  the now-line; a full repaint only happens when the day changes or a block
  edge is crossed.
- **Repeat weekly can be undone**, and toggling a weekly block updates every
  weekday section that lists it instead of leaving stale rows.
- **Faster manual planning:** tapping an empty slot on touch opens a new block
  pre-filled with that start time and a one-hour end; an empty day shows a
  clear **Plan with AI** / **Add a block** card; a **Today** chip jumps back
  from other days.

## 3.4.0 - 2026-12-19

### Widgets follow your Appearance, and the landing page tells the story

The home-screen widgets no longer carry their own themes. Every placed widget
now wears the app's **Appearance** — its look and accent — and the Plan widget
still chooses its shape.

- **One look and accent everywhere.** The four looks and six accents in
  Appearance (Study, Warm, Nocturne, Momentum; Lime, Brass, Violet, Amber,
  Cyan, Rose) paint every placed widget at once, and a Dim canvas turns them
  warm. Widgets already on the home screen keep their place and adopt the
  saved look; old per-widget themes are read once and folded in.
- **A shared configure screen.** All six widgets — Today, Exam, Next block,
  This week, Screen time and Plan — open the same sheet with a live preview.
  The sheet now points to Appearance instead of offering a separate theme, so
  widgets on one home screen cannot drift apart. The Plan widget keeps its
  **Timeline** and **Focus** styles.
- **The Plan widget, rebuilt.** It reads the day top to bottom: a header with
  the date, a panel for the current block, the rest of the day's blocks, and a
  footer for what comes next. **Timeline** lists the day with the current
  block lit; **Focus** gives the current block the stage and the neighbouring
  blocks the lines underneath.
- **It fits the cell you gave it.** Rows are chosen from the widget's height —
  two in a short cell, up to eight in a tall one — instead of one fixed list
  with dead space. While a block is running the widget refreshes each minute;
  removed from the home screen, it stops ticking.
- **The lock-screen pop-up can be skipped.** You → Plan → **Lock-screen
  pop-up** turns off the full-screen takeover without silencing anything: the
  notification and the tone still arrive at every block start. Off means "tell
  me, don't take over the screen", not "stay quiet".
- **The landing page on phones.** The hero hands off smoothly into a pinned
  story, every section scrolls with motion tied to its place on screen, and
  reduced-motion phones stay still. The widget preview on the page switches
  the same looks, accents, canvas and Plan style the app uses. A WebGPU
  backdrop on the hero is optional and falls back to the CSS artwork.

## 3.3.1 — 2026-12-14

### Plan alerts actually ring now

3.3.0 shipped a plan-alert switch that did nothing on Android. Two faults stacked:
the bridge checked every alarm for a type Capacitor never passes, so the list came
back empty and each sync cleared the device instead of arming it; and nothing ever
pushed a sync unless the app was being backgrounded, which on Android happens
without a browser event. Alerts fire with the app closed, the screen off and the
phone rebooted.

- The queue is armed at launch, after every plan edit, every ten minutes while the
  page lives, and on every pause hook. Launching the app no longer cancels it.
- The receiver stays quiet while Lockin is on screen (the in-app card owns that
  moment) and rings whenever the UI is not: background, locked, killed.
- A reboot, a clock fix or a flight no longer moves alarms: the wall-clock time is
  stored with the instant and Android recomputes it.
- **Dismiss** on the lock-screen card closes the card and leaves the notification
  standing as the record. **Start** and **Skip** clear both.
- Settings → Plan gains **Armed** (`12 · 14:00`) and **Test**, which fires one real
  alert fifteen seconds out through the same receiver.

### Under it

- Upgrading no longer turns plan alerts off: an explicit switch is the user's
  answer, and only a document without one inherits the old beta flag.
- A blocked channel or app-level notifications-off is recorded instead of swallowed.
- The reminder channel is quiet for new installs; a widget failure can no longer
  cost an alarm; two alarms in the same minute each keep their own text.
- Plan: painting next to a block of the same activity keeps the merge; a resize at
  a column edge no longer jumps twelve hours; a whole-day block is saved as
  23:59 instead of being rejected silently; a skipped block still hides but the
  day keeps the rest of its edits.
- PDF: a full six-block week keeps its lossless payload (the reader used to give up
  past 4 KB), reversed time ranges are rejected instead of stretched, an overnight
  block is seen by overlap detection, and the import count reports what was saved.
- Blocks keep their wall-clock end across a DST change.
- Every day no longer deletes a weekly block that is switched off.
- The daily-target nudge marks the day only when the notification was actually shown.
- Quick Settings tile opens Focus after unlocking, the timetable widget's "+N more"
  count is right and its now-marker no longer freezes, Back on the alert card works
  under predictive back, and tapping the tab you are already on no longer stacks a
  history entry.
- "Start fresh here" (and a boot from an unreadable file) no longer lets the next
  sync tombstone the account's cloud copy; a sync that finishes after an account
  switch no longer merges the old account's rows into the new one.
- Rescheduling builds the new queue before cancelling the old, so an interrupted
  sync cannot leave the phone with no alarms. The update-ready notification stays
  tappable when the installer cannot open.

## 3.3.0 — 2026-12-13

### Your own activities

The brush row now takes new brushes. **+** opens a name-and-kind sheet: type
"Gym", pick Other, and Gym sits in the row next to Study, Classes and Sleep.
Saved activities are first-class — they paint blocks with their own name and
kind, they survive a restart, and **Remove** takes one out of the row without
touching the blocks already painted with it. Two activities with the same name
and kind are the same brush, so the row never grows twins.

### Every day

The editor has a third scope. **This day** stays a one-date change, **Every
Monday** (and the rest) stays the weekly template, and **Every day** writes a
block that repeats all seven days — the plain truth for a sleep block or a
morning routine. The Days row also carries **Every day** and **Clear**, so a
whole plan can be set in one tap.

**Same every day**, under Repeat weekly in the copy sheet, turns the day you are
looking at into the seven-day plan in one step: old weekly templates, their
one-date stand-ins and this day's skips go, separate dated blocks on other days
stay, and **Undo** puts it back.

### Alerts you can see

Turning plan alerts on used to hide in a settings row. When alerts are off, the
day header now says so in a lime callout with one filled **Turn on** button; when
they are on, a quiet **Alerts on** chip sits beside the day title and opens alert
setup. A paused plan says that instead.

### Plan as a PDF

**Save as PDF** writes one A4 landscape page — the week, or just the day, in
light print colours with a legend and today marked. No library, no fonts to
fetch: a hand-written PDF that opens anywhere, prints on one sheet, and carries
the timetable inside the file.

**Import a PDF** reads it back. A Lockin PDF comes back exactly, because the
blocks are in the file; a school or timetable-app PDF is read by its weekday
headers and time rows. Either way you review what was found — every block
ticked, kind guessed from the subject, an overlap warning — choose **This week**
or **Every week**, and add it. Import never writes outside the week on screen,
and **Undo** removes everything it added.

### Timetable widget

A 4×4 home-screen widget shows today's plan: six rows, a colour bar per kind,
the block happening now marked, **+N more** when the day is longer, and the next
block when the day is empty. It reads the facts the app already pushes and
redraws itself at each block boundary, so it is right without opening Lockin.

## 3.2.0 — 2026-12-13

### Plan, painted

Plan is a day you draw instead of a list you fill. Pick a brush and drag across
the grid: fifteen-minute squares, two twelve-hour columns, and one atomic answer
per gesture, so a drag that changes its mind still lands where the hand stopped.
Drag a block to move it, drag its upper or lower edge to make it longer or
shorter, tap it to open the full editor. **Erase** is the same gesture with
nothing in your hand.

Brushes are the day's own blocks — the weekly template first, then a few quiet
defaults — so painting Study at 16:00 carries the alerts, reminder and lock that
Study already has. A brush is never a new settings page.

A block that crosses midnight shows as two dashed segments, one at each end of
the day: the evening piece on its own date, the morning carry from yesterday.
Both open the editor and both can be painted over. Overlaps are allowed, as they
always were, and the weekly plan is never rewritten by a day edit: a touched
weekly block becomes a dated stand-in, and **Reset this day** puts the template
back.

On a phone the grid is the same grid. The brush row is one quiet line that
scrolls, **Brush on** turns the day into a drawing surface, and **Brush off**
hands dragging back to the page. With a finger, exact times and resizing live in
the block editor.

### Kept

Copy a day, repeat it, the weekly plan, daily minimums, the bedtime nudge,
per-block start and end alerts, app lock and phone lock — all still here, all
still per block.

## 3.1.0 – 2026-12-12

### Plan

Plan is one day at a time: a Monday-first week strip, the day's blocks in order,
and the gaps between them as tappable rows. One tap edits a block or fills a
gap; the sheet can apply the change to this day only or to every weekday. A
Weekly plan sheet holds the repeating template, and a day can be copied to
other dates (with Undo) or promoted to the weekly plan.

Each block carries its own start alert, end alert and reminder, plus an optional
Sleep/Study tag, an app lock, or a phone lock. Apps block at the block's start;
the full phone only locks after **Start session** is tapped. End alerts are
quiet, the bedtime nudge appears only when tomorrow is open, and optional daily
minimums show planned sleep and study without pretending to measure focus.
Alerts left beta: the first-run plan asks once and the switch stays off until
you turn it on; alerts ring while the web app is open, and use exact alarms in
the Android shell when it is closed.

### First run

The tour now ends in a plan instead of a timer. After the exam and the daily bar,
**Plan your day** asks for a wake time, a sleep time, when study starts and how
long it runs, then asks whether that answer is the same every day or different
by weekday. Weekday mode keeps a time per day, with one tap to copy the open day
over the rest; study can be set to none for a rest day. The answers become
ordinary weekly blocks, so everything on the Plan page can still change them.

The last screen asks for every permission in one place, with one **Allow** per
row and a single **Allow all** that walks the missing ones in Android's own
order. Nothing is requested before that screen, and skipping any of it leaves a
working clock. The old first-session length and hold questions are gone; both
settings still live where they belong, in Focus and You.

## 3.0.0 – 2026-12-11

### A room, not a dashboard

The app has a visual system instead of a set of screens. It is built on four
looks — **Study**, **Warm**, **Nocturne** and **Momentum** — and six accents,
chosen in Settings and carried across devices with the rest of your settings.
Study is the default: paper-warm, an italic serif for the things you say to
yourself, and one frosted surface per screen instead of a stack of cards.

### Home

Home is now a greeting, a ring and what is next. The date sits small above an
italic line, the daily target lives inside a single frosted hero with a hairline
progress ring, and the block after this one, the week strip and everything you
already finished today sit underneath it, in that order. The number is the same
number; it no longer shares the screen with four other panels.

### Focus

Focus keeps the timer and the subject in balance instead of stacking them: the
start action stays pinned within thumb reach, and a compact pass at 320×568
drops the decoration rather than the controls.

### Settings

Settings is grouped hairline panels. Each look has a live preview and an accent
dot, the theme is a three-way segment again, and the Android permission notes
collapse to one line each. Nothing gained a step.

### A dock that floats

The tab bar is a floating, icon-only pill that keeps the safe-area spacing, the
tab dots and the `data-nav` contract every view already relied on. It sits over
the content rather than in a band at the bottom, so a long list ends under the
thumb instead of above a gap.

### App names get a mark

The browser build drew a letter badge for every app because only Android has
launcher icons. Fifteen common apps now ship brand tiles as local SVG data URLs,
so the trial, Screen time, the blocking sheet, the top-app tile and the
walkthrough read as the app itself. Anything unknown keeps the letter badge, and
a real launcher icon still wins when there is one.

### Fixed

- Share cards follow the active look instead of the old fixed palette.
- The focus ring keeps its inset at 200% text, and the design floors now cover
  320–390 px for every new surface.

## 2.3.0 – 2026-12-02

### Plan alarms move to beta

The alarm engine is no longer part of the app. It lives behind **You → Beta
features**, off by default for everyone, including people upgrading. With the
switch off a block is a plan entry only: no ring, no reminder, nothing to
configure. Turn it on and the block editor gets **Alarm at start** and the
reminder back, the engine loads, and the Android queue is seeded again. Turn it
off and the queue is cleared once. The daily target reminder is untouched — it
was always a separate feature and now has its own file.

### The first run is shorter

The web tour no longer includes the app picker, which only Android can honour.
The film moves at 220 ms a scene instead of 480, the installed-app list is read
while you are still typing your name, and every personalisation step has a
**Skip** beside the counter. The permissions screen asks for two things, not
three; exact alarms belong to the beta.

### The landing page stops hiding

The headline paints on frame one instead of rising into place, the story steps
finish leaving before the next arrives, and the screen-time demo is drawn on one
honest scale — including the 3 h 05 day the old chart quietly called under the
goal.

### Faster where it is felt

Tab switches no longer animate; pushing into a detail screen still rises in
200 ms. Updates download in the background and ask before they reload, instead
of reloading the page under a live session.

### Fixed

- Fourteen app modules, including the whole Phone tab, were missing from the
  offline precache. The list is now generated from the tree and a check fails
  if it drifts.
- `npm run android:build` kept only the first non-flag argument and dropped
  every Gradle flag. It forwards all of them now, and defaults to
  `assembleDebug` only when no task is given.
- The Android asset merge deleted the self-check files from the developer's
  source tree; it now removes them from the task's own output.
- `npm run release:doctor` checks the keystore, `google-services.json` and the
  five workflow secrets before a tag does.

## 2.2.2 – 2026-11-25

### Less on the page, same app underneath

A quiet pass over every screen: nothing was removed that does anything, but
each screen says one thing fewer.

- **Settings rows are a title and a switch.** The target, Pomodoro, wake lock,
  notifications, alarms, theme and Android permissions no longer explain
  themselves twice; the Android card's six long permission notes are one line
  each. The You hub and the Phone hub are six and four one-line rows, with the
  footer tagline and every row subtitle gone.
- **Home is the greeting, the number, one action.** The date eyebrow and the
  next-block kicker are gone; only a live block says **In a block**. Progress
  keeps one quiet `Progress ›` on the note line, so the record has a door without
  a second control competing with the number.
- **Plan stops narrating.** The master switch reads **Plan on** instead of
  `3/3`; past blocks leave an empty state column instead of a **Done** pill on
  every row; Tasks drops `Today & tomorrow` and the second long date.
- **Phone and Screen time keep the number, drop the commentary.** The Phone
  hub's **Most used** preview is gone (the full per-app list is still on Screen
  time), as are the average in the chart foot, the day counter and the trailing
  demo paragraphs.
- **One reminder, not two.** The in-app daily-target toast is gone; the system
  notification still arrives once a day while the target is short, and the day
  is still marked so it cannot fire twice. The setting is now **Daily
  reminder** / **Reminder time**.
- **Empty Plan reads at full size.** The headline had been rendered as a 12px
  card heading by a specificity bug; it is now the intended 24px sentence.

## 2.2.1 – 2026-11-25

### A pass over the whole app, screen by screen

- **Home fills the phone.** The greeting, the number and the next block share
  the view instead of collapsing into its top third and leaving the bottom
  half empty.
- **Focus has one centre.** The length card and the Session row float as one
  group between the heading and the Start button; the armed screen centres its
  card, gives **Not yet** a real button, and makes the intention line the
  page's heading instead of a bare paragraph.
- **Blocks read time the way the labels do.** The editor's time fields are
  24-hour everywhere, whatever the phone's locale: type `930` and it becomes
  `09:30`, type `0930` and it becomes `09:30`. Day sets compress to ranges, so
  `Mon · Tue · Wed · Thu · Fri · Sat` is **Mon–Sat** and no longer wraps
  mid-row.
- **The undo pill leaves with the session.** Starting a session and walking to
  Phone, Screen time, You or any settings page no longer finds the pill
  floating over the page it does not belong to.
- **Smaller truths.** A zero-minute day on Progress is a flat line instead of
  a hairline that read as a gap; a session-sheet note is small and muted
  instead of full-size body text; **More** on Phone is a link, not underlined
  like a web page.

## 2.2.0 — 2026-11-24

### Plan

- **One Add, one empty state, two views of the same list.** Schedule is now
  Plan: the header carries a single **+**, so adding a block never depends on
  which segment is showing. With nothing planned, the page is the day ring and
  one sentence about what a block does; the + appears once there is something
  to add to.
- **Today and Blocks, both full width.** The switch is a 44px segmented
  control under the heading, and the chosen view survives a trip to another tab
  and back. The next block is one line with a live countdown instead of a
  hero, and the master switch reads **Plan on · 3/5** — the same words as the
  screen.

### Focus

- **The clock, and one row for everything else.** The screen is the length, the
  presets and one Start. Mode, hold and tasks moved into a **Session** row that
  states the current answer (*Timer · Gentle · 2 tasks*) and opens a sheet with
  three full-width decisions: Mode (Timer/Pomodoro/Stopwatch), Hold
  (Gentle/Room) and Tasks. The sheet is the only place that changes them, so
  there is no toggle strip above the Start button and nothing to read twice.
- **A stopwatch is a different page, not an empty dial.** Choosing Stopwatch
  hides the length card entirely; choosing Pomodoro restores the focus/break
  rows and the two Pomodoro presets. A task added inside the sheet appears in
  the chip list immediately, so it can be picked in the same breath.
- **"Strict" is "Room" everywhere.** The running screen, its rules list, the
  ending note and every hint use the one word the session sheet offers.

### You

- **Six rows, one line each.** You is a profile card and a plain list:
  Appearance, Focus, Android, Account, Data and About. Each row says what is
  behind it. The duplicate Progress row is gone — Progress has its own page,
  and Home links to it.
- **The daily target moved to Focus.** Target, manual focus time, Pomodoro,
  plan alarms and the check-in nudge sit under You → Focus beside Screen wake;
  notifications, permissions and widgets sit under You → Android. Appearance
  is its own row, and the old device card is gone.

### Phone

- **Screen time is on Phone.** The unused hub is now the phone side in one
  place: today's screen time at the top, then App blocking, Daily limits, Kiosk
  and the Screen time widget. Each is a page with a back row, so the hardware
  back gesture and the row mean the same thing.
- **Distractions folded into Blocking.** The preset rows live at the bottom of
  the App blocking page instead of a fifth, near-identical screen; an old
  `?section=distractions` link lands on Blocking.
- **Phone, not Control.** The hub, the permission copy, the walkthrough's
  closing pointer, the screen-time explanation and the Android docs all use the
  tab's name.

### Home

- **One number, one Start, one next.** Home keeps the greeting and the exam,
  today's focus minutes with their one Start, and the next block. The share
  button and the week strip moved to Progress, where the week has room to be
  read; the hero's label row carries a **Progress ›** link, so the record is
  still one tap from the number it belongs to.

### One name per thing

- Schedule → **Plan**, Study Mode → **Focus**, Control → **Phone**, Strict →
  **Room**, Settings → **You**. Every title, empty state, hint, reader label,
  code comment and doc line was swept for the old words, and the
  "schedule blocks" copy now reads as "plan blocks".

## 2.1.0 — 2026-11-23

### First run

- **Six scenes instead of eight, and the last one starts a session.** The tour
  now asks for a name, the exam and its rough month in one scene, the daily
  bar, the apps that steal the evening, and a recap. The recap carries the
  hold (Gentle or Room) and the length of the first session; *Start 25 min*
  opens Focus with that length already chosen. The separate account scene is
  gone — Google sign-in lives in You — and the demo session is gone too.
- **Permissions come last and can be skipped.** Notifications, exact alarms
  and app blocking sit on one screen, each with live status and a link to its
  system setting. *Skip for now* goes home with the setup already saved.
  Usage access and full-screen alarms moved to You → Android, where the
  feature that needs them asks.
- **The app picks are a draft until you leave.** Every tap is remembered, so a
  killed app resumes where it stopped, and a replay that changes nothing
  cannot wipe the blocklist that is already saved. Picking YouTube offers the
  study-library switch in the same scene.

### App picker

- **Search by the name people use.** One matcher now serves every picker in
  Phone and the tour. It folds case, accents and punctuation, matches each
  word against the label and the package, and expands a small set of everyday
  synonyms — so *phone*, *dialer* and *call* all reach the Google Phone app,
  and *browser* reaches Chrome. Exact and prefix hits rank above a match
  buried in a package name.
- **The dialer, launcher and Settings are visible again.** They were hidden
  from the blocking picker, which made *phone* return nothing on a phone whose
  default dialer is protected. They now appear as disabled rows marked
  *Never blocked*, which is what the service already enforced.

## 2.0.1 — 2026-11-23

### Study only

- **Shorts shelves are gone, thumbnails too.** Search and channel pages draw a
  Shorts shelf as a grid of lockups, and 2.0.0 only hid the Shorts tab and the
  player. The whole shelf now leaves with its header, and any row, chip or tab
  that points at a Short is hidden in the same pass. The player redirect stays
  as the second line. The desktop extension gets the same fix.
- **The YouTube app opens the study surface.** With the accessibility service
  on, seeing `com.google.android.youtube` come to the front opens the app's own
  gated YouTube instead — the list and floor travel with it. Closing goes home
  rather than back into the app that was just replaced, so it cannot loop. The
  service reads the package name only, as before; with it off, the app is
  covered as a whole app, and the permission copy only promises it with app
  blocking on.

## 2.0.0 — 2026-11-23

### Study only

- **Education counts.** A video now opens when its channel is on your list
  **or** YouTube labels it `Education`. The label is the creator's own, read
  from `meta[itemprop="genre"]`; it is still a list plus a label, never a
  classifier. A category that is present and not `Education` still gates. The
  label is the fourth read, beside the path, the channel link and the duration;
  the trust page, `docs/privacy.md` and `docs/permissions.md` say so in the
  same release.
- **247 channels ship, and most are Indian.** JEE, NEET, UPSC, board and
  school channels join the international courses — Physics Wallah, Vedantu,
  Aakash, Allen, Unacademy, ExamFear, Khan Academy India, NCERT and the rest.
  `STUDY_LIST_VERSION` merges the new list into a stored one once, after which
  your removals stick.
- **Search shows everything.** Result rows are no longer hidden by channel, so
  a lecture from an unlisted but Education-labelled channel is findable. Only
  Shorts rows are hidden; the watch page makes the real decision.
- **The phone has it too.** Study & focus opens an in-app WebView
  (`m.youtube.com`) with the same rule: Shorts, the home feed and the Shorts
  tab are gone, the four-minute floor holds, and a blocked video gets a
  one-screen gate with the reason and a way back. The YouTube app itself
  cannot be inspected — this is the surface the app can honestly gate.

### The Room

- **A timed strict session is a room.** It pins the phone to Lockin, refuses
  to pause, and counts **0** for the whole session if you leave early, end it
  by hand, or force stop the app. A stopwatch is never a room. The end sheet
  says *End and void*, the running screen says *Room — no leaving*, and the
  dialer allowlist stays.
- **The void is visible, not silent.** A process that starts and finds a room
  it did not finish leaves one `voided` row with the reason; history says
  "Left before the finish" and the day total does not count it.

### Keep installed

- **One switch, only where Android allows it.** With device owner set, Lockin
  blocks its own uninstall button. Every other phone sees the truth:
  *Android only lets a device owner block uninstall*, with a link to the setup
  guide. No fake badge. The browser cannot prevent its own removal either; the
  trust page says so in one sentence.

### Focus

- **One primary action, fewer lines.** The default screen is the length, five
  presets and Start. Pomodoro, stopwatch, strict and tasks moved to one quiet
  row that remembers your choice. Borders go where spacing already groups;
  the dark and `dim` themes stay, the 12 px floor stays, lime stays sparse.

### Fixed

- **An old cloud copy can no longer delete a setting.** Cloud sync treated
  every key missing from an incoming settings slice as a deletion, so an older
  device could erase `settings.study` and blank the Study & focus screen. A key
  the incoming slice never mentions is now kept, marked dirty, and pushed on
  the next cycle.

## 1.35.0 — 2026-11-22

### Study only

- **YouTube becomes a library.** One switch in options hides Shorts, the home
  feed, comments and the watch-page rail, and gates a video by its channel.
  Only long-form from a channel on your list opens; the default floor is four
  minutes, so a clip cannot become the session.
- **A list, not a classifier.** The shipped list is a set of channel handles you
  can edit. An unknown channel is gated with one button to add it; a video
  whose channel or length cannot be read fails open rather than guessing.
- **The browser reads three things.** The path, the `href` of a channel link,
  and the player's duration number. Never a title, description, comment, search
  text, input or history. The trust page and `docs/permissions.md` say so, and
  the content script is registered only while the switch is on.
- **Shorts stay blocked.** Study-only forces the YouTube Shorts rule even when
  the general shorts toggle is off, and a five-minute pass does not unlock it.
- **The panel says it.** A single line shows the channel count and the floor,
  and options has the channel list, the floor stepper and a restore button.

## 1.34.0 — 2026-11-22

### Hold

- **Friction before a block lifts.** Releasing a manual block is now a short
  ceremony: an optional one-line reason, a hold (1.5 s by default), a
  10-second cooling-off with a live countdown, then the release. All three are
  switchable in options; a strict session skips them entirely and says only the
  phone can end it.
- **The reason stays here.** One line, 80 characters, trimmed. The last three
  are shown back in options and never uploaded. The blocked page and the panel
  share the same sheet.
- **A manual block gets a band.** While a block is running the panel shows its
  countdown and the one way out, instead of hiding the state in a row.
- **What this sees.** A new trust page lists, in plain words, the hostname and
  the time the extension reads, the policy it holds, and what it never sees:
  page text, input, history, other tabs. Options links to it.
- **Private windows are out of scope.** The manifest is
  `incognito: not_allowed`. The extension cannot block or measure a private
  window, so it does not claim to.

## 1.33.0 — 2026-11-22

### Quiet

- **Keep the tool, remove the feed.** Six families — YouTube, Instagram, X,
  Reddit, Facebook, TikTok — each with a switch in options. Quiet hides the home
  feed, the Shorts shelf, the watch-page rail, the Reels and Explore links, the
  aggregate subreddits and the For You feed, and leaves search, a profile, one
  video, DMs and a specific subreddit alone. It is CSS only: no page text is
  read, nothing is injected into the page, and an unmatched selector hides
  nothing, so a site redesign leaves the page whole rather than blank.
- **The filters are generated, not written by hand.** `shared/core/cosmetics.js`
  is the registry; `npm run cosmetics` writes one file per entry and
  `npm run check` fails on drift or a stray file. A selector may hide a shelf
  but never `html`, `body`, `main` or the page root.
- **Block one site, not the list.** “Block this site” in the context menu and
  the blocked page's 25-minute block now stamp `until` on that host instead of
  adding it to the policy permanently. `lock off` releases the global block and
  every per-site block in one go, and a per-site block outranks a schedule in
  the reason it reports.
- **One line in the address bar.** Type `lock` in Chrome's omnibox:
  `lock yt 25`, `lock reddit.com`, `lock off`, `lock focus 45`. Aliases cover
  the six families, a pasted URL is reduced to its host, and the default is 25
  minutes, clamped to 1–240.
- **Keyboard.** `Ctrl+Shift+L` opens the panel, `Alt+Shift+B` blocks the current
  site for 25 minutes, `Alt+Shift+F` starts a 25-minute focus. The context menu
  starts a session too.
- **Honest diagnostics.** Options reports how many filters are installed, the
  day the selectors were last read against the sites, and any registration
  error, next to a prefilled “a filter broke” issue link.

## 1.32.0 — 2026-11-22

### The browser becomes a peer

- **One live space.** `spaces/{uid}` carries the session, policy, settings,
  profile and schedule; one document per day and one per device join it.
  Every surface writes only its own slice and `merge.js` resolves conflicts per
  key. The account tree stays the private archive.
- **The extension is not a widget any more.** Chrome 114+ opens a full **side
  panel**: the same session card, day split, schedule line, site list and
  device row the phone shows. It starts and ends the same session, edits the
  same policy, and files its measured time into the same day. Chrome 110–113
  keeps a compact popup built from the same bands.
- **One rule engine, one compiler.** The browser's DNR rules are now compiled by
  `shared/core/rules.js` from `shouldBlock()`, so an unchecked site, a live
  session, a schedule block, a spent allowance and a Short all agree with the
  phone. A five-minute pass and a 1,000-rule budget are part of the compiler.
  An unchecked site now wins over the shorts toggle instead of being redirected
  by it.
- **The extension key.** A second secret, hashed into `spaces/{uid}/private/pair`,
  lets the browser write through a token-guarded inbox without gaining read
  access to the hash. The pairing code still only reads. Rotating the code
  rotates the key; “Delete everything” unlinks the browser so it cannot publish
  a blank policy over the phone's list.
- **Browser rounds count as focus.** An ended browser session is published with
  its exact seconds; the app appends it to the focus history by id, so a round
  taken in Chrome lands in the same day and the same streak as one taken on the
  phone. The extension never writes `focusMin`.
- **The blocked page tells the truth.** It repeats the actual reason (manual,
  schedule, session or limit), counts down a real deadline, offers a
  five-minute pass outside strict sessions, and refuses the pass mid-session.
  Holds end a session the same 1.4-second way as the app, with a keyboard
  fallback; strict sessions can only be ended on the phone.
- **Options is a real page.** Policy, schedule, session, devices, diagnostics
  and about, with a typed delete confirmation, pairing and re-pairing, theme
  (`dark` / `dim`), and a diagnostics view of the compiled rule count and the
  last sync.
- **No white theme.** `light` became `dim`, a warm charcoal (`#121311`) that is
  still dark. `color-scheme: dark` and an inline canvas stop the white flash
  while a webview paints. An old store that picked `light` is migrated to `dim`.
- **Honest about sync.** MV3 forbids remote code, so the extension has no
  Firebase SDK and polls the space (about 30 s, days and devices about 5 min)
  instead of claiming realtime. `docs/permissions.md` now lists every
  permission, every network path and the per-site time a paired browser
  uploads.


## 1.28.0 — 2026-11-20

### Focus, in three numbers

- **A Pomodoro is focus time, break time and rounds.** One focus length, one
  break, one cycle count, all in the same card as the length — not five separate
  settings. `25-5` and `50-10` are one tap, and the steppers reach anything else.
  The card promises the whole chain before you start: 3 × 25 with a 5-minute
  break is 85 minutes, because the last round has no break after it.
- **The chain is decided in one place.** `afterRound()` owns what happens when a
  round ends, and both numbers are frozen into the session when it starts, so
  opening Settings mid-session cannot move the finish line. An old store keeps
  its short break and gains the default three cycles.
- **Sessions have a voice.** Starting, a banked round, the end of a break and the
  end of a session each get a short chime from the same engine as alarms —
  rising to open, two notes to turn a round, the two reversed when focus resumes,
  a settling fall to finish. The existing alarm-sound switch mutes all of them,
  and a discarded first-20-seconds session stays silent.
- **The hold closes a real ring.** The intention control now draws an SVG circle
  with a round cap instead of a masked conic gradient, and the hold is 900ms
  instead of 1500: the ring meets, the lock lets go, you are in. A haptic marks
  the press and the close; `prefers-reduced-motion` keeps the ring — it is
  feedback — and drops the fade, the scale and the press transform.
- **Settings follows.** The Pomodoro card is break + rounds instead of short +
  long, and the action pages no longer promise "three rounds".
- **Fixed:** the primary button kept the old length after a preset or stepper
  changed it. It now reads the number it will start, including the round count.

## 1.27.1 — 2026-11-20

### A shelf of tags

- **`/actions/` is a catalogue, not a stub.** Two groups — start a session, open
  a screen — with the exact link to write on every row. Stopwatch, Focus, Focus
  25, Focus 50, Pomodoro, and all six screens.
- **The tag can carry the choice.** `/actions/focus?min=25` opens with 25 already
  in the stepper, and `/actions/open?to=schedule` lands on Schedule with that row
  marked as the current one. A scan needs no tap at all; the page is still there
  to change it or to install the app.
- **Pomodoro is its own action.** `lockin://pomodoro` starts the round chain
  directly, the same way a block does, and shows `round 1 of 3` from the first
  second.

## 1.27.0 — 2026-11-20

### A tag that starts the clock

- **An NFC tag can start a session.** Write `lockin.surge.sh/actions/stopwatch`
  with any NFC app, hold the phone to the tag, and Android opens Lockin with the
  stopwatch already running. `/actions/focus` starts a timed session instead, at
  the length you choose on the page, and `/actions/open` only opens a screen.
  Nothing to enable in the app: the APK registers `lockin://` at install, so
  there is no App Links verification, no `assetlinks.json` and no `NFC`
  permission.
- **The tag holds https, not the app link.** A phone without Lockin opens a real
  page — the action, the length picker, `Start`, `Open the app`, `Install the
  app` — and the page then hands off to `lockin://`. The buttons are already on
  screen; the hand-off is one attempt on load, not a spinner that might leave you
  with nothing. A `sessionStorage` flag keeps the back gesture from reopening the
  app in a loop, and `?noauto=1` previews the page without the hand-off.
- **A link can start, never end.** `Actions.java` maps the URI to a route through
  a whitelist and is the only parser; anything else opens the app and does
  nothing. A live session is never replaced, strict mode arms the intention ring
  instead of starting, and the first-20-seconds undo still applies. The link is
  cleared from the intent once read, so a recents recreation cannot replay it.
- **The pages are the app's instrument.** Near-black canvas, one lime accent,
  Inter and Geist Mono, 44px targets and nothing under 12px. `/actions/` lists
  the three verbs; an unknown path gets a quiet 404 that points back.

## 1.26.0 — 2026-11-19

### One widget, your voice, and a share that is already there

- **Share today opens with the image.** The card used to wait for fonts and a
  logo after the sheet slid up, so the first second was a blank frame. Fonts are
  now shipped with the app, warmed before the button is pressed, and the card
  itself is built ahead of time and cached for a minute. The sheet paints a
  finished 2160×2160 image instead of a promise of one.
- **The screen-time widget is one widget that grows.** Place it at 2×2 and it is
  today's minutes and the busiest app; drag it taller and real app marks, names
  and times appear one row at a time. It still reads Android's usage service
  live, redraws every fifteen minutes and at midnight, and a tap opens the detail
  screen.
- **Each widget keeps its own style.** Adding one asks for **Dark** (white text)
  or **App themed** (green on the same dark surface), and the choice is stored
  against that widget's id — two on the same home screen can differ. Change it
  later from the widget itself or from Control → Screen time widget, which now
  lists what is placed and toggles each one.
- **The screen-time screen shows the apps.** Real icons, up to eight apps for the
  selected day, and a card for the whole range — the total per app across the
  seven or thirty days, not just today. The chart gets an average line, and the
  month view reads as thirty days instead of thirty labels.
- **The trial shows the shape of a month.** Thirty days of history used to be
  one real week followed by twenty-three empty bars. It now loops the demo week,
  so the chart you judge the app by looks like the month you would have.

## 1.25.0 — 2026-11-19

### Rooms, all-day cover, and a screen-time widget

- **Control is a hub.** The Phone tab is the number you came for plus five
  rooms — App blocking, Daily limits, Distractions, Kiosk, Screen time widget —
  each one its own page with a back row.
- **Blocking can run all day.** The blocking room asks *when*: **During focus**
  or **Always on**. Always on covers every chosen app without waiting for a
  window, and the wall says so instead of promising a countdown that does not
  exist.
- **Screen time can ignore apps.** Banking, calls, the camera: an ignore list
  removes them from the day total and the per-app rows, and the phone applies
  the same list to every usage query so the two always agree.
- **Every app row is an action.** Tap an app on the screen-time screen to ignore
  it from the count, give it a daily limit, or add it to the blocklist.
- **The screen-time widget.** Today's minutes and the app that took most of
  them, on the home screen. It reads Android's usage service live, redraws every
  fifteen minutes and at midnight, and a tap opens the detail screen.
- **Share today.** A quiet **Share today** under Home's number, and a Share
  button on the Progress today card.
- **Back is the app's back.** Android's gesture closes an alarm, closes a sheet,
  pops the screen you came from, steps a deep link to its parent, and only then
  leaves the app.
- **The card inside a room no longer repeats the room's name.** The heading is
  the room; the card starts with the control.

## 1.24.0 — 2026-11-18

### Quiet

- **Less furniture, same app.** Home is one page instead of three stacked cards:
  the number is the surface, the start button sits under it, and next-up and the
  week are hairline rows. Nothing on a screen competes with its one action.
- **The focus screen is one control.** The number, its ±, and the five presets
  live in the same card. Stopwatch mode drops the card entirely, because a
  stopwatch has no length to choose.
- **Tasks are on the screen.** The collapsed "Attach" row is gone; today's
  tasks and the add field sit under the length, where you can see them.
- **Targets can differ by weekday.** One everyday number, plus a **Vary by day**
  disclosure with seven rows. Days before the change are frozen first, so a
  target you set weeks ago never moves.
- **Settings says less.** Rows explain themselves; the paragraphs that repeated
  them are gone. Your profile is one row on the You screen, edited in a sheet.
- **The schedule switch left the next-block card**, where it never belonged, and
  now sits under it as the page-level control it is.
- **Fixed:** the Timer / Pomodoro / Stopwatch switch did nothing after the first
  paint — the sliding thumb shifted the button indexes and a tap threw before it
  could repaint. Same class of bug fixed in Settings → Theme.

## 1.23.0 — 2026-11-18

### Lockin says when Lockin has moved on

- **An update arrives as a note, not a surprise.** When the download page has a
  newer build, Lockin opens one sheet: what changed, a **Download** button and
  **Later**. Nothing is fetched until you ask for it, and the sheet never
  interrupts a running session or the opening film.
- **Download installs over this build.** Android's download manager fetches the
  signed APK from lockin.surge.sh and the system installer opens when it lands.
  Targets, schedule, streak and history are untouched — the new build replaces
  the old one, it does not move in next to it.
- **Later is quiet for three days.** The same version stays unmentioned until
  then; a different version still speaks up, and a manual check always answers.
- **Settings → About & updates** now shows the version you are on and a **Check
  for updates** button: up to date, or what is new.
- **The check is cheap and private.** One small JSON read at most every six
  hours, through the browser on the web and through the app on the phone. The
  release notes are packed from this changelog at release time, so the sheet,
  the APK and the download page can never tell different stories.
- **The browser build updates too:** the same sheet offers *Reload* instead of
  *Download*.
- The build now reports its own version (`app-version` in the page head), and
  `npm run check` fails if it disagrees with package.json, the service worker,
  Gradle or the extension manifest.

## 1.22.0 — 2026-11-18

### The widgets stop going stale

- **They keep facts, not answers.** The old snapshot stored a countdown and a
  "next block" string, so a widget could only be right on the day the app last
  ran. The app now stores the day it measured, the exam *date*, seven days of
  rows, fourteen days of block instants and the weekday targets — and Android
  does the arithmetic when it draws. Set an exam thirty days out and the widget
  counts down whether or not Lockin is ever opened again.
- **Midnight rolls over on the home screen.** A one-shot alarm at 00:01 redraws
  every widget and re-arms itself, exact when the system allows it and inexact
  otherwise — no new permission is ever requested for it. Manual clock changes
  and timezone changes redraw too, and a 30-minute period stays as a backstop.
- **The schedule flips at the real start time.** Two weeks of absolute block
  instants are stored, so a 16:30 block becomes "next" at 16:30, and when the
  lookahead runs out the card says *Open Lockin* instead of inventing one.
- **The week widget follows the window,** not the day the app last wrote: it
  sums the last seven days and counts the days that reached the target in force
  on each of them.
- **The Quick Settings tile** reads the same resolved facts, so its subtitle is
  today's, not last week's.
- **Upgrading over 1.19.x is safe.** An older snapshot has answers but no facts;
  every surface falls back to those answers until the app is opened once.
- Ten JVM tests cover the new date math — epoch days, leap days, midnight
  boundaries, weekday targets and snapshot resolution.

### Small surfaces

- The exam ring on Plan is calmer: the hour ticks and the glow are gone, the
  strokes are thinner, and the centre shows only the time — the next block is
  already named in the row below it.
- One back affordance on Screen time instead of two.
- Seven-day chart bars keep rounded caps at every height.

## 1.20.0 — 2026-11-18

### Type that reads, motion that answers

- **New type throughout.** Inter for the interface and Geist Mono for every
  figure, so numbers stop shifting sideways when a digit changes. Fraunces is
  kept for three places only — the first-run film, the landing page, and the
  Home exam countdown — and the italic `<em>` that was faking emphasis is gone.
  The five font files are subset to 175KB in total, down from 300KB across
  eight files.
- **One duration scale, three curves.** Press is 100ms, a state change 180ms, a
  view 200ms, a control 260ms and a sheet 320ms. Things that appear ease out;
  things that travel ease in-out; sheets use the drawer curve.
- **Segmented controls have a thumb that travels** instead of a border that
  snaps: Focus mode, theme, and the screen-time ranges.
- **The bottom sheet is grabbable.** Drag the handle or the title row and it
  follows your finger 1:1, rubber-bands upward, and closes with a flick —
  finishing the journey down from where you let go rather than snapping back.
- **Steppers repeat when held,** tightening from 90ms to 45ms after a dozen
  steps, with a short tick on each.
- **Surfaces rest flat.** Shadow is reserved for the sheet and the hint; both
  are glass. The tab bar dissolves into the page instead of cutting it.
- **Light themes are warm paper,** not an inversion of dark.

## 1.19.1 — 2026-11-09

### Screen time stops counting the home screen

- **The launcher is not an app you opened.** Android reports foreground time for
  the home screen, so the daily total was inflated and a launcher row sat near
  the top of the day. Every installed home screen is now filtered out of the
  total and the app rows, the same way Lockin's own package is. The lookup runs
  on each query, so changing your default launcher needs no restart.
- **The detail screen says what is left out:** foreground time from Android,
  minus the home screen and Lockin.

## 1.19.0 — 2026-11-08

### The clock stops losing your work

- **A stopwatch end keeps every second, even in Strict Mode.** Strict's forfeit
  is the round in progress — a stopwatch has no round in progress, so its run is
  never taken back. Fifty-four minutes now lands as fifty-four minutes.
- **The Focus setup is one hero, one action.** The decorative ring is gone: a
  large length readout with −/+ steppers, a fixed 10/25/45/60/90 rail, and the
  mode switch above it. Stopwatch hides the length entirely instead of showing a
  duration it will not use. Today's banked minutes sit on one quiet line.
- **Add focus time from Settings.** You → Study & focus → Add focus time writes a
  normal session for a chosen day, so the target, streak, Progress, sync and the
  widgets all count it. It shows as **added** in Recent sessions.

## 1.18.0 — 2026-11-07

### Less chrome, more room

- **Home now fits every phone.** The week strip's seven fixed columns were forcing
  a 347px min-content width, so Home ran off the right edge at 360 and 320. The
  chart, the grid and its children can shrink now, and each day is labelled in
  two letters instead of a full "Today".
- **The app says less.** Plan drops its duplicate time line and alarm summary,
  Today rows show end time and duration once, Progress loses the duplicate task
  card and streak pills, and recent sessions fold away after the first four.
- **You is a menu again.** Row descriptions and the profile explainer are gone;
  theme copy is one short line.
- **Focus hides what the web cannot do.** Strict mode only appears where the
  Android shell can enforce it.
- **Control's web card is one sentence** and two clear actions.
- **Four home-screen widgets.** Today (minutes against target), Exam countdown,
  Next block and This week. Each is a read-only mirror of the numbers the app
  already owns; pin one from You → Screen & alerts → Home screen.
- Home, Progress and Control copy tightened throughout; no functionality removed.
- Bumped to 1.18.0 (versionCode 280).

## 1.17.3 — 2026-11-07

### Design review: the floors hold everywhere

- **Every control reaches 44px.** Tick, delete, back rows, small buttons, chips, the
  exam line and the seven-day chart now have real 44px targets; where the glyph must
  stay small, an invisible box does the work.
- **Every label reaches 12px.** The opening film, permission actions, exam cards and
  month picks no longer run at 10-11.5px.
- **The opening film got the same floors.** All eight scenes were re-measured at 390
  and 375: no text under 12px, no control under 44px, no horizontal overflow.
- **One clock.** Home, Focus, Control and Progress all read 24-hour time from the same
  helper.
- **The Focus dial is a readout.** The one primary on Focus is the start button.
- **Named switches.** The master schedule switch announces what it controls.
- **The Home exam chip stays on one line**, truncating its name first at 375px.
- Bumped to 1.17.3 (versionCode 273).

## 1.17.2 — 2026-11-07

### The last of the QA pass

- **Screen-time charts fill their columns.** Percentage heights were resolving
  against an auto-sized track and collapsing to the 3px minimum; every bar now
  takes its real share of the chart, on the week and the month.
- **Muted text is readable in both themes.** The third text colour now clears
  4.5:1 on the canvas, panels and raised panels — dark and warm paper alike.
- **Dark is the default.** Fresh installs open on the near-black canvas; System
  and Light stay one tap away in Appearance.
- **“1 minute” reads as one minute.** The Focus start button, length presets and
  the Home suggestion no longer say “1 minutes”.
- Bumped to 1.17.2 (versionCode 272).

## 1.17.1 — 2026-11-07

### QA pass on the redesign

- **The exam line on Home shows its icon again.** It was appending the icon
  markup as text; the icon now goes through the same child helper as the rest
  of the app.
- **Detail screens name themselves in the browser tab.** Screen time and
  Progress had no tab of their own, so they kept the previous screen’s title.
- Bumped to 1.17.1 (versionCode 271).

## 1.17.0 — 2026-11-07

### Strict mode, held by the phone

- **A live strict session now has a foreground service.** `StrictSessionService`
  keeps the process warm with a quiet, ongoing notification for exactly as long
  as the session runs, and stops the moment it ends. It never starts on its own.
- **Device owner gets the hard lock.** Where Lockin is device owner, strict mode
  enters lock task with the user’s allowlist, disables lock-task escape hatches,
  and blocks uninstalling the app until the session ends. Without device
  ownership it falls back to screen pinning — which Android always lets the user
  unpin — and the Focus screen says so.
- **Reboot does not quietly end it.** If a strict deadline survived a reboot,
  `BootReceiver` reopens Focus so the web layer can restore the session and
  re-arm the lock. An expired deadline still fails open.
- **Split-screen and floating windows are covered.** The accessibility service
  watches window changes, counts visible app windows, and covers the whole
  surface when a second app sits beside an allowed one. It still reads no
  window content, text, node trees or keystrokes.
- **Smaller release APK.** R8 minification + resource shrinking are on, with
  keep rules for Capacitor, its plugins and the Lockin bridge. The self-check
  page and its 37 KB module are stripped from packaged assets instead of
  shipping to phones.
- Bumped to 1.17.0 (versionCode 270).

## 1.16.0 — 2026-11-07

### The Instrument — the whole app, rebuilt around one action

- **A new visual system.** Near-black canvas, two surfaces, one hero and one
  primary action per screen. Hanken Grotesk for the interface, Fraunces for the
  two places that deserve it (the Home line and the done screen), IBM Plex Mono
  for clocks and figures. Lime is reserved for the action that matters.
- **Five tabs, one job each: Home · Plan · Focus · Phone · You.** Progress left
  Settings for its own screen; Settings is now a short hub of four groups.
- **Home** answers “what now?” with today’s minutes against the target, the next
  block and the week strip. The strip opens Progress.
- **Focus** opens on a setup screen: timer or stopwatch, rounds and a Strict
  Mode switch. Strict mode blocks every app outside your allowlist, hides pause,
  and makes ending a long hold that forfeits the running segment — rounds you
  already finished stay banked.
- **Phone** leads with the week chart, today’s total and the top apps. **More**
  opens a full screen-time screen with 7- or 30-day ranges, per-day totals and
  each day’s app breakdown, including past days.
- **Progress** is a dedicated record screen. **Settings** is four grouped
  sections: Study & focus, Screen & alerts, Account & sync, Data & backup.
- **Light theme is warm paper**, not an inversion. Theme follows the system by
  default and remains switchable in Settings → You.
- **Fixes**
  - A schedule start marks its whole occurrence as fired, so a reminder due in
    the same lookback cannot ring “in 0 min” on the next tick.
  - Deleting cloud data resets the public-summary signature, so the next sync
    republishes instead of skipping.
  - Share previews are generation-guarded; a slow older render can no longer
    overwrite a newer one.
  - Settings removes every document listener on unmount instead of waiting for
    a later event to notice the card is gone.
  - Holding the end control through navigation is cancelled cleanly.
- Native usage now reports each day’s top apps for the last 30 days; older
  snapshots still fall back to today’s list.

## 1.15.1 — 2026-11-07

### Share the card, for real

- **Sharing now shares the image.** The share button sends the rendered card as
  a PNG through the Android share sheet (or the Web Share API where files are
  supported) instead of copying a caption. Download is the fallback.
- **A square card, drawn at 2×.** Today's card is 1:1 (2160 × 2160) with the
  status pill, ring, seven-day rail and credit redrawn at export size. The week
  card exports at 2160 × 2700.
- Bumped to 1.15.1 (versionCode 251).

## 1.15.0 — 2026-11-06

### On the home screen — widget and Quick Settings tile

- **Home-screen widget.** Today's focus minutes against the target, the current
  streak and the next block, on the launcher. It redraws whenever the app
  writes, and tapping it opens Lockin. `Settings → Android → Home screen → Pin
  widget` asks the launcher to place it where pinning is supported; otherwise a
  long-press on the home screen adds it.
- **Quick Settings tile.** A **Focus** tile opens the Focus setup screen — it
  never starts a session on its own, because the hold on the ring is the
  consent. The tile reads active while a session is running and inactive
  otherwise.
- **One snapshot, no second source of truth.** The store stays authoritative.
  The app mirrors minutes, target, streak, next block and live state into
  device-local preferences (`lockin_widget`) and native redraws both surfaces
  from that copy. Nothing here is synced or uploaded.
- **Route handoff.** A tapped tile now asks for any screen (`/focus`), not just
  Schedule; `MainActivity` passes it to the router on cold and warm starts.
- Bumped to 1.15.0 (versionCode 250).

## 1.14.0 — 2026-11-06

### Clean slate — daily targets replace the honesty log

- **The slip system is gone.** No slips, rescues, away detection, Honesty Log,
  earned exits or clean-day rules. Local `slips` and the old
  `settings.strict` / `minClean` / `exitGraceMin` keys are deleted by the store
  migration. The cloud `users/{uid}/slips` collection is deleted once per
  account on the first v1.14 sync; nothing is archived.
- **Daily target is the only judge.** A day counts when its focused minutes
  reach the target that was set on that day. `settings.goalHistory` records
  every target change, so a new goal never rewrites yesterday. Streaks, the
  Progress heatmap and the weekly card now count target days.
- **Study Mode without punishments.** Every session opens the intention screen;
  a ~1.5 s hold starts it. Ending is a ~1.4 s hold with no confirm sheet and no
  second gate. Minutes before an early end stay banked; under 20 seconds the
  session is discarded. Strict Mode is now just the full-screen room, wake lock
  and hold.
- **Start or skip the block.** Schedule alarms carry the occurrence identity,
  so the notification and the full-screen alarm offer **Start session** and
  **Skip today**. A skip is stored in `settings.blockSkips` and hides the
  occurrence from the next-block hero. Actions tapped while Lockin is closed
  are queued natively and applied on the next boot or resume.
- **Daily check-in.** One quiet notification a day (20:00 by default,
  adjustable, on/off) that says how much of today's target is left. It fires
  once and only while the target is still unmet. The pre-block reminder carries
  the same target line.
- **Share the week.** The share card now sums the last seven days: total
  minutes, target days, best day, top completed task and the current streak.
- **Lockin does not count itself.** Its Android package is filtered from every
  usage row and daily total, and `lockin.surge.sh` is ignored by the extension.
- **Kiosk stays opt-in.** The Android kiosk is a separate `settings.kiosk`
  switch, relabelled from "Strict mode" to **Kiosk** throughout, with the same
  fail-open deadline.
- **Old clean-day streaks will recompute.** Past days are re-measured against
  the target that applied on each day, so a streak may be shorter or longer
  than the one you remember.

## 1.13.1 — 2026-11-06

### Share the day — and take it to the browser

- **Share card.** Once today's target is met, Home and the done screen offer
  **Share today**: a 1080×1350 PNG with the date, focus time, a ring filled
  against the target (plus an over-target arrow), the student's name and the
  Lockin mark. It shares through the Web Share API where files are supported and
  falls back to a download with the caption copied. The "made by Rudra" credit
  can be hidden before sharing.
- **Cloud summary for the extension.** Focus minutes, daily goal and phone
  screen time now sync, and the app publishes a read-only `public/{code}` summary
  so the extension can show the phone's week after a one-time pairing code.
  The Google email stays in the private tree and is never published.
- **Pairing in Settings.** Settings → Account shows the code, lets you copy it
  or rotate it, and the extension popup links with a paste.
- **Quieter sync.** Identical remote data no longer counts as a change, cycles
  wait for real local edits, the indicator settles instead of flashing, and
  polling is slower.
- **Profile picture fix.** Google avatars now resolve through the provider and
  native Google result, with an initial fallback when the image cannot load.
- **Mode switch fix.** Starting Study Mode from Home pins the timer once; picking
  Stopwatch by hand now sticks instead of snapping back.
- Removed the old "no analytics / no trackers / no network" copy now that sync
  and the optional phone summary are real.

### Release

- Bumped to 1.13.1 (versionCode 231): signed release APK, extension zip and the
  packed site deploy.

## 1.13.0 — 2026-11-06

### A calmer, easier app — screen time first

- **Control is now the screen-time home.** A seven-day bar chart, today's total,
  the delta against your week's average and the four most-used apps sit at the
  top, next to the limits that act on them. On Android the numbers come from
  `UsageStats`; in the trial they are clearly labelled demo data.
- **One master switch per surface.** App blocking gains a single "Block selected
  apps" switch, and Schedule gains "Schedule on / paused" that pauses or resumes
  every recurring block at once.
- **Bigger touch targets throughout.** Pill buttons at 54px, 46px minimum taps,
  58px switches, 999px radii and calmer flat cards replace the smaller dense
  controls. Card titles are sentence case instead of micro-caps.
- **Less duplication.** The old screen-time card in Settings is now a single
  pointer to Control, so there is one place for usage and one place for limits.
- **Readable labels.** The heatmap, chart and schedule rows use body-size text
  instead of 8–10px uppercase mono labels; repeating blocks show their days as
  words rather than a letter strip.
- The browser trial keeps its honest Android-only upgrade card; the web app at
  `/app/` and the Android APK share the same redesigned source.

### Release

- Bumped to 1.13.0 (versionCode 230): signed release APK, extension zip and the
  packed site deploy.

## 1.12.0 — 2026-11-05

### The landing page, the live trial, the upgrade path

- **lockin.surge.sh is now the landing page** (source in `site/`): hero with the
  live 50-second Study Mode countdown on the stopwatch ring, a screen mosaic, a
  showcase slider, a how-it-works stage, proof figures, FAQ and footer.
- **One domain, two products.** The landing lives at `/`, the product at
  `/app/`, downloads at `/downloads/`, screenshots under `/screenshots/`. The
  pack step `npm run pack:site` stages `dist/site` for the Surge deploy.
- **The live trial** at `/app/?trial=1` runs the real app against a pre-filled
  demo week (14 seeded days of sessions, tasks, schedules and an honest slip log)
  on a local **Test Account** — its own browser store, no Firebase, no network
  call, one-tap Reset, real store untouched.
- **Browser gaps are stated, not hidden.** Control and the Settings Device card
  show an explicit "Only available on the Android app" card with download CTAs
  instead of an empty panel — in the app and in the trial.
- **Root service-worker kill switch** at `/sw.js` retires the 1.11.x root worker,
  so visitors still controlled by the old cached shell land on the landing page
  instead of a stale app.

### Release

- Bumped to 1.12.0 (versionCode 220): signed release APK, extension zip and the
  packed site deploy, GitHub release `v1.12.0`, docs updated.

## 1.11.1 — 2026-11-05

### Google sign-in on Android

- The Capacitor shell now registers `google.com` under
  `plugins.FirebaseAuthentication.providers`. The plugin defaults that list to
  empty, so 1.11.0 threw **“google.com sign-in provider is not enabled”** before
  the native sheet could open. The config is synced into the Android assets and
  the APK rebuilds as versionCode 211, so it installs over 1.11.0.
- Web and extension behaviour is unchanged; they follow the shared version line.

## 1.11.0 — 2026-11-05

### Control, screen time in Settings, strict kiosk

- A new **Control** tab sits between Focus and Settings and owns everything
  device-side: a master app-blocking switch, a searchable picker, one-tap
  distraction presets across Short videos / Feeds & chat / Streaming, per-app
  daily limits with live usage bars, and the strict kiosk. Settings keeps the
  permissions and a one-card pointer.
- The app picker opens as **removable chips of what is blocked**, with the full
  searchable list one tap behind **Browse all apps**, so presets, limits and
  strict mode are visible without scrolling past every installed app.
- **Screen time moved to Settings.** The full card shows today's foreground
  time, top apps, a 7-day rail, a refresh action and an honest usage-access
  empty state. It left Control, the compact progress view and Home, so there is
  one place to read it and one place to grant the permission.
- **Stats moved into Settings → Progress, and Settings is grouped.** The tab bar
  is five tabs. Progress keeps today's goal ring and streak, all-time totals, the
  7-day bars, task completion, the 13-week clean-day heatmap, recent sessions and
  the Honesty Log. The categories are **Study** (rules, rounds, alarms),
  **Device** (screen, alerts, screen time, Android access), **Progress** and
  **You** (profile, appearance, account, data, About); each is addressable with
  `#/settings?section=progress`, and old `#/stats` links redirect there. The About
  card now credits **Made by Rudra** with a GitHub mark linking to
  `github.com/rudra-th`.
- **Per-app daily limits** (15 min–3 h): the accessibility service tracks
  foreground time in local day buckets (pruned to two days), and an app over its
  allowance gets a **Daily limit reached** overlay with the reset time and one
  action home. Limits count only while the service is on, and the card says so.
  Raising an allowance frees the app immediately; midnight resets by day key.
- **Strict study mode** is a real kiosk when Lockin is device owner: lock task
  with `LOCK_TASK_FEATURE_NONE` and the user's allowlist holds the phone, and a
  **Back to Lockin** overlay covers every non-allowed app. Without device owner
  it falls back to screen pinning and labels the state **Limited kiosk** instead
  of pretending. The JS engine refreshes a fail-open deadline that native also
  enforces with a `Handler`, so a killed app cannot leave the phone stuck; a
  stale flag is cleared on boot.
- **Short-video presets** add installed YouTube, Instagram, Facebook, Snapchat,
  TikTok, X, Reddit, Discord, Telegram, WhatsApp, Netflix, Prime Video and
  Twitch to the block list in one tap. The copy is honest: Android sees an app,
  not `/shorts`; the extension blocks the URL itself.

### Opening film, account and Google sign-in

- The name scene gains **Already have an account? → Sign in with Google**, with
  a real four-colour Google mark and a signed-in state that fills the name.
- A new **account scene** offers create-account-or-sign-in before the rules, and
  a quiet **Not now — keep it on this device** route. Skipping Google is never
  punished; the tour no longer assumes an account.
- The permissions scene now asks for all five Android capabilities —
  notifications, exact alarms, full-screen alarms, the accessibility service and
  usage access — each with live status and a direct action, and it fits a 390 px
  phone without hiding the last row.
- **Google sign-in fixed on both surfaces.** The native path tries Credential
  Manager, then retries the legacy Google sheet once on a non-cancel failure,
  validates the ID token and reports a real error. The web path sets the cloud
  flag before a redirect fallback and finishes through `getRedirectResult`.
  A new pure `core/auth-errors.js` turns every Firebase, Play services and
  Capacitor failure into one actionable sentence; cancellations stay silent.
- Debug APKs now sign with the release keystore whenever
  `android/keystore.properties` is complete, matching the certificate
  registered with Google. No more `DEVELOPER_ERROR` from a test build.

### Extension

- **Shorts & Reels blocking**, on by default: pure path matching for YouTube
  Shorts, Instagram Reels, Facebook Reels and Snapchat Spotlight, dynamic DNR
  rules with `why=shorts`, an in-page navigation check, and a blocked page that
  names the feed and offers a way back once the toggle is off.
- Audit fixes: a manual block redirects immediately, sleep/quit credit is capped
  so a closed laptop cannot bank hours, popup writes re-read state before
  mutating it, subdomains canonicalise to the saved domain, and an expired block
  gets a real **Back to the site** route.
- The popup now announces each change through its own live region instead of
  making the whole panel live, names every stepper, checkbox and duration
  button, and puts focus back on the control that changed (or on the heading
  when it disappears). Tertiary text was lightened to clear WCAG AA.
- Adding a site explains a bad entry instead of silently doing nothing, and
  says when the site is already on the list.

### Accessibility and contrast

- Every settings switch, stepper and segmented control now takes its
  accessible name from the row ("Strict Mode", "Daily focus goal"), stepper
  values announce their changes, and progress bars expose a label and value.
- A dedicated route announcer replaces `aria-live` on the whole view: a screen
  reader hears "Settings screen" once per navigation instead of every timer
  repaint. Tab changes also update the document title and reset the scroll
  container.
- Navigating to a tab now moves focus to that screen's heading, and each
  opening-film scene focuses its new title, so keyboard and screen-reader users
  start at the top instead of on the button that vanished. Starting, pausing,
  resuming or ending a session does the same inside Study Mode.
- The accident-window undo pill sits just above the stop controls, so it no
  longer covers the daily-target meter.
- Text and accent tokens meet WCAG AA in both themes. The light accent and
  warning colours were darkened, and the `data-theme` token block is scoped to
  `:root` so theme-preview buttons cannot inherit the other theme.
- Reduced motion turns off smooth scrolling too, and decorative SVGs are
  hidden from assistive technology.
- Small phones: on a 320 px screen the Schedule hero stacks its ring, Settings
  gives wide steppers and segmented groups their own line, and the pomodoro
  chip no longer breaks mid-label.

### Verification and docs

- `npm test` 88/88 (new short-video, auth-error and limit groups), `npm run
  check` and `npm run lint` clean; `assembleDebug` and `assembleRelease` build.
- `docs/android.md`, `permissions.md`, `privacy.md`, `architecture.md`,
  `README.md` and `extension/README.md` updated for Control, limits, strict
  kiosk, the signing rule and short-video URL blocking.

## 1.10.0 — 2026-11-04

### App blocking on Android

- Settings → Android gains an **App blocking** card: the accessibility service
  state with a route to system settings, a master switch, a searchable picker of
  launchable apps, and a live "blocking now / next window" line.
- `LockinAccessibilityService` listens to one event — a window came to the
  front — and reads only the foreground package. `canRetrieveWindowContent` is
  off; no text, page content or keystrokes. Launchers, Settings, the dialer and
  Lockin itself are never covered, even by a stale saved list.
- During a schedule block or a running/paused Study Mode session, a
  `TYPE_ACCESSIBILITY_OVERLAY` covers a chosen app with the block name, a live
  countdown, a progress bar and one action: **Leave this app** → home. Breaks
  are free; an overnight block is still a block after midnight.
- Windows are computed in the web app for the next 14 days — including a block
  already running after midnight — plus the live session, and pushed on boot,
  background and every session change. A stopwatch has no planned end, so it
  covers four hours from the last push, rounded to a quarter hour. A new pure
  `occurrencesBetween` helper and tests cover the overlap and horizon cases.
- The config is device-local `SharedPreferences`, never synced. The app picker
  uses a narrow MAIN/LAUNCHER `<queries>` entry, not `QUERY_ALL_PACKAGES`.
- Fail open, always: service off, empty list, no active window, Lockin in front,
  or a protected app means no overlay. A 15-second safety check covers an app
  already open when a window starts. Honest limit: it is a focus aid, not a
  lock — Android lets the user turn the service off at any time.
- Docs: `android.md` now describes the bridge contract, the overlay, the
  permission scope, the Play policy cost and the limitation; `permissions.md`,
  `privacy.md`, `architecture.md` and the README follow.

## 1.9.0 — 2026-11-04

### Android alarms can take the lock screen

- A schedule **start** now asks for a full-screen alarm. `AlarmActivity` turns
  the screen on, draws over the keyguard with the current time, the block name
  and its time range, and offers **Dismiss** / **Open Lockin**. Reminders stay
  quiet notifications.
- Android 14+ decides whether an app may use full-screen intents. The receiver
  checks `canUseFullScreenIntent()` on every alarm; when it is denied, the same
  alarm posts as a loud heads-up notification on the alarm channel. Nothing
  pretends the screen will light up.
- Settings → Android gains a **Full-screen alarm** row with live On/Heads-up
  state and a route to the system toggle. The permission is declared in the
  manifest; the alarm activity is unexported, excluded from recents and owns no
  schedule state.
- The alarm clock updates once a second while visible, and either action clears
  its notification. Pre-Android 8 alarms now carry their own alarm sound and
  vibration, since those versions ignore notification channels.

## 1.8.0 — 2026-11-04

### Per-site daily limits in the extension

- Every site on the block list can carry a daily allowance from 10 minutes to
  2 hours. The popup draws today's usage against it and a stepper changes it;
  unchecking a site keeps its allowance but frees it immediately.
- Spend the allowance and the site holds until local midnight. The worker adds
  a `declarativeNetRequest` redirect with `why=limit`; the blocked page says
  "That's the allowance", counts down to the reset, and offers no end-the-block
  escape. A manual block still owns the reason while it runs, then the spent
  allowance takes over.
- The badge is the nearest freedom: the manual block's countdown when one is
  running, otherwise the hours until the daily reset. Spent sites turn red in
  the popup with "Blocked for today · resets at midnight".
- The limit engine is a pure core module (`app/core/limits.js`) shared by the
  worker, popup and blocked page, so "spent" means one thing everywhere. New
  tests cover the exact allowance boundary and the midnight rollover.
- `npm run bump` now versions `extension/manifest.json` too, and `check`
  verifies it agrees with the app.

## 1.7.0 — 2026-11-04

### Home, rebuilt around four facts

- Home now answers four questions and nothing else: how many days are left,
  how much you have focused today, where the time went (Android), and what
  block comes next. Tasks moved to Schedule; streaks and history stayed in
  Stats.
- The exam countdown is the anchor: a serif days number, the exam name and
  month, warm inside 30 days, an honest prompt when the date has passed or is
  missing.
- Today's card pairs focused minutes with the daily goal, an animated meter,
  and one primary Start Study Mode button carrying the suggested length. A
  live session turns it into "Back to the room".
- Schedule card: the ongoing block wins, else the next occurrence with a
  relative "in 3h 12m", else a route to plan one.
- Screen-time card on Android reads foreground time only (last 24 hours, top
  three apps) and links to usage access when it is missing. Hidden on web.

### Study Mode, calmer

- Setup now has one decision at its centre: a big length dial that remembers
  the last length you used, with Timer/Stopwatch as a quiet segmented switch.
  Preset lengths and Pomodoro remain one tap away.
- The running room draws a circular progress ring around the clock (wall-clock
  truth, so a reload redraws it correctly); the stopwatch and breaks breathe
  instead of counting down.
- Attached tasks are checklist pills you can tick mid-session, with a proper
  struck-through done state.
- A clean finish gets a small confetti burst (reduced-motion-safe), a bigger
  amount, a "focused today" line, and a direct route to the week in Stats.
- The break room is calmer and greener, and every new animation sits under the
  global reduced-motion guard.

### Fixes

- `app/assets/js/sync.js` imported the merge core from the wrong path
  (`assets/core` instead of `core`), which would 404 the module. The check
  script now verifies that every relative import resolves to a real file.

## 1.6.0 — 2026-11-04

### Optional Google sign-in & cloud sync

- Settings → **Account**: sign in with Google on the web (popup, redirect
  fallback) and on Android (the native Google sheet). The account is optional —
  signed out, Lockin is exactly the local-first app it was, with zero Firebase
  code loaded.
- Synced slices mirror to your own Firestore tree (`users/{uid}/…`), one
  document per entity. Phone and browser stay in step without a server of ours.
- Local-first and offline-safe: the store is the truth, sync runs in the
  background, and a failed sync never blocks the app. The status line is
  honest — syncing, synced, offline, or an error worth reading.
- Merge rules: last-write-wins per task and schedule (client timestamp, tie →
  cloud), union-by-id for sessions and slips, tombstones for deletes. A delete
  on one device deletes on the other; a newer local edit survives an older
  tombstone.
- Sign out keeps every local byte. **Delete cloud data** wipes the Firestore
  copy, then signs out so nothing re-uploads.
- The Firebase SDK loads lazily from a pinned CDN only when the account is
  used; the service worker caches it after the first sign-in, so the shell
  keeps working offline.
- The account card has a little life: status emoji, a sync ring around the
  avatar, a check badge when a sync lands, and reduced-motion-friendly
  micro-animations throughout.

### Android

- `@capacitor-firebase/authentication` is wired into the shell;
  `android/app/google-services.json` stays gitignored and local. The Gradle
  graph builds with the plugin (`assembleDebug` verified).

### Docs

- `privacy.md` and `architecture.md` now describe shipped sync instead of a
  plan — the account-scoped Firestore tree, merge rules, cursors, tombstones,
  and the honest limits (device clocks, no realtime listeners).

## 1.5.0 — 2026-11-04

### Robustness

- Bottom sheets are now modal: Escape closes them, Tab cycles inside, focus
  enters on open and returns to the control that opened them.
- A service-worker update announces itself — "Update downloaded — restart
  Lockin to refresh" — instead of swapping the app on an unnoticed reload.
- A full storage quota now says so — "Storage is full — export a backup from
  Settings" — instead of failing silently in the console.

### Design

- **Study Mode starts in one tap.** A length chip now begins the session
  directly; the first seconds show an "Undo" pill that leaves nothing behind
  (the same 20-second free stop, one tap closer to the mis-tap). The armed
  hold stays where it belongs — the open-ended stopwatch.
- The Pomodoro pill says what it does (`Pomodoro · 25m ×3`) and the running
  screen shows when the session ends.
- **Schedule has one add affordance.** The "Nothing scheduled today" card no
  longer stacks a second "Add a block" button — it points at the `+` in the
  top corner, which is always there.
- **Home's goal bar reads at 0%.** The Focused tile's meter now has a visible
  track, and the Focused number is the largest figure on the strip.
- **Microtype floor.** Every content-bearing label below 11px was raised to
  11px (28 seats); decorative uppercase kickers keep their designed size.
- **Light theme hardened.** The bottom sheet's shadow now follows the theme
  (new `--shadow-up` token) instead of a hard-coded black; the rest of the
  audit found no token leaks.
- **Accessibility floor.** The running clock is a real `role="timer"`, phase
  changes announce politely, tab targets are pinned to a 44px minimum, and
  the active tab is announced with `aria-current="page"`.
- **Docs only promise what ships.** The Android "blocking tiers" table,
  the undeclared `SYSTEM_ALERT_WINDOW` permission, and the planned
  accessibility service are gone from the docs — the Android shell measures
  and rings; blocking is the extension's job.

### Android & tooling

- Release builds are signed: a gitignored `android/keystore.properties`
  feeds `signingConfigs.release`, and `assembleRelease` fails fast — naming
  the missing piece — until the keystore exists. Lockin distributes the APK
  directly; the keystore is what makes future updates install cleanly.
- `npm run bump -- <semver>` updates all four version homes at once, and CI
  fails if they ever disagree.
- The self-check suite runs in CI (`npm test`, 55 asserts) alongside
  `npm run check` and ESLint.
- `docs/android-qa.md` — a tap-by-tap device checklist, ready for a test
  round.

## 1.4.1 — 2026-11-04

### Opening film

- New seventh scene, **Let Lockin reach you**: the first run now asks for the
  permissions the schedule needs instead of leaving them buried in Settings.
- **Web** asks for notifications from a real tap and says plainly that they
  arrive only while a Lockin tab is open.
- **Android** shows notifications, exact alarms and usage access in one place.
  Each row has a live On/Blocked state, requests what it can, and opens the
  matching system screen when Android will not ask again.
- Statuses refresh when you come back from a system setting. Every ask is
  optional; **Start using Lockin** never depends on a grant.
- Replaying the film from Settings includes the permission scene, so a denied
  permission can be fixed without hunting.
- Service worker bumped to `lockin.v1.4.1`; Android `versionCode` 141.

## 1.4.0 — 2026-11-03

### Schedule

- **Plan is now Schedule.** The tab, route, manifest shortcut, Stats links and
  docs all use the new name; `#/plan` redirects to `#/schedule`.
- Recurring local-time blocks: name, start, end, days of the week, enabled
  switch. A block whose end is before its start crosses midnight.
- 24-hour SVG day ring with today's blocks, a live hand and a next/ongoing hero.
- Today's blocks, today/tomorrow tasks, repeating block rows with week strips,
  and an alarm summary that links to Settings.
- Per-block editor with a two-step delete, a live span preview and an overnight
  warning.
- **Alarms**: a full-screen in-app alarm, a generated chime, vibration and a
  system notification when a block starts. Reminder five minutes before,
  adjustable per block (0–30 minutes).
- Global alarm settings in **Settings → Schedule**: master switch, default
  reminder, sound and vibration.
- Alarm-launched sessions open `#/focus?min=<duration>` with the block's length
  as a visible preset. The user still starts the session.
- Notification clicks focus an open Lockin window or open `#/schedule`.
- Honest limit stated in-app: the web build rings only while Lockin is open.
  Android exact alarms are the next surface.

### Android shell

- Capacitor 8 shell around `app/` (appId `com.lockin.app`, SDK 36, minSdk 24).
- `LockinNative` bridge: exact alarms via `AlarmManager`, notification
  permission, usage access and per-app screen time.
- Two notification channels (alarms and reminders), a boot receiver that
  re-seeds the next window, and a notification tap that lands on Schedule.
- `app/assets/js/native.js`: seeds 14 days of events while Lockin is in the
  background and cancels them on return, so an open app never rings twice.
  Inert outside the shell; the service worker is not registered there.
- Settings → Android shows exact-alarm, notification and usage-access state,
  plus a 7-day screen-time panel. Nothing leaves the device.
- Brand launcher icon, adaptive foreground, round icon and splash set
  generated from the same stopwatch-padlock glyph
  (`tools/gen-android-icons.ps1`).
- Debug APK builds with `npm run android:build`; device testing is the next
  gate. No accessibility service and no blocking tier ship in this APK.

### Under the hood

- New pure core module `app/core/schedule.js`: parsing, spans, occurrences,
  next occurrence, reminder times and alarm events. Shared by the web app and
  the extension pack.
- New `app/assets/js/alarms.js` foreground engine (15-second tick, four-minute
  lookback, per-tab dedupe).
- New `app/assets/js/controls.js` shared settings row, toggle and stepper.
- Store v1.4 migration: `schedules`, `scheduleAlarms`, `alarmSound`,
  `alarmVibrate`, `remindDefault`.
- Service worker bumped to `lockin.v1.4.0`; precache covers the new modules.
- 9 new schedule asserts; self-check is now **51/51**.
- Extension repacked with the shared core (`dist/extension`, 184 KB).

## 1.3.0 — 2026-10-31

- Study Mode no longer asks for a subject. The clock starts with one button.
- **Earned exit**: ending after 15 minutes of real work is neutral. Adjustable
  5–60 minutes, or off.
- **Free stop**: ending inside the first 20 seconds discards the session with no
  slip.
- Strict Mode off now means no slips at all, in both timer and stopwatch modes.
- Honesty Log records neutral earned ends separately from slips.

## 1.2.0 — 2026-10-30

- Tasks-first **Plan** screen for today and tomorrow: add, tick and delete.
- Demo mode and seeded subjects removed.
- Stats rebuilt around all-time focus, goal days, task completion and a
  weekday-aligned 13-week heatmap.
- Opening film reduced to six scenes; no sample day is seeded.

## 1.1.0 — 2026-10-28

- Opening film with name, exam and daily target.
- Exam countdown on Home.
- Quieter Study Mode setup and running screens.
