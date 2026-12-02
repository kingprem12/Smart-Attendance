# DENDO PEOPLE — Employee mobile app

**Status:** v1.0.2 (Android versionCode 3, iOS build 5), 197 tests · **Code:** `apps/mobile/`
**Identifiers:** Android `com.dendo.people` (namespace still `com.dendopeople`) · iOS `com.dendopeople`
**Release API:** `https://dendosuperadmin.in/api/v1`
**Stack:** React Native 0.87 (New Architecture, Hermes), React 19.2.3,
React Navigation 7, Redux Toolkit + RTK Query, TypeScript

The employee-facing half of DENDO PEOPLE. Admins work in the browser
(`apps/admin`); employees only ever use this app.

---

## Screens

| Tab | Screen | Backend |
|---|---|---|
| Home | `DashboardScreen` — today's shift, punch actions, CL balance, open tasks | `GET /dashboard/me`, `POST /attendance/*` |
| Home ▸ | `NotificationsScreen` | `GET /notifications`, `POST /notifications/read` |
| Attendance | `AttendanceScreen` — history with flags | `GET /attendance/me` |
| Leave | `LeaveScreen` — balance, leave, permission and work-from-home requests | `/leaves`, `/permissions`, `/wfh`, `GET /leave-balance/me` |
| Tasks | `TasksScreen` → `TaskDetailScreen` | `GET/POST/PATCH /tasks/*` |
| Profile | `ProfileScreen` — record, profile picture, sign out | `GET/PATCH /me/profile`, `POST /files` |
| Profile ▸ | `QueriesScreen` → `QueryDetailScreen` | `GET/POST /queries/*` |

Five tabs, not seven. Notifications and Queries are one level below Home and
Profile respectively, because a tab bar past five items becomes unreadable on a
phone. Both use a local `useState` for the sub-screen rather than a nested
navigator — one level deep does not justify the extra machinery.

---

## Decisions

### Tokens live in the Keychain, not AsyncStorage

`src/app/tokens.ts`. AsyncStorage is plain text on disk and readable on a
rooted or jailbroken device. Access and refresh tokens are credentials, so they
go to the iOS Keychain / Android Keystore via `react-native-keychain`.
AsyncStorage remains fine for non-sensitive preferences.

The store keeps an in-memory copy so that attaching an `Authorization` header
is synchronous. **Sign-out clears both** — leaving the in-memory copy alive
would hand the next employee on a shared handset the previous session.

### A lost session has to reach the navigator

`RootNavigator` reads the Keychain once at startup and holds the answer in
React state. That is right for the startup question — it is what stops the
login screen flashing for someone already signed in — but it made ending a
session *later* invisible.

On a failed refresh the API layer called `tokenStore.clear()`, and a comment
there claimed that clearing "makes the navigator show the login screen". It
never did. The Keychain emptied, the navigator kept rendering the tab bar,
every query returned 401, and the dashboard drew itself with no name on it.
That is what it looks like from the outside: an app that is signed in to
nobody.

`tokenStore` is now observable — `subscribe(listener)` returns an unsubscribe
function, `save` announces `true` and `clear` announces `false` — and the
navigator subscribes alongside its initial load.

Two things made this survive review. iOS Keychain items **outlive the app**, so
reinstalling did not clear the stale tokens; and the existing test asserted
`tokenStore.get()` was null, which was true and proved nothing about anyone
being told. The suite now asserts the announcement itself, and that a
*successful* refresh stays silent — bouncing an employee to the login screen
mid-session would be worse than the bug.

It bites hardest exactly where it matters: an employee terminated since they
last opened the app (D21), or any refresh token old enough to be rejected.

### One refresh, shared across concurrent 401s

`src/app/api.ts`. Access tokens last 15 minutes and a phone is often resumed
hours later, so a 401 triggers a refresh and one retry.

Refresh tokens rotate server-side. If three requests each 401 and each starts
its own refresh, two of them send a token the server has already retired and
are rejected as replay — signing the employee out mid-session. A single
in-flight promise (`refreshInFlight`) is shared by every waiting request.

