import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The employee's home page on the website (2026-10-12). As in the app, the
 * thing to assert is what a punch SENDS and how many times — a page that
 * renders correctly and punches twice, or asks for a location nobody will
 * use, looks fine in a screenshot.
 */

const dashboard = vi.fn()
const checkIn = vi.fn()
const checkOut = vi.fn()
const breakOut = vi.fn()
const breakIn = vi.fn()
const getCurrentPosition = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyAccountQuery: () => ({ data: { firstName: 'Asha', lastName: 'Nair', employeeCode: 'DEN-0001' } }),
  useMyDashboardQuery: () => dashboard(),
  useCheckInMutation: () => [checkIn, { isLoading: false }],
  useCheckOutMutation: () => [checkOut, { isLoading: false }],
  useBreakOutMutation: () => [breakOut, { isLoading: false }],
  useBreakInMutation: () => [breakIn, { isLoading: false }],
}))
vi.mock('../location', async () => ({
  ...(await vi.importActual<object>('../location')),
  getCurrentPosition: () => getCurrentPosition(),
}))

const { HomePage } = await import('../pages/HomePage')
const { LocationError } = await import('../location')

const DAY = {
  workDate: '2026-10-12',
  nextAction: 'CHECK_IN',
  locationRequired: false,
  todayShift: { id: 's1', name: 'Morning', startMinute: 540, endMinute: 1080 },
  todayAttendance: null,
  casualLeaveBalance: 3,
  openTaskCount: 2,
  unreadNotificationCount: 0,
  upcomingNonWorkingDays: [],
  thisWeek: {
    from: '2026-10-26', to: '2026-11-01',
    scheduledSoFar: 2, present: 2, late: 0, absent: 0, onLeave: 0,
  },
  pendingRequests: [],
}
const showing = (overrides: Record<string, unknown> = {}) =>
  dashboard.mockReturnValue({ data: { ...DAY, ...overrides }, isLoading: false, isError: false, refetch: vi.fn() })
const ok = (fn: ReturnType<typeof vi.fn>) => fn.mockReturnValue({ unwrap: async () => ({}) })
const refuses = (fn: ReturnType<typeof vi.fn>, message: string) =>
  fn.mockReturnValue({ unwrap: async () => { throw { status: 422, data: { success: false, code: 'X', message } } } })

beforeEach(() => {
  vi.clearAllMocks()
  showing()
  for (const fn of [checkIn, checkOut, breakOut, breakIn]) ok(fn)
  getCurrentPosition.mockResolvedValue({ latitude: 12.9158, longitude: 77.6165, accuracyMeters: 20 })
})

describe('HomePage — checking in by office network', () => {
  it('sends no location and asks the browser for none', async () => {
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check in' }))

    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1))
    expect(checkIn).toHaveBeenCalledWith({})
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('shows the server’s reason when the punch is refused', async () => {
    refuses(checkIn, 'Attendance can only be recorded on the office network. Connect to office Wi-Fi and try again.')
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('only be recorded on the office network')
  })

  it('punches once however many times the button is clicked', async () => {
    let finish: (value: unknown) => void = () => undefined
    checkIn.mockReturnValue({ unwrap: () => new Promise((resolve) => { finish = resolve }) })
    const user = userEvent.setup()
    render(<HomePage />)
    const button = screen.getByRole('button', { name: 'Check in' })

    await user.click(button)
    await user.click(button)
    await user.click(button)
    finish({})

    await waitFor(() => expect(screen.getByRole('button', { name: 'Check in' })).toBeEnabled())
    expect(checkIn).toHaveBeenCalledTimes(1)
  })
})

describe('HomePage — when the geofence is on', () => {
  it('sends the browser’s position with the punch', async () => {
    showing({ locationRequired: true })
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check in' }))

    await waitFor(() => expect(checkIn).toHaveBeenCalledTimes(1))
    expect(checkIn).toHaveBeenCalledWith({ latitude: 12.9158, longitude: 77.6165, accuracyMeters: 20 })
  })

  // A server that does not say is an older one, and that one needs a position.
  it('locates when the server does not say either way', async () => {
    showing({ locationRequired: undefined })
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await waitFor(() => expect(getCurrentPosition).toHaveBeenCalledTimes(1))
  })

  it('says how to fix a blocked location, and does not punch', async () => {
    showing({ locationRequired: true })
    getCurrentPosition.mockRejectedValue(
      new LocationError('DENIED', 'Location access is blocked for this site. Allow it in your browser’s site settings to record attendance.'),
    )
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('site settings')
    expect(checkIn).not.toHaveBeenCalled()
  })
})

