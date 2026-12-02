import { useCallback, useEffect, useRef, useState } from 'react'
import { Animated, Pressable, StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useDispatch } from 'react-redux'
import { api } from '@/app/api'
import { onForegroundMessage, type PushMessage } from '@/lib/push'
import { theme } from '@/lib/theme'

/** How long a banner stays before sliding away on its own. */
const VISIBLE_MS = 4500
const SLIDE_MS = 220

/**
 * Shows a push that arrives while the app is open.
 *
 * Neither platform posts a tray notification for a foregrounded app, so an
 * approval landing while somebody is looking at their leave screen would
 * otherwise be silent — the symptom that made push look broken even once
 * delivery was working.
 *
 * A banner inside the app rather than an OS notification: the employee is
 * already here, and this needs no additional native dependency, so it cannot
 * affect how the app builds.
 *
 * The notification list and its unread badge are refreshed at the same time,
 * because the stored row is the record of truth (PRD §88) and the banner is
 * only a prompt to look.
 */
export const ForegroundNotificationBanner = () => {
  const insets = useSafeAreaInsets()
  const dispatch = useDispatch()
  const [message, setMessage] = useState<PushMessage | null>(null)
  const slide = useRef(new Animated.Value(0)).current
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const hide = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    Animated.timing(slide, {
      toValue: 0, duration: SLIDE_MS, useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setMessage(null)
    })
  }, [slide])

  useEffect(() => {
    const unsubscribe = onForegroundMessage((incoming) => {
      // A second push replaces the first rather than queueing: the newest one
      // is the one worth reading, and the list holds both either way.
      if (timer.current) clearTimeout(timer.current)
      setMessage(incoming)
      dispatch(api.util.invalidateTags(['Notification']))

      Animated.timing(slide, {
        toValue: 1, duration: SLIDE_MS, useNativeDriver: true,
      }).start()
      timer.current = setTimeout(hide, VISIBLE_MS)
    })

    return () => {
      unsubscribe()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [dispatch, hide, slide])

  if (!message) return null

  return (
    <Animated.View
      // Rendered above the navigator, so it must not sit under the status bar.
      style={[
        styles.container,
        { top: insets.top + 8 },
        {
          opacity: slide,
          transform: [{
            translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }),
          }],
        },
      ]}
      accessibilityLiveRegion="polite"
    >
      <Pressable onPress={hide} accessibilityRole="button" accessibilityLabel="Dismiss notification">
        <Text style={styles.title} numberOfLines={1}>{message.title}</Text>
        {message.body ? (
          <Text style={styles.body} numberOfLines={2}>{message.body}</Text>
        ) : null}
      </Pressable>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 100,
    elevation: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.card,
    paddingVertical: 12,
    paddingHorizontal: 14,
    shadowColor: '#0f1f33',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.colors.foreground,
  },
  body: {
    marginTop: 2,
    fontSize: 13,
    color: theme.colors.muted,
  },
})