### The API host is resolved, not assumed

`src/lib/config.ts`. Each target reaches the developer machine differently:

| Target | Host | Why |
|---|---|---|
| iOS simulator | `localhost` | shares the host's network stack |
| Android emulator | `10.0.2.2` | the emulator's alias for the host machine |
| Physical device | the machine's LAN IP | the phone is a separate host |

**`Platform.OS` cannot tell these apart.** A real iPhone and the simulator are
both `'ios'`. An early version used `Platform.select`, which pointed a physical
iPhone at `localhost` — the phone itself — and a physical Android at
`10.0.2.2`, which means nothing off an emulator. Neither produced an error;
the app simply never reached the API.

The host is resolved in this order:

1. `API_HOST`, if explicitly injected.
2. The host in the Metro bundle URL — the machine that served the JavaScript
   is the machine running the API. Correct on every target, and it survives
   the Wi-Fi handing out a new address.
3. `DEV_HOST`, written at build time by `scripts/write-dev-host.mjs`. A debug
   build on a device may run the **packaged** `main.jsbundle` rather than one
   Metro served, and then the bundle URL is a `file://` path with no host in
   it. This is what that step exists for — it is the case that actually broke
   on hardware.
4. The platform default, which only reaches a developer machine from a
   simulator.

`devHost.ts` is generated by `scripts/write-dev-host.mjs` and **committed with
a `null` default**, not gitignored. `config.ts` imports it, so a fresh checkout
has to compile before anyone runs a build. `npm run ios` and `npm run android`
overwrite it with this machine's LAN address, so it shows as modified after a
local run. Don't commit that change.

`10.0.2.2` is not guessable — it is an Android emulator convention, and the
single most likely thing to confuse someone picking this up.

### Location is requested high-accuracy, and failures are distinguished

`src/lib/location.ts`. `enableHighAccuracy: true`, `maximumAge: 0`. The office
geofence is a couple of hundred metres; a coarse network fix can be further out
than that and would reject somebody standing inside the building. A cached fix
would let an employee punch in from yesterday's position.

`LocationError.kind` separates four cases because each needs a different
response:

| Kind | Meaning | What the employee must do |
|---|---|---|
| `DENIED` | prompt refused | tap again and allow |
| `BLOCKED` | refused permanently | change it in Settings — re-prompting does nothing |
| `UNAVAILABLE` | no location service | turn location services on |
| `TIMEOUT` | no fix in 20s | move somewhere with a clearer sky view |

Collapsing `BLOCKED` into `DENIED` would leave an employee tapping check-in
forever against a prompt the OS will never show again.

**Accuracy is sent only when the phone reports a usable one.** The server
flags an accuracy of zero or less as `SUSPICIOUS_LOCATION`, because no real fix
reports one. Until 2026-10-06 the app sent `0` whenever the phone gave no
accuracy, which turned honest punches into fraud flags. Now a missing value or
iOS's negative "invalid" marker leaves `accuracyMeters` out of the request
entirely, and a genuine reading under half a metre rounds up to 1, not down to
0. This needs a new app release to reach employees; older installs keep
sending `0`.

### Location is requested only when the server will judge it (D72)

`DashboardScreen` reads `locationRequired` from `GET /dashboard/me` — the
admin's geofence setting. Decided 2026-10-10: DENDO verifies attendance mainly
by office network, and check-in and check-out were slow because every punch
waited on a high-accuracy fix, up to the twenty-second timeout, even with the
geofence off.

| `locationRequired` | What a punch does |
|---|---|
| `false` | sends no coordinates, asks for no permission, shows no "Getting your location…" — the request goes straight out |
| `true` | permission, then a fresh fix, exactly as before |
| absent | treated as `true`: a server that does not say is an older one, and that one always needs a position |

The repeat-press guard is unchanged and covers both paths.

Everything below about accuracy and failure kinds applies when a location is
required.

### Android also asks for Google's Location Accuracy

