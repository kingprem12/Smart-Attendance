import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Deleting a shift (2026-10-10). The server only accepts it for an inactive
 * shift, so the page must not offer it on an active one — a button that can
 * only ever fail teaches people to stop trusting the page.
 */

const deleteShift = vi.fn()
const idle = () => [vi.fn(), { isLoading: false }]

vi.mock('@/features/shifts/shiftsApi', async () => ({
  ...(await vi.importActual<object>('@/features/shifts/shiftsApi')),
  useShiftsQuery: () => ({ data: SHIFTS, isLoading: false, isError: false, refetch: vi.fn() }),
  useShiftAssignmentsQuery: () => ({ data: [] }),
  useDeleteShiftMutation: () => [deleteShift, { isLoading: false }],
  useUpdateShiftMutation: idle,
  useCreateShiftMutation: idle,
  useAssignShiftMutation: idle,
  useEndShiftAssignmentMutation: idle,
  useDeleteShiftAssignmentMutation: idle,
}))
vi.mock('@/features/employees/employeesApi', async () => ({
  ...(await vi.importActual<object>('@/features/employees/employeesApi')),
  useEmployeesQuery: () => ({ data: { data: [] } }),
}))

const role = vi.fn()
vi.mock('@/features/auth/useRole', () => ({ useRole: () => role() }))

const { ShiftsPage } = await import('@/pages/ShiftsPage')

const shift = (id: string, name: string, isActive: boolean) => ({
  id, name, isActive, startMinute: 540, endMinute: 1080, isOvernight: false,
  breakType: 'LUNCH' as const, breakDurationMinutes: 60, graceMinutes: 10,
})
const SHIFTS = [shift('s1', 'Morning', true), shift('s2', 'Old Evening', false)]

const card = (name: string) =>
  screen.getByText(name).closest('div.rounded-lg, [class*="card"], div')!.parentElement!
    .parentElement as HTMLElement

beforeEach(() => {
  vi.clearAllMocks()
  role.mockReturnValue({ isOrgWide: true })
  deleteShift.mockReturnValue({ unwrap: async () => ({ id: 's2', deleted: true }) })
})

describe('ShiftsPage — deleting a deactivated shift', () => {
  it('offers Delete on the inactive shift only', () => {
    render(<ShiftsPage />)
    // One inactive shift, so exactly one shift-level Delete.
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1)
    expect(within(card('Old Evening')).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(within(card('Old Evening')).getByRole('button', { name: 'Reactivate' })).toBeInTheDocument()
  })

  it('sends the delete for that shift once confirmed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    render(<ShiftsPage />)

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteShift).toHaveBeenCalledWith('s2'))
    // The prompt has to say the history is kept, or "delete" reads as losing it.
    expect(confirm.mock.calls[0]![0]).toMatch(/Past assignments and attendance keep showing it/)
  })

  it('does nothing when the admin backs out of the prompt', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = userEvent.setup()
    render(<ShiftsPage />)

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(deleteShift).not.toHaveBeenCalled()
  })

  it('shows the server reason when the delete is refused', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    deleteShift.mockReturnValue({
      unwrap: async () => {
        throw { status: 409, data: { code: 'SHIFT_STILL_ACTIVE', message: 'Deactivate this shift before deleting it.' } }
      },
    })
    const user = userEvent.setup()
    render(<ShiftsPage />)

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Deactivate this shift before deleting it.')).toBeInTheDocument()
  })

  it('gives a Department Admin no Delete at all (D30)', () => {
    role.mockReturnValue({ isOrgWide: false })
    render(<ShiftsPage />)
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })
})
