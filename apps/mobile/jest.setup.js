/* eslint-env jest */

// Native modules have no JS implementation under Jest, so each is replaced by
// the smallest fake that still lets a test assert on how the app uses it.

jest.mock('react-native-keychain', () => ({
  setGenericPassword: jest.fn(async () => true),
  getGenericPassword: jest.fn(async () => false),
  resetGenericPassword: jest.fn(async () => true),
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'whenUnlockedThisDeviceOnly' },
}))

jest.mock('react-native-permissions', () => ({
  check: jest.fn(async () => 'granted'),
  request: jest.fn(async () => 'granted'),
  PERMISSIONS: {
    IOS: { LOCATION_WHEN_IN_USE: 'ios.permission.LOCATION_WHEN_IN_USE' },
    ANDROID: { ACCESS_FINE_LOCATION: 'android.permission.ACCESS_FINE_LOCATION' },
  },
  RESULTS: {
    GRANTED: 'granted',
    DENIED: 'denied',
    BLOCKED: 'blocked',
    UNAVAILABLE: 'unavailable',
    LIMITED: 'limited',
  },
}))

jest.mock('react-native-geolocation-service', () => ({
  getCurrentPosition: jest.fn(),
}))

// The library ships its own mock; hand-rolling one leaves React Navigation
// without the context it reads at render time.
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
)

jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(),
}))

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  isErrorWithCode: jest.fn(() => false),
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
  // Real values, and iOS ones on purpose: the picker takes Uniform Type
  // Identifiers there and MIME types on Android, and passing the wrong kind
  // greys out every file rather than failing loudly.
  types: { pdf: 'com.adobe.pdf' },
}))

jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: jest.fn(() => ({})),
  getToken: jest.fn(async () => 'test-token'),
  requestPermission: jest.fn(async () => 1),
  onTokenRefresh: jest.fn(() => () => {}),
  onMessage: jest.fn(() => () => {}),
  AuthorizationStatus: { AUTHORIZED: 1, PROVISIONAL: 2, DENIED: 0 },
}))

// The charts render native SVG; the suites assert on data and copy, not on
// drawing, so a placeholder keeps them focused on what they actually check.
jest.mock('react-native-gifted-charts', () => ({
  BarChart: () => null,
  PieChart: () => null,
}))

/**
 * Icons ship as .mjs, which the React Native preset's transform does not pick
 * up. The suites assert on data and copy rather than on which glyph rendered,
 * so a stub is both sufficient and faster than transforming the package.
 */
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }))

/**
 * `npm test` runs with --forceExit, and that is a deliberate trade rather than
 * an oversight.
 *
 * React Native's preset implements requestAnimationFrame as
 * `setTimeout(() => callback(jest.now()), 0)`. A Modal opening schedules one;
 * if it is still pending when Jest tears the environment down, `jest.now()`
 * throws and the process exits 1 while every test passed — a failure with no
 * failing test, which is worse than useless as a signal.
 *
 * Three narrower fixes were tried and rejected: `jest.clearAllTimers()` only
 * affects fake timers and silently did nothing; flushing with setImmediate did
 * not drain frames scheduled during unmount; and overriding
 * requestAnimationFrame to run synchronously changed timing enough to break an
 * unrelated logout test, trading one false signal for another.
 *
 * What this costs: a genuine handle leak introduced later will not fail the
 * build. `npm run test:leaks` runs the same suite with --detectOpenHandles and
 * is the thing to reach for when a test starts behaving oddly.
 */

// Screens are always inside a navigator in the app, but tests render them on
// their own, where `useFocusEffect` has no navigation context and throws. It
// stands in as a plain effect: a rendered screen in a test is a focused one.
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native')
  const { useEffect } = require('react')
  return { ...actual, useFocusEffect: (callback) => useEffect(callback, [callback]) }
})
