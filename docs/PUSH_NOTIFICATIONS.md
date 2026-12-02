# Push notifications (FCM)

**Status:** working on both platforms.
**PRD:** §86, §88 · **Firebase project:** `hrms-dendo`
**Registered apps:** Android `com.dendo.people` (the Play package since
2026-09, `8da9a37`) and `com.dendopeople`, both in `google-services.json` ·
iOS `com.dendopeople`

The first config files DENDO supplied were registered as
`com.dendopeople.android` and `com.dendopeople.ios`, which matched neither
platform. That was corrected on 2026-08-25 by re-registering both apps as
`com.dendopeople`. Worth remembering *how* it would have failed: the Android
gradle plugin validates the package name and fails the build, while iOS builds
cleanly and simply never delivers.

---

## What dropping the files in did not cover

Four steps beyond copying the configs, each of which fails **silently** if
missed:

| Step | If missed |
|---|---|
| Add `GoogleService-Info.plist` to the Xcode **Resources build phase** | `FirebaseApp.configure()` reads from the app bundle, not the folder — it finds nothing |
| `FirebaseApp.configure()` in `AppDelegate`, before React Native starts | The messaging module has no configured app when JS asks for a token |
| `aps-environment` entitlement | iOS never issues an APNs token; the app registers, the server sends, nothing arrives |
| APNs key uploaded to Firebase | Firebase cannot reach Apple |

CocoaPods also needed two Podfile flags: react-native-firebase now defaults to
Swift Package Manager, which requires dynamic linkage, while this project uses
static frameworks. `$RNFirebaseDisableSPM` and `use_modular_headers!` keep it
on CocoaPods — `pod install` refuses outright otherwise.

**Note the deadline:** CocoaPods warns that Firebase's iOS SDK gets no new
versions there after **October 2026**, moving to Swift Package Manager. Not
urgent, but it is a migration with a date attached.

---

## Service account key rotated (2026-09-05)

The original key was pasted into a chat transcript and had to be retired. Key
`5d854b5a62…` was replaced with `2292afe12f…` on the same service account,
`firebase-adminsdk-fbsvc@hrms-dendo.iam.gserviceaccount.com`.

Production keeps the credential at **`/home/ubuntu/secrets/firebase-key.json`**,
outside the repository tree, with `FCM_SERVICE_ACCOUNT_JSON` pointing at that
path. This matters: the deploy rsyncs `apps/backend` with `--delete`, so a key
placed inside the app directory is removed on the next deploy — silently, since
push failures never fail the action that produced them.

Order that made it safe: create the new key, install and verify locally
(delivered to both platforms), install on the server, prove the server can
obtain a Google access token with it, **then** delete the old key, then verify
again. Deleting first would have left no working credential and no way to tell.

Verifying the server without a device on production: load the credential with
the app's own `firebase-admin` and call `cert(creds).getAccessToken()`. It is
read-only, sends nothing, and proves the key authenticates from that machine —
which is the part a rotation can break. Note that FCM initialisation is **lazy**,
so a clean log after a restart proves nothing until a push is actually
attempted.

---

## Verified end to end (2026-08-25)

| Step | iOS | Android |
|---|---|---|
| Firebase init | ✓ | ✓ |
| Permission granted | ✓ | ✓ |
| Token registered (142 chars) | ✓ | ✓ |
| Firebase accepted the send | ✓ | ✓ |
| Token survived the send | ✓ | ✓ |

That last row is the meaningful one for iOS. A missing or wrong APNs key makes
Firebase report the token as unregistered, and `dispatchPush` deletes it. The
token remaining is evidence that Firebase reached Apple.

Triggered from real business events on both platforms, not synthetic
messages. On Android the whole path ran end to end: Vikram applied for casual
leave through the employee API, an admin approved it, and *"Leave request
approved — Your casual request for 2 day(s) was approved."* appeared in the
notification tray.

### Every dispatch is logged (added 2026-09-05)

```json
{"type":"PERMISSION_DECISION","delivered":2,"failed":0,"devices":2,"msg":"Push dispatched"}
```

This was added after rotating the service account key, when it turned out the
logs could not answer "did that push go out?".

`sendEachForMulticast` reports per-token failures **in its result**, not by
throwing. Nothing reached the catch, nothing was logged, and `successCount`
was computed and then returned into a caller that discards it. A send rejected
for every device looked exactly like a send delivered to every device — silence
either way. Verifying the rotation meant writing a throwaway script to query
FCM directly, which is not a thing anyone will do at 2am.

Two lines now:

- **`Push dispatched`** (info, always) — `delivered`, `failed`, `devices`.
- **`Push rejected for some devices`** (warn) — only for failures that are *not*
  dead tokens: a revoked credential, a quota refusal, an APNs misconfiguration.
  Dead tokens are already reported as removals, and warning twice about the
  same thing teaches people to ignore the warning that matters.

