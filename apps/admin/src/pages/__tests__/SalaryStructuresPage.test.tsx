import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const structures = vi.fn()
const components = vi.fn()
const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  useSalaryStructuresQuery: () => structures(),
  usePayComponentsQuery: () => components(),
  useCreateSalaryStructureMutation: () => [create, { isLoading: false }],
  useUpdateSalaryStructureMutation: () => [update, { isLoading: false }],
  useDeleteSalaryStructureMutation: () => [remove, { isLoading: false }],
}))

const { SalaryStructuresPage } = await import('../SalaryStructuresPage')

const BASIC = {
  id: 'c1', name: 'Basic Salary', type: 'EARNING' as const,
  calculation: 'PERCENT_OF_GROSS' as const, appliesTo: 'EMPLOYEE' as const,
  accountId: null, defaultValue: 50, isActive: true, displayOrder: 1,
}
const HRA = {
  id: 'c2', name: 'House Rent Allowance', type: 'EARNING' as const,
  calculation: 'FIXED' as const, appliesTo: 'ALL' as const,
  accountId: null, defaultValue: 5000, isActive: true, displayOrder: 2,
}
const STRUCTURE = {
  id: 's1', name: 'DENDO Full-time', appliesTo: 'EMPLOYEE' as const, note: null, isActive: true,
  lines: [
    {
      id: 'l1', componentId: 'c1', name: 'Basic Salary', type: 'EARNING' as const,
      componentIsActive: true, calculation: 'PERCENT_OF_GROSS' as const,
      value: 50, displayOrder: 0,
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  structures.mockReturnValue({ data: [STRUCTURE], isLoading: false, isError: false, refetch: vi.fn() })
  components.mockReturnValue({ data: [BASIC, HRA], isLoading: false, isError: false, refetch: vi.fn() })
  create.mockReturnValue({ unwrap: async () => STRUCTURE })
  update.mockReturnValue({ unwrap: async () => STRUCTURE })
  remove.mockReturnValue({ unwrap: async () => ({ id: 's1', deleted: true }) })
})

describe('SalaryStructuresPage', () => {
  it('writes each line as a share of gross or as money', () => {
    render(<SalaryStructuresPage />)
    expect(screen.getByText('Basic Salary — 50% of gross')).toBeInTheDocument()
  })

  it('says who the structure is for', () => {
    render(<SalaryStructuresPage />)
    const row = screen.getAllByRole('row').find((r) => r.textContent?.includes('DENDO Full-time'))!
    expect(within(row).getByText('Full-time only')).toBeInTheDocument()
  })

  // People reasonably expect the opposite, so the page has to say it.
  it('warns that assigning a structure takes a copy of it', () => {
    render(<SalaryStructuresPage />)
    expect(screen.getByText(/copy/)).toBeInTheDocument()
    expect(screen.getByText(/changes nothing for anybody\s+already on it/)).toBeInTheDocument()
  })

  it('builds a structure from components and sends the lines in order', async () => {
    const user = userEvent.setup()
    render(<SalaryStructuresPage />)
    await user.click(screen.getByRole('button', { name: /New structure/ }))

    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Name'), 'DENDO Intern')
    await user.selectOptions(within(dialog).getByLabelText('Add a component'), 'c2')
    await user.click(within(dialog).getByRole('button', { name: 'Add structure' }))

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'DENDO Intern',
          lines: [{ componentId: 'c2', calculation: 'FIXED', value: 5000, displayOrder: 0 }],
        }),
      ),
    )
  })

  it('does not offer a component already on the structure', async () => {
    const user = userEvent.setup()
    render(<SalaryStructuresPage />)
    await user.click(within(screen.getAllByRole('row').find((r) =>
      r.textContent?.includes('DENDO Full-time'))!).getByRole('button', { name: 'Edit' }))

    const picker = screen.getByLabelText('Add a component')
    expect(within(picker).queryByText(/Basic Salary/)).not.toBeInTheDocument()
    expect(within(picker).getByText(/House Rent Allowance/)).toBeInTheDocument()
  })

  it('opens an existing structure with its lines in the fields', async () => {
    const user = userEvent.setup()
    render(<SalaryStructuresPage />)
    await user.click(within(screen.getAllByRole('row').find((r) =>
      r.textContent?.includes('DENDO Full-time'))!).getByRole('button', { name: 'Edit' }))

    expect(screen.getByLabelText('Name')).toHaveValue('DENDO Full-time')
    expect(screen.getByLabelText('Figure for Basic Salary')).toHaveValue(50)
  })

  it('removes a line from the draft', async () => {
    const user = userEvent.setup()
    render(<SalaryStructuresPage />)
    await user.click(within(screen.getAllByRole('row').find((r) =>
      r.textContent?.includes('DENDO Full-time'))!).getByRole('button', { name: 'Edit' }))

    await user.click(screen.getByRole('button', { name: 'Remove Basic Salary' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 's1',
        body: expect.objectContaining({ lines: [] }),
      }),
    )
  })

  it('shows the server’s reason when a removal is refused', async () => {
    const user = userEvent.setup()
    remove.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 409,
          data: { message: '2 salary records came from this structure.', code: 'STRUCTURE_IN_USE' },
        }
      },
    })
    render(<SalaryStructuresPage />)

    await user.click(screen.getByRole('button', { name: 'Remove DENDO Full-time' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(screen.getByText('2 salary records came from this structure.')).toBeInTheDocument(),
    )
  })

  it('says so rather than showing an empty table', () => {
    structures.mockReturnValue({ data: [], isLoading: false, isError: false, refetch: vi.fn() })
    render(<SalaryStructuresPage />)
    expect(screen.getByText('No structures yet')).toBeInTheDocument()
  })
})
