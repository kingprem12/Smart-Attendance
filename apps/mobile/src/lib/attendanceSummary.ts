import type { AttendanceRecord } from '@/features/attendance/attendanceApi'
import type { AttendanceBar } from '@/components/charts'

const MONTH_LABELS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

/**
 * Groups attendance records into months for the chart.
 *
 * Aggregated on the client from the same rows the list renders, so the chart
 * cannot disagree with the history beneath it — both read one source.
 *
 * WFH counts as present: the employee worked, and a chart that showed it as a
 * gap would misrepresent an arrangement their admin approved.
 */
export const monthlyAttendance = (
  records: AttendanceRecord[],
  months = 6,
): AttendanceBar[] => {
  const buckets = new Map<string, { present: number; absent: number }>()

  for (const record of records) {
    const key = record.workDate.slice(0, 7)
    const bucket = buckets.get(key) ?? { present: 0, absent: 0 }
    if (record.status === 'PRESENT' || record.status === 'WFH') bucket.present += 1
    if (record.status === 'ABSENT') bucket.absent += 1
    buckets.set(key, bucket)
  }

  return [...buckets.entries()]
    // A month of nothing but leave or holidays would chart as an empty column
    // the employee has to interpret. Their leave is on the Leave tab.
    .filter(([, value]) => value.present > 0 || value.absent > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-months)
    .map(([key, value]) => ({
      label: MONTH_LABELS[Number(key.slice(5, 7)) - 1] ?? key,
      ...value,
    }))
}
