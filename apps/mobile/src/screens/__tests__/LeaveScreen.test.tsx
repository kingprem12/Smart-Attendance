import React, { type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { LeaveScreen } from '@/screens/LeaveScreen'
import type { LeaveBalance, LeaveRequest } from '@/features/leave/leaveApi'

// Jest hoists jest.mock above these declarations, so the factory may only
// reference names prefixed with `mock`.
const mockMyLeaves = jest.fn()
const mockLeaveBalance = jest.fn()

jest.mock('@/features/auth/authApi', () => ({
  ...jest.requireActual('@/features/auth/authApi'),
  useMeQuery: jest.fn(() => ({ data: { type: 'EMPLOYEE' } })),
}))

jest.mock('@/features/leave/leaveApi', () => ({
  ...jest.requireActual('@/features/leave/leaveApi'),
  useMyLeavesQuery: () => mockMyLeaves(),
  useLeaveBalanceQuery: () => mockLeaveBalance(),
  useCancelLeaveMutation: () => [jest.fn(), {}],
  useCreateLeaveMutation: () => [jest.fn(), {}],
}))

const leave = (overrides: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id: 'leave-1',
  type: 'CASUAL',
  fromDate: '2026-09-10',
  toDate: '2026-09-14',
  fromTime: null,
  days: '4',
  calendarDays: 5,
  reason: 'Family function',
  status: 'APPROVED',
  rejectionReason: null,
  ...overrides,
})

const balance = (overrides: Partial<LeaveBalance> = {}): LeaveBalance => ({
  balance: 5, accruedTotal: 9, consumedTotal: 4, ...overrides,
})

const renderScreen = () => {
  const { store } = require('@/app/store')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return render(<LeaveScreen />, { wrapper })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockLeaveBalance.mockReturnValue({ data: balance() })
  mockMyLeaves.mockReturnValue({ data: { data: [leave()] }, refetch: jest.fn(), isFetching: false })
})

it('shows the balance with how it was reached', () => {
  renderScreen()
  expect(screen.getByText('5')).toBeTruthy()
  expect(screen.getByText('9 accrued · 4 used')).toBeTruthy()
})

/**
 * Working days and calendar days differ whenever a request spans a Sunday or a
 * configured Saturday off. Showing only "4 days" against a 10–14 Sep range
 * reads as an error, so the calendar span is shown beside it.
 */
it('explains the gap between working days and calendar days', () => {
  renderScreen()
  expect(screen.getByText('4 days')).toBeTruthy()
  expect(screen.getByText(' of 5 calendar days')).toBeTruthy()
})

it('omits the calendar-day note when nothing was excluded', () => {
  mockMyLeaves.mockReturnValue({
    data: { data: [leave({ days: '2', calendarDays: 2 })] },
    refetch: jest.fn(), isFetching: false,
  })
  renderScreen()
  expect(screen.queryByText(/calendar days/)).toBeNull()
})

it('reads "1 day", not "1 days"', () => {
  mockMyLeaves.mockReturnValue({
    data: {
      data: [leave({ days: '1', calendarDays: 1, fromDate: '2026-09-10', toDate: '2026-09-10' })],
    },
    refetch: jest.fn(), isFetching: false,
  })
  renderScreen()
  expect(screen.getByText('1 day')).toBeTruthy()
})

it('shows a single date once rather than as a range', () => {
  mockMyLeaves.mockReturnValue({
    data: { data: [leave({ fromDate: '2026-09-10', toDate: '2026-09-10' })] },
    refetch: jest.fn(), isFetching: false,
  })
  renderScreen()
  // Node's ICU abbreviates September as "Sept" where the device says "Sep",
  // so the month is matched loosely rather than pinning a platform's spelling.
  expect(screen.getByText(/^10 Sept? 2026$/)).toBeTruthy()
})

// Cancelling is whole-request only (PRD §64), and only while the request can
// still be withdrawn.
// An APPROVED request can be withdrawn only before its first day (2026-10-10):
// the server refuses once it has started, so the button is not offered. PENDING
// stays cancellable whatever its dates.
const AHEAD = '2099-01-05'
const TAKEN = '2026-09-10'
it.each([
  ['PENDING', AHEAD, true],
  ['PENDING', TAKEN, true],
  ['APPROVED', AHEAD, true],
  ['APPROVED', TAKEN, false],
  ['REJECTED', AHEAD, false],
  ['CANCELLED', AHEAD, false],
] as const)('offers cancel for %s starting %s: %s', (status, fromDate, expected) => {
  mockMyLeaves.mockReturnValue({
    data: { data: [leave({ status, fromDate, toDate: fromDate })] },
    refetch: jest.fn(), isFetching: false,
  })
  renderScreen()
  expect(screen.queryByText('Cancel request') !== null).toBe(expected)
})

it('surfaces the admin reason on a rejected request', () => {
  mockMyLeaves.mockReturnValue({
    data: { data: [leave({ status: 'REJECTED', rejectionReason: 'Team is short-staffed' })] },
    refetch: jest.fn(), isFetching: false,
  })
  renderScreen()
  expect(screen.getByText('Reason given: Team is short-staffed')).toBeTruthy()
})

it('says so when there is no leave history', () => {
  mockMyLeaves.mockReturnValue({ data: { data: [] }, refetch: jest.fn(), isFetching: false })
  renderScreen()
  expect(screen.getByText('You have not applied for any leave yet.')).toBeTruthy()
})

/**
 * Interns apply through one form and state a reason rather than choosing a
 * leave type (DENDO, 2026-08-26, revising D31). The mapping to Casual and Sick
 * is what keeps the certificate rule and the balance check on the server,
 * where they already live.
 */
describe('the intern leave form', () => {
  const asIntern = () => {
    const { useMeQuery } = require('@/features/auth/authApi')
    ;(useMeQuery as jest.Mock).mockReturnValue({ data: { type: 'INTERN' } })
  }

  it('offers a reason, not a list of leave types', () => {
    asIntern()
    renderScreen()
    fireEvent.press(screen.getByText('Apply for leave'))

    expect(screen.getByText('Personal reason')).toBeTruthy()
    expect(screen.getByText('Medical reason')).toBeTruthy()
    // Loss of pay is reached by being offered it, not by picking it.
    expect(screen.queryByText('Loss of pay')).toBeNull()
  })

  it('tells the intern their unused days carry forward', () => {
    asIntern()
    renderScreen()
    fireEvent.press(screen.getByText('Apply for leave'))
    expect(screen.getByText(/carry to next month/)).toBeTruthy()
  })

  it('still offers the three types to a full-time employee', () => {
    const { useMeQuery } = require('@/features/auth/authApi')
    ;(useMeQuery as jest.Mock).mockReturnValue({ data: { type: 'EMPLOYEE' } })
    renderScreen()
    fireEvent.press(screen.getByText('Apply for leave'))

    expect(screen.getByText('Loss of pay')).toBeTruthy()
    expect(screen.queryByText('Personal reason')).toBeNull()
  })
})
