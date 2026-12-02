/**
 * Month-grid arithmetic for the date picker.
 *
 * Kept out of the component so the awkward parts — where a month starts in the
 * week, how many days it has, what "previous month" means in January — are
 * testable without rendering anything. Everything works in local time, because
 * the grid shows the employee's own calendar.
 */

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** Sunday-first, matching the DENDO working week (D13). */
export const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

export interface MonthCursor {
  year: number
  /** 0-11, as `Date` uses. */
  month: number
}

export const monthLabel = ({ year, month }: MonthCursor) => `${MONTH_NAMES[month]} ${year}`

/**
 * The cells of a month grid, Sunday-first.
 *
 * Leading blanks pad the first row so the 1st lands under its weekday; the
 * grid is not padded at the end, because a trailing blank row renders as empty
 * space rather than as information.
 */
export const monthGrid = ({ year, month }: MonthCursor): (number | null)[] => {
  const firstWeekday = new Date(year, month, 1).getDay()
  // Day 0 of the next month is the last day of this one — avoids a leap-year
  // table and is right for February in any year.
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const cells: (number | null)[] = Array(firstWeekday).fill(null)
  for (let day = 1; day <= daysInMonth; day++) cells.push(day)
  return cells
}

/**
 * The grid split into weeks of exactly seven, padded at both ends.
 *
 * The flat grid was rendered with `flexWrap` and a `100/7%` cell width, which
 * wrapped at SIX cells on a real device: seven percentage widths round up to
 * fractionally more than the container, so the last one is pushed to the next
 * row. The calendar lost its Saturday column and every date after the 4th sat
 * under the wrong weekday.
 *
 * Returning fixed rows lets each cell be `flex: 1` inside a row of seven,
 * which cannot round its way onto another line. Trailing nulls keep the last
 * week the same width as the others; they render as empty space.
 */
export const monthWeeks = (cursor: MonthCursor): (number | null)[][] => {
  const cells = monthGrid(cursor)
  const weeks: (number | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) {
    const week = cells.slice(i, i + 7)
    while (week.length < 7) week.push(null)
    weeks.push(week)
  }
  return weeks
}

/** Steps a cursor by whole months, rolling the year over at the boundaries. */
export const shiftMonth = (cursor: MonthCursor, delta: number): MonthCursor => {
  const date = new Date(cursor.year, cursor.month + delta, 1)
  return { year: date.getFullYear(), month: date.getMonth() }
}

export const cursorFromDate = (date: Date): MonthCursor => ({
  year: date.getFullYear(),
  month: date.getMonth(),
})

export const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate()

// ------------------------------------------------------------------ time ---

/**
 * A 24-hour HH:MM split into the parts an AM/PM picker edits.
 *
 * Midnight and noon are the cases worth naming: hour 0 shows as 12 AM and hour
 * 12 as 12 PM, so a plain `hours % 12` would display "0".
 */
export const splitTime = (hhmm: string): { hour12: number; minute: number; isPm: boolean } => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim())
  if (!match) return { hour12: 9, minute: 0, isPm: false }
  const hours = Number(match[1])
  return {
    hour12: hours % 12 === 0 ? 12 : hours % 12,
    minute: Number(match[2]),
    isPm: hours >= 12,
  }
}

/** The inverse of `splitTime` — AM/PM parts back to 24-hour HH:MM. */
export const joinTime = (hour12: number, minute: number, isPm: boolean): string => {
  const base = hour12 % 12
  const hours = isPm ? base + 12 : base
  return `${String(hours).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export const HOUR_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1)
/** Five-minute steps: DENDO's permission windows are not scheduled finer. */
export const MINUTE_OPTIONS = Array.from({ length: 12 }, (_, i) => i * 5)
