# Roadmap 2.0 — the quiet room

Lockin 1.x is a clock with a conscience: it measures, it rings, it blocks a
list of sites, and it says what it cannot do. 2.0 is about the two things a
study tool is actually for:

1. **Make the good thing easy.** One tap starts a session. One list says what
   counts as study. The browser and the phone agree.
2. **Make the escape honest.** A strict room either holds or it says it
   doesn't. Nothing is called "locked" that can be left in four seconds.

This document is the plan, not a promise. Every phase names what ships, what
it costs, what it cannot do, and how it is verified.

---

## The four pillars

### 1. Study-only YouTube

**Goal.** YouTube becomes a study library, not a feed. Shorts disappear. The
home feed disappears. A watch page opens only when its channel is on the study
list. Search stays, because search is how you find a lecture.

**What "educational" means here.** Not a classifier. A list.

- A **curated list** ships with the app: Khan Academy, MIT OpenCourseWare,
  CrashCourse, 3Blue1Brown, TED-Ed, freeCodeCamp, CS50, Veritasium,
  Kurzgesagt, Professor Leonard, The Organic Chemistry Tutor, and a handful
  more. Each entry is a channel handle or channel id, never a video title.
- The list is **editable**. "Allow this channel" on a gated page adds the
  channel the page already names. There is no typing a title, no rating a
  video, no model deciding.
- The **rule** is simple: a video is study if its channel is on the list and
  its URL is `/watch`. A Short is never study, even from an allowed channel.
  A channel page is allowed; its Shorts shelf is not.
- **Long-form floor.** A watch page shorter than a configurable floor (default
  4 minutes) is gated even on an allowed channel. The duration comes from the
  player's own metadata (`ytInitialPlayerResponse` or the `<video>` element),
  not from the title. If the duration cannot be read, the page is allowed and
  the panel says "duration unknown" — fail open, never blank.

**Browser implementation.**

- A content script, `study/youtube.js`, registered only while the toggle is on.
  It reads exactly three things: `location.pathname`, the `href` of channel
  links, and the player's duration number. It never reads titles, comments,
  descriptions, search text or keystrokes.
- It hides, with a generated stylesheet, the home feed, the Shorts shelves,
  the watch-page recommendation rail, comments and the end-screen grid.
- On `/watch` it compares the channel link against the list. If it is not
  allowed, the player is paused, covered, and a small gate offers
  **Allow this channel** or **Back to search**.
- On `/results` it hides result rows whose channel link is not allowed. The
  observer is scoped to the results container and is debounced; it reads
  `href` attributes only.
- `/shorts/...` is redirected to the blocked page by the existing DNR rule
  whenever study-only is on, independent of the general shorts toggle.
- The panel shows one line: **Study only · N channels** and a switch.

**Android implementation.**

- The YouTube *app* cannot be inspected: the accessibility service reads
  package names only, and that is a contract worth keeping. So the phone does
  not pretend to filter inside YouTube.
- Instead the app ships **Study YouTube**, a dedicated WebView activity that
  loads `m.youtube.com` with the same script and the same list. It is reachable
  from Focus ("Open study YouTube") and is the only YouTube surface a strict
  room allows.
- If the person opens the YouTube app during a session, the existing
  app-blocking rule covers it as a whole app. That is the honest fallback:
  whole app or our own player, never a claim to see inside theirs.
- The WebView blocks `/shorts/` in `shouldOverrideUrlLoading`, so the redirect
  does not depend on JavaScript.

**Costs and limits.**

- The content script is the first JavaScript Lockin puts on a page. That is a
  real change to the privacy story, so it is opt-in, documented on the trust
  page, and reads no text. The alternative — a static CSS filter — cannot know
  a channel, so it cannot do this feature.
- YouTube changes its DOM. A selector that stops matching hides nothing; a
  channel link that moves makes the gate fail open. The registry carries a
  `reviewedAt` date and the panel links to a prefilled issue.
- Embedded players on other sites are not covered. Only `youtube.com`.

### 2. The Room

**Goal.** A timed strict session is a room with one door, and the door is the
finish control. Leaving early is possible — a phone is not a prison — but it
costs the session.

**The rule.**

- **Timed sessions only.** A stopwatch is open-ended and keeps its Pause and
  Finish. The room applies to a session with a planned end.
- While the room is live, the phone is in Android lock task with Lockin as the
  only home. The emergency dialer stays reachable; a phone that cannot call
  for help is not a study tool.
- **Ending early voids the session.** The finish control before `plannedEnd`
  opens a confirmation that says the exact cost: "End now and this session
  counts 0." Confirming writes a `voided` row, not a `done` row. The day gets
  no minutes.