On Android, `react-native-geolocation-service` surfaces the Play Services
resolution dialog — *"your device will need to use Location Accuracy"*. **We
keep it** (decided 2026-08-24): an attendance geofence needs GPS accuracy, and
it is a one-time tap. Declining it is handled gracefully — the app says
*"Could not get your location. Check that location services are on"* and writes
nothing, rather than recording an unverified punch.

### Time entries use the server's business date

`TaskDetailScreen` reads `workDate` from `GET /dashboard/me` rather than
computing a date on the device. On the 22:00–06:00 shift these differ: an hour
logged at 01:00 belongs to the shift that began the previous evening. The
screen states which date it will use, so the attribution is never a surprise.

### A screen for every employee endpoint, enforced

Two features shipped with a working API slice and **no screen** — permission
requests, then work from home. Nothing failed: the hooks existed, the
endpoints worked, and the feature was simply unreachable. Both were found by
somebody using the app and asking where the feature was, which is the worst
way to find out.

`scripts/check-mobile-coverage.mjs` now fails CI when an employee-facing hook
is never called from a screen. Deliberate omissions go in
`INTENTIONALLY_UNUSED` **with a reason** — FCM's device-token hook is the only
entry, and it names why. It mirrors `check-panel-coverage.mjs`, which caught
five unreachable admin screens the same way.

### Cancel is offered only while it can still work (D70)

`canCancelRequest` in `src/lib/dates.ts`. A pending request always shows
**Cancel request**; an approved leave or WFH shows it only before its first
day, read in `Asia/Kolkata` rather than the handset's timezone so the app and
the server draw the line on the same date. The server is the authority and
answers `REQUEST_ALREADY_STARTED` regardless.

### Interns state a reason; employees choose a type

An intern sees one **Apply for leave** form asking whether the reason is
personal or medical (D31, revised 2026-08-26). The choice maps to the leave
types employees pick by hand — personal to Casual, medical to Sick — so the
medical certificate rule and the balance check remain the server's, unchanged,
and no schema change was needed.

Running out of balance is the interesting case. An intern has no Loss of Pay
option to choose, so refusing would leave them unable to request unavoidable
time off. The app submits, lets the server refuse with
`CL_INSUFFICIENT_BALANCE`, then offers *"Submit this as unpaid leave instead?"*
(D57). The server's own working-day count decides, rather than the app guessing
at one and disagreeing with it.

Interns accrue 1.00 leave a month, as everyone does.

**Out of date since 2026-10-20.** This paragraph used to add that unused days
carry forward, because the ledger had no cap or expiry. Under the policy Raj
set on that date they do not: balances are capped at 12 a year and reset every
April, sick leave has a balance of its own, and an intern's single pool is
spent as casual or sick (PRD §53). The app has not been updated — it is being
retired, and the server is what enforces all of this, so the app's arithmetic
was never the authority. The employee website shows the current rules.

### Dates are DD-MM-YYYY everywhere the employee types

`src/lib/dates.ts`. DENDO reads dates as DD-MM-YYYY; the API speaks ISO. The
conversion lives in one helper rather than in each form, so no screen can
quietly send a display string to the server — which would come back as a
message about ISO format, describing a problem the employee did not have.

Separators are inserted as they type, and a pasted `24/08/2026` is accepted:
non-digits are stripped rather than rejected. `31-02-2026` is refused on the
client, because it is well-formed but is not a date that exists.

Permission times are HH:MM on a 24-hour clock, validated the same way, and the
form shows the resulting duration before submitting — the duration is what an
admin actually reviews.

### Dates and times can be typed or picked (D60)

`src/components/DateTimeFields.tsx` wraps the typed field with a picker behind
a calendar or clock button. Typing was kept rather than replaced: it is faster
for a date the employee already knows, and it is the path the suites drive. The
picker earns its place on the dates people would otherwise count out on a wall
calendar.

`DateField` holds DD-MM-YYYY and `TimeField` holds 24-hour HH:MM — the same
strings as before — so nothing downstream knows a picker exists.

**Both are drawn in JavaScript, not with the community picker.**
`@react-native-community/datetimepicker` was the obvious choice and was tried
first. It does not work here, in two stages:

