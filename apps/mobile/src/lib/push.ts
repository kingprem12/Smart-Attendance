import { PermissionsAndroid, Platform } from 'react-native'
import {
  AuthorizationStatus, getMessaging, getToken, onMessage, onTokenRefresh, requestPermission,
} from '@react-native-firebase/messaging'

/**
 * Push registration (PRD §86, TECH_STACK §18).
 *
 * The stored Notification row is the record of truth, and the app's list reads
 * from the API — so push is a prompt to look, never the only copy. If any of
 * this fails the employee still sees everything in the Notifications screen,
 * which is why nothing here throws.
 */

export type PushPlatform = 'IOS' | 'ANDROID'

export const pushPlatform = (): PushPlatform => (Platform.OS === 'ios' ? 'IOS' : 'ANDROID')

/** Android 13 (Tiramisu). Below this, notifications need no runtime grant. */
const ANDROID_NOTIFICATION_PERMISSION_API = 33

/**
 * Asks for notification permission on whichever platform is running.
 *
 * **`requestPermission` does not cover Android.** react-native-firebase's
 * Android implementation is a stub:
 *
 * ```java
 * public void requestPermission(ReadableMap permissions, Promise promise) {
 *   promise.resolve(1);   // AUTHORIZED, unconditionally
 * }
 * ```
 *
 * It never prompts and never looks at POST_NOTIFICATIONS. Trusting it meant
 * this function returned true on every Android device, the app registered a
 * token, and Android then discarded every notification because the permission
 * had never been granted. FCM reports such a send as delivered, so the failure
 * is invisible from the server — it was found by reading
 * `dumpsys package` on a handset that had received nothing.
 *
 * Android 13+ therefore asks through `PermissionsAndroid` first. Below 33 the
 * permission does not exist and notifications need no grant.
 *
 * On iOS the Firebase call is the right one. PROVISIONAL is accepted there
 * because a quiet notification is still a delivered one.
 */
export const ensurePushPermission = async (): Promise<boolean> => {
  try {
    if (Platform.OS === 'android') {
      if (Platform.Version < ANDROID_NOTIFICATION_PERMISSION_API) return true
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      )
      // NEVER_ASK_AGAIN is a refusal too: the employee has to enable it in
      // Settings, and registering a token would claim a delivery that cannot
      // happen.
      return result === PermissionsAndroid.RESULTS.GRANTED
    }

    const status = await requestPermission(getMessaging())
    return (
      status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL
    )
  } catch {
    return false
  }
}

/** The device's current FCM token, or null when push is unavailable. */
export const currentPushToken = async (): Promise<string | null> => {
  try {
    const token = await getToken(getMessaging())
    return token || null
  } catch {
    // No Firebase config, no network, or a simulator without push support.
    return null
  }
}

/**
 * FCM rotates tokens without warning — on reinstall, restore, or its own
 * schedule. A token registered once and never refreshed goes stale silently,
 * and the employee simply stops receiving anything.
 */
export const onPushTokenRefresh = (handler: (token: string) => void) => {
  try {
    return onTokenRefresh(getMessaging(), handler)
  } catch {
    return () => {}
  }
}

/** What the app needs from a push to show it. Everything else is ignored. */
export interface PushMessage {
  title: string
  body: string
  type: string | null
}

/**
 * Delivers pushes that arrive while the app is open.
 *
 * Neither platform posts a tray notification for a foregrounded app — Android
 * hands the message straight to the process, and iOS suppresses the banner —
 * so without this a notification arriving during use is invisible until the
 * employee happens to open the Notifications screen.
 *
 * Returns a no-op unsubscribe when messaging is unavailable, so a simulator or
 * a build without Firebase config behaves like one that simply receives
 * nothing rather than crashing at startup.
 */
export const onForegroundMessage = (handler: (message: PushMessage) => void) => {
  try {
    return onMessage(getMessaging(), async (remoteMessage) => {
      const title = remoteMessage.notification?.title
      const body = remoteMessage.notification?.body
      // A data-only message has nothing to display. It still reaches the
      // Notifications screen through the API, so dropping it here loses
      // nothing.
      if (!title && !body) return
      handler({
        title: title ?? '',
        body: body ?? '',
        type: typeof remoteMessage.data?.type === 'string' ? remoteMessage.data.type : null,
      })
    })
  } catch {
    return () => {}
  }
}
