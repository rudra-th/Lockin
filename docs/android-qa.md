# Lockin — Android on-device QA

Owner-run pass. Every line is a literal tap-by-tap assertion — check the box
only when you saw it with your own eyes on the device. Nothing here can be
verified in a browser or an emulator with confidence.

**Build under test:** `assembleDebug` or a release APK from
`docs/android-release.md` · **Version:** ______ · **Device:** ______ ·
**Date:** ______

Progress: **0 / 46 checked**

---

## 1. Install & first run

- [ ] `adb install app-debug.apk` (or sideload the release APK) succeeds; no
      Play Protect warning blocks install.
- [ ] Cold start opens the walkthrough film directly — no white flash, no
      permission ask before its scene.
- [ ] Rotating the device during the film doesn't restart the film or lose
      your place.
- [ ] Killing the app mid-film and reopening resumes at the film (or skips
      cleanly to Home once onboarded).

## 2. Walkthrough permission rows

Two rows live on the walkthrough's permissions scene on Android:
**Notifications** and **App blocking**. Expected states come from
`paintPerm`: **on** (green check), **Allow/Open** button, or
**Blocked + Settings**.

- [ ] Notifications row: tapping **Allow** raises the Android notification
      permission dialog; granting flips the row to **on** without leaving the
      app.
- [ ] Notifications row: denying the dialog flips the row to **Blocked** with
      a **Settings** action that opens the app's system notification page.
- [ ] App blocking row: tapping **Open** lands on the system "Usage access"
      page; granting returns with the row flipped to **on**.
- [ ] Skipping both rows (Back / close) never blocks onboarding — the film
      finishes and Home renders.
- [ ] Nothing on the film asks for exact alarms, and the web build shows only
      the Notifications row.

## 3. Plan alarms (beta)

Turn on **You → Beta features → Plan alarms** first. With the switch off the
block editor has no **Alarm at start** row and the Android queue stays empty.

Create a block 3 minutes in the future with the alarm toggle on before each
of these.

- [ ] With the app open, the five-minute warning and the start alarm arrive
      as notifications at the right minutes.
- [ ] **Alarm fires with the app swiped away** (recent-apps swipe): swipe
      Lockin out, lock the screen, wait — the notification still arrives at
      the exact minute.
- [ ] Alarm fires after a device reboot (reboot ≥1 min before the block).
- [ ] Tapping the alarm notification opens Lockin on the **Plan** tab.
- [ ] The start notification shows **Start session** and **Skip today**. Start
      opens Lockin and the block's session begins; Skip hides that occurrence
      from the next-block hero for today.
- [ ] When Android grants the full-screen intent, the lock-screen alarm shows
      **Start session**, **Skip today** and **Dismiss**, and each does the same
      thing as its notification counterpart.
- [ ] The alarm is audible/vibrating with the phone locked and silent media
      volume (alarm channel, not media).
- [ ] A block with the alarm toggle off produces no notification.
- [ ] Turning the beta off clears every queued alarm: no notification arrives
      for a block that was scheduled a minute earlier.

## 4. Screen-time panel (usage access)

Compare against a device with a normal 7-day mix (browsing, video, a game —
not just Lockin).

- [ ] The Phone screen-time panel renders non-zero daily totals for days
      with real usage.
- [ ] Lockin never appears in the per-app rows, and the daily total excludes
      the time spent studying in it (Digital Wellbeing will be higher by exactly
      that much).
- [ ] The launcher never appears in the per-app rows either, and the daily total
      excludes home-screen time (again, Digital Wellbeing runs higher).
- [ ] A day with zero phone use shows 0 — not blank, not yesterday's number.
- [ ] The 7-day rail matches Digital Wellbeing's per-day ordering (which days
      were heavy vs light).
- [ ] With usage access **revoked**, the panel shows its honest empty state
      (no zeros pretending to be data, no crash).

## 5. Revoked-permission retry

- [ ] Revoke Notifications in system settings, reopen Lockin: the
      walkthrough row (or You → Android) shows **Blocked + Settings**, and tapping
      Settings opens the right system page.
- [ ] Re-grant from that system page, return to Lockin: the row flips to
      **on** without an app restart.
- [ ] Revoke exact alarms the same way; with the beta on, the row in
      You → Android returns to **Open** and a new alarm-bearing block warns
      honestly (no silent promise).

## 6. Session engine on hardware

- [ ] Start a 10m session, lock the screen for 2 minutes, unlock: the clock
      shows the correct remaining time (no drift — it's timestamp-based).
- [ ] Start a session, swipe the app away, return: the session is still running
      (timestamp-based), with no penalty and no log entry.
- [ ] Leave Lockin mid-session and come back: the minutes before the gap are
      kept, and ending early keeps them too — the session is recorded as
      ended-early, not as a failure.
- [ ] Screen stays awake during a running session (wake lock) with the
      "keep screen awake" setting on, and doesn't with it off.
- [ ] Kill the app entirely mid-session, reopen: the session resumes from
      its snapshot (started time preserved, not restarted).
- [ ] Ending is a 1.4-second hold on the ring; there is no confirm sheet and no
      second gate.
- [ ] Ending inside the first 20 seconds discards the session instead of
      banking a sliver of a minute.

## 7. Home screen: widget and tile

- [ ] You → Android → **Home screen → Pin widget** (or the launcher's
      widget picker where pinning is not offered) places the widget, and it
      shows today's minutes / target, a progress bar and the streak without
      opening the app.
- [ ] On a fresh install the widget says **Open Lockin to fill this in** — not a
      fake `0m / 2h` pretending to be today.
- [ ] Run a session, then wait a minute (or background the app): the widget's
      minutes and bar move; tapping it opens Lockin.
- [ ] The **Focus** tile is available in the shade's edit screen and carries the
      Focus label.
- [ ] Tapping the tile opens Focus setup. No session starts until
      the hold on the ring completes.
- [ ] With a session running the tile reads **Session running** and active;
      ending the session returns it to today's minutes.

## 8. Shell & offline

- [ ] Airplane mode: app opens, all views render, starting a session works
      (everything is local).
- [ ] Airplane mode: a session started offline logs its minutes correctly
      once connectivity returns.
- [ ] The system Back gesture/button closes sheets first, then exits — it
      never dumps the user out of a running session without the quit flow.
- [ ] Dark and dim theme both render correctly across Home, Plan,
      Focus and Progress. There is no light theme; dim is the warm
      charcoal that must never flash white while a webview paints.

---

## After the pass

- [ ] `docs/android-release.md` was followed once end-to-end and a signed
      release APK exists in `dist/`.
- [ ] Anything that failed is filed as a fix task — not silently unchecked.
