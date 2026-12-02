# DENDO PEOPLE — Employee App

React Native 0.87 (New Architecture) + TypeScript.

## Running it

```bash
nvm use 22
npm ci

# iOS — pods are needed after any native dependency change
cd ios && LANG=en_US.UTF-8 bundle exec pod install && cd ..
npm run ios

# Android (needs ANDROID_HOME and an emulator)
export ANDROID_HOME=$HOME/Library/Android/sdk
npm run android
```

The backend must be running (`cd ../backend && npm run dev`).

## Reaching the API

Each target reaches the developer machine differently, and getting it wrong
produces a silent network failure rather than a useful error:

| Target | Host |
|---|---|
| iOS simulator | `localhost` |
| Android emulator | `10.0.2.2` (its alias for the host) |
| Physical device | the Mac's LAN address, same Wi-Fi |

`src/lib/config.ts` picks by platform. Override with `API_HOST` for a device.

**iOS blocks plain HTTP** by default. App Transport Security silently fails every
request until a localhost exception is added for development — it looks like a
networking bug and is not.

## Structure

```text
src/
├── app/          store, RTK Query base, secure token storage
├── components/   shared UI primitives
├── features/     one folder per domain, each owning its API slice
├── lib/          config, theme, formatting
├── navigation/   root navigator
└── screens/      screen components
```

## Conventions

**Tokens live in the Keychain / Android Keystore**, not AsyncStorage. These are
credentials; AsyncStorage is plain text on disk and readable on a rooted or
jailbroken device. AsyncStorage stays fine for non-sensitive preferences.

**A 401 triggers one refresh and a retry**, with concurrent 401s sharing a single
refresh. Access tokens last 15 minutes and phones resume hours later, so without
this almost every return to the app would land on the login screen.

**Screens use safe-area insets.** Without them content sits under the notch and
home indicator.

**Errors show the server's message.** The API writes them for users, and they
already avoid leaking whether an account exists.

## Built so far

- Login with secure token storage, surviving app restarts
- Dashboard: today's shift, punch times, leave balance, open tasks, upcoming
  non-working days
- Check in / check out / breaks, with location permission and geofencing

## Testing the geofence

Simulators fake GPS exactly; real phones drift 10–50 m and worse indoors. So
simulators verify the *logic*, and a device at the office verifies the *radius*.

```bash
# iOS
xcrun simctl location booted set 12.9158,77.6165   # at the office
xcrun simctl location booted set 12.9338,77.6165   # ~2 km away, refused
```

Android: Extended controls (…) → Location → set coordinates → Send.

## Gotchas hit while setting this up

- CocoaPods fails with `Unicode Normalization not appropriate for ASCII-8BIT`
  unless `LANG=en_US.UTF-8` is set.
- Reanimated 4 needs `react-native-worklets` as a separate package; the pod
  error names `RNWorklets` without saying where it comes from.
- `run-ios` does not keep Metro alive in a non-interactive shell — start it
  separately with `npx react-native start`.
- `react-native-permissions` compiles only the handlers named in the Podfile's
  `setup_permissions([...])`. Without it every check fails at runtime with "No
  permission handler detected", which reads like a linking bug.
- The RN template ships `NSLocationWhenInUseUsageDescription` with an **empty**
  string. iOS then shows a blank permission prompt and App Store review rejects
  it, so it must be filled in.
- Android builds all four ABIs by default. Restricting `reactNativeArchitectures`
  to `arm64-v8a` took a local build from over twenty minutes to 46 seconds.
  Restore the full list for a Play Store release.