1. Its Fabric component would not link against React Native 0.87's **prebuilt**
   core — `Undefined symbols: facebook::react::Props`,
   `YogaStylableProps`, `DebugStringConvertible`, referenced from
   `RNDateTimePickerComponentView.o`. The package is New-Architecture aware and
   has a proper `codegenConfig`; the prebuilt core simply does not export the
   C++ symbols a third-party Fabric component needs.
2. `RCT_USE_PREBUILT_RNCORE=0` builds core from source and does export them —
   and traded the link error for `Redefinition of module 'react_runtime'` in
   `React-RuntimeHermes`, a modulemap conflict with this app's
   `use_modular_headers!`.

9.2.0 is the latest release, so there was no newer version to move to. This is
the same trap `react-native-linear-gradient` set earlier in this app, and it
has the same answer: draw it ourselves.

The consolation is not small. A JS picker is **coverable by the Jest suites** —
`src/components/__tests__/DateTimeFields.test.tsx` asserts that picking a day
fills the field, that Cancel does not, and that the sheet reopens on the month
the field shows. None of that was assertable against a native wheel, which
threw on render under Jest and needed a stub.

The month arithmetic lives in `src/lib/calendar.ts` rather than the component,
so the awkward parts are testable without rendering: where a month starts in
the week, February in a leap year, and rolling the year over at December.
`joinTime`/`splitTime` are asserted to be exact inverses across every option
the picker offers — if they were not, confirming the sheet without touching it
would silently change the time.

The time sheet offers AM/PM columns regardless of the device's clock setting,
and the field echoes the chosen time back as `5:30 PM` beneath it. The field
stays 24-hour because that is what the API stores; the echo exists because
17:30 is the figure people misread.

### Passwords can be revealed

`PasswordField` in `src/components/index.tsx`. Passwords are set by an
administrator and there is no self-service reset (PRD §13), so an employee who
mistypes one has no cheap way to recover — a reveal toggle is what lets them
check before submitting rather than guessing at a row of dots. It starts
hidden, and the toggle carries an accessibility label because the icon alone
says nothing to a screen reader.

### Back is an arrow, not a sentence

Screens used `‹ Back to tasks`, which spent a line of vertical space repeating
the title of the screen it returned to. `BackButton` draws an arrow instead,
with `hitSlop` to clear the 44pt minimum target that an icon on its own does
not reach, and an `accessibilityLabel` that still names the destination.

Four screens take an `onBack`: TaskDetail, QueryDetail, Notifications and
Queries. The first pass converted **two** of them, because it searched for the
literal `‹ Back to` — and Notifications and Queries said plain `‹ Back` with no
destination. Both shipped to a device with the old text, and every suite passed,
because each screen's tests assert its content rather than its chrome.

`scripts/check-back-controls.mjs` now reads the screen sources and fails if any
screen with an `onBack` lacks a `<BackButton`, or if the old text survives
anywhere. It asserts the file list is non-empty first, so a directory that
matched nothing could not make the whole thing pass silently, and CI runs it
beside the other coverage checks.

It lives in `scripts/` rather than the Jest suite for a concrete reason: the
guard has to read the source tree, `node:fs` has no types in the app's
tsconfig, and a test importing it compiles fine under Babel while breaking
`npm run typecheck` — which is how the first attempt was written, and it broke
the build.

The Admin Panel deliberately keeps arrow-plus-label: on web the label is
conventional and tells you where the link goes before you click it.

### One type scale, one palette

Screens once mixed 15, 16 and 18px for the same kind of text and carried their
own colours. Both now come from `theme.text` and `theme.colors`, with a single
deliberate exception: text inputs stay at 16px, because iOS zooms the page when
a focused field is smaller and yanks the layout around mid-typing.

Tab and row chevrons are Lucide icons rather than the characters ◉ ◴ ⚑ ☑ ○ ›
they shipped with — those render differently on every OS version and mean
nothing to a screen reader.

### Task time is entered in hours, stored in minutes

