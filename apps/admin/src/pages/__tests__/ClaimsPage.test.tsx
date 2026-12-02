import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const claims = vi.fn()
const claim = vi.fn()
const totals = vi.fn()
const decide = vi.fn()
const pay = vi.fn()
const fetchUrl = vi.fn()

vi.mock('@/features/reimbursement/reimbursementApi', async () => ({
  ...(await vi.importActual<object>('@/features/reimbursement/reimbursementApi')),
  useClaimsQuery: (params: unknown) => claims(params),
  useClaimQuery: (id: string) => claim(id),
  useClaimTotalsQuery: () => totals(),
  useDecideClaimMutation: () => [decide, { isLoading: false }],
  usePayClaimMutation: () => [pay, { isLoading: false }],
}))

vi.mock('@/features/files/filesApi', async () => ({
  ...(await vi.importActual<object>('@/features/files/filesApi')),
  useLazyDownloadUrlQuery: () => [fetchUrl, { isLoading: false }],
}))

vi.mock('@/features/employees/employeesApi', async () => ({
  ...(await vi.importActual<object>('@/features/employees/employeesApi')),
  useEmployeesQuery: () => ({
    data: {
      data: [{ id: 'e1', employeeCode: 'DEN0007', firstName: 'Ragavi', lastName: 'Ravikumar' }],
      meta: { page: 1, pageSize: 200, total: 1, totalPages: 1 },
    },
  }),
}))

const { ClaimsPage } = await import('../ClaimsPage')

const BASE = {
  employeeId: 'e1', employeeCode: 'DEN0007', employeeName: 'Ragavi Ravikumar',
  categoryId: 'c1', category: 'Travel', description: 'Auto to the client office',
  amount: 80, spentOn: '2026-10-10', receiptFileId: null, receiptName: null,
  receiptPurged: false, rejectionReason: null, decisionAt: null, cancelledAt: null,
  paidAt: null, paymentMode: null, paymentNote: null, createdAt: '2026-10-10T05:00:00.000Z',
}
const PENDING = { ...BASE, id: 'p1', status: 'PENDING' as const }
const APPROVED = { ...BASE, id: 'p2', status: 'APPROVED' as const, amount: 2500, description: 'Train fare', receiptFileId: 'f1', receiptName: 'bill.pdf' }
const PAID = { ...BASE, id: 'p3', status: 'PAID' as const, amount: 500, description: 'Taxi', paidAt: '2026-10-14T05:00:00.000Z', paymentMode: 'UPI' }

const showing = (rows: unknown[]) =>
  claims.mockReturnValue({
    data: {
      data: rows,
      meta: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 },
      pendingCount: 1,
    },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([PENDING, APPROVED, PAID])
  totals.mockReturnValue({
    data: {
      pending: { count: 1, amount: 80 },
      approved: { count: 1, amount: 2500 },
      paid: { count: 1, amount: 500 },
      rejected: { count: 0, amount: 0 },
      cancelled: { count: 0, amount: 0 },
    },
  })
  claim.mockReturnValue({ data: PAID, isLoading: false, isError: false, refetch: vi.fn() })
  decide.mockReturnValue({ unwrap: async () => APPROVED })
  pay.mockReturnValue({ unwrap: async () => PAID })
  fetchUrl.mockReturnValue({ unwrap: async () => ({ url: 'https://example.test/bill.pdf' }) })
})

const rowFor = (text: string) =>
  screen.getAllByRole('row').find((row) => row.textContent?.includes(text))!

