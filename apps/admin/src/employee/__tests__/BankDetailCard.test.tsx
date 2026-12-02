import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Bank details (decided 2026-09-21).
 *
 * An account number is where payroll fraud aims and a wrong one sends a salary
 * to a stranger, so three things are pinned: it is typed twice, the second box
 * cannot be pasted into, and once submitted the page offers no way to change
 * it — that is HR's.
 */

const bankDetail = vi.fn()
const submit = vi.fn()
const uploadFile = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyBankDetailQuery: () => bankDetail(),
  useSubmitMyBankDetailMutation: () => [submit, { isLoading: false }],
  useUploadFileMutation: () => [uploadFile, { isLoading: false }],
}))

const { BankDetailCard } = await import('../pages/BankDetailCard')

const ON_RECORD = {
  id: 'b1', accountHolderName: 'Asha Nair', bankName: 'State Bank', branchName: 'Koramangala',
  accountNumber: '501000123456', ifscCode: 'SBIN0001234', accountType: 'SAVINGS',
  proofFileId: 'f1', proofFileName: 'passbook.png', updatedAt: '2026-09-25T05:00:00.000Z',
}

const fillForm = async (user: ReturnType<typeof userEvent.setup>, number = '123456783456') => {
  await user.type(screen.getByLabelText('Account holder name'), 'Asha Nair')
  await user.type(screen.getByLabelText('Bank'), 'State Bank')
  await user.type(screen.getByLabelText('Branch'), 'Koramangala')
  await user.type(screen.getByLabelText('IFSC'), 'SBIN0001234')
  await user.type(screen.getByLabelText('Account number'), number)
  await user.upload(
    screen.getByLabelText('Passbook front page'),
    new File(['x'], 'passbook.png', { type: 'image/png' }),
  )
  await waitFor(() => expect(uploadFile).toHaveBeenCalled())
}

beforeEach(() => {
  vi.clearAllMocks()
  bankDetail.mockReturnValue({ data: null, isLoading: false })
  submit.mockReturnValue({ unwrap: async () => ON_RECORD })
  uploadFile.mockReturnValue({ unwrap: async () => ({ id: 'proof-1' }) })
})

describe('BankDetailCard — submitting', () => {
  it('sends both copies of the number, the proof id and the type', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    await fillForm(user)
    await user.type(screen.getByLabelText('Confirm account number'), '123456783456')
    await user.click(screen.getByRole('button', { name: 'Submit bank details' }))

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(submit).toHaveBeenCalledWith({
      accountHolderName: 'Asha Nair', bankName: 'State Bank', branchName: 'Koramangala',
      accountNumber: '123456783456', confirmAccountNumber: '123456783456',
      ifscCode: 'SBIN0001234', accountType: 'SAVINGS', proofFileId: 'proof-1',
    })
  })

  it('uploads the passbook as BANK_PROOF, so it is stored privately', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)
    await fillForm(user)
    expect(uploadFile.mock.calls[0]![0]).toMatchObject({ purpose: 'BANK_PROOF' })
  })

  it('will not submit until the two numbers match', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    await fillForm(user)
    await user.type(screen.getByLabelText('Confirm account number'), '123456789999')

    expect(screen.getByText('These do not match yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Submit bank details' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Submit bank details' }))
    expect(submit).not.toHaveBeenCalled()
  })

  // Pasting the same typo twice is not a confirmation.
  it('refuses a paste into the confirmation box', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    const confirm = screen.getByLabelText('Confirm account number')
    await user.click(confirm)
    await user.paste('123456783456')

    expect(confirm).toHaveValue('')
    expect(screen.getByText('Type it again — do not paste.')).toBeInTheDocument()
  })

  it('shows the server’s reason when it is refused', async () => {
    submit.mockReturnValue({
      unwrap: async () => { throw { status: 409, data: { code: 'BANK_DETAIL_EXISTS', message: 'Your bank details are already on record. Contact HR to change them.' } } },
    })
    const user = userEvent.setup()
    render(<BankDetailCard />)

    await fillForm(user)
    await user.type(screen.getByLabelText('Confirm account number'), '123456783456')
    await user.click(screen.getByRole('button', { name: 'Submit bank details' }))

    expect(await screen.findByText(/already on record/)).toBeInTheDocument()
  })
})

/**
 * The server accepts 9 to 18 digits. The form used to accept anything of any
 * length and only say so on submit (found 2026-10-15), so these pin the
 * constraint at the point of typing.
 */
describe('BankDetailCard — the account number constraint', () => {
  it('drops anything that is not a digit as it is typed', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    const field = screen.getByLabelText('Account number')
    await user.type(field, '12ab-34 56/78x9')
    expect(field).toHaveValue('123456789')
  })

  it('stops at 18 digits rather than accepting as many as you like', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    const field = screen.getByLabelText('Account number')
    await user.type(field, '1234567890123456789012345')
    expect(field).toHaveValue('123456789012345678')
    expect((field as HTMLInputElement).value).toHaveLength(18)
  })

  it('says how many more digits are needed while it is too short', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    await user.type(screen.getByLabelText('Account number'), '12345')
    expect(screen.getByText('5 of at least 9 digits.')).toBeInTheDocument()
  })

  it('states the rule before anything is typed', () => {
    render(<BankDetailCard />)
    expect(screen.getByText('9–18 digits, numbers only.')).toBeInTheDocument()
  })

  it('will not submit a number that is too short, even when both boxes match', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    await user.type(screen.getByLabelText('Account holder name'), 'Asha Nair')
    await user.type(screen.getByLabelText('Bank'), 'State Bank')
    await user.type(screen.getByLabelText('Branch'), 'Koramangala')
    await user.type(screen.getByLabelText('IFSC'), 'SBIN0001234')
    await user.type(screen.getByLabelText('Account number'), '12345')
    await user.type(screen.getByLabelText('Confirm account number'), '12345')
    await user.upload(
      screen.getByLabelText('Passbook front page'),
      new File(['x'], 'passbook.png', { type: 'image/png' }),
    )
    await waitFor(() => expect(uploadFile).toHaveBeenCalled())

    expect(screen.getByRole('button', { name: 'Submit bank details' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Submit bank details' }))
    expect(submit).not.toHaveBeenCalled()
  })

  it('applies the same filtering to the confirmation box', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    const confirm = screen.getByLabelText('Confirm account number')
    await user.type(confirm, '12ab3456789')
    expect(confirm).toHaveValue('123456789')
  })

  it('upper-cases the IFSC in the value, not just on screen', async () => {
    const user = userEvent.setup()
    render(<BankDetailCard />)

    const ifsc = screen.getByLabelText('IFSC')
    await user.type(ifsc, 'sbin0001234')
    expect(ifsc).toHaveValue('SBIN0001234')
  })
})

describe('BankDetailCard — once on record', () => {
  beforeEach(() => bankDetail.mockReturnValue({ data: ON_RECORD, isLoading: false }))

  it('shows it masked, and says HR owns changes from here', () => {
    render(<BankDetailCard />)
    expect(screen.getByText('501000123456')).toBeInTheDocument()
    expect(screen.getByText(/Contact HR to change it/)).toBeInTheDocument()
  })

  it('offers no way to change or resubmit it', () => {
    render(<BankDetailCard />)
    expect(screen.queryByRole('button', { name: 'Submit bank details' })).toBeNull()
    expect(screen.queryByLabelText('Account number')).toBeNull()
    expect(screen.queryByLabelText('Confirm account number')).toBeNull()
  })
})
