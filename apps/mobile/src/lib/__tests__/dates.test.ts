import {
  canCancelRequest, dateToDisplayDate, dateToTimeInput, displayDateToDate, formatDateInput, formatTimeInput, hoursToMinutes, indiaToday, isValidTime, to12HourLabel, toDisplayDate, toIsoDate,
} from '@/lib/dates'

/**
 * DENDO reads dates as DD-MM-YYYY; the API speaks ISO. The conversion lives in
 * one place so no screen can send a display string to the server, which would
 * come back as a validation error the employee cannot interpret.
 */
describe('toIsoDate', () => {
  it('converts a display date to ISO', () => {
    expect(toIsoDate('24-08-2026')).toBe('2026-08-24')
  })

  it('tolerates surrounding whitespace', () => {
    expect(toIsoDate('  24-08-2026 ')).toBe('2026-08-24')
  })

  // Well-formed but not a date that exists. Sending it would be rejected by
  // the server with a message about format, which is not the real problem.
  it('rejects a day that does not exist in that month', () => {
    expect(toIsoDate('31-02-2026')).toBeNull()
    expect(toIsoDate('31-04-2026')).toBeNull()
  })

  it('accepts 29 February in a leap year and rejects it otherwise', () => {
    expect(toIsoDate('29-02-2028')).toBe('2028-02-29')
    expect(toIsoDate('29-02-2026')).toBeNull()
  })

  it('rejects an impossible month', () => {
    expect(toIsoDate('01-13-2026')).toBeNull()
  })

  it('rejects a partial or wrongly ordered date', () => {
    expect(toIsoDate('24-08')).toBeNull()
    expect(toIsoDate('2026-08-24')).toBeNull()
    expect(toIsoDate('')).toBeNull()
  })
})

describe('toDisplayDate', () => {
  it('converts ISO back for display', () => {
    expect(toDisplayDate('2026-08-24')).toBe('24-08-2026')
  })

  it('accepts a full timestamp and keeps only the date', () => {
    expect(toDisplayDate('2026-08-24T18:30:00.000Z')).toBe('24-08-2026')
  })

  it('is empty rather than "Invalid" for missing input', () => {
    expect(toDisplayDate(null)).toBe('')
    expect(toDisplayDate(undefined)).toBe('')
  })
})

describe('formatDateInput', () => {
  it('inserts separators as the employee types', () => {
    expect(formatDateInput('2')).toBe('2')
    expect(formatDateInput('24')).toBe('24')
    expect(formatDateInput('2408')).toBe('24-08')
    expect(formatDateInput('24082026')).toBe('24-08-2026')
  })

  // Dropping non-digits rather than rejecting them makes a pasted date work.
  it('accepts a date pasted with different separators', () => {
    expect(formatDateInput('24/08/2026')).toBe('24-08-2026')
  })

  it('stops at a full date rather than accumulating digits', () => {
    expect(formatDateInput('240820261234')).toBe('24-08-2026')
  })

  it('allows deleting back through a separator', () => {
    expect(formatDateInput('24-0')).toBe('24-0')
    expect(formatDateInput('24-')).toBe('24')
  })
})

describe('time entry', () => {
  it('accepts 24-hour times', () => {
    expect(isValidTime('09:30')).toBe(true)
    expect(isValidTime('23:59')).toBe(true)
    expect(isValidTime('00:00')).toBe(true)
  })

  it('rejects impossible clock times', () => {
    expect(isValidTime('24:00')).toBe(false)
    expect(isValidTime('12:60')).toBe(false)
    expect(isValidTime('9:30')).toBe(false)
  })

  it('inserts the colon as the employee types', () => {
    expect(formatTimeInput('0')).toBe('0')
    expect(formatTimeInput('09')).toBe('09')
    expect(formatTimeInput('0930')).toBe('09:30')
    expect(formatTimeInput('09:30')).toBe('09:30')
  })
})

/**
 * Employees think in hours; the API stores whole minutes. People write both
 * "1.5" and "1:30", and refusing one of them teaches nothing.
 */
