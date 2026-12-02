import { describe, expect, it } from 'vitest'
import {
  canCancelRequest, clockTime, describeDays, hoursToMinutes, indiaToday, istInstant,
  minutesAsDuration, monthGrid, shiftMonth, withinRange,
} from '../requests'

/**
 * The rules the employee pages share with the app, tested without rendering.
 * Each exists because getting it wrong is quiet: a cancel button that cannot
 * work, a day count that reads as an arithmetic error, a time shifted by five
 * and a half hours.
 */

describe('indiaToday', () => {
  it('reads the date in India, not in UTC or on the computer', () => {
    // 00:30 IST on the 12th is still the 11th in UTC.
    expect(indiaToday(new Date('2026-10-11T19:00:00.000Z'))).toBe('2026-10-12')
    expect(indiaToday(new Date('2026-10-11T18:00:00.000Z'))).toBe('2026-10-11')
  })
})

describe('canCancelRequest', () => {
  const noon = new Date('2026-10-12T06:30:00.000Z')

  it('always offers it on a pending request', () => {
    expect(canCancelRequest('PENDING', '2026-10-01', noon)).toBe(true)
    expect(canCancelRequest('PENDING', '2026-11-01', noon)).toBe(true)
  })

  // The server refuses from the first day on (D70), so offering it would be a
  // button that only ever fails.
  it('offers it on an approved request only before its first day', () => {
    expect(canCancelRequest('APPROVED', '2026-10-13', noon)).toBe(true)
    expect(canCancelRequest('APPROVED', '2026-10-12', noon)).toBe(false)
    expect(canCancelRequest('APPROVED', '2026-10-11', noon)).toBe(false)
  })

  it('never offers it on a rejected or already cancelled request', () => {
    expect(canCancelRequest('REJECTED', '2026-11-01', noon)).toBe(false)
    expect(canCancelRequest('CANCELLED', '2026-11-01', noon)).toBe(false)
  })
})

describe('describeDays', () => {
  it('names the gap against the calendar span rather than leaving it to look like a bug', () => {
    expect(describeDays('2', 4)).toBe('2 working days of 4 calendar days')
  })

  it('says it plainly when every day in the span is charged', () => {
    expect(describeDays('3', 3)).toBe('3 working days')
    expect(describeDays('1', 1)).toBe('1 working day')
  })

  it('handles a half day', () => {
    expect(describeDays('0.5', 1)).toBe('0.5 working days of 1 calendar days')
  })
})

describe('clockTime', () => {
  // A Postgres `time` arrives epoch-dated. Formatting it through a timezone
  // would shift 14:00 to 19:30 and invent a change nobody made.
  it('reads the clock time out of an epoch-dated value, without converting it', () => {
    expect(clockTime('1970-01-01T14:00:00.000Z')).toBe('2:00 pm')
    expect(clockTime('1970-01-01T09:05:00.000Z')).toBe('9:05 am')
  })

  it('writes midnight and noon as 12, not 0', () => {
    expect(clockTime('1970-01-01T00:30:00.000Z')).toBe('12:30 am')
    expect(clockTime('1970-01-01T12:15:00.000Z')).toBe('12:15 pm')
  })

  it('returns anything it cannot read unchanged, rather than inventing a time', () => {
    expect(clockTime('nonsense')).toBe('nonsense')
  })
})

describe('minutesAsDuration', () => {
  it.each([
    [90, '1h 30m'],
    [60, '1h'],
    [45, '45m'],
    [480, '8h'],
  ])('%i minutes reads as %s', (minutes, expected) => {
    expect(minutesAsDuration(minutes)).toBe(expected)
  })
})