- **Leaving the room voids it too.** If lock task ends without the app's own
  finish path — a crash, a force stop, a reboot, a device-owner removal, an
  OEM escape hatch — the session is reconciled as `voided` on the next launch.
  The app cannot prove who ended it, so it does not award the time.
- **A completed session is never voided.** At `plannedEnd` the room releases,
  the session records its full minutes, and the release is idempotent.
- **No pause.** A timed room has no Pause. The only controls are the clock and
  Finish. A break in a Pomodoro is a scheduled part of the room, not a door.

**Implementation.**

- `settings.focus.room` (per-session toggle) and `settings.focus.roomFloor`
  (minimum minutes, default 15) are the only new settings.
- `StrictSessionService` already holds a fail-open deadline. It gains a
  `reason` on release: `deadline`, `finish`, `void`, `crash`, `boot`.
- The app writes a `room` marker into the session snapshot: `{ armedAt,
  deadline, deviceOwner }`. On boot and on resume, `StrictRestore` compares
  the marker with the snapshot. A marker with no live session, or a session
  whose deadline passed without a `finish` record, becomes `voided`.
- `startStrictMode` takes `room: true`; `stopStrictMode` takes `reason`.
  Native writes the reason to `lockin_room` preferences so a JS crash cannot
  erase the evidence.
- The lock task allowlist is Lockin plus the default dialer, and nothing else.
  `LOCK_TASK_FEATURE_NONE` on API 28+.
- Device owner is required for the real room. Without it the UI says
  **Limited room · pinning, not a lock** and the session still voids on an
  early finish, but an OEM home gesture can leave. That is stated, not hidden.

**What the room is not.**

- Not a prison: the dialer, power menu and a forced reboot remain.
- Not a guarantee against a determined person with a PC and `adb`. Device
  owner is the highest level an ordinary app can reach.
- Not available on the web or in the extension. A browser tab is not a room.

### 3. Anti-uninstall

**Goal.** Make removing Lockin during a session a deliberate act, and never
claim more than Android allows.

- **Device owner, session live:** `setUninstallBlocked(package, true)` is
  already called when lock task starts. 2.0 keeps it for the whole live
  session, including the gap between "session started" and "lock task
  entered", and releases it at the deadline even if the app dies.
- **Device owner, no session:** an optional **Keep installed** switch blocks
  uninstall while the app is installed. It is off by default and requires
  device owner. The switch is the only honest form of "anti-uninstall".
- **Not device owner:** nothing is blocked. The UI says **Android only lets a
  device owner block uninstall** with a one-line explanation and a link to the
  setup guide. No fake warning, no scary copy.
- **Browser:** an extension cannot prevent its own removal. Chrome always
  wins. The trust page says so in one sentence.

**Why not a device admin trick?** A device admin that is not device owner
cannot block uninstall on modern Android. `setUninstallBlocked` throws
`SecurityException`. A fake "protected" badge would be a lie.

### 4. A quieter surface

**Goal.** Starting a session is one decision, not a form. The rest of the app
gets the same treatment: fewer borders, fewer labels, one primary action per
screen.

- **Focus, default state:** the length, five presets, one Start. Nothing else
  above the fold.
- **Focus, advanced:** one quiet row — `Pomodoro · Stopwatch · Strict · Tasks`.
  Choosing one reveals only that control. The choice is remembered.
- **Running:** the clock, the task (if one is attached), and one hold-to-end
  control. The room adds one line: **Room · no leaving**.
- **Type:** the 12 px floor stays. The serif display stays. Lime stays sparse:
  one primary action and the live ring, nothing else.
- **No new surfaces.** The panel, popup, options and blocked page keep their
  bands. A redesign is a subtraction, not a second design system.

**What gets removed.**

- The mode segmented control on Focus (replaced by the quiet row).
- The projection line when it repeats what the Start button says.
- Decorative card borders on Focus and Control where spacing already groups.
- The duplicate "strict" copy in two places; one row, one truth.

---

## Data model

The 1.x space is unchanged at the top level. 2.0 adds two slices and one
private marker:

```js
spaces/{spaceId} = {
  v, updatedAt,
  session, policy, settings: { ui, focus }, profile, schedule,
  study: { youtube: false, channels: ['@khanacademy', ...], floorMin: 4 },
}
```

- `study` is owned by the phone like `policy`; a paired browser mirrors it and
  may add a channel through the inbox (`kind: 'browser'`, action
  `studyChannel`). The phone merges the channel list by set union, capped at
  200, and records `study.updatedAt` per list.
- `settings.focus` gains `room` and `roomFloor`; both are per-session defaults,
  not a global lock.
- The room marker is **not** synced. It lives in device-local
  `lockin_room` preferences: `{ sessionId, deadline, reason, at }`. A synced
  marker would let a second device void a session it never saw.
