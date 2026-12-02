import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const runs = vi.fn()
const create = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  usePayrollRunsQuery: () => runs(),
  useCreatePayrollRunMutation: () => [create, { isLoading: false }],
}))

const { PayrollRunsPage } = await import('../PayrollRunsPage')

const RUN = {
  id: 'r1', reference: 'PR-2026-09-001', month: '2026-09', frequency: 'MONTHLY' as const,
  status: 'DRAFT' as const, workingDays: 26, payDate: '2026-09-30', note: null,
  totalGross: 36000, totalLop: 0, totalDeductions: 1000, totalNet: 35000,
  needsReapproval: false, reviewedAt: null, reviewedByAdminId: null,
  approvedAt: null, approvedByAdminId: null, paidAt: null, paidByAdminId: null,
  cancelledAt: null, cancelReason: null, journalEntry: null, blockingCount: 0,
  people: 2,
}

const show = () => render(<MemoryRouter><PayrollRunsPage /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  runs.mockReturnValue({ data: [RUN], isLoading: false, isError: false, refetch: vi.fn() })
  create.mockReturnValue({ unwrap: async () => RUN })
})

describe('PayrollRunsPage', () => {
  it('lists a run with its month, people and net', () => {
    show()
    const row = screen.getAllByRole('row').find((r) => r.textContent?.includes('PR-2026-09-001'))!
    expect(within(row).getByText('September 2026')).toBeInTheDocument()
    expect(within(row).getByText('₹35,000.00')).toBeInTheDocument()
    expect(within(row).getByText('Draft')).toBeInTheDocument()
  })

  it('flags a run with lines still to resolve', () => {
    runs.mockReturnValue({
      data: [{ ...RUN, blockingCount: 3 }], isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByText('3 to resolve')).toBeInTheDocument()
  })

  it('shows the journal entry reference once there is one', () => {
    runs.mockReturnValue({
      data: [{ ...RUN, journalEntry: { id: 'j1', reference: 'JE-2026-09-001' } }],
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByText('JE-2026-09-001')).toBeInTheDocument()
  })

  // No default, because a default divisor is a hardcoded divisor by another
  // name — HR deciding the month's working days is what makes LOP defensible.
  it('asks for the month’s working days, and explains that LOP is priced from them', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: /New payroll run/ }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Working days this month')).toBeRequired()
    expect(within(dialog).getByText(/divided by these days/)).toBeInTheDocument()
  })

  it('opens a run for the chosen month, pay date and working days', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: /New payroll run/ }))

    const dialog = screen.getByRole('dialog')
    const days = within(dialog).getByLabelText('Working days this month')
    await user.clear(days)
    await user.type(days, '24')
    await user.click(within(dialog).getByRole('button', { name: 'Open the run' }))

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ workingDays: 24 }),
      ),
    )
  })

  it('surfaces the refusal when a month already has a live run', async () => {
    const user = userEvent.setup()
    create.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 409,
          data: {
            message: 'PR-2026-09-001 already covers 2026-09 (draft). Cancel it before starting another.',
            code: 'RUN_EXISTS',
          },
        }
      },
    })
    show()
    await user.click(screen.getByRole('button', { name: /New payroll run/ }))
    await user.click(screen.getByRole('button', { name: 'Open the run' }))

    await waitFor(() =>
      expect(screen.getByText(/already covers 2026-09/)).toBeInTheDocument(),
    )
  })

  it('says so rather than showing an empty table', () => {
    runs.mockReturnValue({ data: [], isLoading: false, isError: false, refetch: vi.fn() })
    show()
    expect(screen.getByText('No payroll runs yet')).toBeInTheDocument()
  })
})
