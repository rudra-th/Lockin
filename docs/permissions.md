# Permissions

The source of truth for every permission Lockin asks for, on every surface. Store listings and the privacy policy are written from this file.

## Browser extension (Chrome, MV3)

| Permission | Why | What it does not do |
|---|---|---|
| `storage` | Keep one local record (`lockin.ext.v2`): the site list, policy, session, schedule, measured per-site seconds and the pairing key. | Nothing is stored outside the browser except the space snapshot described below. |
| `alarms` | Tick once a minute to commit active-tab seconds, refresh the space, expire blocks and passes, and repaint the badge. | Chrome may defer an alarm; it does not wake the machine. |
| `tabs` | Read the active tab's URL to attribute time to a domain, and navigate a blocked tab to the blocked page. | Does not read page content, forms, or the history database. |
| `idle` | Stop the clock when the machine is idle, so an abandoned tab is not counted as study time. | Does not record what you do while idle. |
| `contextMenus` | The toolbar right-click items: open the panel, block this site for 25 minutes, start a session. | Adds menu items only. |
| `sidePanel` | Show the main surface in Chrome's side panel (Chrome 114+; 110–113 uses the popup). | Nothing beyond displaying the panel. |
| `scripting` | Register the Quiet filters you switch on (one CSS file per family) and, while **Study only** is on, one YouTube content script that gates a video by channel and length. | Quiet registers CSS only. The study script is opt-in and reads only the path, a channel link and the player's duration; no other content script reads the page. |
| `omnibox` | The `lock` keyword in the address bar: `lock yt 25`, `lock off`, `lock focus 45`. | Receives only the text typed after `lock`. |
| `commands` | Three keyboard shortcuts: open the panel, block the current site, start a focus. | Chrome may leave a shortcut unassigned if another extension owns it. |
| `declarativeNetRequest` | Redirect top-level navigations to a blocked domain — and YouTube Shorts, Instagram Reels, Facebook Reels or Snapchat Spotlight when the shorts toggle is on — to `blocked/index.html`. | Does not inspect or modify page bodies. |
| `host_permissions: <all_urls>` | The user chooses which domains to block; the rule set is built at runtime from that list. The same host list lets a Quiet filter run on the family it belongs to, and lets the opt-in study script run on YouTube. | No content script reads page content by default. Quiet hides selectors; Study reads a channel link and the player's duration, never text or input. |

### Network use

The extension has no Google account and never writes the space directly.

- **Pairing code only (read).** It reads `public/{code}` so the panel can show
  your phone's day. The code is the only value in the URL.
- **Paired with the key (read).** It polls `spaces/{spaceId}` (about every 30
  seconds) and that space's `days` and `devices` collections (about every 5
  minutes) to mirror the session, policy, schedule and the day split.
- **Paired with the key (write).** It posts a snapshot to
  `inbox/{spaceId}/tokens/{sha256(key)}`: the policy you set, the session, this
  device's name and version, and the last 14 days of aggregates — per-site
  seconds, focus and phone minutes, which is the same day split the panel
  shows. The key derived from your pairing code is the credential; the path is
  not readable without it, and the signed-in app deletes the document after
  consuming it.

So the honest scope: **while the extension is paired, the time it measures per
site is uploaded to your own space** so the phone can show it. It sends no page
text, form data, history entries or URLs with paths. The app's pairing screen
states the same thing and “Delete everything” unlinks the browser.

MV3 forbids remote code, so there is no Firebase SDK and no WebSocket: sync is
polling, and a cross-device change can take up to about half a minute. The key
is shown once, stored locally, and rotated whenever the pairing code is
rotated. Format and limits are in `extension/README.md`.

### Quiet filters

Quiet is the one place the extension touches a page, and it touches nothing it
can read. Each family you switch on registers a stylesheet for that family's
pages; the stylesheet hides a named list of selectors (a home feed, a Shorts
shelf, a recommendations rail, a nav link). There is no content script and no
observer: the CSS applies as the page builds, and an unmatched selector hides
nothing. If a site changes its markup, the page stays whole. The selectors and
the day they were last reviewed are in `shared/core/cosmetics.js`; options
shows the same date and links to a prefilled issue for a filter that stops
working. Nothing about what you view is recorded by a filter — the extension
still only measures the active tab's hostname, as before.

### Study only

Study-only is the one opt-in JavaScript content script. While the switch is on,
the worker registers `study/youtube.js` for `youtube.com`. It reads four
values: `location.pathname`, the `href` of a channel link (the owner link on a
watch page, or the canonical link on a channel page), `video.duration` as a
number, and YouTube's `meta[itemprop="genre"]` label. It never reads a title,
description, comment, search text, form field, keystroke or history entry.

The script hides result rows whose channel is not on your list, sends `/shorts`
back to the home page, and shows its own gate for a watch page from an unknown
channel or under the length floor. A video from a channel you have not added is
still allowed when YouTube labels it `Education`; the label is the creator's,
not a Lockin classifier. A missing channel link, category and duration all
together fails open. Switching the feature off unregisters the script and
removes the gate; the setting and the channel list remain in `lockin.ext.v2`.
The shipped channel list and the day it was last reviewed are in
`shared/core/study.js`.

The phone has the same rule inside the app's own WebView (`m.youtube.com`),
with the same four reads. Android cannot inspect the YouTube app, so that
surface is the one the app can honestly gate. When the optional accessibility
service is on and Study only is on, the service reads the foreground package
name, and seeing `com.google.android.youtube` opens that same WebView instead of
the YouTube app. It still reads no screen content; if the service is off, the
YouTube app is only covered as a whole app by the blocking rule.

