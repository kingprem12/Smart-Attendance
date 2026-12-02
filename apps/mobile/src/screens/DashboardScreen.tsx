import { useRef, useState } from 'react'
import {
  ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native'
import { Bell, CalendarDays, ChevronRight, Clock, Coffee, ListTodo } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  useBreakInMutation, useBreakOutMutation, useCheckInMutation, useCheckOutMutation,
  useDashboardQuery, type NextAction,
} from '@/features/attendance/attendanceApi'
import { useMeQuery } from '@/features/auth/authApi'
import { LocationError, ensureLocationPermission, getCurrentPosition } from '@/lib/location'
import type { ApiError } from '@/app/api'
import { Badge, Body, Button, ErrorText } from '@/components'
import { ScreenHeader } from '@/components/ScreenHeader'
import { theme, formatDate, formatTime } from '@/lib/theme'

const ACTION_LABEL: Record<NextAction, string> = {
  CHECK_IN: 'Check in',
  BREAK_IN: 'End break',
  CHECK_OUT: 'Check out',
  NONE: 'Nothing to do',
}

const minuteToTime = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const period = h < 12 ? 'AM' : 'PM'
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${period}`
}

/**
 * Morning / afternoon / evening in the organisation's timezone rather than the
 * handset's, so a phone left on another timezone still greets with the working
 * day everyone else is in.
 */
export const greetingFor = (instant: Date) => {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' })
      .format(instant),
  )
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export const DashboardScreen = ({
  onOpenNotifications,
}: { onOpenNotifications: () => void }) => {
  const insets = useSafeAreaInsets()
  const { data: me } = useMeQuery()
  const { data, isLoading, refetch, isFetching } = useDashboardQuery()
  const [checkIn, { isLoading: checkingIn }] = useCheckInMutation()
  const [checkOut, { isLoading: checkingOut }] = useCheckOutMutation()
  const [breakOut, { isLoading: breakingOut }] = useBreakOutMutation()
  const [breakIn, { isLoading: breakingIn }] = useBreakInMutation()
  const [error, setError] = useState<string | null>(null)

  /**
   * True from the moment the button is pressed, not from when the request
   * starts.
   *
   * The mutation flags only go true once the network call begins — which is
   * AFTER permission and a GPS fix, and a high-accuracy fix can take the full
   * twenty-second timeout. For all that time the button showed its normal
   * label, enabled and idle, so the press looked ignored and people pressed
   * again. Every press started another punch; the first one won, the rest
   * arrived after the day had been recorded, and the employee was told an
   * unexpected error had occurred on an attendance that had in fact worked.
   */
  const [locating, setLocating] = useState(false)
  /** A ref as well as state: two presses in the same tick see the same state. */
  const punching = useRef(false)

  const busy = locating || checkingIn || checkingOut || breakingOut || breakingIn

  /**
   * Only when the server will judge a location does the app ask for one
   * (2026-10-10). DENDO checks attendance by office network, and with the
   * geofence off the fix was a wait of up to twenty seconds for coordinates
   * nobody used. Anything but an explicit `false` still locates: a server that
   * does not say is an older one, and that one always needs a position.
   */
  const locationRequired = data?.locationRequired !== false

  /**
   * When a punch needs a location, permission and the fix are obtained first
   * and failures are reported in the user's terms rather than as a network
   * error.
   */
  const punch = async (kind: 'IN' | 'OUT') => {
    if (punching.current) return
    punching.current = true
    setLocating(true)
    setError(null)
    try {
      let body = {}
      if (locationRequired) {
        await ensureLocationPermission()
        const position = await getCurrentPosition()
        body = {
          latitude: position.latitude,
          longitude: position.longitude,
          accuracyMeters: position.accuracyMeters,
        }
      }
      if (kind === 'IN') await checkIn(body).unwrap()
      else await checkOut(body).unwrap()
    } catch (caught) {
      if (caught instanceof LocationError) {
        setError(caught.message)
        return
      }
      // The server decides the geofence, so its message is the accurate one —
      // "You are outside the permitted attendance location."
      setError((caught as { data?: ApiError }).data?.message ?? 'Could not record attendance.')
    } finally {
      punching.current = false
      setLocating(false)
    }
  }

  const takeBreak = async () => {
    setError(null)
    try {
      await breakOut().unwrap()
    } catch (caught) {
      setError((caught as { data?: ApiError }).data?.message ?? 'Could not start the break.')
    }
  }

  const endBreak = async () => {
    setError(null)
    try {
      await breakIn().unwrap()
    } catch (caught) {
      setError((caught as { data?: ApiError }).data?.message ?? 'Could not end the break.')
    }
  }

  const runPrimaryAction = () => {
    if (!data) return
    switch (data.nextAction) {
      case 'CHECK_IN': return punch('IN')
      case 'CHECK_OUT':
        // Checking out ends the day, so it is confirmed rather than instant.
        return Alert.alert('Check out?', 'This records the end of your shift.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Check out', onPress: () => punch('OUT') },
        ])
      case 'BREAK_IN': return endBreak()
      default: return undefined
    }
  }

  const attendance = data?.todayAttendance
  const unread = data?.unreadNotificationCount ?? 0

  return (
    <View style={styles.screen}>
      <ScrollView
        // The header applies the safe-area inset itself, so iOS must not add
        // its own on top: "automatic" pushed the gradient down the screen and
        // left the pale background showing above it.
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + theme.spacing(8) }]}
        refreshControl={<RefreshControl refreshing={isFetching} onRefresh={() => void refetch()} />}
      >
        <ScreenHeader
          subtitle={greetingFor(new Date())}
          title={me ? me.firstName : ' '}
          overlap={theme.spacing(12)}
          right={
            <Pressable
              onPress={onOpenNotifications}
              style={styles.bell}
              accessibilityRole="button"
              accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}
            >
              <Bell size={22} color="#ffffff" />
              {unread ? (
                <View style={styles.bellBadge}>
                  <Text style={styles.bellBadgeText}>{unread > 9 ? '9+' : unread}</Text>
                </View>
              ) : null}
            </Pressable>
          }
        >
          <Text style={styles.heroDate}>{data ? formatDate(data.workDate) : 'Loading…'}</Text>
        </ScreenHeader>

        <View style={styles.body}>
          {/* Lifted into the gradient: the day's single most important card
              should not sit in the same plane as everything under it. */}
          <View style={[styles.card, styles.punchCard]}>
            <View style={styles.shiftRow}>
              <View style={styles.shiftText}>
                <Text style={styles.overline}>TODAY'S SHIFT</Text>
                <Text style={styles.shiftName}>
                  {data?.todayShift?.name ?? 'No shift assigned'}
                </Text>
                {data?.todayShift ? (
                  <View style={styles.shiftHours}>
                    <Clock size={13} color={theme.colors.muted} />
                    <Text style={styles.shiftHoursText}>
                      {minuteToTime(data.todayShift.startMinute)} – {minuteToTime(data.todayShift.endMinute)}
                    </Text>
                  </View>
                ) : null}
              </View>
              {attendance ? (
                <Badge
                  label={attendance.status.replace('_', ' ').toLowerCase()}
                  tone={attendance.status === 'PRESENT' ? 'success' : 'warning'}
                />
              ) : null}
            </View>

            <View style={styles.punchRow}>
              <View style={styles.punchCell}>
                <Text style={styles.punchLabel}>CHECKED IN</Text>
                <Text style={styles.punchTime}>{formatTime(attendance?.checkInAt)}</Text>
                {attendance?.isLate ? <Badge label="Late" tone="warning" /> : null}
              </View>
              <View style={styles.punchDivider} />
              <View style={styles.punchCell}>
                <Text style={styles.punchLabel}>CHECKED OUT</Text>
                <Text style={styles.punchTime}>{formatTime(attendance?.checkOutAt)}</Text>
              </View>
            </View>

            <ErrorText message={error} />

            {/* The server decides what comes next, so the app does not
                reimplement the punch state machine and drift from it. */}
            <Button
              title={data ? ACTION_LABEL[data.nextAction] : 'Loading…'}
              onPress={runPrimaryAction}
              loading={busy}
              disabled={busy || isLoading || !data || data.nextAction === 'NONE'}
            />

            {/* Says what the wait is for. A spinner alone reads as "stuck"
                when it lasts twenty seconds, which is how long a cold GPS fix
                can take indoors. */}
            {locating && locationRequired ? (
              <Text style={styles.hint}>Getting your location…</Text>
            ) : null}

            {data?.nextAction === 'CHECK_OUT' ? (
              // Disabled by `busy`, not just by its own mutation: a check-out
              // spends up to twenty seconds waiting on a GPS fix, and for all
              // of that time this sat here live next to a spinning, disabled
              // Check out — so the obvious thing to press was the one control
              // that still worked.
              <Pressable
                onPress={takeBreak}
                disabled={busy}
                style={({ pressed }) => [
                  styles.breakButton,
                  // Greyed rather than silently inert: a control that ignores
                  // a press without looking any different is why people press
                  // it again.
                  busy && styles.breakButtonDisabled,
                  pressed && styles.breakButtonPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
              >
                {breakingOut ? (
                  <ActivityIndicator color={theme.colors.primary} />
                ) : (
                  <>
                    <Coffee size={16} color={theme.colors.primary} />
                    <Text style={styles.breakText}>Start break</Text>
                  </>
                )}
              </Pressable>
            ) : null}

            {!data?.todayShift ? (
              <Text style={styles.hint}>
                You have no shift for today, so attendance cannot be recorded. Contact HR if that
                looks wrong.
              </Text>
            ) : null}
          </View>

          {/* Colour-blocked rather than two more white rectangles: the numbers
              are the point, so they carry the weight. */}
          <View style={styles.statRow}>
            <View style={[styles.card, styles.stat, styles.statLeave]}>
              <View style={[styles.statIcon, { backgroundColor: theme.colors.accentLight }]}>
                <CalendarDays size={18} color={theme.colors.accent} />
              </View>
              <Text style={styles.statValue}>{data?.casualLeaveBalance ?? '—'}</Text>
              <Text style={styles.statLabel}>Casual leave</Text>
              <Text style={styles.statSub}>days available</Text>
            </View>

            <View style={[styles.card, styles.stat, styles.statTasks]}>
              <View style={[styles.statIcon, { backgroundColor: theme.colors.primaryLight }]}>
                <ListTodo size={18} color={theme.colors.primary} />
              </View>
              <Text style={styles.statValue}>{data?.openTaskCount ?? '—'}</Text>
              <Text style={styles.statLabel}>Open tasks</Text>
              <Text style={styles.statSub}>in progress</Text>
            </View>
          </View>

          <Pressable onPress={onOpenNotifications} accessibilityRole="button">
            <View style={[styles.card, styles.notificationsRow]}>
              <View style={[styles.statIcon, { backgroundColor: theme.colors.primaryLight }]}>
                <Bell size={18} color={theme.colors.primary} />
              </View>
              <View style={styles.notificationsText}>
                <Text style={styles.rowTitle}>Notifications</Text>
                <Body muted>{unread ? `${unread} unread` : 'Nothing unread'}</Body>
              </View>
              {unread ? (
                <View style={styles.countPill}>
                  <Text style={styles.countPillText}>{unread}</Text>
                </View>
              ) : null}
              <ChevronRight size={20} color={theme.colors.subtle} />
            </View>
          </Pressable>

          {data?.upcomingNonWorkingDays.length ? (
            <View style={styles.card}>
              <Text style={styles.overline}>COMING UP</Text>
              {data.upcomingNonWorkingDays.map((day) => (
                <View key={day.date} style={styles.dayRow}>
                  {/* A coloured rule turns a flat list into something the eye
                      can follow down the page. */}
                  <View style={styles.dayMarker} />
                  <Text style={styles.dayDate}>{formatDate(day.date)}</Text>
                  <Badge label={day.reason ?? day.type.replace(/_/g, ' ').toLowerCase()} />
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  content: { flexGrow: 1 },

  heroDate: { ...theme.text.caption, color: 'rgba(255,255,255,0.75)', marginTop: 4 },
  bell: {
    width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  bellBadge: {
    position: 'absolute', top: 6, right: 6, minWidth: 16, height: 16, borderRadius: 8,
    paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.danger,
  },
  bellBadgeText: { color: '#ffffff', fontSize: 10, fontWeight: '700' },

  body: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(4) },
  card: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    padding: theme.spacing(4),
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...theme.shadow.card,
  },
  punchCard: { marginTop: -theme.spacing(12) },

  overline: { ...theme.text.caption, fontWeight: '700', letterSpacing: 0.8, color: theme.colors.subtle },
  shiftRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  shiftText: { flex: 1 },
  shiftName: { ...theme.text.display, color: theme.colors.foreground, marginTop: 2 },
  shiftHours: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
  shiftHoursText: { ...theme.text.body, color: theme.colors.muted },

  punchRow: {
    flexDirection: 'row', alignItems: 'stretch',
    marginTop: theme.spacing(4), marginBottom: theme.spacing(4),
  },
  punchCell: { flex: 1, gap: 3 },
  punchDivider: { width: 1, backgroundColor: theme.colors.border, marginHorizontal: theme.spacing(3) },
  punchLabel: { ...theme.text.caption, fontWeight: '700', letterSpacing: 0.6, color: theme.colors.subtle },
  punchTime: { ...theme.text.display, color: theme.colors.foreground },

  breakButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginTop: theme.spacing(2), paddingVertical: 13,
    borderRadius: theme.radius.md, backgroundColor: theme.colors.primaryLight,
  },
  breakButtonDisabled: { opacity: 0.5 },
  breakButtonPressed: { opacity: 0.85 },
  breakText: { ...theme.text.bodyStrong, color: theme.colors.primary },
  hint: { marginTop: theme.spacing(3), ...theme.text.caption, color: theme.colors.muted },

  statRow: { flexDirection: 'row', gap: theme.spacing(3) },
  stat: { flex: 1, gap: 2, paddingVertical: theme.spacing(4) },
  statLeave: { borderColor: '#cfe8dd' },
  statTasks: { borderColor: '#d3e2f2' },
  statIcon: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center', marginBottom: theme.spacing(2),
  },
  statValue: { ...theme.text.figure, color: theme.colors.foreground },
  statLabel: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  statSub: { ...theme.text.caption, color: theme.colors.muted },

  notificationsRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(3) },
  notificationsText: { flex: 1 },
  rowTitle: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  countPill: {
    minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7,
    alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primary,
  },
  countPillText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },

  dayRow: {
    flexDirection: 'row', alignItems: 'center', gap: theme.spacing(3),
    marginTop: theme.spacing(3),
  },
  dayMarker: { width: 3, height: 26, borderRadius: 2, backgroundColor: theme.colors.primaryLight },
  dayDate: { flex: 1, ...theme.text.body, color: theme.colors.foreground },
})
