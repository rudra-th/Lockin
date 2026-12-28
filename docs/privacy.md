# Privacy

Lockin is a study tool, not an advertising product. This document describes
what the **shipped 3.5.1 build** does — local-first by default, with optional
Google sign-in for cloud sync and an optional paired browser. It is written to
be read, not to hide behind.

## The short version

- Tasks, schedules, sessions, target history and settings live in one
  `localStorage` key on your device.
- Sync is opt-in. Signed out there is no account, no analytics and no
  third-party request — unless you choose to use **Plan with AI** and send a
  day to the provider you configured yourself (see below).
- Signed in, the private history mirrors to your own Firestore tree
  (`users/{uid}/…`) and the live state — session, policy, settings, profile,
  schedule and one document per day — lives in `spaces/{spaceId}/…`, locked to
  your Google account by Firestore rules. The Firebase SDK loads from Google's
  CDN for this.
- The extension has no account. A pairing code can read the space; a second key,
  kept only in the browser, lets it post measurements to a token-guarded inbox.
  It polls (MV3 forbids remote code), so arrival is seconds, not instant.
- Export is a plain JSON file you control. Treat it like a diary.

## Web app

| Data | Where | Why |
|---|---|---|
| Tasks, schedules, sessions, target history, settings, profile name/exam | `localStorage` key `lockin.store.v1` | The app needs it to work offline and survive a reload |
| Google account (optional) | Firebase Authentication | Identifies the owner of the cloud trees |
| Private cloud archive (optional) | Firestore `users/{uid}/…` | Keeps history across devices and survives a reinstall |
| Live space (optional) | Firestore `spaces/{spaceId}`, `spaces/{spaceId}/days/{day}`, `spaces/{spaceId}/devices/{id}` | The phone and a paired browser see the same session, policy and day |
| Sync bookkeeping | `localStorage` keys `lockin.sync.v1` (shadow + cursor) and `lockin.sync.on` (signed-in flag) | Knows what the cloud already has |
| Service worker cache | Browser Cache Storage | Offline shell |
| Notification permission | Browser permission store | Round notices and the daily target reminder; plan alarms are beta |
| Screen Wake Lock | Browser session only | Keep the screen awake during a session |

Signed out, no data leaves the browser: fonts are self-hosted and there is no
third-party script, pixel or CDN. Signed in, the Firebase SDK loads from
`www.gstatic.com` and the mirrored slices are written to your Firestore trees.
The live space strips your email; the private archive keeps the profile you
typed.

## Plan with AI (optional, bring your own key)

Plan with AI is off until you set it up. It has no Lockin server and no
built-in key: you choose an OpenAI-compatible provider (for example Google
Gemini, OpenRouter, Groq, a local Ollama, or a custom endpoint) and paste your
own key.

- **The key** is stored only in this browser or app, in its own `localStorage`
  key `lockin.ai.v1`. It is never written into the synced store, never sent to
  Firestore, and never included in exports or backups.
- **The request** is sent only when you tap **Draft my day** (or an equivalent
  action), only to the endpoint you configured. It carries your description of
  the day, the selected date, the current time for today, any blocks already on
  that day, your saved activity names and your daily minimums when they are
  switched on. Listing models (the **Fetch models** button) sends a GET to the
  same provider with your key. Nothing else from your data is attached.
- **The reply** is turned into draft blocks that you review before applying.
  Nothing is saved to your plan until you tap apply, and applying can be undone.
- **Voice input** on Android uses Android's speech recognizer
  (`SpeechRecognizer`). Lockin asks for microphone permission only when you
  tap Speak, passes the audio to the Android speech service the phone
  provides, and stores no audio. Like any Android speech input, the service
  may process speech online depending on the phone's settings.
- On Android the request goes through the native HTTP bridge so providers that
  refuse browser (CORS) requests can still work. On the web the browser makes
  the request directly.

If you do not use Plan with AI, Lockin makes no request to any AI provider.
Clearing the key in the AI setup (or erasing all data) removes it from the
device; local endpoints that need no key still work until you change the
endpoint back.

## Extension

