import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Attendance corrections (PRD §41, §42).
 *
 * The page writes no attendance — an approval does, stamped as a manual entry,
 * which is the only route to a time nobody punched (PRD §40). What matters
 * here is that the instant SENT is the clock time the employee typed read in
 * India time: build it in the browser's zone and a laptop set to London files
 * a 09:00 punch at 14:30, which can be the wrong day entirely.
 */

const requests = vi.fn()
const createRequest = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyAttendanceRequestsQuery: () => requests(),
  useCreateAttendanceRequestMutation: () => [createRequest, { isLoading: false }],
}))

const { AttendanceRequestsPage } = await import('../pages/AttendanceRequestsPage')

const showing = (rows: unknown[]) =>
  requests.mockReturnValue({
    data: { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

const renderPage = () => render(<MemoryRouter><AttendanceRequestsPage /></MemoryRouter>)

const openForm = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'New request' }))
  return screen.getByRole('dialog')
}

beforeEach(() => {
  vi.clearAllMocks()
  showing([])
  createRequest.mockReturnValue({ unwrap: async () => ({ id: 'r1' }) })
})

describe('AttendanceRequestsPage — asking for a fix', () => {
  it('sends the typed time as the matching India instant', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Date'), '2026-10-09')
    await user.type(within(dialog).getByLabelText('Check-in time'), '09:05')
    await user.type(within(dialog).getByLabelText('What happened'), 'Phone was dead.')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1))
    expect(createRequest).toHaveBeenCalledWith({
      workDate: '2026-10-09',
      type: 'MANUAL_ATTENDANCE',
      // 09:05 IST is 03:35 UTC on the same day.
      requestedCheckInAt: '2026-10-09T03:35:00.000Z',
      reason: 'Phone was dead.',
    })
  })

  // An evening punch is the case where a careless conversion lands on the
  // wrong date.
  it('keeps a late check-out on the date it belongs to', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Date'), '2026-10-09')
    await user.type(within(dialog).getByLabelText('Check-out time'), '22:30')
    await user.type(within(dialog).getByLabelText('What happened'), 'Forgot to check out.')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1))
    const sent = createRequest.mock.calls[0]![0] as Record<string, unknown>
    // 22:30 IST on the 9th is 17:00 UTC on the 9th — still the 9th.
    expect(sent.requestedCheckOutAt).toBe('2026-10-09T17:00:00.000Z')
    // Left out entirely rather than sent empty.
    expect(sent).not.toHaveProperty('requestedCheckInAt')
  })

  it('sends both times when both are given', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openForm(user)

    await user.selectOptions(within(dialog).getByLabelText('What is wrong'), 'CORRECTION')
    await user.type(within(dialog).getByLabelText('Date'), '2026-10-09')
    await user.type(within(dialog).getByLabelText('Check-in time'), '09:00')
    await user.type(within(dialog).getByLabelText('Check-out time'), '18:00')
    await user.type(within(dialog).getByLabelText('What happened'), 'Both were wrong.')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(createRequest).toHaveBeenCalledWith({
      workDate: '2026-10-09', type: 'CORRECTION',
      requestedCheckInAt: '2026-10-09T03:30:00.000Z',
      requestedCheckOutAt: '2026-10-09T12:30:00.000Z',
      reason: 'Both were wrong.',
    }))
  })

  // The server needs one, and saying so here beats a round trip.
  it('refuses to send with no time at all', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Date'), '2026-10-09')
    await user.type(within(dialog).getByLabelText('What happened'), 'Something.')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    expect(await screen.findByText(/Give the check-in time, the check-out time, or both/)).toBeInTheDocument()
    expect(createRequest).not.toHaveBeenCalled()
  })

  it('does not offer a future date, which the server refuses', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openForm(user)
    expect(within(dialog).getByLabelText('Date')).toHaveAttribute('max')
  })

  it('shows the server’s reason when the request is refused', async () => {
    createRequest.mockReturnValue({
      unwrap: async () => { throw { status: 409, data: { code: 'REQUEST_ALREADY_PENDING', message: 'You already have a pending request for this date.' } } },
    })
    const user = userEvent.setup()
    renderPage()
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Date'), '2026-10-09')
    await user.type(within(dialog).getByLabelText('Check-in time'), '09:00')
    await user.type(within(dialog).getByLabelText('What happened'), 'Again.')
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }))

    expect(await screen.findByText(/already have a pending request/)).toBeInTheDocument()
  })
})

describe('AttendanceRequestsPage — the list', () => {
  it('shows a request with its times and status', () => {
    showing([{
      id: 'r1', workDate: '2026-10-09', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: '2026-10-09T03:35:00.000Z', requestedCheckOutAt: null,
      reason: 'Phone was dead.', status: 'PENDING', rejectionReason: null, decisionAt: null,
    }])
    renderPage()

    expect(screen.getByText('Missing attendance')).toBeInTheDocument()
    expect(screen.getByText(/09 Oct 2026/)).toBeInTheDocument()
    expect(screen.getByText(/In 0?9:05\s?am/i)).toBeInTheDocument()
    expect(screen.getByText('pending')).toBeInTheDocument()
  })

  it('shows HR’s reason on a rejected one', () => {
    showing([{
      id: 'r1', workDate: '2026-10-09', type: 'CORRECTION',
      requestedCheckInAt: null, requestedCheckOutAt: '2026-10-09T12:30:00.000Z',
      reason: 'Left early.', status: 'REJECTED',
      rejectionReason: 'You were marked on leave that day.', decisionAt: '2026-10-10T05:00:00.000Z',
    }])
    renderPage()
    expect(screen.getByText(/marked on leave that day/)).toBeInTheDocument()
  })

  it('says so when there are none', () => {
    renderPage()
    expect(screen.getByText('No requests')).toBeInTheDocument()
  })
})