Employees think in hours; the API stores whole minutes. `hoursToMinutes`
accepts a decimal (`1.5`) **or** an h:mm figure (`2:45`), because people write
both and refusing one of them teaches nothing. It rejects zero, negatives,
text, and anything over 24 hours against a single day — the last being a typo
the server refuses anyway.

A task can be created with its subtasks and an opening figure for hours in one
form. The task is created first, because subtasks and time entries hang off
its id; if a later step fails the employee is left with a real task carrying
less on it, which they can finish by opening it. Losing the whole submission
would be worse.

Hours are attributed to the server's business date, and the form says which —
on the 22:00–06:00 shift the device's calendar day is the wrong answer.

This field keeps free text while the date fields gained pickers (D60): hours
worked is a *duration*, so an AM/PM clock would be meaningless on it. The hint
below the input names both accepted shapes instead.

### The profile picture is uploaded, then claimed

Two calls, not one. `POST /files` with `purpose=PROFILE_IMAGE` stores the
image; `PATCH /me/profile` with the returned id is what attaches it. The
server re-checks on the second call that the file exists, **was uploaded by
this employee**, and is an image — so nobody can set someone else's photo, or
point their avatar at a medical certificate. A client that skipped the second
call would only leave an orphaned upload.

The same upload endpoint takes medical certificates, with
`purpose=MEDICAL_CERTIFICATE`. That purpose travels with the upload rather
than being inferred from the mime type, because it decides which types the
server accepts and who may read the file back. Certificates use a **document**
picker, not the photo picker: the server accepts PDF as well as JPEG and PNG,
and a clinic usually emails a PDF.

Photos are resized to 1024px at 0.8 quality before upload. A phone photo is
several megabytes and this renders at 96px; the server's 15 MB cap is a
backstop, not a licence to send it.

Refused photo access points at Settings rather than saying "try again", for
the same reason as location: iOS does not re-prompt once denied.

### Sheets keep the first tap after typing

All modal sheets set `keyboardShouldPersistTaps="handled"`. Without it, the
first tap after typing is consumed dismissing the keyboard, so a control next
to a text field appears not to work. Found by driving the confidential toggle
on the query form, and it applies equally to the leave and task sheets.

### The cache is reset on sign-in and sign-out

RTK Query keys its cache by endpoint and argument, **not by user**. Without an
explicit `api.util.resetApiState()`, the next person to sign in on the same
handset briefly sees the previous employee's figures. The server scopes the
data correctly; the cache does not. This shipped once and was caught only by
driving the UI, so it is now pinned by tests in both apps.

---

## Native configuration

Things the React Native template does not do, which the app needs:

| File | Change | Why |
|---|---|---|
| `ios/Podfile` | `setup_permissions(['LocationWhenInUse'])` | otherwise `react-native-permissions` reports "no permission handler detected" |
| `ios/DendoPeople/Info.plist` | filled `NSLocationWhenInUseUsageDescription` | the template leaves it empty; iOS rejects the prompt |
| `android/.../AndroidManifest.xml` | `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | absent from the template; without them the OS prompt never appears |
| `android/gradle.properties` | `reactNativeArchitectures=arm64-v8a` | a four-ABI build takes 20+ minutes; one takes ~46 seconds |
| `ios/DendoPeople/Info.plist` | added `NSPhotoLibraryUsageDescription` | iOS terminates the app outright when a picker opens without it |
| `android/.../AndroidManifest.xml` | `POST_NOTIFICATIONS` | Android 13+ refuses the prompt without it, so no FCM token is issued and push fails with nothing in the logs |

The template has now shipped **three** permissions the app needs without
declaring them — location, photos, and notifications. Assume the same for any
future native module rather than discovering it at runtime, and note the
failure is silent every time: the OS does not report a permission you never
asked for.

Reanimated 4 requires `react-native-worklets` as a **separate** package. The
CocoaPods error names `RNWorklets` without saying where it comes from.

A third-party **Fabric** component will not necessarily link against RN 0.87's
prebuilt core, whatever its `codegenConfig` says — see D60. Check that a native
UI module actually links before building a feature on it; the failure is a wall
of undefined C++ symbols at the very end of a long build, not an install error.

**`RCT_USE_PREBUILT_RNCORE=0` poisons the build directory, and reverting the
Podfile does not clean it up.** After that experiment (D60) the app installed
and then died on launch with

```
dyld: Symbol not found: facebook::hermes::cdp::CDPDebugAPI::addConsoleMessage
  Referenced from: .../React.framework/React
  Expected in:     .../hermesvm.framework/hermesvm