| Data | Where | Why |
|---|---|---|
| Site list, block deadline, shorts toggle, schedule, per-day seconds, session snapshot, theme | `chrome.storage.local` key `lockin.ext.v2` | Blocking, short-video rules, the panel and the badge countdown |
| Study-only setting and channel list | `chrome.storage.local` key `lockin.ext.v2` (`study`) | The YouTube gate, the shelves and the four-minute floor |
| Study filter registration result | `chrome.storage.local` key `lockin.ext.v2` (`studyState`) | Tells options whether the content script is installed |
| Stable device id | `chrome.storage.local` key `lockin.device.v2` | Keep the device row stable when the state is reset |
| Active tab URL | Memory + the same key | Attribute time to a domain, redirect blocked navigations, and match the `/shorts` or `/reels` path |
| Pairing code, extension key, last summary | `lockin.ext.v2` → `pair` | Read the space; the key is the inbox credential |
| Legacy keys | `lockin.ext`, `lockin.cloud` | Migrated once on first load, then left alone |

The extension reads the active tab, not the history database, page content or
form fields. It injects no JavaScript unless you switch on **Study only**, and
it never reads page text. The one thing it adds to a page by default is the
Quiet stylesheet you switch on for that family: a list of selectors to hide,
applied as CSS. A filter cannot see what you type, what you click or what is on
the page; if the site changes its markup it hides nothing.

Study-only is the one opt-in content script. While its switch is on, the worker
registers `study/youtube.js` for YouTube pages. It reads four values: the
current path, the `href` of a channel link, the player's duration number, and
YouTube's `meta[itemprop="genre"]` label. It never reads a title, description,
comment, search text, form field or history entry. If a channel link, the
category and the duration are all not ready, the page is left alone rather than
guessed at. Switching it off unregisters the script; the setting and the
channel list stay in `lockin.ext.v2`.

- **Pairing code only.** It reads `public/{code}` so the panel can show the
  phone's day. The code is the only value in the request.
- **Paired.** It polls `spaces/{spaceId}` (about every 30 seconds) and that
  space's `days` and `devices` (about every 5 minutes).
- **Writing.** With the key, it posts a snapshot to
  `inbox/{spaceId}/tokens/{sha256(key)}`: the policy you set, the session, this
  device's name and version, and the last 14 days of aggregates — per-site
  seconds, focus and phone minutes, the same split the panel shows. The
  signed-in app consumes and deletes that document.

So while paired, the time this browser measures per site is uploaded to your
own space. It sends no page text, form data, history entries or URLs with paths.

The extension cannot read the PWA's `localStorage`, and the PWA cannot read the
extension's storage. They meet in the space, not in each other's storage.

Releasing a manual block keeps a little friction locally: the hold, the
cooling-off and — only if you switch it on — one line saying why. That line is
trimmed to 80 characters, stored in `lockin.ext.v2`, and shown back as the last
three. It never leaves the browser. The extension is marked
`incognito: not_allowed`, so a private window is outside its reach and it does
not claim otherwise.

## Android

The Capacitor shell adds capabilities the web cannot have:

- **Usage access** (`PACKAGE_USAGE_STATS`) for per-app screen time. Granted in
  system settings; the app can open that screen but cannot grant it silently.
  Lockin's own package and every installed home screen are filtered out of every
  usage total and app row, so neither the study surface nor the launcher counts
  against the day it measures.
- **Exact alarms** (`SCHEDULE_EXACT_ALARM`) only when the plan-alarm beta is on
  (You → Beta features); declared but inert otherwise.
- **Notifications** (`POST_NOTIFICATIONS`) for round notices, the daily
  reminder and, with the beta on, plan alarms.
- **App blocking** (optional accessibility service) for the apps you choose
  during a focus window. The service config sets
  `canRetrieveWindowContent="false"`: it receives one event type and reads the
  foreground package name, never screen text, page content or keystrokes.
- **Per-app limits** use the same foreground package signal to add minutes to
  a local day bucket. The bucket and the allowances live in device-local
  `SharedPreferences` (`lockin_blocking`), are pruned to two days, and are never
  synced. Limits count only while the service is on.
- **Kiosk** (optional) is the one feature that can hold the phone. Without
  device owner it falls back to screen pinning; with it, Android lock task keeps
  Lockin and the apps you allowlisted in front. The allowlist, active state and
  deadline live in `lockin_blocking`. The device admin receiver is inert until
  you run the one-time `dpm set-device-owner` command, and a deadline releases
  lock task even if the app dies. It is a separate opt-in from Focus: a
  normal session is a full-screen room, not a lockdown.

The blocked-app list, limits, usage counters and kiosk config stay on this
phone. The service is off until you enable it in system settings and flip the
master switch in Phone → App blocking. It is a focus aid, not a lock: Android
lets you turn it off, and Lockin says so plainly. Without it, the app still
measures and rings.

