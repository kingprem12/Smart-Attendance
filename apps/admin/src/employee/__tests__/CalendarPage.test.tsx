import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The company calendar (PRD §89).
 *
 * The working/non-working answer must come from /work-calendar, never from
 * company events (D19), and the employee's own approved time off is drawn on
 * top. The unconfigured-month warning (D25) matters: without it a Saturday
 * somebody expected off just silently shows as a working day.
 */

const monthCalendar = vi.fn()
const calendarEvents = vi.fn()
const leaves = vi.fn()
const wfh = vi.fn()
const daysOff = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMonthCalendarQuery: (month: string) => monthCalendar(month),
  useCalendarEventsQuery: (args: unknown) => calendarEvents(args),
  useMyLeavesQuery: () => leaves(),
  useMyWfhQuery: () => wfh(),
  useMyDaysOffQuery: (args: unknown) => daysOff(args),
}))

const { CalendarPage } = await import('../pages/CalendarPage')

/** October 2026: Sundays on the 4th, 11th, 18th and 25th. */
const octoberDays = () =>
  Array.from({ length: 31 }, (_, i) => {
    const date = `2026-10-${String(i + 1).padStart(2, '0')}`
    const sunday = ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25'].includes(date)
    return {
      date,
      isWorkingDay: !sunday,
      source: 'BASELINE' as 'BASELINE' | 'EXCEPTION',
      exceptionType: null as string | null,
    }
  })

