/**
 * Business dates and times in the organisation timezone (D15: Asia/Kolkata).
 *
 * Timestamps are stored UTC; the timezone converts them to the *business* dates
 * the rules are written against. Server local time is never consulted — a
 * server in another region must not shift attendance onto the wrong day.
 *
 * Implemented with Intl rather than a date library: it is built in, and it
 * handles the offset correctly without adding a dependency for what amounts to
 * two conversions.
 */

export const ORG_TIMEZONE = 'Asia/Kolkata'

interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

const zonedParts = (instant: Date, timeZone: string): ZonedParts => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(instant)

  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0')

  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    // Intl renders midnight as hour 24 in some environments; normalise it.
    hour: value('hour') % 24,
    minute: value('minute'),
  }
}

/** The business date of an instant, as YYYY-MM-DD in the organisation timezone. */
export const businessDateString = (instant: Date, timeZone = ORG_TIMEZONE): string => {
  const { year, month, day } = zonedParts(instant, timeZone)
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * A `@db.Date` column as Prisma expects it: UTC midnight of the business date.
 * Postgres `date` has no time or zone, so the UTC-midnight convention keeps
 * comparisons exact.
 */
export const toDateOnly = (isoDate: string): Date => new Date(`${isoDate}T00:00:00.000Z`)

/** Business date of an instant, as a `@db.Date` value. */
export const businessDate = (instant: Date, timeZone = ORG_TIMEZONE): Date =>
  toDateOnly(businessDateString(instant, timeZone))

/** Minutes since midnight in the organisation timezone (0–1439). */
export const minutesOfDay = (instant: Date, timeZone = ORG_TIMEZONE): number => {
  const { hour, minute } = zonedParts(instant, timeZone)
  return hour * 60 + minute
}

export const addDays = (date: Date, days: number): Date => {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

export const dateOnlyString = (date: Date): string => date.toISOString().slice(0, 10)

/**
 * Minutes from a shift's start to its end, handling the midnight crossing.
 * 22:00 → 06:00 is 480 minutes, not −960.
 */
export const shiftDurationMinutes = (startMinute: number, endMinute: number): number =>
  endMinute > startMinute ? endMinute - startMinute : 1440 - startMinute + endMinute
