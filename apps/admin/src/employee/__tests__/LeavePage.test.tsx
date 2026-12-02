import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Leave, permission and work from home on the website (2026-10-12).
 *
 * What the forms SEND and when Cancel is offered are the things to pin. A
 * blank "to" date silently sent as empty, or a Cancel button on leave already
 * taken, both look perfectly fine on screen.
 */

const leaves = vi.fn()
const permissions = vi.fn()
const wfh = vi.fn()
const balance = vi.fn()
const account = vi.fn()
const createLeave = vi.fn()
const createPermission = vi.fn()
const createWfh = vi.fn()
const cancelLeave = vi.fn()
const cancelPermission = vi.fn()
const cancelWfh = vi.fn()
const uploadCertificate = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyAccountQuery: () => account(),
  useMyLeavesQuery: () => leaves(),
  useMyLeaveBalanceQuery: () => balance(),
  useMyPermissionsQuery: () => permissions(),
  useMyWfhQuery: () => wfh(),
  useCreateLeaveMutation: () => [createLeave, { isLoading: false }],
  useCreatePermissionMutation: () => [createPermission, { isLoading: false }],
  useCreateWfhMutation: () => [createWfh, { isLoading: false }],
  useCancelLeaveMutation: () => [cancelLeave, { isLoading: false }],
  useCancelPermissionMutation: () => [cancelPermission, { isLoading: false }],
  useCancelWfhMutation: () => [cancelWfh, { isLoading: false }],
  useUploadCertificateMutation: () => [uploadCertificate, { isLoading: false }],
}))

const { LeavePage } = await import('../pages/LeavePage')

const AHEAD = '2099-03-02'
const PAST = '2026-09-10'

const leave = (overrides: Record<string, unknown> = {}) => ({
  id: 'l1', type: 'CASUAL', fromDate: AHEAD, toDate: AHEAD, fromTime: null,
  days: '1', calendarDays: 1, unpaidDays: null, reason: 'Family function',
  status: 'APPROVED', rejectionReason: null, ...overrides,
})
const page = (rows: unknown[]) => ({
  data: { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 } },
  isLoading: false, isError: false, refetch: vi.fn(),
})
const ok = (fn: ReturnType<typeof vi.fn>, value: unknown = {}) =>
  fn.mockReturnValue({ unwrap: async () => value })
const refuses = (fn: ReturnType<typeof vi.fn>, code: string, message: string) =>
  fn.mockReturnValue({
    unwrap: async () => { throw { status: 422, data: { success: false, code, message } } },
  })

beforeEach(() => {
  vi.clearAllMocks()
  account.mockReturnValue({ data: { firstName: 'Asha', type: 'EMPLOYEE' } })
  balance.mockReturnValue({
    data: {
      balance: 4, accruedTotal: 9, consumedTotal: 5, employeeType: 'EMPLOYEE',
      pools: [
        { type: 'CASUAL', label: 'Casual Leave', balance: 4, accruedTotal: 9, consumedTotal: 5 },
        { type: 'SICK', label: 'Sick Leave', balance: 7, accruedTotal: 7, consumedTotal: 0 },
      ],
    },
    isLoading: false,
  })
  leaves.mockReturnValue(page([leave()]))
  permissions.mockReturnValue(page([]))
  wfh.mockReturnValue(page([]))
  for (const fn of [createLeave, createPermission, createWfh, cancelLeave, cancelPermission, cancelWfh]) ok(fn)
  ok(uploadCertificate, { id: 'file-1' })
})

const openForm = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(screen.getByRole('button', { name }))
  return screen.getByRole('dialog')
}

describe('LeavePage — the balance', () => {
  // Two pools since 2026-10-20: casual and sick, each with its own figure.
  it('shows every pool, with what is available and what has been used', () => {
    render(<LeavePage />)
    const casual = screen.getByText('Casual Leave').closest('div')!
    expect(within(casual).getByText('4')).toBeInTheDocument()
    // Out of what, not just how many left — 4 available is 5 of 9 spent.
    expect(within(casual).getByText('5 of 9 earned so far this year used')).toBeInTheDocument()

    const sick = screen.getByText('Sick Leave').closest('div')!
    expect(within(sick).getByText('7')).toBeInTheDocument()
    expect(within(sick).getByText('0 of 7 earned so far this year used')).toBeInTheDocument()
  })

  // The old wording said unused days carry forward, which stopped being true.
  it('says the year resets in April rather than carrying over', () => {
    render(<LeavePage />)
    expect(screen.getByText(/not carried past March/)).toBeInTheDocument()
    expect(screen.queryByText(/carry forward/)).not.toBeInTheDocument()
  })

  it('tells an intern they have one pool for either kind', () => {
    balance.mockReturnValue({
      data: {
        balance: 5, accruedTotal: 5, consumedTotal: 0, employeeType: 'INTERN',
        pools: [{ type: 'CASUAL', label: 'Leave', balance: 5, accruedTotal: 5, consumedTotal: 0 }],
      },
      isLoading: false,
    })
    render(<LeavePage />)
    expect(screen.getByText('days available').previousSibling).toHaveTextContent('5')
    expect(screen.queryByText('Casual Leave')).not.toBeInTheDocument()
    expect(screen.queryByText('Sick Leave')).not.toBeInTheDocument()
    expect(screen.getByText(/to use as casual or sick/)).toBeInTheDocument()
  })
})

