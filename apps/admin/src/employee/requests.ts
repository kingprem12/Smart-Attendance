/**
 * Rules the employee pages share with the mobile app.
 *
 * They live apart from the components so the awkward parts are testable
 * without rendering, and so one page cannot quietly disagree with another
 * about when a request may still be withdrawn.
 */

/**
 * Today as YYYY-MM-DD in the organisation's timezone, not the computer's — the
 * server draws its date lines in Asia/Kolkata, and a laptop left on another
 * timezone must agree with it.
 */
export const indiaToday = (now = new Date()): string =>
  // en-CA formats as YYYY-MM-DD.
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)

/**
 * Whether the employee may still cancel a request.
 *
 * Pending: always. Approved: only before its first day — from that day the
 * server refuses with REQUEST_ALREADY_STARTED (D70), so the button is not
 * offered. The server remains the authority; this only avoids showing a
 * control that can no longer work.
 */
export const canCancelRequest = (status: string, firstDay: string, now = new Date()) =>
  status === 'PENDING' || (status === 'APPROVED' && firstDay > indiaToday(now))

/** `1`, `2.5`, `0.5` — trailing zeros are already normalised on the wire. */
export const dayCount = (days: string) => Number(days)

export const describeDays = (days: string, calendarDays: number) => {
  const charged = dayCount(days)
  const label = `${charged} working day${charged === 1 ? '' : 's'}`
  // The gap against the calendar span is the non-working days excluded, not an
  // arithmetic mistake, so it is named rather than left to look like one.
  return charged === calendarDays ? label : `${label} of ${calendarDays} calendar days`
}

export const hoursAndMinutes = (minutes: number | null) =>
  minutes === null ? '—' : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`

/** `1970-01-01T14:00:00.000Z` → `2:00 pm`. A Postgres `time` arrives epoch-dated. */
export const clockTime = (value: string) => {
  const match = /T(\d{2}):(\d{2})/.exec(value)
  if (!match) return value
  const hour = Number(match[1])
  const suffix = hour < 12 ? 'am' : 'pm'
  // Formatted by hand rather than through a timezone: the stored value is
  // already a literal clock time, and converting it would shift 14:00 to 19:30
  // and invent a change nobody made.
  return `${hour % 12 === 0 ? 12 : hour % 12}:${match[2]} ${suffix}`
}

export const minutesAsDuration = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h && m) return `${h}h ${m}m`
  return h ? `${h}h` : `${m}m`
}

/**
 * Hours as an employee writes them, to the whole minutes the API stores.
 *
 * A decimal (`1.5`) or an h:mm figure (`2:45`) — people write both, and
 * refusing one of them teaches nothing. Returns null for anything that is not
 * a duration, including zero, a negative, and more than a day's worth against
 * a single day, which is a typo the server refuses anyway.
 */
export const hoursToMinutes = (raw: string): number | null => {
  const text = raw.trim()
  if (!text) return null

  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(text)
  const hours = clock
    ? Number(clock[1]) + Number(clock[2]) / 60
    : /^\d{1,2}(\.\d{1,2})?$/.test(text)
      ? Number(text)
      : NaN

  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return null
  const minutes = Math.round(hours * 60)
  return minutes >= 1 ? minutes : null
}

/**
 * A clock time typed against a work date, as the instant the server stores.
 *
 * Built in the organisation's timezone rather than the browser's: a laptop set
 * to another zone would otherwise place a 09:00 punch at 09:00 ITS time, which
 * is a different moment and can be a different day. IST is UTC+05:30 and has
 * no daylight saving, so the offset is fixed and subtracting it is exact.
 *
 * Returns null for a malformed time rather than an invented instant.
 */
export const IST_OFFSET_MINUTES = 330

export const istInstant = (isoDate: string, time: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  const asUtc = new Date(`${isoDate}T${time}:00.000Z`)
  if (Number.isNaN(asUtc.getTime())) return null
  return new Date(asUtc.getTime() - IST_OFFSET_MINUTES * 60_000).toISOString()
}

/** `2026-10` → `2026-11`, and `2026-12` → `2027-01`. */
export const shiftMonth = (month: string, by: number): string => {
  const [year, m] = month.split('-').map(Number)
  // Date.UTC normalises the rollover in both directions, so December + 1 and
  // January − 1 need no special case.
  const moved = new Date(Date.UTC(year!, (m! - 1) + by, 1))
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The month a date falls in, as YYYY-MM. */
export const monthOf = (isoDate: string) => isoDate.slice(0, 7)

/**
 * The weeks of a month, each a row of seven cells, Monday first.
 *
 * Leading and trailing cells are null rather than days from the neighbouring
 * months: this grid is for reading one month's working days, and a date from
 * another month in it would invite a click that means nothing.
 *
 * Monday first because the working week here is Monday to Saturday with Sunday
 * off (D13) — a Sunday-first grid would split the week across two rows.
 */
export const monthGrid = (month: string): (string | null)[][] => {
  const [year, m] = month.split('-').map(Number)
  const first = new Date(Date.UTC(year!, m! - 1, 1))
  const daysInMonth = new Date(Date.UTC(year!, m!, 0)).getUTCDate()
  // getUTCDay is Sunday 0; shift so Monday is 0 and Sunday is 6.
  const lead = (first.getUTCDay() + 6) % 7

  const cells: (string | null)[] = Array.from({ length: lead }, () => null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(`${month}-${String(day).padStart(2, '0')}`)
  }
  while (cells.length % 7 !== 0) cells.push(null)

  return Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7))
}

/** `2026-10` → `October 2026`, in the organisation's calendar. */
export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
    .format(new Date(`${month}-01T00:00:00.000Z`))

/** True when `date` falls inside the inclusive range. Plain string compare — ISO dates sort. */
export const withinRange = (date: string, from: string, to: string) => date >= from && date <= to
