import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMemo } from 'react'
import { useMyAttendanceQuery } from '@/features/attendance/attendanceApi'
import { AttendanceBars } from '@/components/charts'
import { monthlyAttendance } from '@/lib/attendanceSummary'
import { Badge, Body, Card, Label } from '@/components'
import { ScreenHeader } from '@/components/ScreenHeader'
import { theme, formatDate, formatTime } from '@/lib/theme'

const STATUS_TONE = (status: string) =>
  status === 'PRESENT' ? 'success'
  : status === 'ABSENT' ? 'danger'
  : status === 'INCOMPLETE' ? 'warning'
  : 'muted'

const hours = (minutes: number | null) =>
  minutes === null ? '—' : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`

export const AttendanceScreen = () => {
  const insets = useSafeAreaInsets()
  const { data, refetch, isFetching } = useMyAttendanceQuery({ page: 1 })

  const months = useMemo(() => monthlyAttendance(data?.data ?? []), [data])

  return (
    <ScrollView
      style={styles.flex}
      // The header applies the safe-area inset itself, so iOS must not add
      // its own on top: "automatic" pushed the gradient down the screen and
      // left the pale background showing above it.
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + theme.spacing(8) }]}
      refreshControl={<RefreshControl refreshing={isFetching} onRefresh={() => void refetch()} />}
    >
      <ScreenHeader subtitle="YOUR RECORD" title="Attendance" overlap={theme.spacing(8)} />

      <View style={styles.body}>

      {months.length ? (
        <Card style={styles.lifted}>
          <Label>Recent months</Label>
          <Body muted>Days present against days missed.</Body>
          <View style={styles.chart}>
            <AttendanceBars data={months} />
          </View>
        </Card>
      ) : null}

      {data?.data.length === 0 ? (
        <Card><Body muted>No attendance recorded yet.</Body></Card>
      ) : null}

      {data?.data.map((record) => (
        <Card key={record.id} style={styles.day}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.date}>{formatDate(record.workDate)}</Text>
              <Text style={styles.shift}>{record.shiftNameSnapshot ?? 'No shift'}</Text>
            </View>
            <Badge
              label={record.status.replace('_', ' ').toLowerCase()}
              tone={STATUS_TONE(record.status)}
            />
          </View>

          {/* One compact line rather than three tall columns: a month of
              attendance is scanned, not read, and the previous layout showed
              barely two days per screen. */}
          <View style={styles.times}>
            <View style={styles.timeCell}>
              <Text style={styles.timeLabel}>IN</Text>
              <Text style={styles.time}>{formatTime(record.checkInAt)}</Text>
            </View>
            <View style={styles.timeCell}>
              <Text style={styles.timeLabel}>OUT</Text>
              <Text style={styles.time}>{formatTime(record.checkOutAt)}</Text>
            </View>
            <View style={styles.timeCell}>
              <Text style={styles.timeLabel}>WORKED</Text>
              <Text style={styles.time}>{hours(record.workedMinutes)}</Text>
            </View>
          </View>

          {/* Break times are shown, not just their total: worked hours are
              check-in to check-out minus breaks, and an employee querying a
              short day needs to see which break accounted for it. */}
          {record.breaks?.length ? (
            <View style={styles.breaks}>
              <Body muted>Breaks · {hours(record.totalBreakMinutes)}</Body>
              {record.breaks.map((entry) => (
                <View key={entry.id} style={styles.breakRow}>
                  <Body muted>
                    {entry.type === 'DINNER' ? 'Dinner' : 'Lunch'}{' · '}
                    {formatTime(entry.breakOutAt)} – {entry.breakInAt ? formatTime(entry.breakInAt) : 'ongoing'}
                  </Body>
                  <Body muted>
                    {entry.durationMinutes === null ? '—' : `${entry.durationMinutes} min`}
                  </Body>
                </View>
              ))}
            </View>
          ) : null}

          {/* Flags are the employee's own record of what HR will see, so they
              are shown rather than hidden. */}
          {record.flags.length ? (
            <View style={styles.flags}>
              {record.flags.map((flag) => (
                <Badge key={flag.id} label={flag.type.replace(/_/g, ' ').toLowerCase()} tone="warning" />
              ))}
            </View>
          ) : null}
        </Card>
      ))}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: theme.colors.background },
  body: { paddingHorizontal: theme.spacing(5), gap: theme.spacing(3) },
  day: { paddingVertical: theme.spacing(3) },
  lifted: { marginTop: -theme.spacing(8) },
  content: { flexGrow: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerText: { flexDirection: 'row', alignItems: 'baseline', gap: theme.spacing(2), flex: 1 },
  date: { ...theme.text.bodyStrong, color: theme.colors.foreground },
  shift: { ...theme.text.caption, color: theme.colors.muted },
  times: { flexDirection: 'row', marginTop: theme.spacing(2) },
  timeCell: { flex: 1 },
  timeLabel: { ...theme.text.caption, fontWeight: '700', letterSpacing: 0.5, color: theme.colors.subtle },
  time: { ...theme.text.bodyStrong, color: theme.colors.foreground, marginTop: 1 },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: theme.spacing(3) },
  chart: { marginTop: theme.spacing(3), alignItems: 'center' },
  breaks: {
    marginTop: theme.spacing(3), paddingTop: theme.spacing(2),
    borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 2,
  },
  breakRow: { flexDirection: 'row', justifyContent: 'space-between' },
})
