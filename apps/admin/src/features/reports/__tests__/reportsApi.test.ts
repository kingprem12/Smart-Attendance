import { describe, expect, it } from 'vitest'
import {
  expectedDays, minutesLoggedInWindow, monthBounds, taskOverlapsWindow, yearBounds,
} from '@/features/reports/reportsApi'
import { formatClockTime } from '@/lib/utils'
import type { Task } from '@/features/performance/performanceApi'

const AUG = { from: '2026-08-01', to: '2026-08-31' }

const task = (overrides: Partial<Task> = {}) =>
  ({ startDate: null, dueDate: null, timeEntries: [], ...overrides }) as Task

describe('taskOverlapsWindow', () => {
  /**
   * The report is used to assess someone's month. A task worked on all August
   * but due in September is August's work — filtering on the due date alone
   * dropped it from the report and took its logged hours with it.
   */
  it('includes a task worked on in the window but due after it', () => {
    expect(taskOverlapsWindow(task({ startDate: '2026-08-10', dueDate: '2026-09-04' }), AUG.from, AUG.to))
      .toBe(true)
  })

  it('includes a task started before the window and still open in it', () => {
    expect(taskOverlapsWindow(task({ startDate: '2026-07-01', dueDate: '2026-08-15' }), AUG.from, AUG.to))
      .toBe(true)
  })

  it('includes a task that spans the whole window', () => {
    expect(taskOverlapsWindow(task({ startDate: '2026-06-01', dueDate: '2026-12-31' }), AUG.from, AUG.to))
      .toBe(true)
  })

  it('excludes a task finished before the window', () => {
    expect(taskOverlapsWindow(task({ startDate: '2026-06-01', dueDate: '2026-07-31' }), AUG.from, AUG.to))
      .toBe(false)
  })

  it('excludes a task that only starts after the window', () => {
    expect(taskOverlapsWindow(task({ startDate: '2026-09-01', dueDate: '2026-09-30' }), AUG.from, AUG.to))
      .toBe(false)
  })

  // An absent date is unbounded on that side, so a task with neither is open.
  it('treats a task with no dates as always open', () => {
    expect(taskOverlapsWindow(task(), AUG.from, AUG.to)).toBe(true)
  })

  it('treats a missing due date as still open', () => {
    expect(taskOverlapsWindow(task({ startDate: '2026-08-20' }), AUG.from, AUG.to)).toBe(true)
  })

  it('includes a task due on the first day of the window', () => {
    expect(taskOverlapsWindow(task({ dueDate: '2026-08-01' }), AUG.from, AUG.to)).toBe(true)
  })

  it('tolerates a full timestamp rather than a date-only string', () => {
    expect(taskOverlapsWindow(task({ dueDate: '2026-08-31T18:30:00.000Z' }), AUG.from, AUG.to))
      .toBe(true)
  })
})

describe('minutesLoggedInWindow', () => {
  /**
   * `totalMinutes` is a task's lifetime total. Summing it would report every
   * hour of a two-month task against whichever month the reader opened.
   */
  it('counts only entries inside the window', () => {
    const tasks = [
      task({
        timeEntries: [
          { id: '1', workDate: '2026-07-30', minutes: 300, note: null },
          { id: '2', workDate: '2026-08-24', minutes: 90, note: null },
          { id: '3', workDate: '2026-09-02', minutes: 120, note: null },
        ],
      }),
    ]
    expect(minutesLoggedInWindow(tasks, AUG.from, AUG.to)).toBe(90)
  })

  it('sums across several tasks', () => {
    const tasks = [
      task({ timeEntries: [{ id: '1', workDate: '2026-08-03', minutes: 220, note: null }] }),
      task({ timeEntries: [{ id: '2', workDate: '2026-08-04', minutes: 300, note: null }] }),
    ]
    expect(minutesLoggedInWindow(tasks, AUG.from, AUG.to)).toBe(520)
  })

  it('counts entries on the window boundaries', () => {
    const tasks = [
      task({
        timeEntries: [
          { id: '1', workDate: '2026-08-01', minutes: 60, note: null },
          { id: '2', workDate: '2026-08-31', minutes: 60, note: null },
        ],
      }),
    ]
    expect(minutesLoggedInWindow(tasks, AUG.from, AUG.to)).toBe(120)
  })

  it('is zero when a task carries no entries', () => {
    expect(minutesLoggedInWindow([task()], AUG.from, AUG.to)).toBe(0)
  })
})

describe('monthBounds', () => {
  it('spans the whole month', () => {
    expect(monthBounds('2026-08')).toEqual({ from: '2026-08-01', to: '2026-08-31' })
  })

  it('handles a 30-day month', () => {
    expect(monthBounds('2026-09')).toEqual({ from: '2026-09-01', to: '2026-09-30' })
  })

  it('handles February in a non-leap year', () => {
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('handles February in a leap year', () => {
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })
})

describe('expectedDays', () => {
  const day = (status: string) => ({ status })

  /**
   * The denominator behind the attendance percentage, exported so the
   * "Working days" column (PRD §117) and the percentage share one definition
   * and cannot drift apart.
   */
  it('counts days the employee was expected in', () => {
    expect(expectedDays([day('PRESENT'), day('ABSENT'), day('WFH')])).toBe(3)
  })

  it('excludes holidays and weekly offs', () => {
    expect(expectedDays([day('PRESENT'), day('HOLIDAY'), day('WEEKLY_OFF')])).toBe(1)
  })

  // Approved leave is authorised absence. Counting it would make the
  // percentage punish someone for leave the organisation granted (OQ-16).
  it('excludes approved leave', () => {
    expect(expectedDays([day('PRESENT'), day('LEAVE'), day('LEAVE')])).toBe(1)
  })

  it('counts a half day as a day expected', () => {
    expect(expectedDays([day('HALF_DAY')])).toBe(1)
  })

  it('is zero for a month of nothing but non-working days', () => {
    expect(expectedDays([day('HOLIDAY'), day('WEEKLY_OFF')])).toBe(0)
  })
})

describe('yearBounds', () => {
  it('spans the calendar year', () => {
    expect(yearBounds('2026')).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })
})

describe('formatClockTime', () => {
  /**
   * Postgres `time` columns arrive as `1970-01-01T14:00:00.000Z`. Slicing the
   * first five characters — which the report did — rendered "1970-" in place
   * of every permission time.
   */
  it('reads the time out of an epoch-dated timestamp', () => {
    expect(formatClockTime('1970-01-01T14:00:00.000Z')).toBe('14:00')
  })

  it('accepts a bare time string', () => {
    expect(formatClockTime('09:30:00')).toBe('09:30')
  })

  it('shows a dash rather than a wrong time for missing input', () => {
    expect(formatClockTime(null)).toBe('—')
    expect(formatClockTime('')).toBe('—')
  })

  it('shows a dash rather than guessing at unrecognised input', () => {
    expect(formatClockTime('not a time')).toBe('—')
  })
})
