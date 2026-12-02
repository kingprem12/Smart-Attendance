import React from 'react'
import { Alert } from 'react-native'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { DashboardScreen } from '@/screens/DashboardScreen'

/**
 * These exist because of the bug employees hit every morning.
 *
 * Acquiring a high-accuracy GPS fix can take the full twenty-second timeout,
 * and the mutation's own loading flag only goes true once the network call
 * starts — after the fix. So the button kept its normal label, enabled and
 * idle, for the entire wait. The press looked ignored, people pressed again,
 * and every press started another punch. The first won; the rest arrived after
 * the day was already recorded and the server answered with a duplicate-row
 * collision, which reached the employee as "An unexpected error occurred" on an
 * attendance that had in fact worked.
 *
 * So the thing to assert is not what the screen renders but how many times it
 * punches.
 */

const mockDashboard = jest.fn()
const mockCheckIn = jest.fn()
const mockBreakOut = jest.fn()
/**
 * Every pending fix, in the order the screen asked for them.
 *
 * A single `resolveFix` variable was not enough: pressing the button does not
 * reach getCurrentPosition synchronously — it awaits the permission check
 * first — so resolving straight after a press resolved whatever the previous
 * test had left behind, and the real promise then hung forever.
 */
const fixResolvers: ((value: unknown) => void)[] = []

jest.mock('@/features/attendance/attendanceApi', () => ({
  ...jest.requireActual('@/features/attendance/attendanceApi'),
  useDashboardQuery: () => mockDashboard(),
  useCheckInMutation: () => [mockCheckIn, { isLoading: false }],
  useCheckOutMutation: () => [jest.fn(), { isLoading: false }],
  useBreakOutMutation: () => [mockBreakOut, { isLoading: false }],
  useBreakInMutation: () => [jest.fn(), { isLoading: false }],
}))

jest.mock('@/features/auth/authApi', () => ({
  ...jest.requireActual('@/features/auth/authApi'),
  useMeQuery: () => ({ data: { firstName: 'Asha' } }),
}))

jest.mock('@/lib/location', () => ({
  ...jest.requireActual('@/lib/location'),
  ensureLocationPermission: jest.fn(async () => undefined),
  // Never settles on its own — this is the twenty seconds the employee spends
  // looking at a button that appears to have done nothing.
  getCurrentPosition: jest.fn(
    () => new Promise((resolve) => { fixResolvers.push(resolve) }),
  ),
}))

/** Waits until the screen has actually asked for a fix, then supplies one. */
const supplyFix = async () => {
  await waitFor(() => expect(fixResolvers.length).toBeGreaterThan(0))
  fixResolvers.shift()!({ latitude: 12.9158, longitude: 77.6165, accuracyMeters: 10 })
}

beforeEach(() => {
  jest.clearAllMocks()
  fixResolvers.length = 0
  mockCheckIn.mockReturnValue({ unwrap: async () => ({}) })
  mockBreakOut.mockReturnValue({ unwrap: async () => ({}) })
  mockDashboard.mockReturnValue({
    data: {
      workDate: '2026-09-22',
      nextAction: 'CHECK_IN',
      todayShift: { id: 's1', name: 'Morning', startMinute: 540, endMinute: 1080 },
      todayAttendance: null,
      unreadNotificationCount: 0,
      casualLeaveBalance: 3,
      openTaskCount: 0,
      upcomingNonWorkingDays: [],
    },
    isLoading: false, isFetching: false, refetch: jest.fn(),
  })
})

const renderScreen = () =>
  render(<DashboardScreen onOpenNotifications={jest.fn()} />)

