import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const history = vi.fn()
const setSalary = vi.fn()
const structures = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  useSalaryHistoryQuery: (id: string, opts: unknown) => history(id, opts),
  useSalaryStructuresQuery: () => structures(),
  useSetSalaryMutation: () => [setSalary, { isLoading: false }],
}))

const INTERN_STRUCTURE = {
  id: 's2', name: 'DENDO Intern', appliesTo: 'INTERN' as const, note: null, isActive: true,
  lines: [
    {
      id: 'l1', componentId: 'c1', name: 'Basic Stipend', type: 'EARNING' as const,
      componentIsActive: true, calculation: 'PERCENT_OF_GROSS' as const,
      value: 100, displayOrder: 0,
    },
  ],
}
const FTE_STRUCTURE = {
  ...INTERN_STRUCTURE, id: 's1', name: 'DENDO Full-time', appliesTo: 'EMPLOYEE' as const,
}

vi.mock('@/features/employees/employeesApi', async () => ({
  ...(await vi.importActual<object>('@/features/employees/employeesApi')),
  useEmployeesQuery: () => ({
    data: {
      data: [
        {
          id: 'e1', employeeCode: 'DEN0007', firstName: 'Ragavi', lastName: 'Ravikumar',
          type: 'INTERN',
        },
      ],
      meta: { page: 1, pageSize: 200, total: 1, totalPages: 1 },
    },
    isLoading: false,
  }),
}))

const { PayrollSalariesPage } = await import('../PayrollSalariesPage')

const ROWS = [
  {
    id: 's2', employeeId: 'e1', monthlyGross: 15000, effectiveFrom: '2026-07-01',
    note: 'Revision', structureId: 's2', structureName: 'DENDO Intern',
    lines: [
      {
        id: 'sl1', componentId: 'c1', name: 'Basic Stipend', type: 'EARNING' as const,
        calculation: 'PERCENT_OF_GROSS' as const, value: 100, displayOrder: 0,
      },
    ],
  },
  {
    id: 's1', employeeId: 'e1', monthlyGross: 13000, effectiveFrom: '2026-01-01',
    note: null, structureId: null, structureName: null, lines: [],
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  history.mockReturnValue({ data: ROWS, isLoading: false, isError: false, refetch: vi.fn() })
  structures.mockReturnValue({
    data: [FTE_STRUCTURE, INTERN_STRUCTURE], isLoading: false, isError: false, refetch: vi.fn(),
  })
  setSalary.mockReturnValue({ unwrap: async () => ROWS[0] })
})

const pick = async (user: ReturnType<typeof userEvent.setup>) =>
  user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')

describe('PayrollSalariesPage', () => {
  it('asks for a person before showing any figure', () => {
    render(<PayrollSalariesPage />)
    expect(screen.getByText('No one selected')).toBeInTheDocument()
    // Nothing is fetched until one is chosen.
    expect(history).toHaveBeenCalledWith('', { skip: true })
  })

  it('names the figure in force once someone is chosen', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    expect(screen.getByText(/Currently ₹15,000.00 a month, from 01 Jul 2026/)).toBeInTheDocument()
  })

  // A payslip for July has to find July's figure, so every revision stays.
  it('lists every revision, newest first, marking the current one', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0]!.textContent).toContain('01 Jul 2026')
    expect(rows[0]!.textContent).toContain('current')
    expect(rows[1]!.textContent).toContain('01 Jan 2026')
    expect(rows[1]!.textContent).not.toContain('current')
  })

  it('warns when nothing is on record, because a payslip cannot be generated', async () => {
    const user = userEvent.setup()
    history.mockReturnValue({ data: [], isLoading: false, isError: false, refetch: vi.fn() })
    render(<PayrollSalariesPage />)
    await pick(user)

    expect(screen.getByText(/cannot be generated until there is/)).toBeInTheDocument()
  })

  it('saves the figure with the date it starts from', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    await user.type(screen.getByLabelText('Monthly gross (₹)'), '16000')
    await user.clear(screen.getByLabelText('From'))
    await user.type(screen.getByLabelText('From'), '2026-11-01')
    await user.type(screen.getByLabelText('Note (optional)'), 'Confirmed')
    await user.click(screen.getByRole('button', { name: 'Save figure' }))

    await waitFor(() =>
      expect(setSalary).toHaveBeenCalledWith({
        employeeId: 'e1', monthlyGross: 16000, effectiveFrom: '2026-11-01', note: 'Confirmed',
      }),
    )
  })

  it('leaves the note out rather than sending an empty one', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    await user.type(screen.getByLabelText('Monthly gross (₹)'), '16000')
    await user.click(screen.getByRole('button', { name: 'Save figure' }))

    await waitFor(() => expect(setSalary).toHaveBeenCalled())
    expect(setSalary.mock.calls[0]![0]).not.toHaveProperty('note')
  })

  // Offering a full-timer's structure to an intern invites the wrong
  // breakdown onto a payslip, which is the thing structures exist to stop.
  it('offers only the structures that suit this person', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    const picker = screen.getByLabelText('Salary structure')
    expect(within(picker).getByText('DENDO Intern')).toBeInTheDocument()
    expect(within(picker).queryByText('DENDO Full-time')).not.toBeInTheDocument()
  })

  it('leaves the breakdown alone when no structure is chosen', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    await user.type(screen.getByLabelText('Monthly gross (₹)'), '16000')
    await user.click(screen.getByRole('button', { name: 'Save figure' }))

    await waitFor(() => expect(setSalary).toHaveBeenCalled())
    expect(setSalary.mock.calls[0]![0]).not.toHaveProperty('structureId')
  })

  it('assigns a structure when one is chosen, and says the copy is a copy', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    expect(screen.getByText(/copies its breakdown onto this person/)).toBeInTheDocument()
    expect(screen.getByText(/will not change their figures/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('Monthly gross (₹)'), '16000')
    await user.selectOptions(screen.getByLabelText('Salary structure'), 's2')
    await user.click(screen.getByRole('button', { name: 'Save figure' }))

    await waitFor(() =>
      expect(setSalary).toHaveBeenCalledWith(
        expect.objectContaining({ structureId: 's2', monthlyGross: 16000 }),
      ),
    )
  })

  it('lists the breakdown each revision carried', async () => {
    const user = userEvent.setup()
    render(<PayrollSalariesPage />)
    await pick(user)

    expect(screen.getByText('Basic Stipend — 100% of gross')).toBeInTheDocument()
    expect(screen.getByText('None — built on the payslip')).toBeInTheDocument()
  })

  it('shows the server’s reason when a figure is refused', async () => {
    const user = userEvent.setup()
    setSalary.mockReturnValue({
      unwrap: async () => {
        throw { status: 422, data: { message: 'Amounts cannot be negative.', code: 'VALIDATION_ERROR' } }
      },
    })
    render(<PayrollSalariesPage />)
    await pick(user)

    await user.type(screen.getByLabelText('Monthly gross (₹)'), '5')
    await user.click(screen.getByRole('button', { name: 'Save figure' }))

    await waitFor(() =>
      expect(screen.getByText('Amounts cannot be negative.')).toBeInTheDocument(),
    )
  })
})
