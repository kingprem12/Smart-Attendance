import { View, Text, StyleSheet } from 'react-native'
import { BarChart, PieChart } from 'react-native-gifted-charts'
import { theme } from '@/lib/theme'

/**
 * Charts for the employee's own record.
 *
 * Deliberately small and legible rather than dense: this is a phone, and the
 * question an employee asks is "how am I doing", not "what is every value".
 * The exact numbers stay available as text beside each chart, so the picture
 * never becomes the only way to read the data.
 */

const CHART_WIDTH = 300

export interface AttendanceBar {
  label: string
  present: number
  absent: number
}

/** Attendance across recent months: present days against days expected. */
/**
 * An axis whose gridlines land on whole numbers.
 *
 * These are counts of days, so a scale reading 0.0 / 1.7 / 3.3 / 5.0 — which is
 * what five units split three ways produced — labels the chart with values the
 * data can never take. Sizing the step first and deriving the maximum from it
 * keeps every label an integer at any range.
 */
export const integerAxis = (tallest: number, sections = 4) => {
  const step = Math.max(1, Math.ceil(tallest / sections))
  return { sections, maxValue: step * sections }
}

export const AttendanceBars = ({ data }: { data: AttendanceBar[] }) => {
  if (data.length === 0) return null

  const bars = data.flatMap((month) => [
    {
      value: month.present,
      label: month.label,
      frontColor: theme.colors.primary,
      spacing: 3,
      // Without an explicit width the library truncates to "A…", which tells
      // the employee nothing about which month they are looking at.
      labelWidth: 34,
      labelTextStyle: styles.axisLabel,
    },
    // Paired rather than stacked: "how many did I miss" is a different
    // question from "how many did I make", and stacking hides the smaller one.
    { value: month.absent, frontColor: theme.colors.danger },
  ])

  const tallest = Math.max(...data.map((m) => Math.max(m.present, m.absent)), 1)
  const axis = integerAxis(tallest)

  return (
    <View>
      <BarChart
        data={bars}
        width={CHART_WIDTH}
        height={140}
        barWidth={13}
        spacing={18}
        initialSpacing={14}
        endSpacing={8}
        roundedTop
        hideRules={false}
        rulesColor={theme.colors.border}
        rulesType="solid"
        yAxisThickness={0}
        xAxisColor={theme.colors.border}
        noOfSections={axis.sections}
        maxValue={axis.maxValue}
        // The library prints one decimal by default, so whole days read "4.0".
        formatYLabel={(label: string) => String(Math.round(Number(label)))}
        yAxisTextStyle={styles.axisLabel}
        disableScroll
      />
      <View style={styles.legend}>
        <Legend colour={theme.colors.primary} label="Present" />
        <Legend colour={theme.colors.danger} label="Absent" />
      </View>
    </View>
  )
}

export interface TaskSlice {
  label: string
  value: number
  colour: string
}

/** Task status split. A total in the centre keeps the figure readable. */
export const TaskDonut = ({ data, total }: { data: TaskSlice[]; total: number }) => {
  const slices = data.filter((slice) => slice.value > 0)
  if (slices.length === 0) return null

  return (
    <View style={styles.donutRow}>
      <PieChart
        donut
        radius={64}
        innerRadius={44}
        data={slices.map((slice) => ({ value: slice.value, color: slice.colour }))}
        innerCircleColor={theme.colors.card}
        centerLabelComponent={() => (
          <View style={styles.donutCentre}>
            <Text style={styles.donutValue}>{total}</Text>
            <Text style={styles.donutCaption}>task{total === 1 ? '' : 's'}</Text>
          </View>
        )}
      />
      <View style={styles.donutLegend}>
        {slices.map((slice) => (
          <View key={slice.label} style={styles.legendRow}>
            <View style={[styles.swatch, { backgroundColor: slice.colour }]} />
            <Text style={styles.legendLabel}>{slice.label}</Text>
            <Text style={styles.legendValue}>{slice.value}</Text>
          </View>
        ))}
      </View>
    </View>
  )
}

const Legend = ({ colour, label }: { colour: string; label: string }) => (
  <View style={styles.legendRow}>
    <View style={[styles.swatch, { backgroundColor: colour }]} />
    <Text style={styles.legendLabel}>{label}</Text>
  </View>
)

const styles = StyleSheet.create({
  axisLabel: { ...theme.text.caption, color: theme.colors.subtle },
  legend: { flexDirection: 'row', gap: theme.spacing(4), marginTop: theme.spacing(2) },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  legendLabel: { ...theme.text.caption, color: theme.colors.muted },
  legendValue: { ...theme.text.label, color: theme.colors.foreground, marginLeft: 'auto' },
  donutRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(5) },
  donutCentre: { alignItems: 'center' },
  donutValue: { ...theme.text.title, color: theme.colors.foreground },
  donutCaption: { ...theme.text.caption, color: theme.colors.subtle },
  donutLegend: { flex: 1, gap: theme.spacing(2) },
})
