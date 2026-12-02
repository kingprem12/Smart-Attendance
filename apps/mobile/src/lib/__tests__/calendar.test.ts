import {
  HOUR_OPTIONS, MINUTE_OPTIONS, cursorFromDate, isSameDay, joinTime, monthGrid,
  monthLabel, monthWeeks, shiftMonth, splitTime,
} from '@/lib/calendar'

describe('monthGrid', () => {
  it('pads the first row so the 1st lands under its weekday', () => {
    // 1 September 2026 is a Tuesday, so two blanks precede it (Sun, Mon).
    const grid = monthGrid({ year: 2026, month: 8 })
    expect(grid.slice(0, 3)).toEqual([null, null, 1])
  })

  it('needs no padding when the month starts on a Sunday', () => {
    // 1 February 2026 is a Sunday.
    expect(monthGrid({ year: 2026, month: 1 })[0]).toBe(1)
  })

  it('ends on the last day of the month, with no trailing blanks', () => {
    const grid = monthGrid({ year: 2026, month: 8 })
    expect(grid.at(-1)).toBe(30) // September has 30 days
  })

  it('gets February right in a leap year and a common one', () => {
    const days = (year: number) => monthGrid({ year, month: 1 }).filter((d) => d !== null).length
    expect(days(2026)).toBe(28)
    expect(days(2028)).toBe(29)
  })
})

describe('monthWeeks', () => {
  it('returns rows of exactly seven, always', () => {
    // The flat grid was laid out with percentage widths and wrapped at SIX on
    // a real device, so the calendar lost its Saturday column. Fixed rows are
    // what make that impossible.
    for (let month = 0; month < 12; month++) {
      for (const week of monthWeeks({ year: 2026, month })) {
        expect(week).toHaveLength(7)
      }
    }
  })

  it('keeps every day of the month, in order', () => {
    const days = monthWeeks({ year: 2026, month: 8 }).flat().filter((d) => d !== null)
    expect(days).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
  })

  it('puts each date under its own weekday column', () => {
    // 1 September 2026 is a Tuesday: index 2, Sunday-first.
    const weeks = monthWeeks({ year: 2026, month: 8 })
    expect(weeks[0][2]).toBe(1)
    // The 5th is a Saturday — the column that went missing.
    expect(weeks[0][6]).toBe(5)
    expect(weeks[1][0]).toBe(6)
  })

  it('pads the final week rather than leaving it short', () => {
    const weeks = monthWeeks({ year: 2026, month: 8 })
    expect(weeks.at(-1)).toHaveLength(7)
    expect(weeks.at(-1)!.at(-1)).toBeNull()
  })
})

describe('shiftMonth', () => {
  it('rolls the year over backwards from January', () => {
    expect(shiftMonth({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 })
  })

  it('rolls the year over forwards from December', () => {
    expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 })
  })

  it('steps within a year without touching it', () => {
    expect(shiftMonth({ year: 2026, month: 5 }, 1)).toEqual({ year: 2026, month: 6 })
  })
})

describe('monthLabel and cursorFromDate', () => {
  it('names the month and year', () => {
    expect(monthLabel({ year: 2026, month: 8 })).toBe('September 2026')
  })

  it('reads a cursor from a Date in local time', () => {
    expect(cursorFromDate(new Date(2026, 8, 3))).toEqual({ year: 2026, month: 8 })
  })
})

describe('isSameDay', () => {
  it('ignores the time of day', () => {
    expect(isSameDay(new Date(2026, 8, 3, 9), new Date(2026, 8, 3, 22))).toBe(true)
  })

  it('separates the same date in different months or years', () => {
    expect(isSameDay(new Date(2026, 8, 3), new Date(2026, 9, 3))).toBe(false)
    expect(isSameDay(new Date(2026, 8, 3), new Date(2027, 8, 3))).toBe(false)
  })
})

describe('splitTime and joinTime', () => {
  it('splits an afternoon time into AM/PM parts', () => {
    expect(splitTime('14:30')).toEqual({ hour12: 2, minute: 30, isPm: true })
  })

  it('shows midnight as 12 AM and noon as 12 PM, never hour 0', () => {
    expect(splitTime('00:15')).toEqual({ hour12: 12, minute: 15, isPm: false })
    expect(splitTime('12:15')).toEqual({ hour12: 12, minute: 15, isPm: true })
  })

  it('falls back to a sane time rather than NaN for an unusable value', () => {
    // The field can be empty or mid-typing when the picker is opened.
    expect(splitTime('')).toEqual({ hour12: 9, minute: 0, isPm: false })
    expect(splitTime('99:99')).toEqual({ hour12: 9, minute: 0, isPm: false })
  })

  it('joins parts back to zero-padded 24-hour time', () => {
    expect(joinTime(2, 30, true)).toBe('14:30')
    expect(joinTime(9, 5, false)).toBe('09:05')
    expect(joinTime(12, 0, false)).toBe('00:00')
    expect(joinTime(12, 0, true)).toBe('12:00')
  })

  it('round-trips every option the picker can produce', () => {
    // The pair has to be exactly inverse, or confirming the picker without
    // moving it would silently change the time.
    for (const hour12 of HOUR_OPTIONS) {
      for (const minute of MINUTE_OPTIONS) {
        for (const isPm of [false, true]) {
          expect(splitTime(joinTime(hour12, minute, isPm))).toEqual({ hour12, minute, isPm })
        }
      }
    }
  })
})
