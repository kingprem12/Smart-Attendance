/**
 * Dates are shown and typed as DD-MM-YYYY, the convention DENDO uses, while
 * the API speaks ISO (YYYY-MM-DD) throughout.
 *
 * The conversion lives here rather than in each form so that one screen cannot
 * quietly send a display string to the server — which the server would reject
 * as a validation error the employee has no way to interpret.
 */

export const DATE_PLACEHOLDER = 'DD-MM-YYYY'

/**
 * Today as YYYY-MM-DD in the organisation's timezone, not the handset's — the
 * server draws its date lines in Asia/Kolkata, and a phone left on another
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
 * Pending: always. Approved: only before its first day — once that day has
 * arrived the server refuses (REQUEST_ALREADY_STARTED), so the button is not
 * offered. The server remains the authority; this only avoids showing a
 * control that can no longer work.
 */
export const canCancelRequest = (status: string, firstDay: string, now = new Date()) =>
  status === 'PENDING' || (status === 'APPROVED' && firstDay > indiaToday(now))

const DISPLAY = /^(\d{2})-(\d{2})-(\d{4})$/
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

/** True only for a real calendar date — 31-02-2026 is well-formed but absent. */
const exists = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/** DD-MM-YYYY → YYYY-MM-DD, or null if it is not a date that exists. */
export const toIsoDate = (display: string): string | null => {
  const match = DISPLAY.exec(display.trim())
  if (!match) return null
  const [, day, month, year] = match
  if (!exists(Number(year), Number(month), Number(day))) return null
  return `${year}-${month}-${day}`
}

/** YYYY-MM-DD → DD-MM-YYYY, for pre-filling a field from server data. */
export const toDisplayDate = (iso: string | null | undefined): string => {
  if (!iso) return ''
  const match = ISO.exec(iso.slice(0, 10))
  if (!match) return ''
  const [, year, month, day] = match
  return `${day}-${month}-${year}`
}

/**
 * Inserts the separators as the employee types, so nobody has to remember
 * where the dashes go. Non-digits are dropped rather than rejected, which
 * makes pasting "24/08/2026" work.
 */
export const formatDateInput = (raw: string): string => {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`
}

export const TIME_PLACEHOLDER = 'HH:MM'

/** Accepts 24-hour HH:MM only; the API stores a clock time, not a moment. */
export const isValidTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())

export const formatTimeInput = (raw: string): string => {
  const digits = raw.replace(/\D/g, '').slice(0, 4)
  return digits.length <= 2 ? digits : `${digits.slice(0, 2)}:${digits.slice(2)}`
}

export const HOURS_PLACEHOLDER = 'e.g. 1.5'

/**
 * Employees think in hours; the API stores whole minutes.
 *
 * Accepts a decimal ("1.5") or an h:mm figure ("1:30") — people write both,
 * and refusing one of them teaches nothing. Returns null for anything that is
 * not a usable duration, so the caller can say so before sending it.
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

  if (!Number.isFinite(hours) || hours <= 0) return null
  // A day holds 24 hours; more than that against one day is a typo, and the
  // server refuses it anyway.
  if (hours > 24) return null

  const minutes = Math.round(hours * 60)
  return minutes >= 1 ? minutes : null
}

/** Minutes back to a short human figure, for pre-filling and display. */
export const minutesToHoursLabel = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`

/**
 * 24-hour HH:MM → a 12-hour label with AM/PM, e.g. "14:30" → "2:30 PM".
 *
 * The API and the typed field both stay 24-hour — that is what the server
 * stores and what `isValidTime` accepts. This exists only so a screen can show
 * the employee what the time they picked actually means, since a 24-hour
 * figure is the part people misread.
 */
export const to12HourLabel = (hhmm: string): string => {
  if (!isValidTime(hhmm)) return ''
  const [hours, minutes] = hhmm.trim().split(':').map(Number)
  const suffix = hours < 12 ? 'AM' : 'PM'
  // 0 and 12 both display as 12 — midnight is 12 AM, noon is 12 PM.
  const hour12 = hours % 12 === 0 ? 12 : hours % 12
  return `${hour12}:${String(minutes).padStart(2, '0')} ${suffix}`
}

/** A Date's local clock time as 24-hour HH:MM, for reading a picker's result. */
export const dateToTimeInput = (date: Date): string =>
  `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`

/** A Date as the DD-MM-YYYY the date fields display. */
export const dateToDisplayDate = (date: Date): string =>
  `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`

/**
 * The DD-MM-YYYY a field holds, as a Date for seeding a picker.
 *
 * Built from local parts rather than `new Date(iso)`, which parses a
 * date-only string as UTC and can land the picker on the previous day for
 * anyone east of Greenwich — including every DENDO employee.
 */
export const displayDateToDate = (display: string): Date | null => {
  const iso = toIsoDate(display)
  if (!iso) return null
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day)
}
