import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useRegisterDeviceTokenMutation } from '@/features/notifications/notificationApi'
import {
  currentPushToken, ensurePushPermission, onPushTokenRefresh, pushPlatform,
} from '@/lib/push'

/**
 * Registers this device for push once someone is signed in, and again whenever
 * FCM rotates the token.
 *
 * Runs after sign-in rather than at launch for two reasons: the request needs
 * an access token to identify whose device this is, and asking for
 * notification permission on a login screen — before the employee has seen
 * anything worth being notified about — is how people learn to tap Deny.
 *
 * Every failure is swallowed. Push is a prompt to look at the Notifications
 * screen, never the only copy of a notification, so nothing here should be
 * able to interrupt someone who just wants to check in.
 */
export const usePushRegistration = (signedIn: boolean) => {
  const [registerDeviceToken] = useRegisterDeviceTokenMutation()

  useEffect(() => {
    if (!signedIn) return
    let cancelled = false

    const register = (token: string) => {
      void registerDeviceToken({ token, platform: pushPlatform() })
        .unwrap()
        .catch(() => {
          // The notification history still loads from the API.
        })
    }

    const attempt = async () => {
      const granted = await ensurePushPermission()
      if (!granted || cancelled) return
      const token = await currentPushToken()
      if (token && !cancelled) register(token)
    }

    void attempt()

    /**
     * Tries again whenever the app comes back to the foreground.
     *
     * A fresh install has no token until FCM obtains one from Google, and that
     * can fail — after a reinstall it was observed retrying for minutes.
     * `currentPushToken` returns null on failure rather than throwing, so a
     * single attempt at sign-in would leave the employee registered nowhere and
     * silently receiving nothing, waiting on a token-refresh event that only
     * fires once FCM succeeds on its own.
     *
     * Re-registering an unchanged token is harmless: the API keys on the token,
     * so it refreshes the existing row rather than adding another.
     */
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !cancelled) void attempt()
    })

    // FCM rotates tokens on reinstall, restore, or its own schedule. Without
    // this the registration goes stale and delivery stops with no error.
    const unsubscribe = onPushTokenRefresh((token) => {
      if (!cancelled) register(token)
    })

    return () => {
      cancelled = true
      subscription.remove()
      unsubscribe()
    }
  }, [signedIn, registerDeviceToken])
}
