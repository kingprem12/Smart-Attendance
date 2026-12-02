import { monthlyAttendance } from '@/lib/attendanceSummary'
import type { AttendanceRecord } from '@/features/attendance/attendanceApi'

const record = (workDate: string, status: string) =>
  ({ workDate, status, flags: [], breaks: [] }) as unknown as AttendanceRecord

/**
 * The chart reads the same rows as the list beneath it, so these assertions
 * are what stop the two disagreeing.
 */
it('groups records by month, newest last', () => {
  expect(monthlyAttendance([
    record('2026-07-02', 'PRESENT'),
    record('2026-08-03', 'PRESENT'),
    record('2026-08-04', 'PRESENT'),
  ])).toEqual([
    { label: 'Jul', present: 1, absent: 0 },
    { label: 'Aug', present: 2, absent: 0 },
  ])
})

// The employee worked; charting it as a gap would misrepresent an arrangement
// their admin approved.
it('counts working from home as present', () => {
  expect(monthlyAttendance([record('2026-08-03', 'WFH')]))
    .toEqual([{ label: 'Aug', present: 1, absent: 0 }])
})

it('counts absences separately rather than against present', () => {
  expect(monthlyAttendance([
    record('2026-08-03', 'PRESENT'),
    record('2026-08-04', 'ABSENT'),
  ])).toEqual([{ label: 'Aug', present: 1, absent: 1 }])
})

/**
 * A month of nothing but leave would chart as an empty column the employee has
 * to interpret. Their leave is on the Leave tab.
 */
it('omits a month with only leave or holidays', () => {
  expect(monthlyAttendance([
    record('2026-08-03', 'PRESENT'),
    record('2026-09-10', 'LEAVE'),
    record('2026-09-11', 'HOLIDAY'),
  ])).toEqual([{ label: 'Aug', present: 1, absent: 0 }])
})

// INCOMPLETE means checked in but never out — it is neither a clean day nor an
// absence, and counting it either way would overstate one of them.
it('leaves an incomplete day out of both totals', () => {
  expect(monthlyAttendance([
    record('2026-08-03', 'PRESENT'),
    record('2026-08-04', 'INCOMPLETE'),
  ])).toEqual([{ label: 'Aug', present: 1, absent: 0 }])
})

it('keeps only the most recent months', () => {
  const months = monthlyAttendance(
    ['01','02','03','04','05','06','07','08'].map((m) => record(`2026-${m}-02`, 'PRESENT')),
    6,
  )
  expect(months.map((m) => m.label)).toEqual(['Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'])
})

it('handles an employee with no history', () => {
  expect(monthlyAttendance([])).toEqual([])
})

it('sorts across a year boundary by date, not by label', () => {
  expect(monthlyAttendance([
    record('2027-01-05', 'PRESENT'),
    record('2026-12-05', 'PRESENT'),
  ]).map((m) => m.label)).toEqual(['Dec', 'Jan'])
})
