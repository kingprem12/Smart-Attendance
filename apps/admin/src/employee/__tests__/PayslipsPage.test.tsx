import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const payslips = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyPayslipsQuery: (params: unknown) => payslips(params),
}))


const { PayslipsPage } = await import('../pages/PayslipsPage')

const JULY = {
  id: 'p1', month: '2026-07', status: 'PUBLISHED' as const, payDate: '2026-08-05',
  paymentMode: 'Bank Transfer', monthlyGross: 13000,
  employeeCode: 'DEN0007', employeeName: 'Ragavi Ravikumar', department: 'Development',
  designation: 'Technical Intern', bankAccount: '289810100004207', bankName: 'Union Bank',
  totalEarnings: 13000, totalDeductions: 1000, netPay: 12000,
  publishedAt: '2026-08-01T05:00:00.000Z',
  companyName: 'DENDO', companyAddress: null, companySecondAddress: null,
  companyPan: null, companyGstin: null, footerNote: null,
  attendance: null, leaveLines: [], grossYearToDate: null,
  lines: [
    { id: 'l1', name: 'Basic Stipend', type: 'EARNING' as const, amount: 13000, yearToDate: null },
    { id: 'l2', name: 'TDS', type: 'DEDUCTION' as const, amount: 1000, yearToDate: null },
  ],
}

const showing = (rows: unknown[]) =>
  payslips.mockReturnValue({
    data: { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([JULY])
})

describe('My payslips', () => {
  it('lists each month with the net pay and when it was paid', () => {
    render(<PayslipsPage />)
    expect(screen.getByText('July 2026')).toBeInTheDocument()
    expect(screen.getByText('₹12,000.00')).toBeInTheDocument()
    expect(screen.getByText(/Paid on 05 Aug 2026 · Bank Transfer/)).toBeInTheDocument()
  })

  it('opens the whole breakdown, with the net stated in words', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /View payslip/ }))

    expect(screen.getByText('Basic Stipend')).toBeInTheDocument()
    expect(screen.getByText('TDS')).toBeInTheDocument()
    expect(screen.getByText('Twelve thousand rupees only')).toBeInTheDocument()
  })

  // Masked to the last four until 2026-10-23; DENDO decided the employee
  // should see the whole number, which is what a bank statement is checked
  // against (D124).
  it('shows the bank account in full, as the server sent it', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /View payslip/ }))

    expect(screen.getByText('289810100004207')).toBeInTheDocument()
    expect(screen.queryByText(/•/)).not.toBeInTheDocument()
  })

  it('offers the download, which is the browser saving the same page', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /View payslip/ }))

    expect(screen.getByRole('button', { name: /Download or print/ })).toBeInTheDocument()
  })

  // Only issued payslips ever reach here — the server decides that. An empty
  // list is the normal state before HR has issued the first one.
  it('says so when there are none yet', () => {
    showing([])
    render(<PayslipsPage />)
    expect(screen.getByText('No payslips yet')).toBeInTheDocument()
  })

  it('reports a failure to load rather than showing nothing', () => {
    payslips.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch: vi.fn() })
    render(<PayslipsPage />)
    expect(screen.getByText('Could not load your payslips.')).toBeInTheDocument()
  })
})