describe('LeavePage — applying for leave', () => {
  it('sends the dates and reason, and repeats a single date as the end date', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('Reason'), 'Wedding')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    await waitFor(() => expect(createLeave).toHaveBeenCalledTimes(1))
    expect(createLeave).toHaveBeenCalledWith({
      type: 'CASUAL', fromDate: '2099-03-02', toDate: '2099-03-02', reason: 'Wedding',
    })
  })

  it('shows the server’s reason when the request is refused', async () => {
    refuses(createLeave, 'CL_REQUEST_EXCEEDS_LIMIT', 'Casual Leave requests cannot exceed 7 days.')
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('To'), '2099-03-20')
    await user.type(within(dialog).getByLabelText('Reason'), 'Long trip')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    expect(await screen.findByText('Casual Leave requests cannot exceed 7 days.')).toBeInTheDocument()
  })

  // PRD §57: beyond one day it is refused without one, so the attachment
  // belongs on the form rather than being discovered through a rejection.
  it('uploads a certificate for sick leave and sends its id', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)

    await user.selectOptions(within(dialog).getByLabelText('Type'), 'SICK')
    await user.upload(
      within(dialog).getByLabelText('Medical certificate'),
      new File(['x'], 'certificate.pdf', { type: 'application/pdf' }),
    )
    await waitFor(() => expect(uploadCertificate).toHaveBeenCalledTimes(1))

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('To'), '2099-03-04')
    await user.type(within(dialog).getByLabelText('Reason'), 'Fever')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    await waitFor(() => expect(createLeave).toHaveBeenCalledTimes(1))
    expect(createLeave).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SICK', medicalCertificateFileId: 'file-1',
    }))
  })

  it('asks for no certificate on casual leave', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)
    expect(within(dialog).queryByLabelText('Medical certificate')).toBeNull()
  })
})

/**
 * An intern chooses a reason, not a leave type, so there is no Loss of Pay
 * option for them to pick. Refusing would leave them unable to request
 * unavoidable time off (D57).
 */
describe('LeavePage — an intern whose balance runs out', () => {
  beforeEach(() => account.mockReturnValue({ data: { firstName: 'Priya', type: 'INTERN' } }))

  it('asks about a reason rather than a leave type', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)

    expect(within(dialog).getByLabelText('Reason', { selector: 'select' })).toBeInTheDocument()
    expect(within(dialog).getByRole('option', { name: 'Personal reason' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('option', { name: 'Loss of pay' })).toBeNull()
  })

  it('offers unpaid leave instead, and resubmits the same dates when accepted', async () => {
    refuses(createLeave, 'CL_INSUFFICIENT_BALANCE', 'Your Casual Leave balance does not cover this.')
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('To'), '2099-03-06')
    await user.type(within(dialog).getByLabelText('Reason', { selector: 'input' }), 'Family')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    expect(await screen.findByText(/Submit this as unpaid leave instead\?/)).toBeInTheDocument()
    ok(createLeave)
    await user.click(screen.getByRole('button', { name: 'Submit as unpaid' }))

    await waitFor(() => expect(createLeave).toHaveBeenCalledTimes(2))
    expect(createLeave).toHaveBeenLastCalledWith({
      type: 'LOSS_OF_PAY', fromDate: '2099-03-02', toDate: '2099-03-06', reason: 'Family',
    })
  })

  it('sends nothing more if they go back instead', async () => {
    refuses(createLeave, 'CL_INSUFFICIENT_BALANCE', 'Your Casual Leave balance does not cover this.')
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Apply for leave/)

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('Reason', { selector: 'input' }), 'Family')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))
    await user.click(await screen.findByRole('button', { name: 'Go back' }))

    expect(createLeave).toHaveBeenCalledTimes(1)
  })
})