const showMonth = (overrides: Record<string, unknown> = {}, days = octoberDays()) =>
  monthCalendar.mockReturnValue({
    data: { month: '2026-10', timezone: 'Asia/Kolkata', isConfigured: true, days, ...overrides },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

const page = (rows: unknown[]) => ({ data: { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 } } })

beforeEach(() => {
  vi.clearAllMocks()
  vi.setSystemTime(new Date('2026-10-15T06:30:00.000Z'))
  showMonth()
  calendarEvents.mockReturnValue({ data: [] })
  leaves.mockReturnValue(page([]))
  wfh.mockReturnValue(page([]))
  daysOff.mockReturnValue({ data: [] })
})

/**
 * The cell for a given day number. Matched on the day-number paragraph rather
 * than the first child, because a painted day puts its colour bar first.
 */
const cellFor = (day: number) =>
  screen.getAllByRole('cell')
    .map((c) => c.firstElementChild as HTMLElement | null)
    .filter((div): div is HTMLElement => Boolean(div))
    .find((div) => div.querySelector('p')?.textContent === String(day))!

describe('CalendarPage', () => {
  it('opens on the current month in India time', () => {
    render(<CalendarPage />)
    expect(monthCalendar).toHaveBeenCalledWith('2026-10')
    expect(screen.getByText('October 2026')).toBeInTheDocument()
  })

  it('starts the week on Monday', () => {
    render(<CalendarPage />)
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  })

  it('moves between months and back to today', async () => {
    const user = userEvent.setup()
    render(<CalendarPage />)

    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await waitFor(() => expect(monthCalendar).toHaveBeenLastCalledWith('2026-11'))

    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    await waitFor(() => expect(monthCalendar).toHaveBeenLastCalledWith('2026-10'))

    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await user.click(screen.getByRole('button', { name: 'Today' }))
    await waitFor(() => expect(monthCalendar).toHaveBeenLastCalledWith('2026-10'))
  })

  it('names a holiday the work calendar declares', () => {
    const days = octoberDays()
    days[1] = { date: '2026-10-02', isWorkingDay: false, source: 'EXCEPTION', exceptionType: 'HOLIDAY' }
    showMonth({}, days)
    render(<CalendarPage />)
    expect(within(cellFor(2)).getByText('Holiday')).toBeInTheDocument()
  })

  it('names a Saturday HR has given off', () => {
    const days = octoberDays()
    days[2] = { date: '2026-10-03', isWorkingDay: false, source: 'EXCEPTION', exceptionType: 'SATURDAY_OFF' }
    showMonth({}, days)
    render(<CalendarPage />)
    expect(within(cellFor(3)).getByText('Saturday off')).toBeInTheDocument()
  })

  it('marks the employee’s own approved leave and work from home', () => {
    leaves.mockReturnValue(page([
      { id: 'l1', type: 'CASUAL', fromDate: '2026-10-06', toDate: '2026-10-07', status: 'APPROVED', days: '2', calendarDays: 2, reason: 'x', rejectionReason: null, fromTime: null },
    ]))
    wfh.mockReturnValue(page([
      { id: 'w1', fromDate: '2026-10-09', toDate: '2026-10-09', status: 'APPROVED', reason: null, rejectionReason: null },
    ]))
    render(<CalendarPage />)

    expect(within(cellFor(6)).getByText('Leave')).toBeInTheDocument()
    expect(within(cellFor(7)).getByText('Leave')).toBeInTheDocument()
    expect(within(cellFor(9)).getByText('Work from home')).toBeInTheDocument()
    // A day with neither is left plain.
    expect(within(cellFor(8)).queryByText('Leave')).toBeNull()
    expect(within(cellFor(8)).queryByText('Work from home')).toBeNull()
  })

  it('ignores a request that was not approved', () => {
    leaves.mockReturnValue(page([
      { id: 'l1', type: 'CASUAL', fromDate: '2026-10-06', toDate: '2026-10-06', status: 'PENDING', days: '1', calendarDays: 1, reason: 'x', rejectionReason: null, fromTime: null },
    ]))
    render(<CalendarPage />)
    expect(within(cellFor(6)).queryByText('Leave')).toBeNull()
  })

  // D25. Without this an employee just sees a working Saturday and wonders.
  it('warns when HR has not set the month’s Saturdays up', () => {
    showMonth({ isConfigured: false })
    render(<CalendarPage />)
    expect(screen.getByText(/has not set this month's Saturday off-days/)).toBeInTheDocument()
  })

  it('says nothing about configuration once the month is set up', () => {
    render(<CalendarPage />)
    expect(screen.queryByText(/has not set this month's Saturday off-days/)).toBeNull()
  })

  it('lists the month’s events, and an event spanning the month edge', () => {
    calendarEvents.mockReturnValue({
      data: [
        { id: 'e1', title: 'Diwali party', type: 'COMPANY_EVENT', startDate: '2026-10-20', endDate: '2026-10-20', description: 'In the office' },
        { id: 'e2', title: 'Policy update', type: 'ANNOUNCEMENT', startDate: '2026-09-28', endDate: '2026-10-02', description: null },
      ],
    })
    render(<CalendarPage />)

    // Named in the list below the grid...
    const list = screen.getByText('Events this month').closest('div')!.parentElement!
    expect(within(list).getByText('In the office')).toBeInTheDocument()
    // Starts in September but runs into October, so it belongs to this list.
    expect(within(list).getByText('Policy update')).toBeInTheDocument()
    expect(within(list).getByText('Announcement')).toBeInTheDocument()

    // ...and marked on the day itself, so the reader does not have to map a
    // date back onto the month by hand.
    expect(within(cellFor(20)).getByText('Diwali party')).toBeInTheDocument()
    expect(within(cellFor(2)).getByText('Policy update')).toBeInTheDocument()
    // A day with no event carries no event mark.
    expect(within(cellFor(21)).queryByText(/Diwali/)).toBeNull()
  })

  it('leaves out an event from another month entirely', () => {
    calendarEvents.mockReturnValue({
      data: [{ id: 'e3', title: 'Christmas', type: 'COMPANY_EVENT', startDate: '2026-12-25', endDate: '2026-12-25', description: null }],
    })
    render(<CalendarPage />)
    expect(screen.queryByText('Christmas')).toBeNull()
    expect(screen.getByText('Nothing announced for this month.')).toBeInTheDocument()
  })

  it('asks for events over the month it is showing', () => {
    render(<CalendarPage />)
    expect(calendarEvents).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-31' })
  })

  it('offers a retry when the calendar cannot be loaded', async () => {
    const refetch = vi.fn()
    monthCalendar.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch })
    render(<CalendarPage />)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })
})

/**
 * Each state must be told apart at a glance, so each gets its own validated
 * hue AND its own text. These pin the pairing: a future tidy-up that drops a
 * label, or paints two states the same, is caught here rather than by somebody
 * squinting at a month.
 */
describe('CalendarPage — telling the states apart', () => {
  const classesOf = (day: number) => cellFor(day).className

  it('paints leave, work from home, non-working and plain days differently', () => {
    leaves.mockReturnValue(page([
      { id: 'l1', type: 'CASUAL', fromDate: '2026-10-06', toDate: '2026-10-06', status: 'APPROVED', days: '1', calendarDays: 1, reason: 'x', rejectionReason: null, fromTime: null },
    ]))
    wfh.mockReturnValue(page([
      { id: 'w1', fromDate: '2026-10-07', toDate: '2026-10-07', status: 'APPROVED', reason: null, rejectionReason: null },
    ]))
    render(<CalendarPage />)

    const leave = classesOf(6)
    const home = classesOf(7)
    const nonWorking = classesOf(4)   // a Sunday
    const plain = classesOf(8)

    expect(leave).toContain('bg-cal-leave-tint')
    expect(home).toContain('bg-cal-wfh-tint')
    expect(nonWorking).toContain('bg-muted')
    expect(plain).toContain('bg-card')
    // All four distinct — no two states share a fill.
    expect(new Set([leave, home, nonWorking, plain]).size).toBe(4)
  })

  it('gives an event its own colour, separate from the other three', () => {
    calendarEvents.mockReturnValue({
      data: [{ id: 'e1', title: 'Diwali party', type: 'COMPANY_EVENT', startDate: '2026-10-20', endDate: '2026-10-20', description: null }],
    })
    render(<CalendarPage />)

    const dot = cellFor(20).querySelector('.bg-cal-event')
    expect(dot).not.toBeNull()
    // The legend names it too.
    expect(screen.getByText('Company event')).toBeInTheDocument()
  })

  it('names every state in the legend, so colour is never the only cue', () => {
    render(<CalendarPage />)
    for (const label of ['Your leave', 'Your work from home', 'Company event', 'Non-working day']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  // A personal state is what the employee is being told; an event is context.
  it('keeps both visible when an event falls on the employee’s own leave', () => {
    leaves.mockReturnValue(page([
      { id: 'l1', type: 'CASUAL', fromDate: '2026-10-20', toDate: '2026-10-20', status: 'APPROVED', days: '1', calendarDays: 1, reason: 'x', rejectionReason: null, fromTime: null },
    ]))
    calendarEvents.mockReturnValue({
      data: [{ id: 'e1', title: 'Diwali party', type: 'COMPANY_EVENT', startDate: '2026-10-20', endDate: '2026-10-20', description: null }],
    })
    render(<CalendarPage />)

    const cell = cellFor(20)
    // Leave takes the fill...
    expect(cell.className).toContain('bg-cal-leave-tint')
    expect(within(cell).getByText('Leave')).toBeInTheDocument()
    // ...and the event still shows, rather than being hidden by it.
    expect(within(cell).getByText('Diwali party')).toBeInTheDocument()
    expect(cell.querySelector('.bg-cal-event')).not.toBeNull()
  })

  it('collapses several events on one day rather than overflowing the cell', () => {
    calendarEvents.mockReturnValue({
      data: [
        { id: 'e1', title: 'Townhall', type: 'COMPANY_EVENT', startDate: '2026-10-20', endDate: '2026-10-20', description: null },
        { id: 'e2', title: 'Diwali party', type: 'COMPANY_EVENT', startDate: '2026-10-20', endDate: '2026-10-20', description: null },
      ],
    })
    render(<CalendarPage />)
    expect(within(cellFor(20)).getByText('2 events')).toBeInTheDocument()
  })
})


/**
 * A comp-off is a day HR granted this person off while the office works it
 * (2026-10-15). It is NOT in the month calendar — that is the organisation's —
 * so it has to be laid over, and it must be named, because a fourth hue that
 * stays apart for a colourblind reader was not available.
 */
describe('CalendarPage — a granted day off', () => {
  it('shows it as non-working and names it, on a day the office works', () => {
    daysOff.mockReturnValue({
      data: [{ id: 'd1', employeeId: 'e1', date: '2026-10-07', reason: null }],
    })
    render(<CalendarPage />)

    const cell = cellFor(7)
    expect(within(cell).getByText('Comp off')).toBeInTheDocument()
    // Painted like the other non-working days rather than given its own hue.
    expect(cell.className).toContain('bg-muted')
    // A neighbouring working day is untouched.
    expect(cellFor(8).className).toContain('bg-card')
  })

  it('shows the reason, which is what makes it explicable', () => {
    daysOff.mockReturnValue({
      data: [{ id: 'd1', employeeId: 'e1', date: '2026-10-07', reason: 'Worked Sunday the 4th' }],
    })
    render(<CalendarPage />)
    expect(within(cellFor(7)).getByText('Comp off — Worked Sunday the 4th')).toBeInTheDocument()
  })

  it('asks for the days off over the month it is showing', () => {
    render(<CalendarPage />)
    expect(daysOff).toHaveBeenCalledWith({ from: '2026-10-01', to: '2026-10-31' })
  })

  it('leaves the month alone when nothing is granted', () => {
    render(<CalendarPage />)
    expect(screen.queryByText('Comp off')).toBeNull()
  })
})
