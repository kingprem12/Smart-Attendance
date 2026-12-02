import { PermissionsAndroid, Platform } from 'react-native'
import { onMessage, requestPermission } from '@react-native-firebase/messaging'
import { ensurePushPermission, onForegroundMessage } from '@/lib/push'

const onMessageMock = onMessage as unknown as jest.Mock

/** Runs whatever handler `onForegroundMessage` registered with FCM. */
const deliver = async (remoteMessage: unknown) => {
  const registered = onMessageMock.mock.calls.at(-1)?.[1] as (m: unknown) => Promise<void>
  await registered(remoteMessage)
}

beforeEach(() => {
  onMessageMock.mockClear()
  onMessageMock.mockImplementation(() => () => {})
})

/**
 * Neither platform posts a tray notification while the app is open — Android
 * hands the message to the process, iOS suppresses the banner. Delivery was
 * working long before anything was visible, which is exactly why this looked
 * like a broken push rather than a missing handler.
 */
describe('onForegroundMessage', () => {
  it('passes on the title, body and type of a notification', async () => {
    const seen = jest.fn()
    onForegroundMessage(seen)
    await deliver({
      notification: { title: 'Leave approved', body: 'Your leave was approved.' },
      data: { type: 'LEAVE_DECISION' },
    })
    expect(seen).toHaveBeenCalledWith({
      title: 'Leave approved',
      body: 'Your leave was approved.',
      type: 'LEAVE_DECISION',
    })
  })

  it('reports a null type rather than inventing one', async () => {
    const seen = jest.fn()
    onForegroundMessage(seen)
    await deliver({ notification: { title: 'Something', body: 'happened' } })
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ type: null }))
  })

  // FCM allows any JSON in `data`; only a string is a usable screen name.
  it('ignores a type that is not a string', async () => {
    const seen = jest.fn()
    onForegroundMessage(seen)
    await deliver({ notification: { title: 'T', body: 'B' }, data: { type: { nested: true } } })
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ type: null }))
  })

  // A data-only message has nothing to display. It still reaches the
  // Notifications screen through the API, so dropping it loses nothing.
  it('shows nothing for a message with no title and no body', async () => {
    const seen = jest.fn()
    onForegroundMessage(seen)
    await deliver({ data: { type: 'SILENT_SYNC' } })
    expect(seen).not.toHaveBeenCalled()
  })

  it('still shows a message that has only a title', async () => {
    const seen = jest.fn()
    onForegroundMessage(seen)
    await deliver({ notification: { title: 'Only a title' } })
    expect(seen).toHaveBeenCalledWith({ title: 'Only a title', body: '', type: null })
  })

  it('unsubscribes through the handle FCM returned', () => {
    const unsubscribe = jest.fn()
    onMessageMock.mockImplementation(() => unsubscribe)
    onForegroundMessage(jest.fn())()
    expect(unsubscribe).toHaveBeenCalled()
  })

  /**
   * A simulator, or a build without Firebase config, has no messaging module.
   * Registration must degrade to receiving nothing rather than crashing the
   * app at startup — push is never the only copy of a notification.
   */
  it('returns a no-op when messaging is unavailable', () => {
    onMessageMock.mockImplementation(() => { throw new Error('no native module') })
    const unsubscribe = onForegroundMessage(jest.fn())
    expect(() => unsubscribe()).not.toThrow()
  })
})

// ------------------------------------------------------------ permission ---
/**
 * react-native-firebase's `requestPermission` is a stub on Android that
 * resolves AUTHORIZED without prompting or checking POST_NOTIFICATIONS. Relying
 * on it meant `ensurePushPermission` returned true on every Android device, a
 * token was registered, and Android discarded every notification because the
 * permission had never been granted — while FCM reported the sends as
 * delivered. These pin the platform split so that cannot come back.
 */
describe('ensurePushPermission', () => {
  const originalOS = Platform.OS
  const originalVersion = Platform.Version

  /** Platform.OS is a plain property on the preset's module, but define it
   *  rather than assign so a getter in a future version does not break this. */
  const setPlatform = (os: string, version = 0) => {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
    Object.defineProperty(Platform, 'Version', { value: version, configurable: true })
  }

  let request: jest.SpyInstance

  beforeEach(() => {
    request = jest.spyOn(PermissionsAndroid, 'request')
  })

  afterEach(() => {
    setPlatform(originalOS as string, originalVersion as number)
    request.mockRestore()
    jest.clearAllMocks()
  })

  it('asks Android 13+ for POST_NOTIFICATIONS and honours a grant', async () => {
    setPlatform('android', 33)
    request.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED)

    await expect(ensurePushPermission()).resolves.toBe(true)
    expect(request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
    // The Firebase call must not be what decides it on Android.
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it('refuses when Android denies', async () => {
    setPlatform('android', 34)
    request.mockResolvedValue(PermissionsAndroid.RESULTS.DENIED)

    await expect(ensurePushPermission()).resolves.toBe(false)
  })

  it('treats never_ask_again as a refusal', async () => {
    // The employee must enable it in Settings; registering a token would claim
    // a delivery that cannot happen.
    setPlatform('android', 34)
    request.mockResolvedValue(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)

    await expect(ensurePushPermission()).resolves.toBe(false)
  })

  it('does not ask below Android 13, where the permission does not exist', async () => {
    setPlatform('android', 32)

    await expect(ensurePushPermission()).resolves.toBe(true)
    expect(request).not.toHaveBeenCalled()
  })

  it('uses Firebase on iOS, where that call is the right one', async () => {
    setPlatform('ios')
    ;(requestPermission as unknown as jest.Mock).mockResolvedValue(1) // AUTHORIZED

    await expect(ensurePushPermission()).resolves.toBe(true)
    expect(request).not.toHaveBeenCalled()
    expect(requestPermission).toHaveBeenCalled()
  })
})
