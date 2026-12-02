import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The employee's own attendance record on the website (2026-10-12). */

const attendance = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyAttendanceQuery: () => attendance(),
}))

const { AttendancePage } = await import('../pages/AttendancePage')

const DAY = {
  id: 'a1',
  workDate: '2026-10-09',
  status: 'PRESENT',
  // 03:35 UTC is 09:05 in India; 12:40 UTC is 18:10.
  checkInAt: '2026-10-09T03:35:00.000Z',
  checkOutAt: '2026-10-09T12:40:00.000Z',
  shiftNameSnapshot: 'Morning',
  isLate: false,
  lateByMinutes: null,
  isEarlyCheckOut: false,
  workedMinutes: 485,
  totalBreakMinutes: 60,
  breaks: [{ id: 'b1', type: 'LUNCH', breakOutAt: '2026-10-09T07:30:00.000Z', breakInAt: '2026-10-09T08:30:00.000Z', durationMinutes: 60 }],
  flags: [],
}

const showing = (records: unknown[]) =>
  attendance.mockReturnValue({
    data: { data: records, meta: { page: 1, pageSize: 25, total: records.length, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([DAY])
})

describe('AttendancePage', () => {
  it('shows the day in India time, with worked hours and the break', () => {
    render(<MemoryRouter><AttendancePage /></MemoryRouter>)

    expect(screen.getByText(/09 Oct 2026/)).toBeInTheDocument()
    expect(screen.getByText(/9:05\s?am/i)).toBeInTheDocument()
    expect(screen.getByText(/6:10\s?pm/i)).toBeInTheDocument()
    expect(screen.getByText('8h 05m')).toBeInTheDocument()
    // Each break, not just the total: a short day is explained by which break
    // accounted for it.
    expect(screen.getByText(/Breaks · 1h 00m/)).toBeInTheDocument()
    expect(screen.getByText(/Lunch ·/)).toBeInTheDocument()
  })

  // These are what HR sees on the employee's record, so hiding them would
  // leave somebody arguing about a day they were never told was flagged.
  it('shows the flags raised against a day', () => {
    showing([{
      ...DAY, status: 'INCOMPLETE', checkOutAt: null, workedMinutes: null, isLate: true,
      flags: [
        { id: 'f1', type: 'LATE_CHECK_IN', detail: 'Late by 27 minutes.' },
        { id: 'f2', type: 'FORGOT_CHECK_OUT', detail: null },
      ],
    }])
    render(<MemoryRouter><AttendancePage /></MemoryRouter>)

    expect(screen.getByText('late check in')).toBeInTheDocument()
    expect(screen.getByText('forgot check out')).toBeInTheDocument()
    expect(screen.getByText('incomplete')).toBeInTheDocument()
  })

  it('leaves missing times as a dash rather than inventing one', () => {
    showing([{ ...DAY, status: 'ABSENT', checkInAt: null, checkOutAt: null, workedMinutes: null, breaks: [] }])
    render(<MemoryRouter><AttendancePage /></MemoryRouter>)

    const row = screen.getByText('In').closest('dl')!
    expect(within(row).getAllByText('—')).toHaveLength(3)
    expect(screen.getByText('absent')).toBeInTheDocument()
  })

  it('says so when nothing has been recorded yet', () => {
    showing([])
    render(<MemoryRouter><AttendancePage /></MemoryRouter>)
    expect(screen.getByText('No attendance recorded yet')).toBeInTheDocument()
  })

  it('offers a retry when it could not load', async () => {
    const refetch = vi.fn()
    attendance.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: {}, refetch })
    render(<MemoryRouter><AttendancePage /></MemoryRouter>)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })
})