describe('hoursToMinutes', () => {
  it('converts decimal hours', () => {
    expect(hoursToMinutes('1.5')).toBe(90)
    expect(hoursToMinutes('8')).toBe(480)
    expect(hoursToMinutes('0.25')).toBe(15)
  })

  it('accepts an h:mm figure too', () => {
    expect(hoursToMinutes('1:30')).toBe(90)
    expect(hoursToMinutes('0:45')).toBe(45)
    expect(hoursToMinutes('8:00')).toBe(480)
  })

  it('rounds to whole minutes, because the API stores integers', () => {
    expect(hoursToMinutes('0.51')).toBe(31)
  })

  it('rejects zero and negative durations', () => {
    expect(hoursToMinutes('0')).toBeNull()
    expect(hoursToMinutes('-2')).toBeNull()
    expect(hoursToMinutes('0.001')).toBeNull()
  })

  // More than a day against a single day is a typo; the server refuses it too.
  it('rejects more than a day', () => {
    expect(hoursToMinutes('25')).toBeNull()
    expect(hoursToMinutes('24')).toBe(1440)
  })

  it('rejects text and empty input rather than sending NaN', () => {
    expect(hoursToMinutes('')).toBeNull()
    expect(hoursToMinutes('half a day')).toBeNull()
    expect(hoursToMinutes('1:75')).toBeNull()
  })
})

describe('to12HourLabel', () => {
  it('labels morning and afternoon times', () => {
    expect(to12HourLabel('09:05')).toBe('9:05 AM')
    expect(to12HourLabel('14:30')).toBe('2:30 PM')
    expect(to12HourLabel('17:00')).toBe('5:00 PM')
  })

  it('treats midnight as 12 AM and noon as 12 PM', () => {
    // The hour that trips every naive `hours % 12`, which would show "0:00".
    expect(to12HourLabel('00:00')).toBe('12:00 AM')
    expect(to12HourLabel('00:45')).toBe('12:45 AM')
    expect(to12HourLabel('12:00')).toBe('12:00 PM')
    expect(to12HourLabel('12:30')).toBe('12:30 PM')
  })

  it('returns nothing for a partial or invalid time', () => {
    // A field mid-typing must not render a misleading label.
    expect(to12HourLabel('1')).toBe('')
    expect(to12HourLabel('14:')).toBe('')
    expect(to12HourLabel('25:00')).toBe('')
    expect(to12HourLabel('')).toBe('')
  })
})

describe('picker conversions', () => {
  it('reads a Date as the field formats expect', () => {
    const date = new Date(2026, 8, 3, 14, 5) // 3 Sep 2026, 14:05 local
    expect(dateToDisplayDate(date)).toBe('03-09-2026')
    expect(dateToTimeInput(date)).toBe('14:05')
  })

  it('pads single-digit days, months, hours and minutes', () => {
    const date = new Date(2026, 0, 7, 9, 4)
    expect(dateToDisplayDate(date)).toBe('07-01-2026')
    expect(dateToTimeInput(date)).toBe('09:04')
  })

  it('seeds a picker on the day the field shows, not the day before', () => {
    // Parsing "2026-09-03" with `new Date(iso)` yields UTC midnight, which is
    // 2 September in every Indian timezone — the picker would open a day early.
    const date = displayDateToDate('03-09-2026')!
    expect(date.getFullYear()).toBe(2026)
    expect(date.getMonth()).toBe(8)
    expect(date.getDate()).toBe(3)
  })

  it('returns null for a date that is incomplete or does not exist', () => {
    expect(displayDateToDate('03-09')).toBeNull()
    expect(displayDateToDate('31-02-2026')).toBeNull()
    expect(displayDateToDate('')).toBeNull()
  })
})

// Approved requests can be cancelled only before their first day (2026-10-10),
// and the day is India's, matching the server.
describe('canCancelRequest', () => {
  const noonIst = new Date('2026-10-10T06:30:00.000Z')

  it('reads today in India, not in UTC or on the handset', () => {
    // 00:30 IST on the 10th is still the 9th in UTC.
    expect(indiaToday(new Date('2026-10-09T19:00:00.000Z'))).toBe('2026-10-10')
    expect(indiaToday(new Date('2026-10-09T18:00:00.000Z'))).toBe('2026-10-09')
  })

  it('lets a pending request be withdrawn whatever its dates', () => {
    expect(canCancelRequest('PENDING', '2026-10-01', noonIst)).toBe(true)
    expect(canCancelRequest('PENDING', '2026-10-20', noonIst)).toBe(true)
  })

  it('lets an approved request be cancelled until the day before it starts', () => {
    expect(canCancelRequest('APPROVED', '2026-10-11', noonIst)).toBe(true)
    expect(canCancelRequest('APPROVED', '2026-10-10', noonIst)).toBe(false)
    expect(canCancelRequest('APPROVED', '2026-10-09', noonIst)).toBe(false)
  })

  it('never offers it on a rejected or cancelled request', () => {
    expect(canCancelRequest('REJECTED', '2026-10-20', noonIst)).toBe(false)
    expect(canCancelRequest('CANCELLED', '2026-10-20', noonIst)).toBe(false)
  })
})