describe('istInstant', () => {
  // Built in the browser's zone, a laptop set to London would file a 09:00
  // punch at 14:30 — a different moment, and sometimes a different day.
  it('reads a typed clock time as India time', () => {
    expect(istInstant('2026-10-09', '09:05')).toBe('2026-10-09T03:35:00.000Z')
    expect(istInstant('2026-10-09', '00:00')).toBe('2026-10-08T18:30:00.000Z')
    expect(istInstant('2026-10-09', '22:30')).toBe('2026-10-09T17:00:00.000Z')
  })

  it.each(['9:05', '25:00', '09:60', '', 'nine', '09:0'])(
    'refuses %s rather than inventing an instant',
    (time) => {
      expect(istInstant('2026-10-09', time)).toBeNull()
    },
  )

  it('refuses a malformed date', () => {
    expect(istInstant('09-10-2026', '09:05')).toBeNull()
  })
})

describe('hoursToMinutes', () => {
  it.each([
    ['1.5', 90],
    ['2:45', 165],
    ['8', 480],
    ['0.25', 15],
    ['24', 1440],
  ])('%s becomes %i minutes', (typed, minutes) => {
    expect(hoursToMinutes(typed)).toBe(minutes)
  })

  it.each(['', '  ', '0', '-2', '25', '2:60', 'two', '1.5h'])(
    'refuses %s',
    (typed) => {
      expect(hoursToMinutes(typed)).toBeNull()
    },
  )
})

// The calendar grid, tested without rendering — a month that starts on the
// wrong weekday silently shifts every date in the view.
describe('monthGrid', () => {
  it('starts the week on Monday, since the working week is Mon–Sat (D13)', () => {
    // 1 October 2026 is a Thursday, so Monday-first gives three blank cells.
    const grid = monthGrid('2026-10')
    expect(grid[0]!.slice(0, 3)).toEqual([null, null, null])
    expect(grid[0]![3]).toBe('2026-10-01')
  })

  it('fills whole weeks, with no dates from the neighbouring months', () => {
    for (const month of ['2026-10', '2026-02', '2026-11', '2027-01']) {
      const grid = monthGrid(month)
      for (const week of grid) expect(week).toHaveLength(7)
      const dates = grid.flat().filter(Boolean) as string[]
      // Every cell that holds a date holds one from THIS month.
      expect(dates.every((d) => d.startsWith(month))).toBe(true)
    }
  })

  it('covers every day of the month exactly once', () => {
    const dates = monthGrid('2026-10').flat().filter(Boolean)
    expect(dates).toHaveLength(31)
    expect(new Set(dates).size).toBe(31)
    expect(dates[0]).toBe('2026-10-01')
    expect(dates[30]).toBe('2026-10-31')
  })

  it('handles February in a leap year and a common year', () => {
    expect(monthGrid('2028-02').flat().filter(Boolean)).toHaveLength(29)
    expect(monthGrid('2026-02').flat().filter(Boolean)).toHaveLength(28)
  })

  // A month that begins on a Monday needs no leading blanks, and one that
  // begins on a Sunday needs six — the two ends of the range.
  it('handles a month starting on a Monday and one starting on a Sunday', () => {
    // 1 June 2026 is a Monday.
    expect(monthGrid('2026-06')[0]![0]).toBe('2026-06-01')
    // 1 November 2026 is a Sunday.
    const nov = monthGrid('2026-11')
    expect(nov[0]!.slice(0, 6)).toEqual([null, null, null, null, null, null])
    expect(nov[0]![6]).toBe('2026-11-01')
  })
})

describe('shiftMonth', () => {
  it('moves within a year', () => {
    expect(shiftMonth('2026-10', 1)).toBe('2026-11')
    expect(shiftMonth('2026-10', -1)).toBe('2026-09')
  })

  it('rolls the year over in both directions', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  })
})

describe('withinRange', () => {
  it('is inclusive at both ends', () => {
    expect(withinRange('2026-10-05', '2026-10-05', '2026-10-07')).toBe(true)
    expect(withinRange('2026-10-07', '2026-10-05', '2026-10-07')).toBe(true)
    expect(withinRange('2026-10-04', '2026-10-05', '2026-10-07')).toBe(false)
    expect(withinRange('2026-10-08', '2026-10-05', '2026-10-07')).toBe(false)
  })
})
