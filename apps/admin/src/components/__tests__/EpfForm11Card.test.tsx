import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const form = vi.fn()
const save = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  useEpfForm11Query: () => form(),
  useSaveEpfForm11Mutation: () => [save, { isLoading: false }],
}))

const { EpfForm11Card } = await import('../EpfForm11Card')

const RECORD = {
  employeeId: 'e1',
  wasEpfMember: true,
  wasPensionMember: false,
  uan: '100200300400',
  previousPfNumber: 'TN/MAS/12345/001',
  previousPensionNumber: null,
  dateOfExitPrevious: '2025-12-31',
  isInternationalWorker: false,
  passportNumber: null,
  passportValidFrom: null,
  passportValidTo: null,
  declaredOn: '2026-01-02',
  note: null,
  documentFileId: null,
  updatedAt: '2026-10-22T00:00:00.000Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  form.mockReturnValue({ data: RECORD, isLoading: false })
  save.mockReturnValue({ unwrap: async () => RECORD })
})

describe('EpfForm11Card', () => {
  // A form about provident fund sitting on an employee's page reads as though
  // PF were being deducted. It is not, and the card has to say so (D111).
  it('SAYS NOTHING HERE AFFECTS PAY', () => {
    render(<EpfForm11Card employeeId="e1" />)
    expect(screen.getByText(/DENDO deducts no provident fund/)).toBeInTheDocument()
    expect(screen.getByText(/nothing here affects pay/)).toBeInTheDocument()
  })

  it('shows what was declared', () => {
    render(<EpfForm11Card employeeId="e1" />)
    expect(screen.getByText('100200300400')).toBeInTheDocument()
    expect(screen.getByText('TN/MAS/12345/001')).toBeInTheDocument()
    const member = screen.getByText('Was an EPF member').parentElement!
    expect(within(member).getByText('Yes')).toBeInTheDocument()
  })

  it('offers to record one when there is none, rather than looking broken', () => {
    form.mockReturnValue({ data: null, isLoading: false })
    render(<EpfForm11Card employeeId="e1" />)
    expect(screen.getByText('Not recorded.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Record/ })).toBeInTheDocument()
  })

  it('opens with what is already there in the fields', async () => {
    const user = userEvent.setup()
    render(<EpfForm11Card employeeId="e1" />)
    await user.click(screen.getByRole('button', { name: /Edit/ }))

    expect(screen.getByLabelText('UAN')).toHaveValue('100200300400')
    expect(screen.getByLabelText('Left the previous scheme')).toHaveValue('2025-12-31')
    expect(screen.getByLabelText(/member of the Employees’ Provident Fund/)).toBeChecked()
  })

  // An employee who wrote their UAN down wrong has to be correctable, so an
  // emptied field is sent as null rather than left out.
  it('CLEARS A FIELD RATHER THAN LEAVING IT AS IT WAS', async () => {
    const user = userEvent.setup()
    render(<EpfForm11Card employeeId="e1" />)
    await user.click(screen.getByRole('button', { name: /Edit/ }))

    await user.clear(screen.getByLabelText('UAN'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        employeeId: 'e1',
        body: expect.objectContaining({ uan: null }),
      }),
    )
  })

  it('saves an edited number', async () => {
    const user = userEvent.setup()
    render(<EpfForm11Card employeeId="e1" />)
    await user.click(screen.getByRole('button', { name: /Edit/ }))

    const uan = screen.getByLabelText('UAN')
    await user.clear(uan)
    await user.type(uan, '100200300401')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        employeeId: 'e1',
        body: expect.objectContaining({ uan: '100200300401', wasEpfMember: true }),
      }),
    )
  })

  it('asks for a passport only once the person is an international worker', async () => {
    const user = userEvent.setup()
    render(<EpfForm11Card employeeId="e1" />)
    await user.click(screen.getByRole('button', { name: /Edit/ }))

    expect(screen.queryByLabelText('Passport number')).not.toBeInTheDocument()
    await user.click(screen.getByLabelText(/international worker/))
    expect(screen.getByLabelText('Passport number')).toBeInTheDocument()
  })

  it('surfaces the server’s reason rather than failing silently', async () => {
    const user = userEvent.setup()
    save.mockReturnValue({
      unwrap: async () => {
        throw { status: 404, data: { message: 'Employee not found.', code: 'EMPLOYEE_NOT_FOUND' } }
      },
    })
    render(<EpfForm11Card employeeId="e1" />)
    await user.click(screen.getByRole('button', { name: /Edit/ }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(screen.getByText('Employee not found.')).toBeInTheDocument(),
    )
  })
})