### Unlocking

Releasing a manual block asks for friction, never for data. The hold is a
pointer or key press on the sheet; the cooling-off is a local countdown; the
optional reason is one line of text, trimmed to 80 characters and kept in this
browser's `lockin.ext.v2` record — the last three are shown back in options and
nothing is uploaded. A strict session cannot be released here at all: the sheet
says so and points at the phone.

The extension is marked `incognito: not_allowed`. It cannot see or act on
private windows, so it does not claim to block them. The trust page at
`extension/trust/index.html` restates this list in plain language.

## Web app

| Capability | Why | Notes |
|---|---|---|
| `localStorage` | The whole store: tasks, recurring schedules, sessions, target history, settings. | One key, `lockin.store.v1`. Export/import is manual. |
| Service worker | Offline shell, cache, and the notification click target. | Same-origin only. |
| Screen Wake Lock | Keep the phone awake during a session. | Released when the session ends or the tab hides. |
| Notifications | Round notices and the once-a-day target reminder. Plan alarms are a beta feature (You → Beta features), off by default. | Opt-in, requested from a real click. A web app can only ring while a Lockin page is alive; Android adds exact alarms when the beta is on. |
| Web Audio | The alarm chime. | Generated in the page; no audio file and no microphone. |

No account is required and there is no analytics. Fonts are self-hosted; signed
in, the Firebase SDK loads from Google's CDN.

## Android

What the shipped APK declares — nothing more:

| Capability | Why |
|---|---|
| `PACKAGE_USAGE_STATS` | Per-app screen time and the daily total. Granted in system settings. Lockin filters its own package and every installed home screen out of every total and app row. |
| `SCHEDULE_EXACT_ALARM` | **Beta only.** Ring a plan alarm at the scheduled minute while the beta is on; declared but inert otherwise. |
| `POST_NOTIFICATIONS` | Round notices, the daily target reminder and, with the beta on, the five-minute plan reminder. Runtime prompt. |
| `USE_FULL_SCREEN_INTENT` | **Beta only.** A start alarm may take over the lock screen. Android 14+ can deny it; the alarm still arrives as a heads-up. |
| `RECEIVE_BOOT_COMPLETED` | **Beta only.** Re-seed plan alarms after a reboot; with the beta off there is nothing to re-seed. |
| `VIBRATE`, `WAKE_LOCK` | Deliver a session notice or a beta alarm on time. |
| `INTERNET` | Capacitor local server and future opt-in sync. |
| Accessibility service (off by default, user-enabled) | See which app comes to the front, so apps you chose can be covered, foreground minutes counted against daily limits, and the kiosk's app allowlist enforced. `canRetrieveWindowContent=false`: package names only — no screen text, page content or keystrokes. |
| Device admin receiver (optional, inert) | Becomes active only after the user runs the one-time `dpm set-device-owner` command. Then the kiosk can use Android lock task; without it Lockin falls back to screen pinning and says **Limited kiosk**. |
| Home-screen widgets and Quick Settings tile | **No permission.** They render a snapshot the app writes to device-local `lockin_widget` preferences: today's minutes, the target, the streak, seven days of rows and two weeks of block instants. The tile opens Focus setup; neither surface reads usage stats or starts a session. |

The accessibility service is optional. Without it Lockin still measures and
rings; Phone says "Service off — nothing is blocked yet" instead of
pretending. It only covers apps you pick, only inside a plan block or a
running/paused focus session. Lockin, launchers, Settings and the default
dialer are never covered, even if an older saved list still contains them, so
the service can always be turned off and help can always be reached. It is a
focus aid, not a lock: Android lets you turn it off at any time.

**When each one is asked.** The first run ends on one skippable screen with
two rows — notifications and the accessibility service — each showing live
status and a link to its system setting; *Skip for now* saves the setup and
leaves them off. Exact alarms, usage access and full-screen alarms are not on
that screen: **You → Beta features** turns plan alarms on and asks for exact
alarms, and the screen-time and Android cards in You ask for the rest at the
moment the feature is opened, each saying what stays off until it is granted.

**Installing outside Play.** Play Protect scans a sideloaded APK before the
installer runs and says it can take sensitive data. That warning is about the
declared surface above — an accessibility service, usage access and the
self-updater — and it cannot be removed while app blocking exists, because an
accessibility service has to be declared in the manifest. Declaring it is not
granting it: Usage access and the accessibility service are enabled separately,
inside the app, and the updater only hands a signed APK to the system installer.
Choose *More details*, then *Install anyway*; if that button is missing, turn
off *Scan apps with Play Protect* in Play Store settings for the install and turn
it back on afterwards. Published builds are signed with the same key, and the
APK's SHA-256 is published in `downloads/site.json`.

Per-app limits count foreground time only while that service is on, and the
counters stay in device-local `SharedPreferences`. The kiosk is a separate
opt-in from Focus: device owner is the only mode that can truly hold the
phone, and the UI labels the pinning fallback honestly. A deadline releases
lock task even if the app dies. See [`android.md`](android.md).

The home-screen widgets and the Quick Settings tile ask for nothing. They draw a
device-local copy of numbers the app already shows, and the tile opens Focus
setup rather than starting a session.

## What we will never ask for

- Contacts, location, microphone, camera, SMS, call logs.
- Broad browsing history. The extension sees the active tab, not the history database.
- Screen content, accessibility node trees, keystrokes or app storage. The Android service reads package names only.
- An account to use the clock. Sync is opt-in: nothing leaves the device until you sign in or pair a browser.