describe('HomePage — the rest of the day', () => {
  const checkedIn = { nextAction: 'CHECK_OUT', todayAttendance: { status: 'INCOMPLETE', checkInAt: '2026-10-12T03:35:00.000Z', checkOutAt: null, isLate: false, flags: [] } }

  it('asks before checking out, and does nothing if they back out', async () => {
    showing(checkedIn)
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check out' }))
    expect(checkOut).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Not yet' }))

    expect(checkOut).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Check out' })).toBeInTheDocument()
  })

  it('checks out once confirmed', async () => {
    showing(checkedIn)
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'Check out' }))
    await user.click(screen.getByRole('button', { name: 'Yes, check out' }))

    await waitFor(() => expect(checkOut).toHaveBeenCalledTimes(1))
    expect(checkOut).toHaveBeenCalledWith({})
  })

  it('offers a break only between check-in and check-out', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<HomePage />)
    expect(screen.queryByRole('button', { name: /Start break/ })).toBeNull()
    unmount()

    showing(checkedIn)
    render(<HomePage />)
    await user.click(screen.getByRole('button', { name: /Start break/ }))
    await waitFor(() => expect(breakOut).toHaveBeenCalledTimes(1))
  })

  it('ends a break with the main button', async () => {
    showing({ ...checkedIn, nextAction: 'BREAK_IN' })
    const user = userEvent.setup()
    render(<HomePage />)

    await user.click(screen.getByRole('button', { name: 'End break' }))
    await waitFor(() => expect(breakIn).toHaveBeenCalledTimes(1))
    expect(checkOut).not.toHaveBeenCalled()
  })

  it('offers nothing to press once the day is done or there is no shift', () => {
    showing({ nextAction: 'NONE', todayShift: null })
    render(<HomePage />)
    expect(screen.getByRole('button', { name: 'Nothing to do' })).toBeDisabled()
    expect(screen.getByText(/You have no shift for today/)).toBeInTheDocument()
  })

  it('shows the check-in time in India time, and the balances', () => {
    showing(checkedIn)
    render(<HomePage />)
    // 03:35 UTC is 09:05 in India.
    expect(screen.getByText(/9:05\s?am/i)).toBeInTheDocument()
    expect(screen.getByText('Casual leave days available').previousSibling).toHaveTextContent('3')
  })

  /**
   * The two things added on 2026-10-27, because the home page had four facts
   * on it and read as a list of boxes.
   */
  it('SHOWS THE WEEK AS "SO FAR", NOT AS THE WHOLE WEEK', () => {
    showing({
      thisWeek: {
        from: '2026-10-26', to: '2026-11-01',
        scheduledSoFar: 3, present: 2, late: 1, absent: 0, onLeave: 0,
      },
    })
    render(<HomePage />)

    expect(screen.getByText('This week so far')).toBeInTheDocument()
    // Two of the three days that have happened, not two of five.
    expect(screen.getByText('2 / 3')).toBeInTheDocument()
    expect(screen.getByText('Late').nextSibling).toHaveTextContent('1')
  })

  it('lists what is waiting on an approver, whatever kind it is', () => {
    showing({
      pendingRequests: [
        {
          id: 'l1', kind: 'LEAVE', label: 'casual leave', detail: '2 days',
          fromDate: '2026-11-02', toDate: '2026-11-03',
        },
        {
          id: 'w1', kind: 'WFH', label: 'work from home', detail: '',
          fromDate: '2026-11-05', toDate: '2026-11-05',
        },
      ],
    })
    render(<HomePage />)

    expect(screen.getByText('Waiting on approval')).toBeInTheDocument()
    expect(screen.getByText('casual leave')).toBeInTheDocument()
    expect(screen.getByText('work from home')).toBeInTheDocument()
  })

  it('says so plainly when nothing is pending, rather than showing an empty box', () => {
    render(<HomePage />)
    expect(screen.getByText('Nothing pending')).toBeInTheDocument()
  })
})