Error codes are logged, never tokens: a device token identifies a person's
handset.

### iOS shows nothing unless the app says how to present it (2026-09-07)

Push arrived on iOS as an in-app banner and **never in the notification bar**.
The cause was not the credential, the token, or the entitlement — it was a
missing `firebase.json`.

iOS asks a running app how to present an incoming notification
(`willPresentNotification`). react-native-firebase answers with:

```objc
[[RNFBJSON shared] getArrayValue:@"messaging_ios_foreground_presentation_options"
                    defaultValue:@[]];
UNNotificationPresentationOptions presentationOptions = UNNotificationPresentationOptionNone;
```

The default is an **empty array**, which is `UNNotificationPresentationOptionNone`
— an explicit instruction to display nothing. With no `firebase.json` in the
project, that default applied to every notification.

`apps/mobile/firebase.json` now sets `["badge", "sound", "list"]`. `"banner"` is
deliberately omitted: the app draws its own `ForegroundNotificationBanner`, and
enabling both shows two banners for one notification. `"list"` was the missing
piece — it files the notification into Notification Centre so it persists
instead of disappearing with the in-app banner.

The config is shipped as base64 in `Info.plist` under `firebase_json_raw`, so a
**rebuild is required** and it can be verified in the built app:

```bash
python3 -c "import plistlib,base64; print(base64.b64decode(
  plistlib.load(open('<App>.app/Info.plist','rb'))['firebase_json_raw']).decode())"
```

Note the file is parsed strictly — a JSON comment key (`"//"`) fails the build
with "Failed to parse firebase.json".

### How this was found, and three wrong answers first

FCM reported `delivered: 1` every time, which says only that **FCM accepted the
message** — nothing about what the phone did with it. Three plausible theories
were wrong before the device log settled it:

1. **APNs environment mismatch.** Wrong: `FIRMessagingIsProductionApp()` reads
   the embedded provisioning profile, not the build configuration, and there is
   no release-build short-circuit.
2. **Stale token after reinstall.** Wrong: FCM tokens survive reinstall via the
   Keychain, and the API refreshes the existing row, so the timestamp cannot
   distinguish the two cases anyway.
3. **No APNs token linked.** Wrong: the IID `details=true` response omits
   `apnsTokenInfo`, but the device log showed iOS issuing a per-app token
   normally. Firebase's "APNS device token not set" warning at launch is a
   startup race — the token arrived 61 ms later.

What actually settled it, and should be the first step next time:

```bash
idevicesyslog > device.log          # then send a push
grep -aE "apsd.*Received message for enabled topic" device.log   # did APNs deliver?
grep -aE "willPresentNotification|usernotificationsd.*create" device.log  # what did iOS do with it?
```

`apsd` receiving the message proves delivery. A `create` from
`usernotificationsd` proves it was filed. Neither is visible from the server.

### Android 13+ permission is NOT handled by Firebase (2026-09-07)

`ensurePushPermission` called react-native-firebase's `requestPermission` and
trusted the result on both platforms. On Android that method is a stub:

```java
public void requestPermission(ReadableMap permissions, Promise promise) {
  promise.resolve(1);   // AUTHORIZED, unconditionally
}
```

It never prompts and never looks at POST_NOTIFICATIONS. So the function
returned true on every Android device, the app registered a device token, and
Android discarded every notification because the permission had never been
granted.

**Nothing anywhere reports this.** FCM accepts the message and returns success,
so `Push dispatched` logs `delivered: 2, failed: 0` while the handset shows
nothing. It was found by installing a release build on a clean handset,
receiving nothing, and reading:

```bash
adb shell dumpsys package com.dendopeople | grep POST_NOTIFICATIONS
#   POST_NOTIFICATIONS: granted=false
```

Android 13+ now asks through `PermissionsAndroid` and only registers a token on
GRANTED. `NEVER_ASK_AGAIN` counts as a refusal — the employee has to enable it
in Settings, and registering a token would claim a delivery that cannot happen.
Below API 33 the permission does not exist, so no prompt is needed.

Verified on a clean install: the prompt now appears at sign-in, and the
notification shade goes from 0 to 2 on the next send. `adb shell pm grant` will
not work around this on ColorOS — it refuses `GRANT_RUNTIME_PERMISSIONS` from
the shell, so the grant has to come from the prompt or Settings.

### A force-stopped Android app receives nothing

Four delivery attempts appeared to fail before this was understood. The app
had been backgrounded with `adb shell am force-stop`, and **Android does not
deliver FCM messages to an app in the stopped state** until it is launched
again. Firebase still accepts the message and returns a message ID, so the
server side looks entirely healthy.

It nearly led to blaming the emulator. Use HOME to background an app when
testing push, never force-stop.

The same applies in production: an employee who force-stops DENDO PEOPLE from
app settings stops receiving push until they reopen it, with nothing to
indicate why.

### Apple's two-key limit