Android data stays on the device unless you sign in and enable sync. The native
Google sheet hands a token to the Firebase SDK; the same Firestore tree
follows. The Android privacy declaration and Play Data Safety form will be
written from [`permissions.md`](permissions.md) before any store release.

## Sync (opt-in, shipped in 1.6.0)

- Sign in with Google: a popup on the web, the native Google sheet on Android.
  The account exists only for sync.
- The Firestore project belongs to the app owner; private documents are keyed by
  `request.auth.uid`, and rules allow only that signed-in uid to read or write
  their own tree. The live space has one additional join: a pairing code, which
  can read the space but not change it.
- Records are **plaintext** in Firestore by design. Nothing is encrypted
  client-side; the rules are the lock.
- Private slices: profile, settings (including target history and skipped
  occurrences), schedules, tasks, sessions and screen time. A live session
  snapshot, onboarding flags, activities and local notification bookkeeping
  never leave the device as part of that archive.
- The live space is the same session, policy, settings, profile (without email),
  schedule and day aggregates the phone shows. Remote changes arrive through
  `onSnapshot` while the app is open. A paired browser polls, because MV3
  forbids remote code: about 30 seconds for the space, about 5 minutes for days
  and devices, and it publishes a change within a minute.
- The old `slips` collection is deleted from Firestore once per account the
  first time v1.14 syncs. It is not archived.
- Signing out stops both trees and keeps every local byte. **Delete cloud
  data** wipes the private archive and the space, then signs out so nothing
  re-uploads.
- **Delete everything** in the extension clears this browser and unlinks it.
  The phone keeps its own copy. Removing the device row on the phone is not a
  permanent revoke: the browser rejoins on its next sync. Rotate the pairing
  code to cut it off and rotate the key.

## Your controls

- **Export** a JSON backup from You → Data.
- **Erase all data** is real: it clears the store and re-runs the opening film.
- **Sign out** in You → Account stops the cloud mirror; local data stays.
- **Delete cloud data** wipes the Firestore copy, then signs out.
- **Delete a schedule** in its editor (two-step).
- **Disable plan alarms** in You → Beta features, or per block.
- **Change or clear a daily limit** in Phone → Daily limits; **turn off**
  app blocking or the kiosk there too.
- **Rotate the pairing code** in You → Account to cut a browser off.
  **Delete everything** in the extension unlinks that browser and clears it.
- **Remove device owner** with
  `adb shell dpm remove-active-admin com.lockin.app/.LockinDeviceAdminReceiver`
  (or uninstall the app). The kiosk then falls back to screen pinning.
- Uninstall the extension to remove `lockin.ext.v2`. Uninstalling the Android
  app removes its local data.

## Honest limits

- The web app rings only while a Lockin page is alive. A closed tab cannot ring.
- The extension sees the active Chrome tab, not other browsers or apps. Its
  shorts rules match URL paths; they do not read the page. Private windows are
  explicitly out of scope (`incognito: not_allowed`).
- Quiet filters hide selectors; they do not remove an element from the page's
  data. A site that renders its feed into a shadow root or an iframe the filter
  cannot reach is simply not covered, and a selector that no longer matches
  hides nothing rather than guessing.
- Study-only is a list plus YouTube's own label, not a classifier. A video from
  a channel you have not added is allowed when YouTube labels it `Education`
  and it clears the floor; a video from a listed channel is allowed even if the
  label is missing. A category that is present and not `Education` gates the
  video. The label is set by the creator, so it can be wrong or absent; an
  unreadable channel, category or duration fails open, and YouTube's markup can
  change the gate's selectors. The shipped list, the label and the review date
  are in `shared/core/study.js`.
- Study-only runs in the browser. Android cannot see inside the YouTube app
  with a package-name-only service, so during focus the Android preset blocks
  the whole YouTube app instead of claiming to filter it. Outside focus, when
  Study only and the accessibility service are both on, the package name
  `com.google.android.youtube` opens the app's own gated WebView; that
  replacement stops working the moment the service is switched off.
- Cross-device arrival in the browser is polling, not realtime. Expect up to
  about half a minute, not two seconds.
- Android sees a foreground package, not a page inside it. It cannot tell
  Shorts from a normal YouTube video, so the Android preset blocks the whole
  app during focus. The kiosk without device owner is pinning plus an overlay,
  not a system-enforced lock.
- Android exact alarms can be denied by the OS; the app falls back and says so.
- No app can block another app on iOS. Lockin does not pretend otherwise.
- Merge timestamps are device clocks; a badly skewed clock can win or lose a
  conflict. Sessions are append-only, so history never disappears, and day
  counters only grow.
