import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * These exist because of a bug that every other check missed.
 *
 * The bulk dialog's input was name="bulk-note" while the submit handler read
 * `FormData.get('note')`, so the note silently never reached the server. The
 * backend test passed — it calls the API directly — and typecheck, lint and
 * the build had nothing to disagree with. Only resolving flags by hand and
 * then reading the row back caught it.
 *
 * The lesson is narrow and worth guarding: assert what the form SENDS, not
 * what it renders.
 */

const resolveMany = vi.fn()
const resolveOne = vi.fn()
const flagsQuery = vi.fn()

vi.mock('@/features/attendance/attendanceApi', async () => ({
  ...(await vi.importActual<object>('@/features/attendance/attendanceApi')),
  useAttendanceFlagsQuery: () => flagsQuery(),
  useResolveFlagsMutation: () => [resolveMany, { isLoading: false }],
  useResolveFlagMutation: () => [resolveOne, { isLoading: false }],
}))

vi.mock('@/features/auth/useRole', () => ({ useRole: () => ({ isOrgWide: true }) }))

const { AttendanceFlagsPage } = await import('@/pages/AttendanceFlagsPage')

const FLAGS = [
  { id: 'f1', attendanceId: 'a1', employeeCode: 'DEN-0001', workDate: '2026-09-01', type: 'LATE_CHECK_IN', detail: 'Late by 20.', resolvedAt: null, createdAt: '2026-09-01' },
  { id: 'f2', attendanceId: 'a2', employeeCode: 'DEN-0002', workDate: '2026-09-01', type: 'EARLY_CHECK_OUT', detail: 'Early by 30.', resolvedAt: null, createdAt: '2026-09-01' },
]

beforeEach(() => {
  vi.clearAllMocks()
  resolveMany.mockReturnValue({ unwrap: async () => ({ resolved: 2, remaining: 0 }) })
  flagsQuery.mockReturnValue({
    data: { data: FLAGS, meta: { page: 1, pageSize: 25, total: 2, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })
})

const renderPage = () =>
  render(<MemoryRouter><AttendanceFlagsPage /></MemoryRouter>)

describe('AttendanceFlagsPage — bulk resolution', () => {
  it('sends the note the admin typed', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByLabelText('Select DEN-0001 late check in'))
    await user.click(screen.getByRole('button', { name: /Resolve selected \(1\)/ }))
    await user.type(screen.getByLabelText(/Why\?/), 'Power cut')
    await user.click(screen.getByRole('button', { name: /^Resolve 1$/ }))

    await waitFor(() => expect(resolveMany).toHaveBeenCalledWith({
      flagIds: ['f1'], note: 'Power cut',
    }))
  })

  it('sends only the rows that were ticked', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByLabelText('Select DEN-0002 early check out'))
    await user.click(screen.getByRole('button', { name: /Resolve selected \(1\)/ }))
    await user.click(screen.getByRole('button', { name: /^Resolve 1$/ }))

    await waitFor(() => expect(resolveMany).toHaveBeenCalledWith({
      flagIds: ['f2'], note: undefined,
    }))
  })

  it('asks for all rather than listing ids when resolving everything', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /Resolve all \(2\)/ }))
    await user.click(screen.getByRole('button', { name: /^Resolve 2$/ }))

    // Sending ids would clear only what this page happens to show, which is
    // not what "resolve all" says on the button.
    await waitFor(() => expect(resolveMany).toHaveBeenCalledWith({
      all: true, type: undefined, note: undefined,
    }))
  })

  it('keeps the selection when the confirmation is cancelled', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByLabelText('Select DEN-0001 late check in'))
    await user.click(screen.getByLabelText('Select DEN-0002 early check out'))
    await user.click(screen.getByRole('button', { name: /Resolve selected \(2\)/ }))
    await user.click(screen.getByRole('button', { name: /^Cancel$/ }))

    // Ticking twelve rows and then changing your mind must not cost you the
    // twelve ticks.
    expect(resolveMany).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Resolve selected \(2\)/ })).toBeEnabled()
  })

  it('does not claim a selection was batched when other flags remain', async () => {
    const user = userEvent.setup()
    // Two resolved out of a queue of fifty: the rest are simply not selected.
    resolveMany.mockReturnValue({ unwrap: async () => ({ resolved: 1, remaining: 48 }) })
    renderPage()

    await user.click(screen.getByLabelText('Select DEN-0001 late check in'))
    await user.click(screen.getByRole('button', { name: /Resolve selected \(1\)/ }))
    await user.click(screen.getByRole('button', { name: /^Resolve 1$/ }))

    // Only "resolve all" can be cut short by the server's limit. Offering
    // "clear the next batch" here would re-send ids that are already resolved.
    await waitFor(() => expect(screen.queryByText(/Clear the next batch/)).toBeNull())
  })

  it('selects and clears every row on the page from the header checkbox', async () => {
    const user = userEvent.setup()
    renderPage()

    const selectAll = screen.getByLabelText('Select all on this page')
    await user.click(selectAll)
    expect(screen.getByRole('button', { name: /Resolve selected \(2\)/ })).toBeEnabled()

    await user.click(selectAll)
    expect(screen.getByRole('button', { name: /Resolve selected \(0\)/ })).toBeDisabled()
  })
})