Apple allows **two APNs auth keys per team**, and `.p8` files can only be
downloaded once. If both slots are taken and the files are lost, the options
are an APNs *certificate* — which is per-app and does not count against the
limit — or revoking an existing key. On a shared team account, revoking stops
push for whichever app was using it, with no warning to its owner.

---

## Earlier: Android

A 142-character FCM token reached the backend and was stored against the
signed-in employee — Firebase init, token issue, API call and database write
all confirmed.

**`POST_NOTIFICATIONS` was `granted=false` and the token was still issued.**
That is correct Android behaviour: FCM registers the device regardless, and
the permission only governs whether a notification is *displayed*. A device
can therefore be registered and reachable while the employee sees nothing,
which is worth remembering the first time somebody reports that push is not
working.

Actually delivering a message still needs `FCM_SERVICE_ACCOUNT_JSON`.

---

## Remaining for iOS

Push signing cannot be set up from the command line. The build fails with
*"Provisioning profile 'iOS Team Provisioning Profile: \*' doesn't include the
Push Notifications capability"* — a **wildcard** profile, which cannot carry
push. Writing the entitlements file by hand is not enough; the capability has
to be registered against an explicit App ID, and only Xcode does that.

1. Open `apps/mobile/ios/DendoPeople.xcworkspace`
2. **DendoPeople** target → **Signing & Capabilities** → **+ Capability** →
   **Push Notifications**
3. Firebase Console → Project Settings → Cloud Messaging → upload an **APNs
   Authentication Key**

`DendoPeople.entitlements` is committed and ready; it is deliberately **not**
referenced from the build settings, because doing so fails every iOS build
until step 1 is done. Xcode wires it up itself.

Team `67AL8C3XV4` holds an Apple Distribution certificate, so the account is
paid and push is available to it.

---

## What is already built

**Employee app** — `src/lib/push.ts`, `src/features/notifications/usePushRegistration.ts`

Registration happens **after sign-in**, not at launch, for two reasons: the
request needs an access token to say whose device this is, and asking for
notification permission on a login screen — before the employee has seen
anything worth being notified about — is how people learn to tap Deny.

The token is re-registered whenever FCM rotates it. FCM rotates on reinstall,
restore, and its own schedule; a token registered once and never refreshed goes
stale silently and delivery just stops.

Every failure is swallowed. Push is a prompt to look at the Notifications
screen, never the only copy, so nothing in this path can interrupt somebody who
only wants to check in.

**Backend** — `src/notifications/dispatcher.ts`

| Behaviour | Why |
|---|---|
| Skips entirely when `FCM_SERVICE_ACCOUNT_JSON` is unset | The app's history still loads from the API; only the push is missing |
| Never throws | A failed push must not roll back the leave approval that triggered it |
| Stringifies all payload values | FCM rejects non-string data and drops the whole send |
| Deletes tokens FCM reports unregistered | Otherwise every future send retries a device that no longer exists |
| Keeps tokens that failed transiently | A server outage is not a dead device |
| Logs a bad credential **once** | A malformed key does not fix itself; repeating it buries everything else |

---

## Remaining setup, once the identifiers agree

1. **Service account key** — Firebase Console → Project Settings → Service
   Accounts → Generate new private key. Save as
   `apps/backend/fcm-service-account.json` (gitignored) and point
   `FCM_SERVICE_ACCOUNT_JSON` at it. **This is a real secret**, unlike the
   client configs, which identify the app rather than authenticate it.
2. **Android** — drop `google-services.json` into `android/app/`, add the
   `com.google.gms:google-services` classpath and plugin.
3. **iOS** — add `GoogleService-Info.plist` to the Xcode target, enable the
   Push Notifications capability, and upload an APNs key to Firebase. **iOS
   push does not work in the simulator**; it needs a physical device.
4. **Verify on hardware.** Delivery cannot be confirmed in a simulator, and the
   iOS failure mode is silence — the same reason the three `localhost` bugs
   survived simulator testing.

---

## APNs environments: what each build actually uses

The entitlement `aps-environment` decides which APNs host the token is
registered against, and a token minted for one is rejected by the other.

| Build | `aps-environment` | APNs |
|---|---|---|
| `npm run ios` / Xcode Run | `development` | Sandbox |
| TestFlight | `production` | Production |
| App Store | `production` | Production |

This is why D64 mattered. The Release configuration was exporting with the
development entitlements file, so an archived build carried `development` while
being delivered through a channel that only speaks to production APNs — silence
on the device, and `Push dispatched` with a healthy `delivered` count on the
server, because FCM had accepted it.

Every push verified during development went through **sandbox**. Confirming the
fix therefore required a TestFlight install, not another `run-ios`: only
TestFlight exercises the production path.

**Confirmed on 8 September 2026** — 1.0 build 2, installed from TestFlight,
delivered to the lock screen. Production APNs verified end to end.
