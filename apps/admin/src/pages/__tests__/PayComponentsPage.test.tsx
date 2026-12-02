import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const list = vi.fn()
const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  usePayComponentsQuery: () => list(),
  useCreatePayComponentMutation: () => [create, { isLoading: false }],
  useUpdatePayComponentMutation: () => [update, { isLoading: false }],
  useDeletePayComponentMutation: () => [remove, { isLoading: false }],
}))

const { PayComponentsPage } = await import('../PayComponentsPage')

const BASIC = {
  id: 'c1', name: 'Basic Stipend', type: 'EARNING' as const,
  calculation: 'PERCENT_OF_GROSS' as const, appliesTo: 'ALL' as const, defaultValue: 50, isActive: true, displayOrder: 1,
}
const TDS = {
  id: 'c2', name: 'TDS', type: 'DEDUCTION' as const, calculation: 'FIXED' as const, appliesTo: 'ALL' as const,
  defaultValue: 1200, isActive: true, displayOrder: 2,
}

beforeEach(() => {
  vi.clearAllMocks()
  list.mockReturnValue({ data: [BASIC, TDS], isLoading: false, isError: false, refetch: vi.fn() })
  create.mockReturnValue({ unwrap: async () => BASIC })
  update.mockReturnValue({ unwrap: async () => BASIC })
  remove.mockReturnValue({ unwrap: async () => ({ id: 'c1', deleted: true }) })
})

const rowFor = (name: string) =>
  screen.getAllByRole('row').find((row) => row.textContent?.includes(name))!

describe('PayComponentsPage', () => {
  it('writes a percentage as a share of gross and a fixed one as money', () => {
    render(<PayComponentsPage />)
    expect(within(rowFor('Basic Stipend')).getByText('50% of gross')).toBeInTheDocument()
    expect(within(rowFor('TDS')).getByText('₹1,200.00')).toBeInTheDocument()
  })

  it('says which are earnings and which are deductions', () => {
    render(<PayComponentsPage />)
    expect(within(rowFor('Basic Stipend')).getByText('Earning')).toBeInTheDocument()
    expect(within(rowFor('TDS')).getByText('Deduction')).toBeInTheDocument()
  })

  it('creates one from what HR typed', async () => {
    const user = userEvent.setup()
    render(<PayComponentsPage />)
    await user.click(screen.getByRole('button', { name: /New component/ }))

    await user.type(screen.getByLabelText('Name'), 'Housing Allowance')
    await user.clear(screen.getByLabelText('Amount (₹)'))
    await user.type(screen.getByLabelText('Amount (₹)'), '2500')
    await user.clear(screen.getByLabelText('Order on the payslip'))
    await user.type(screen.getByLabelText('Order on the payslip'), '4')
    await user.click(screen.getByRole('button', { name: 'Add component' }))

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Housing Allowance', type: 'EARNING', calculation: 'FIXED', appliesTo: 'ALL' as const,
        defaultValue: 2500, displayOrder: 4, isActive: true,
      }),
    )
  })

  // A percentage over 100 would pay out more than the gross it is a share of.
  // The server refuses it; the field should not invite it either.
  it('caps the field at 100 when the figure is a percentage', async () => {
    const user = userEvent.setup()
    render(<PayComponentsPage />)
    await user.click(screen.getByRole('button', { name: /New component/ }))
    await user.selectOptions(screen.getByLabelText('How it starts'), 'PERCENT_OF_GROSS')

    const field = screen.getByLabelText('Percentage of gross')
    expect(field).toHaveAttribute('max', '100')
    expect(field).toHaveAttribute('min', '0')
  })

  it('opens an existing one with its values already in the fields', async () => {
    const user = userEvent.setup()
    render(<PayComponentsPage />)
    await user.click(within(rowFor('TDS')).getByRole('button', { name: 'Edit' }))

    expect(screen.getByLabelText('Name')).toHaveValue('TDS')
    expect(screen.getByLabelText('Amount (₹)')).toHaveValue(1200)
  })

  it('saves a rename against that component', async () => {
    const user = userEvent.setup()
    render(<PayComponentsPage />)
    await user.click(within(rowFor('TDS')).getByRole('button', { name: 'Edit' }))

    await user.clear(screen.getByLabelText('Name'))
    await user.type(screen.getByLabelText('Name'), 'Income Tax (TDS)')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 'c2',
        body: expect.objectContaining({ name: 'Income Tax (TDS)' }),
      }),
    )
  })

  // HR should know a removal does not touch payslips already issued, because
  // the opposite is what they would fear.
  it('asks before removing, and says issued payslips keep the line', async () => {
    const user = userEvent.setup()
    render(<PayComponentsPage />)
    await user.click(screen.getByRole('button', { name: 'Remove Basic Stipend' }))

    expect(screen.getByText(/keep this line and its amount/)).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('c1'))
  })

  it('shows the server’s reason when a removal is refused', async () => {
    const user = userEvent.setup()
    remove.mockReturnValue({
      unwrap: async () => {
        throw { status: 409, data: { message: 'In use by a draft payslip.', code: 'COMPONENT_IN_USE' } }
      },
    })
    render(<PayComponentsPage />)

    await user.click(screen.getByRole('button', { name: 'Remove TDS' }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(screen.getByText('In use by a draft payslip.')).toBeInTheDocument(),
    )
  })

  it('says so rather than showing an empty table', () => {
    list.mockReturnValue({ data: [], isLoading: false, isError: false, refetch: vi.fn() })
    render(<PayComponentsPage />)
    expect(screen.getByText('No components yet')).toBeInTheDocument()
  })
})