describe('DashboardScreen — punching', () => {
  it('punches once however many times the button is pressed', async () => {
    renderScreen()
    const button = screen.getByText('Check in')

    fireEvent.press(button)
    fireEvent.press(button)
    fireEvent.press(button)

    // Still waiting on the fix — but only one punch is in flight.
    await waitFor(() => expect(screen.getByText('Getting your location…')).toBeTruthy())
    await supplyFix()

    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(1))
  })

  it('says what the wait is for, rather than looking idle', async () => {
    renderScreen()
    // A spinner alone reads as "stuck" when it lasts twenty seconds.
    expect(screen.queryByText('Getting your location…')).toBeNull()

    fireEvent.press(screen.getByText('Check in'))
    await waitFor(() => expect(screen.getByText('Getting your location…')).toBeTruthy())
  })

  it('lets the employee punch again once the first one finishes', async () => {
    renderScreen()
    fireEvent.press(screen.getByText('Check in'))
    await supplyFix()
    // Waits on the punch, not on a hint appearing and then vanishing. That
    // text is on screen for as long as the fix takes, which on CI is as long
    // as the event loop feels like — asserting it disappears made this fail
    // there while the guard it covers worked perfectly.
    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(1))

    // The guard must not latch: a finished punch leaves the button usable.
    // Waiting for the label to return is waiting for the idle state — the
    // button shows a spinner instead of its title while busy, so pressing
    // before then fails to find it at all.
    await waitFor(() => expect(screen.getByText('Check in')).toBeTruthy())
    fireEvent.press(screen.getByText('Check in'))
    await supplyFix()
    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(2))
  })

  it('does not offer a break while a punch is still waiting on the fix', async () => {
    // Same bug as the punch button, one control over. A check-out waits up to
    // twenty seconds on the GPS fix, and for all of it "Start break" sat there
    // fully live beside a disabled, spinning Check out — so it was the obvious
    // thing to press, and pressing it started a break on a day that had not
    // been checked out yet.
    mockDashboard.mockReturnValue({
      data: {
        workDate: '2026-09-22',
        nextAction: 'CHECK_OUT',
        todayShift: { id: 's1', name: 'Morning', startMinute: 540, endMinute: 1080 },
        todayAttendance: {
          checkInAt: '2026-09-22T03:30:00.000Z', checkOutAt: null, status: 'PRESENT',
        },
        unreadNotificationCount: 0,
        casualLeaveBalance: 3,
        openTaskCount: 0,
        upcomingNonWorkingDays: [],
      },
      isLoading: false, isFetching: false, refetch: jest.fn(),
    })
    // Checking out is behind a confirmation, so the dialog has to be answered
    // before the punch — and the punch is what puts the screen in the state
    // this test is about.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((button) => button.text === 'Check out')?.onPress?.()
    })
    renderScreen()

    fireEvent.press(screen.getByText('Check out'))
    await waitFor(() => expect(screen.getByText('Getting your location…')).toBeTruthy())
    alert.mockRestore()

    fireEvent.press(screen.getByText('Start break'))
    expect(mockBreakOut).not.toHaveBeenCalled()

    // And it comes back once the punch is done, rather than latching off.
    //
    // Waited on by the button's LABEL returning, not by the hint disappearing.
    // The hint is on screen for as long as the fix takes, which on CI is as
    // long as the event loop feels like — the same trap that made this test
    // fail there once before. The button shows a spinner in place of its title
    // while busy, so the title being findable again is the idle state itself.
    await supplyFix()
    await waitFor(() => expect(screen.getByText('Check out')).toBeTruthy())
    fireEvent.press(screen.getByText('Start break'))
    await waitFor(() => expect(mockBreakOut).toHaveBeenCalledTimes(1))
  })
})

// DENDO checks attendance by office network (2026-10-10). When the server says
// no location is needed, the punch must not touch the device's location at
// all — the fix was the wait employees complained about, and the permission
// prompt would be asking for something nobody uses.
describe('DashboardScreen — punching without a location', () => {
  const location = jest.requireMock('@/lib/location') as {
    ensureLocationPermission: jest.Mock
    getCurrentPosition: jest.Mock
  }
  const withLocationRequired = (locationRequired: boolean | undefined) => {
    const base = mockDashboard()
    mockDashboard.mockReturnValue({ ...base, data: { ...base.data, locationRequired } })
  }

  it('punches at once, with no coordinates and no location request', async () => {
    withLocationRequired(false)
    renderScreen()

    fireEvent.press(screen.getByText('Check in'))

    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(1))
    expect(mockCheckIn).toHaveBeenCalledWith({})
    expect(location.ensureLocationPermission).not.toHaveBeenCalled()
    expect(location.getCurrentPosition).not.toHaveBeenCalled()
    expect(screen.queryByText('Getting your location…')).toBeNull()
  })

  it('still punches only once however many times the button is pressed', async () => {
    withLocationRequired(false)
    // Held open, so the repeat presses land while the first is in flight.
    let finish: (value: unknown) => void = () => undefined
    mockCheckIn.mockReturnValue({ unwrap: () => new Promise((resolve) => { finish = resolve }) })
    renderScreen()
    const button = screen.getByText('Check in')

    fireEvent.press(button)
    fireEvent.press(button)
    fireEvent.press(button)

    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(1))
    finish({})
    await waitFor(() => expect(screen.getByText('Check in')).toBeTruthy())
    expect(mockCheckIn).toHaveBeenCalledTimes(1)
  })

  it('sends the position when the server requires one', async () => {
    withLocationRequired(true)
    renderScreen()

    fireEvent.press(screen.getByText('Check in'))
    await supplyFix()

    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(1))
    expect(mockCheckIn).toHaveBeenCalledWith({
      latitude: 12.9158, longitude: 77.6165, accuracyMeters: 10,
    })
  })

  // A server from before this change does not send the field, and that server
  // always needs a position.
  it('locates when the server does not say either way', async () => {
    withLocationRequired(undefined)
    renderScreen()

    fireEvent.press(screen.getByText('Check in'))
    await supplyFix()

    await waitFor(() => expect(location.getCurrentPosition).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mockCheckIn).toHaveBeenCalledTimes(1))
  })
})