```

— React built against one Hermes, the app bundling another. `pod install` had
already been re-run and reported success; the stale halves were in
`~/Library/Developer/Xcode/DerivedData/DendoPeople-*` and `ios/Pods`, and
`react-native run-ios` uses the *default* DerivedData, not whatever
`-derivedDataPath` a manual `xcodebuild` was given. So a green `xcodebuild`
against a scratch path proved nothing about the app being installed.

The recovery is to delete all three and reinstall:

```bash
rm -rf ~/Library/Developer/Xcode/DerivedData/DendoPeople-* ios/build ios/Pods
LANG=en_US.UTF-8 pod install --project-directory=ios
```

The lesson is narrower than "clean more often": a launch-time `dyld` symbol
error between two React Native frameworks means mismatched build inputs, not
bad application code — go looking for stale artifacts rather than debugging
the JavaScript.

CocoaPods needs a UTF-8 locale — `LANG=en_US.UTF-8 pod install` — or it fails
with "Unicode Normalization not appropriate for ASCII-8BIT".

---

## Tests

`npm test` in `apps/mobile`. 48 tests, run in CI.

| Suite | Covers |
|---|---|
| `src/lib/__tests__/location.test.ts` | every permission branch, the high-accuracy options, timeout vs unavailable |
| `src/app/__tests__/tokens.test.ts` | Keychain storage, in-memory caching, sign-out clearing both |
| `src/app/__tests__/api.test.ts` | refresh-and-retry, single-flight refresh, non-401 left alone |
| `src/screens/__tests__/LeaveScreen.test.tsx` | working vs calendar days, singular/plural, which statuses can cancel |
| `src/screens/__tests__/TaskDetailScreen.test.tsx` | business-date attribution, minute validation, locked tasks read-only |

`jest.setup.js` fakes the native modules — Keychain, permissions, geolocation.
`jest.config.js` lists the ESM-only packages the stock React Native preset does
not transform; without that list every suite touching the store fails to parse.

### Validated on hardware (2026-08-24)

A full check-in and check-out on a physical iPhone at the office, on the
Mid Night shift:

| | Check in | Check out |
|---|---|---|
| Coordinates | `12.915593, 77.616402` | `12.915839, 77.616022` |
| Distance from centre | 25 m | 52 m |
| Radius | 200 m | 200 m |

Two fixes four minutes apart drifted **25 m to 52 m** from roughly the same
spot. That is ordinary indoor GPS error, and it is the argument against a
tight radius — 200 m left ample headroom where 50 m would have been fragile.
Compare a simulator row, which reports the office coordinates exactly and 0 m:
it can never surface this.

Both flags fired correctly (`LATE_CHECK_IN` 27 min, `EARLY_CHECK_OUT` 449 min),
and the overnight shift kept check-in and check-out on **one `workDate`**
across the 22:00–06:00 boundary.

One reading, one spot, one handset. A basement or steel-framed interior
deserves its own reading before rollout; the radius is admin-configurable
precisely so it can be widened without a code change.

---

**What the automated tests do not cover:** the native layer. Nothing here proves the
Keychain actually persists across launches, that the geofence rejects from a
real 2 km away, or that the Android permission dialog appears. Those are
verified by driving the simulators, and finally by a physical device at the
office.

---

## Not built yet

- **Push deep links.** Push works on both platforms (see
  [PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md)), but tapping a notification
  only opens the app; it doesn't go to the related screen.
- **Device-token removal on sign-out.** Signing out revokes the refresh token
  but leaves the device's FCM token registered to that employee.
- **Rejection path on real hardware.** Every refusal demonstrated so far used
  a simulator faking a distant position.
