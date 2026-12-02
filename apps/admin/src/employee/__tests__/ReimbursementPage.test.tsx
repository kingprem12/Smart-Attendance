import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const myClaims = vi.fn()
const myTotals = vi.fn()
const categories = vi.fn()
const createClaim = vi.fn()
const cancelClaim = vi.fn()
const uploadFile = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyClaimsQuery: (params: unknown) => myClaims(params),
  useMyClaimTotalsQuery: () => myTotals(),
  useExpenseCategoriesQuery: () => categories(),
  useCreateClaimMutation: () => [createClaim, { isLoading: false }],
  useCancelClaimMutation: () => [cancelClaim, { isLoading: false }],
  useUploadFileMutation: () => [uploadFile, { isLoading: false }],
}))

const { ReimbursementPage } = await import('../pages/ReimbursementPage')

const BASE = {
  employeeId: 'e1', categoryId: 'c1', category: 'Travel',
  description: 'Auto to the client office', amount: 80, spentOn: '2026-10-10',
  receiptFileId: null, receiptName: null, receiptPurged: false,
  rejectionReason: null, decisionAt: null, cancelledAt: null,
  paidAt: null, paymentMode: null, paymentNote: null, createdAt: '2026-10-10T05:00:00.000Z',
}
const PENDING = { ...BASE, id: 'p1', status: 'PENDING' as const }
const PAID = {
  ...BASE, id: 'p2', status: 'PAID' as const, amount: 2500, description: 'Train fare',
  paidAt: '2026-10-14T05:00:00.000Z', paymentMode: 'UPI', receiptName: 'bill.pdf',
}
const REJECTED = {
  ...BASE, id: 'p3', status: 'REJECTED' as const, description: 'Snacks',
  rejectionReason: 'Not a company expense',
}

const showing = (rows: unknown[]) =>
  myClaims.mockReturnValue({
    data: {
      data: rows,
      meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 },
      pendingCount: 1,
    },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([PENDING, PAID, REJECTED])
  myTotals.mockReturnValue({
    data: {
      pending: { count: 1, amount: 80 }, approved: { count: 0, amount: 0 },
      paid: { count: 1, amount: 2500 }, rejected: { count: 1, amount: 60 },
      cancelled: { count: 0, amount: 0 },
    },
  })
  categories.mockReturnValue({
    data: [
      { id: 'c1', name: 'Travel', isActive: true, displayOrder: 1 },
      { id: 'c2', name: 'Food', isActive: true, displayOrder: 2 },
    ],
  })
  createClaim.mockReturnValue({ unwrap: async () => PENDING })
  cancelClaim.mockReturnValue({ unwrap: async () => ({ ...PENDING, status: 'CANCELLED' }) })
  uploadFile.mockReturnValue({ unwrap: async () => ({ id: 'file-1' }) })
})

const cardFor = (text: string) =>
  screen.getByText(text).closest('div.rounded-xl') ?? screen.getByText(text).parentElement!