- `voided` sessions are normal `sessions` rows with `status: 'voided'` and
  `secs: 0`. History shows them; the day total does not count them.
- Day aggregates never subtract. A void is a zero row, not a negative one.

## The privacy contract, revised

| Surface | Reads | Never reads |
|---|---|---|
| Extension, off | active tab host, time | page text, input, history |
| Extension, Quiet | the above | anything in the page |
| Extension, Study YouTube | path, channel `href`, player duration, category label | titles, comments, search text, input, history |
| Android | foreground package name | screen text, node trees, keystrokes |
| Android, Study YouTube WebView | path, channel `href`, player duration, category label | titles, comments, input, other apps |

The trust page and `docs/privacy.md` must be updated in the same release that
ships the content script. A feature that changes what is read cannot ship
behind an unchanged promise.

## Phases

**Shipped as one release.** 2.0.0 delivered phases 2.0.0, 2.1.0 and 2.2.0
together: Study YouTube in the browser and on the phone, the Room, Keep
installed and the quiet pass. 2.3.0 is the next phase.

### 2.0.0 — Study YouTube (browser + phone)

- `shared/core/study.js`: channel normalisation, allowlist, decision, duration
  floor. Pure, tested.
- Extension: worker setting, content-script registration, gate, search filter,
  options section, panel line, DNR Shorts rule.
- Android: `StudyYouTubeActivity` WebView, same list, Shorts interception,
  Focus entry point.
- Docs: privacy, permissions, trust page, extension README.
- QA: content-script registration, CSS fetch, options section, trust copy.
- **Acceptance:** an allowed channel plays; a non-allowed channel is gated;
  `/shorts/` redirects; search hides a non-allowed row; the trust page names
  the channel link.

### 2.1.0 — The Room

- Timed-room toggle and floor, no-pause timed room, 0-on-early-finish,
  reconcile-on-boot, release reasons, dialer allowlist.
- Native unit tests for the void decision; a manual device checklist.
- **Acceptance:** finish early → 0 minutes and a `voided` row; deadline →
  full minutes; force stop → `voided` on next launch; stopwatch unchanged.

### 2.2.0 — Keep installed + the quiet pass

- Device-owner **Keep installed** switch, honest non-owner copy.
- Focus default state, advanced row, Control spacing, one strict row.
- **Acceptance:** owner can toggle uninstall blocking; non-owner sees the
  explanation; Focus has one primary action and no mode segment.

### 2.3.0 — Study YouTube, second pass

- Per-channel duration floors, a small "recently allowed" list, a report link
  that prefills the channel and the selector date.
- Optional: a study-only home replacement on the web (a search box and the
  channel list) instead of an empty page.

## Risks

| Risk | Mitigation |
|---|---|
| YouTube DOM changes break the gate | Fail open, `reviewedAt`, one-click report, no text matching |
| The content script reads more than promised | One file, one review, a test that greps for `innerText`/`textContent`/`querySelector` of text nodes |
| A room voids a session after a legitimate crash | The void is visible and appealable: history shows `voided` with the reason; a manual "restore" is a one-tap action that records an audit row |
| Device owner is too much friction | The room is opt-in per session; pinning is the honest fallback |
| Anti-uninstall becomes a scare tactic | It only exists with device owner; every other surface says "not possible" |
| A quieter Focus hides a needed control | The advanced row is one tap and remembered; tests assert every mode is reachable |
| Two devices disagree about a void | The room marker is device-local; only the device that held the room can void |

## Open questions

1. **Should a voided session be recoverable?** Proposed: one manual restore per
   session, with an audit row, because a crash is not a choice. A second void
   is final.
2. **Should the curated list be shipped or downloaded?** Shipped, signed in the
   package, because a remote list is remote code by another name. Updates ride
   app releases.
3. **Does the room need a "five more minutes" exit?** No. A door with a timer
   is not a door.
4. **What happens to a Pomodoro break?** The room stays; the break is inside
   it. The clock changes, the door does not.
5. **Can the browser join a room?** No. A tab can always be closed. The browser
   blocks and measures; the phone holds.

## How this is verified

- `npm test` covers the pure rules: channel normalisation, allow/deny, duration
  floor, void decision, room floor.
- `npm run check` covers imports, tokens, generated CSS and the manifest.
- `npm run qa:extension` covers the surfaces at panel/popup/options/trust
  widths, the DNR redirect, the Quiet registration and the Study registration.
- Android: `testDebugUnitTest` for the room/void math, then a manual checklist
  on a device-owner phone: start, finish early, deadline, force stop, reboot,
  dialer, uninstall switch.
- The release script refuses a version mismatch, so a 2.0 site can never serve
  a 1.9 APK.

## The one-sentence version

**Study is a list, the room is a timer, and the only honest lock is the one
Android lets a device owner hold.**
