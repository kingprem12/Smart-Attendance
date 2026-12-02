/**
 * How an employment type is written for people.
 *
 * "Employee" alone was ambiguous next to "Intern" — both are employees in the
 * ordinary sense — so the full-time case says so. Shared rather than repeated
 * at each call site, which is how the three places showing it would otherwise
 * drift apart.
 */
export const employmentTypeLabel = (type: 'EMPLOYEE' | 'INTERN') =>
  type === 'INTERN' ? 'Intern' : 'Fulltime - Employee'

import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Merges Tailwind classes so a later class wins over an earlier conflicting one. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs))

export const formatDate = (value: string | Date | null | undefined) => {
  if (!value) return '—'
  const date = typeof value === 'string' ? new Date(value) : value
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(date)
}

export const formatTime = (value: string | Date | null | undefined) => {
  if (!value) return '—'
  const date = typeof value === 'string' ? new Date(value) : value
  return new Intl.DateTimeFormat('en-IN', {
    hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  }).format(date)
}

/**
 * A clock time that carries no date.
 *
 * Postgres `time` columns — permission start/end, shift start/end — come back
 * from Prisma as an epoch-dated ISO string like `1970-01-01T14:00:00.000Z`.
 * The date part is meaningless padding, and the time part is already the
 * literal stored value, so it is read straight out of the UTC string.
 * Formatting it in a timezone would shift 14:00 to 19:30 and invent a change
 * nobody made.
 */
export const formatClockTime = (value: string | null | undefined) => {
  if (!value) return '—'
  const iso = value.includes('T') ? value.slice(11, 16) : value.slice(0, 5)
  return /^\d{2}:\d{2}$/.test(iso) ? iso : '—'
}

/**
 * Money, in rupees, grouped the Indian way — `₹1,25,000.00`.
 *
 * Always two decimal places, including on a round figure: a payslip that
 * writes some amounts as `6500` and others as `6500.50` reads as though the
 * first were an estimate.
 */
export const formatMoney = (value: number | null | undefined) =>
  value === null || value === undefined
    ? '—'
    : new Intl.NumberFormat('en-IN', {
        style: 'currency', currency: 'INR',
        minimumFractionDigits: 2, maximumFractionDigits: 2,
      }).format(value)

/** A `YYYY-MM` month as `August 2026`. */
export const formatMonth = (month: string | null | undefined) => {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return '—'
  return new Intl.DateTimeFormat('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`))
}

/** Shift times are stored as minutes since midnight (see the backend Shift model). */
export const formatMinuteOfDay = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const period = h < 12 ? 'AM' : 'PM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`
}