describe('My reimbursement', () => {
  it('lists each claim with where it stands', () => {
    render(<ReimbursementPage />)
    // "Waiting with HR" is also a totals-tile label, so scope to the badges.
    expect(screen.getAllByText('Waiting with HR')).toHaveLength(2)
    expect(screen.getByText('Paid')).toBeInTheDocument()
    expect(screen.getByText('Rejected')).toBeInTheDocument()
  })

  it('shows HR’s reason on a rejected claim', () => {
    render(<ReimbursementPage />)
    expect(screen.getByText('Not a company expense')).toBeInTheDocument()
  })

  it('says when and how a paid one was paid', () => {
    render(<ReimbursementPage />)
    expect(screen.getByText(/Paid 14 Oct 2026 · UPI/)).toBeInTheDocument()
  })

  it('offers withdraw only while a claim is still waiting', () => {
    render(<ReimbursementPage />)
    expect(screen.getAllByRole('button', { name: 'Withdraw' })).toHaveLength(1)
  })

  it('withdraws after asking', async () => {
    const user = userEvent.setup()
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: 'Withdraw' }))

    expect(cancelClaim).not.toHaveBeenCalled()
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Withdraw' }),
    )
    await waitFor(() => expect(cancelClaim).toHaveBeenCalledWith('p1'))
  })

  it('files a claim with the category, what it was spent on, the amount and the date', async () => {
    const user = userEvent.setup()
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: /New claim/ }))

    await user.selectOptions(screen.getByLabelText('Category'), 'c1')
    await user.type(screen.getByLabelText(/What exactly did you spend on/), 'Auto to the client')
    await user.type(screen.getByLabelText('Amount (₹)'), '80')
    await user.clear(screen.getByLabelText('Date spent'))
    await user.type(screen.getByLabelText('Date spent'), '2026-10-10')
    await user.click(screen.getByRole('button', { name: /Submit claim/ }))

    await waitFor(() =>
      expect(createClaim).toHaveBeenCalledWith({
        categoryId: 'c1',
        description: 'Auto to the client',
        amount: 80,
        spentOn: '2026-10-10',
      }),
    )
    // No bill below the threshold, so nothing was uploaded.
    expect(uploadFile).not.toHaveBeenCalled()
  })

  // DENDO's rule: above ₹100 a bill is mandatory. The form says so while the
  // amount is being typed; the server enforces it regardless.
  it('marks the bill required once the amount passes ₹100', async () => {
    const user = userEvent.setup()
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: /New claim/ }))

    expect(screen.getByLabelText(/optional below ₹100/)).toBeInTheDocument()

    await user.type(screen.getByLabelText('Amount (₹)'), '250')
    const field = screen.getByLabelText(/required above ₹100/)
    expect(field).toHaveAttribute('aria-required', 'true')
  })

  it('uploads the bill first, then puts its id on the claim', async () => {
    const user = userEvent.setup()
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: /New claim/ }))

    await user.selectOptions(screen.getByLabelText('Category'), 'c1')
    await user.type(screen.getByLabelText(/What exactly did you spend on/), 'Train to Chennai')
    await user.type(screen.getByLabelText('Amount (₹)'), '850')
    const file = new File(['bill'], 'bill.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText(/required above ₹100/), file)
    await user.click(screen.getByRole('button', { name: /Submit claim/ }))

    await waitFor(() =>
      expect(uploadFile).toHaveBeenCalledWith({ file, purpose: 'REIMBURSEMENT_RECEIPT' }),
    )
    await waitFor(() =>
      expect(createClaim).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 850, receiptFileId: 'file-1' }),
      ),
    )
  })

  it('says a bill is needed rather than submitting without one', async () => {
    const user = userEvent.setup()
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: /New claim/ }))

    await user.selectOptions(screen.getByLabelText('Category'), 'c1')
    await user.type(screen.getByLabelText(/What exactly did you spend on/), 'Train to Chennai')
    await user.type(screen.getByLabelText('Amount (₹)'), '850')
    await user.click(screen.getByRole('button', { name: /Submit claim/ }))

    expect(screen.getByText('A bill is required for a claim above ₹100.')).toBeInTheDocument()
    expect(createClaim).not.toHaveBeenCalled()
    expect(uploadFile).not.toHaveBeenCalled()
  })

  it('cannot offer a date in the future', async () => {
    const user = userEvent.setup()
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: /New claim/ }))

    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    expect(screen.getByLabelText('Date spent')).toHaveAttribute('max', today)
  })

  it('shows the server’s reason when a claim is refused', async () => {
    const user = userEvent.setup()
    createClaim.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 422,
          data: { message: 'A bill is required for a claim above 100.', code: 'RECEIPT_REQUIRED' },
        }
      },
    })
    render(<ReimbursementPage />)
    await user.click(screen.getByRole('button', { name: /New claim/ }))
    await user.selectOptions(screen.getByLabelText('Category'), 'c1')
    await user.type(screen.getByLabelText(/What exactly did you spend on/), 'Something')
    await user.type(screen.getByLabelText('Amount (₹)'), '50')
    await user.click(screen.getByRole('button', { name: /Submit claim/ }))

    await waitFor(() =>
      expect(screen.getByText('A bill is required for a claim above 100.')).toBeInTheDocument(),
    )
  })

  it('says so when there are none yet', () => {
    showing([])
    render(<ReimbursementPage />)
    expect(screen.getByText('No claims yet')).toBeInTheDocument()
    expect(cardFor('No claims yet')).toBeTruthy()
  })

  it('reports a failure to load rather than showing nothing', () => {
    myClaims.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch: vi.fn() })
    render(<ReimbursementPage />)
    expect(screen.getByText('Could not load your claims.')).toBeInTheDocument()
  })
})