describe('ClaimsPage', () => {
  it('leads with what is waiting, what is owed and what has gone out', () => {
    render(<ClaimsPage />)
    expect(screen.getByText('Waiting on you')).toBeInTheDocument()
    // The figure with no other home: approved but not yet paid.
    // Scoped to the tile: the same figure also appears on the claim's row.
    const tile = screen.getByText('Approved, not yet paid').closest('div')!.parentElement!
    expect(within(tile).getByText('₹2,500.00')).toBeInTheDocument()
  })

  it('opens on what is waiting rather than everything', () => {
    render(<ClaimsPage />)
    expect(screen.getByLabelText('Status')).toHaveValue('PENDING')
    expect(claims).toHaveBeenCalledWith(expect.objectContaining({ status: 'PENDING' }))
  })

  it('offers approve and reject only on a waiting claim', () => {
    render(<ClaimsPage />)
    const waiting = rowFor('Auto to the client office')
    expect(within(waiting).getByRole('button', { name: /Approve/ })).toBeInTheDocument()
    expect(within(waiting).getByRole('button', { name: /Reject/ })).toBeInTheDocument()
    expect(within(waiting).queryByRole('button', { name: /Mark paid/ })).not.toBeInTheDocument()
  })

  // Approving says DENDO owes it; paying is the separate step.
  it('offers mark-paid only on an approved claim', () => {
    render(<ClaimsPage />)
    const approved = rowFor('Train fare')
    expect(within(approved).getByRole('button', { name: /Mark paid/ })).toBeInTheDocument()
    expect(within(approved).queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument()
  })

  it('offers nothing but a look on a paid claim', () => {
    render(<ClaimsPage />)
    const paid = rowFor('Taxi')
    expect(within(paid).getByText('Settled')).toBeInTheDocument()
    // Only the open-it button: nothing left to decide or pay.
    expect(within(paid).getAllByRole('button')).toHaveLength(1)
    expect(within(paid).getByRole('button', { name: /^Open the claim/ })).toBeInTheDocument()
  })

  it('approves in one click', async () => {
    const user = userEvent.setup()
    render(<ClaimsPage />)
    await user.click(within(rowFor('Auto to the client office')).getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(decide).toHaveBeenCalledWith({ id: 'p1', decision: 'APPROVE' }))
  })

  // The reason reaches the employee, so it cannot be skipped.
  it('will not reject without a reason', async () => {
    const user = userEvent.setup()
    render(<ClaimsPage />)
    await user.click(within(rowFor('Auto to the client office')).getByRole('button', { name: /Reject/ }))

    expect(screen.getByRole('button', { name: 'Reject claim' })).toBeDisabled()
    await user.type(screen.getByLabelText('Reason'), 'No bill attached')
    expect(screen.getByRole('button', { name: 'Reject claim' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Reject claim' }))
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith({
        id: 'p1', decision: 'REJECT', rejectionReason: 'No bill attached',
      }),
    )
  })

  it('records how the money went out when marking paid', async () => {
    const user = userEvent.setup()
    render(<ClaimsPage />)
    await user.click(within(rowFor('Train fare')).getByRole('button', { name: /Mark paid/ }))

    await user.clear(screen.getByLabelText('Paid by'))
    await user.type(screen.getByLabelText('Paid by'), 'UPI')
    await user.type(screen.getByLabelText('Note (optional)'), 'October batch')
    // The dialog's button, not the row's behind it.
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark paid' }),
    )

    await waitFor(() =>
      expect(pay).toHaveBeenCalledWith({
        id: 'p2', paymentMode: 'UPI', paymentNote: 'October batch',
      }),
    )
  })

  it('opens the bill through a signed link, never a stored URL', async () => {
    const user = userEvent.setup()
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<ClaimsPage />)

    await user.click(within(rowFor('Train fare')).getByRole('button', { name: /Bill/ }))
    await waitFor(() => expect(fetchUrl).toHaveBeenCalledWith('f1'))
    expect(openSpy).toHaveBeenCalledWith('https://example.test/bill.pdf', '_blank', 'noopener')
    openSpy.mockRestore()
  })

  it('says when a claim has no bill, and when the bill has expired', () => {
    showing([PENDING, { ...APPROVED, receiptPurged: true }])
    render(<ClaimsPage />)
    expect(screen.getByText('No bill')).toBeInTheDocument()
    expect(screen.getByText('Bill expired')).toBeInTheDocument()
  })

  it('narrows by person and by the dates spent', async () => {
    const user = userEvent.setup()
    render(<ClaimsPage />)

    await user.selectOptions(screen.getByLabelText('Person'), 'e1')
    await user.type(screen.getByLabelText('Spent from'), '2026-10-01')

    await waitFor(() =>
      expect(claims).toHaveBeenLastCalledWith(
        expect.objectContaining({ employeeId: 'e1', from: '2026-10-01', page: 1 }),
      ),
    )
  })

  it('shows the server’s reason when a decision is refused', async () => {
    const user = userEvent.setup()
    decide.mockReturnValue({
      unwrap: async () => {
        throw { status: 409, data: { message: 'This claim has already been decided.', code: 'CLAIM_ALREADY_DECIDED' } }
      },
    })
    render(<ClaimsPage />)

    await user.click(within(rowFor('Auto to the client office')).getByRole('button', { name: /Approve/ }))
    await waitFor(() =>
      expect(screen.getByText('This claim has already been decided.')).toBeInTheDocument(),
    )
  })

  // The row truncates the description and carries no payment note, so the
  // detail view fetches the claim rather than reusing the row.
  it('opens one claim in full, fetched by its id', async () => {
    const user = userEvent.setup()
    render(<ClaimsPage />)

    await user.click(
      screen.getByRole('button', { name: 'Open the claim for Auto to the client office' }),
    )
    await waitFor(() => expect(claim).toHaveBeenCalledWith('p1'))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('What it was for')).toBeInTheDocument()
    expect(within(dialog).getByText('Paid by')).toBeInTheDocument()
  })

  it('says so rather than showing an empty table', () => {
    showing([])
    render(<ClaimsPage />)
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })
})