describe('LeavePage — cancelling', () => {
  // D70: the server refuses from the first day on, so a button there could
  // only ever fail.
  it.each([
    ['PENDING', PAST, true],
    ['PENDING', AHEAD, true],
    ['APPROVED', AHEAD, true],
    ['APPROVED', PAST, false],
    ['REJECTED', AHEAD, false],
    ['CANCELLED', AHEAD, false],
  ])('a %s leave starting %s offers cancel: %s', (status, fromDate, expected) => {
    leaves.mockReturnValue(page([leave({ status, fromDate, toDate: fromDate })]))
    render(<LeavePage />)
    expect(screen.queryByRole('button', { name: 'Cancel request' }) !== null).toBe(expected)
  })

  it('cancels the whole request', async () => {
    leaves.mockReturnValue(page([leave({ status: 'PENDING' })]))
    const user = userEvent.setup()
    render(<LeavePage />)

    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(cancelLeave).toHaveBeenCalledWith('l1'))
  })

  // A tab left open past midnight: the page offered it, the server refuses.
  it('shows the server’s reason if cancelling is refused', async () => {
    leaves.mockReturnValue(page([leave({ status: 'PENDING' })]))
    refuses(cancelLeave, 'REQUEST_ALREADY_STARTED', 'This request has already started, so it can no longer be cancelled.')
    const user = userEvent.setup()
    render(<LeavePage />)

    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(await screen.findByText(/already started/)).toBeInTheDocument()
  })
})

describe('LeavePage — what a leave says', () => {
  it('names the non-working days excluded rather than leaving the count to look wrong', () => {
    leaves.mockReturnValue(page([leave({ fromDate: AHEAD, toDate: '2099-03-05', days: '2', calendarDays: 4 })]))
    render(<LeavePage />)
    expect(screen.getByText('2 working days of 4 calendar days')).toBeInTheDocument()
  })

  it('says which days are unpaid when the balance did not cover them', () => {
    leaves.mockReturnValue(page([leave({ days: '5', calendarDays: 5, unpaidDays: '2' })]))
    render(<LeavePage />)
    expect(screen.getByText(/2 day\(s\) of this are unpaid/)).toBeInTheDocument()
  })

  it('shows an admin’s rejection reason', () => {
    leaves.mockReturnValue(page([leave({ status: 'REJECTED', rejectionReason: '3 days is not available due to business needs.' })]))
    render(<LeavePage />)
    expect(screen.getByText(/business needs/)).toBeInTheDocument()
  })
})

describe('LeavePage — permission', () => {
  it('sends the date, times and reason', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Request permission/)

    await user.type(within(dialog).getByLabelText('Date'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('From'), '09:00')
    await user.type(within(dialog).getByLabelText('To'), '11:30')
    await user.type(within(dialog).getByLabelText('Reason'), 'Bank')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    await waitFor(() => expect(createPermission).toHaveBeenCalledTimes(1))
    expect(createPermission).toHaveBeenCalledWith({
      date: '2099-03-02', startTime: '09:00', endTime: '11:30', reason: 'Bank',
    })
  })

  it('shows the hours as a clock time and a duration, not as 1970', () => {
    permissions.mockReturnValue(page([{
      id: 'p1', date: AHEAD, startTime: '1970-01-01T09:00:00.000Z', endTime: '1970-01-01T11:30:00.000Z',
      durationMinutes: 150, reason: 'Bank', status: 'APPROVED', rejectionReason: null,
    }]))
    render(<LeavePage />)
    expect(screen.getByText('9:00 am – 11:30 am · 2h 30m')).toBeInTheDocument()
  })
})

describe('LeavePage — work from home', () => {
  it('sends the dates, and leaves out an empty reason rather than sending a blank', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Request work from home/)

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    await waitFor(() => expect(createWfh).toHaveBeenCalledTimes(1))
    expect(createWfh).toHaveBeenCalledWith({ fromDate: '2099-03-02', toDate: '2099-03-02' })
  })

  it('sends a reason when one is given', async () => {
    const user = userEvent.setup()
    render(<LeavePage />)
    const dialog = await openForm(user, /Request work from home/)

    await user.type(within(dialog).getByLabelText('From'), '2099-03-02')
    await user.type(within(dialog).getByLabelText('To'), '2099-03-03')
    await user.type(within(dialog).getByLabelText('Reason'), 'Plumber')
    await user.click(within(dialog).getByRole('button', { name: 'Submit request' }))

    await waitFor(() => expect(createWfh).toHaveBeenCalledWith({
      fromDate: '2099-03-02', toDate: '2099-03-03', reason: 'Plumber',
    }))
  })

  it('cancels an approved request that has not started', async () => {
    wfh.mockReturnValue(page([{
      id: 'w1', fromDate: AHEAD, toDate: AHEAD, reason: null, status: 'APPROVED', rejectionReason: null,
    }]))
    const user = userEvent.setup()
    render(<LeavePage />)

    // Scoped to the section: the default leave is cancellable too, and
    // clicking the wrong one would pass while cancelling the wrong request.
    const section = screen.getByRole('region', { name: 'Work from home' })
    await user.click(within(section).getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(cancelWfh).toHaveBeenCalledWith('w1'))
    expect(cancelLeave).not.toHaveBeenCalled()
  })
})
