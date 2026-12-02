import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const run = vi.fn()
const journal = vi.fn()
const review = vi.fn()
const approve = vi.fn()
const markPaid = vi.fn()
const recalculate = vi.fn()
const createEntry = vi.fn()
const generatePayslips = vi.fn()
const cancelRun = vi.fn()
const setWorkingDays = vi.fn()
const updateLine = vi.fn()
const linePayslip = vi.fn()
const issuePayslips = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  usePayrollRunQuery: () => run(),
  useJournalEntryQuery: () => journal(),
  useReviewPayrollRunMutation: () => [review, { isLoading: false }],
  useApprovePayrollRunMutation: () => [approve, { isLoading: false }],
  useMarkPayrollRunPaidMutation: () => [markPaid, { isLoading: false }],
  useRecalculatePayrollRunMutation: () => [recalculate, { isLoading: false }],
  useCreateJournalEntryMutation: () => [createEntry, { isLoading: false }],
  useGenerateRunPayslipsMutation: () => [generatePayslips, { isLoading: false }],
  useCancelPayrollRunMutation: () => [cancelRun, { isLoading: false }],
  useSetRunWorkingDaysMutation: () => [setWorkingDays, { isLoading: false }],
  useUpdateRunLineMutation: () => [updateLine, { isLoading: false }],
  useRunLinePayslipQuery: (lineId: string) => linePayslip(lineId),
  useIssueRunPayslipsMutation: () => [issuePayslips, { isLoading: false }],
}))

vi.mock('@/components/BrandLogo', async () => ({
  ...(await vi.importActual<object>('@/components/BrandLogo')),
  useBrandLogo: () => null,
}))

/** What the preview endpoint hands back for a line with no payslip yet. */
const PREVIEW_PAYSLIP = {
  id: 'preview-line1', employeeId: 'e1', month: '2026-09', status: 'DRAFT' as const,
  payDate: '2026-09-30', paymentMode: 'Bank Transfer', monthlyGross: 26000,
  employeeCode: 'DEN001', employeeName: 'Asha Kumar', department: 'Development',
  designation: 'Engineer', bankAccount: null, bankName: null,
  companyName: 'DENDO', companyAddress: null, companySecondAddress: null,
  companyPan: null, companyGstin: null, footerNote: null,
  payrollRunReference: 'PR-2026-09-001', journalEntryReference: null,
  totalEarnings: 26000, totalDeductions: 3000, netPay: 23000,
  attendance: {
    workingDays: 26, absentDays: 0, paymentDays: 24, unmarkedDays: 0, lossOfPayDays: 2,
  },
  grossYearToDate: null, leaveLines: [],
  lines: [
    { id: 'pl1', name: 'Basic Salary', type: 'EARNING' as const, amount: 26000, yearToDate: null },
    { id: 'pl2', name: 'Loss of Pay', type: 'DEDUCTION' as const, amount: 2000, yearToDate: null },
  ],
  publishedAt: null,
}

const { PayrollRunDetailPage } = await import('../PayrollRunDetailPage')

const LINE = {
  id: 'line1', employeeId: 'e1', employeeCode: 'DEN001', employeeName: 'Asha Kumar',
  employeeType: 'EMPLOYEE' as const, department: 'Development', designation: 'Engineer',
  workingDays: 26, workedDays: 24, paidLeaveDays: 0, lopDays: 2, absentDays: 0,
  unmarkedDays: 0, payableDays: 24, overriddenFields: ['lopDays'],
  monthlyGross: 26000, grossEarnings: 26000, lopAmount: 2000, otherDeductions: 1000,
  totalDeductions: 3000, netPay: 23000, validationCodes: [], isExcluded: false,
  excludeReason: null, payslipId: null,
  components: [
    {
      id: 'rc1', componentId: 'c1', name: 'Basic Salary', type: 'EARNING' as const,
      calculation: 'PERCENT_OF_GROSS' as const, value: 100, amount: 26000,
      isOverridden: false, displayOrder: 0,
    },
    {
      id: 'rc2', componentId: 'c2', name: 'TDS', type: 'DEDUCTION' as const,
      calculation: 'FIXED' as const, value: 1000, amount: 1000,
      isOverridden: false, displayOrder: 1,
    },
  ],
  overrides: [
    {
      id: 'o1', field: 'lopDays', previousValue: '0', newValue: '2',
      reason: 'Two unapproved days', changedByAdminId: 'a1', at: '2026-10-22T00:00:00.000Z',
    },
  ],
}

const RUN = {
  id: 'r1', reference: 'PR-2026-09-001', month: '2026-09', frequency: 'MONTHLY' as const,
  status: 'DRAFT' as const, workingDays: 26, payDate: '2026-09-30', note: null,
  totalGross: 26000, totalLop: 2000, totalDeductions: 3000, totalNet: 23000,
  needsReapproval: false, reviewedAt: null, reviewedByAdminId: null,
  approvedAt: null, approvedByAdminId: null, paidAt: null, paidByAdminId: null,
  cancelledAt: null, cancelReason: null, journalEntry: null, blockingCount: 0,
  lines: [LINE],
}

const show = () =>
  render(
    <MemoryRouter initialEntries={['/payroll/runs/r1']}>
      <Routes>
        <Route path="/payroll/runs/:runId" element={<PayrollRunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  run.mockReturnValue({ data: RUN, isLoading: false, isError: false, refetch: vi.fn() })
  journal.mockReturnValue({ data: undefined })
  for (const fn of [review, approve, markPaid, recalculate, createEntry, cancelRun, setWorkingDays, updateLine]) {
    fn.mockReturnValue({ unwrap: async () => RUN })
  }
  generatePayslips.mockReturnValue({
    unwrap: async () => ({ runId: 'r1', created: 1, payslipIds: ['p1'], skipped: [] }),
  })
  issuePayslips.mockReturnValue({
    unwrap: async () => ({ runId: 'r1', issued: 2, alreadyIssued: 0, names: ['Asha Kumar'] }),
  })
  linePayslip.mockReturnValue({
    data: { isPreview: true, payslip: PREVIEW_PAYSLIP },
    isFetching: false, isError: false, refetch: vi.fn(),
  })
})

describe('PayrollRunDetailPage', () => {
  it('names the run, its month and its working days', () => {
    show()
    expect(screen.getByText('PR-2026-09-001')).toBeInTheDocument()
    expect(screen.getByText('September 2026')).toBeInTheDocument()
    expect(screen.getByText(/26 working days/)).toBeInTheDocument()
  })

  it('shows the run’s four totals', () => {
    show()
    for (const label of ['Gross earnings', 'Loss of pay', 'Total deductions', 'Net payable']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    // Scoped to the card: with one person in the run, the net total and that
    // person's net are the same figure, and an unscoped query matches both.
    const card = screen.getByText('Net payable').parentElement!
    expect(within(card).getByText('₹23,000.00')).toBeInTheDocument()
  })

  // A figure from the records and one HR typed are not the same thing, and the
  // page must not let them look the same.
  it('MARKS A FIGURE HR TYPED AS EDITED, AND LEAVES THE OTHERS UNMARKED', () => {
    show()
    const row = screen.getAllByRole('row').find((r) => r.textContent?.includes('Asha Kumar'))!
    // lopDays is overridden; workingDays is not.
    expect(within(row).getAllByText('edited')).toHaveLength(1)
  })

  it('breaks the deduction down so the loss of pay is visible', () => {
    show()
    expect(screen.getByText(/incl\. ₹2,000\.00 LOP/)).toBeInTheDocument()
  })

  it('offers review while it is a draft, and not approval', () => {
    show()
    expect(screen.getByRole('button', { name: 'Mark reviewed' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
  })

  it('offers approval once reviewed, and says it is a Super Admin’s', () => {
    run.mockReturnValue({
      data: { ...RUN, status: 'REVIEWED' }, isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByRole('button', { name: /Approve \(Super Admin\)/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument()
  })

  it('says a reviewed run was changed afterwards', () => {
    run.mockReturnValue({
      data: { ...RUN, needsReapproval: true }, isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByText('Changed after it was reviewed')).toBeInTheDocument()
  })

  // Approving is a decision about money; it is not a payment, and the page
  // says so rather than letting somebody assume it.
  it('ONCE APPROVED, SAYS NOTHING MAY CHANGE AND THAT NOBODY HAS BEEN PAID', () => {
    run.mockReturnValue({
      data: { ...RUN, status: 'APPROVED' }, isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByText(/no figure here can change/)).toBeInTheDocument()
    expect(screen.getByText(/Approving did not pay anybody/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mark paid/ })).not.toBeInTheDocument()
  })

  it('locks the per-person edit once approved', () => {
    run.mockReturnValue({
      data: { ...RUN, status: 'APPROVED' }, isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByRole('button', { name: 'Edit Asha Kumar' })).toBeDisabled()
  })

  // No "Make the journal entry" button any more: the entry is made with the
  // run and rebuilt as it changes (Raj, 2026-10-26), so there is nothing left
  // to press and payslips can be generated as soon as the run is approved.
  it('OFFERS PAYSLIPS STRAIGHT AWAY ONCE APPROVED, WITH NO ENTRY TO MAKE', async () => {
    run.mockReturnValue({
      data: { ...RUN, status: 'APPROVED', journalEntry: { id: 'j1', reference: 'JE-2026-09-001' } },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    journal.mockReturnValue({
      data: {
        id: 'j1', reference: 'JE-2026-09-001', runId: 'r1', entryDate: '2026-09-30',
        narration: null, totalDebit: 26000, totalCredit: 26000, isBalanced: true,
        lines: [
          {
            id: 'jl1', accountName: 'Salaries & Wages', accountCode: '5001',
            debit: 26000, credit: 0, description: null, displayOrder: 0,
          },
        ],
      },
    })
    show()
    expect(screen.queryByRole('button', { name: /Make the journal entry/ }))
      .not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate payslips' })).toBeInTheDocument()
    expect(screen.getByText('Salaries & Wages')).toBeInTheDocument()
    expect(screen.getByText('Balanced')).toBeInTheDocument()
  })

  it('offers Mark paid only when every payslip exists', () => {
    run.mockReturnValue({
      data: {
        ...RUN, status: 'APPROVED',
        journalEntry: { id: 'j1', reference: 'JE-2026-09-001' },
        lines: [{ ...LINE, payslipId: 'p1' }],
      },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    journal.mockReturnValue({ data: undefined })
    show()
    expect(screen.getByRole('button', { name: /Mark paid \(Super Admin\)/ })).toBeInTheDocument()
  })

  it('names what stops a line being paid, in words HR can act on', () => {
    run.mockReturnValue({
      data: {
        ...RUN, blockingCount: 1,
        lines: [{ ...LINE, validationCodes: ['NO_SALARY', 'NO_BREAKDOWN'] }],
      },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    expect(screen.getByText('No monthly figure on record')).toBeInTheDocument()
    expect(screen.getByText('No salary structure assigned')).toBeInTheDocument()
  })

  // The server refuses a change with no reason; the form must not let HR get
  // that far and lose what they typed.
  it('REQUIRES A REASON ON THE CORRECTION FORM', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Edit Asha Kumar' }))
    expect(within(screen.getByRole('dialog')).getByLabelText(/Why \(required\)/))
      .toBeRequired()
  })

  it('sends only the figures that changed, with the reason', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Edit Asha Kumar' }))

    const dialog = screen.getByRole('dialog')
    const lop = within(dialog).getByLabelText(/Loss of pay/)
    await user.clear(lop)
    await user.type(lop, '3')
    await user.type(within(dialog).getByLabelText(/Why \(required\)/), 'Three unpaid days')
    await user.click(within(dialog).getByRole('button', { name: 'Save the correction' }))

    await waitFor(() =>
      expect(updateLine).toHaveBeenCalledWith({
        lineId: 'line1',
        body: { reason: 'Three unpaid days', lopDays: 3 },
      }),
    )
  })

  it('sends a component amount as this month’s figure only', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Edit Asha Kumar' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/this month only/)).toBeInTheDocument()
    const tds = within(dialog).getByLabelText('Amount for TDS')
    await user.clear(tds)
    await user.type(tds, '1500')
    await user.type(within(dialog).getByLabelText(/Why \(required\)/), 'Revised TDS')
    await user.click(within(dialog).getByRole('button', { name: 'Save the correction' }))

    await waitFor(() =>
      expect(updateLine).toHaveBeenCalledWith({
        lineId: 'line1',
        body: { reason: 'Revised TDS', components: [{ name: 'TDS', amount: 1500 }] },
      }),
    )
  })

  it('shows the changes already made, with the reasons given', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Edit Asha Kumar' }))
    expect(screen.getByText(/Two unapproved days/)).toBeInTheDocument()
  })

  /**
   * Seeing the payslip from the run (Raj, 2026-10-22).
   *
   * Asked for in both states: once generated this is the document, and before
   * that a preview, so a month can be checked before anything is issued.
   */
  describe('the payslip for a person', () => {
    it('OFFERS A PREVIEW BEFORE ANYTHING IS GENERATED', async () => {
      const user = userEvent.setup()
      show()
      await user.click(screen.getByRole('button', { name: 'Preview the payslip for Asha Kumar' }))

      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText(/Preview — not issued/)).toBeInTheDocument()
      // The document itself, not a summary of it.
      expect(within(dialog).getByText('Basic Salary')).toBeInTheDocument()
      expect(within(dialog).getByText('Loss of Pay')).toBeInTheDocument()
    })

    it('says it is a preview rather than letting it look issued', async () => {
      const user = userEvent.setup()
      show()
      await user.click(screen.getByRole('button', { name: /Preview the payslip/ }))
      expect(screen.getByText(/Nothing has been generated or issued yet/)).toBeInTheDocument()
    })

    it('opens the real payslip once it has been generated', async () => {
      const user = userEvent.setup()
      run.mockReturnValue({
        data: { ...RUN, status: 'APPROVED', lines: [{ ...LINE, payslipId: 'p1' }] },
        isLoading: false, isError: false, refetch: vi.fn(),
      })
      linePayslip.mockReturnValue({
        data: {
          isPreview: false,
          payslip: { ...PREVIEW_PAYSLIP, id: 'p1', journalEntryReference: 'JE-2026-09-001' },
        },
        isFetching: false, isError: false, refetch: vi.fn(),
      })
      show()

      await user.click(screen.getByRole('button', { name: 'View the payslip for Asha Kumar' }))
      const dialog = screen.getByRole('dialog')
      expect(within(dialog).queryByText(/Preview — not issued/)).not.toBeInTheDocument()
      expect(within(dialog).getByText(/as it was generated/)).toBeInTheDocument()
    })

    it('fetches it only when asked, not with the run', () => {
      show()
      expect(linePayslip).not.toHaveBeenCalled()
    })

    it('surfaces a failure to load rather than showing an empty sheet', async () => {
      const user = userEvent.setup()
      linePayslip.mockReturnValue({
        data: undefined, isFetching: false, isError: true, refetch: vi.fn(),
      })
      show()
      await user.click(screen.getByRole('button', { name: /Preview the payslip/ }))
      expect(screen.getByText('That payslip could not be loaded.')).toBeInTheDocument()
    })
  })

  /**
   * Issuing everybody at once (Raj, 2026-10-23).
   *
   * One act rather than one per person, but still deliberate: this is the
   * point at which employees can read their pay, and it cannot be undone.
   */
  describe('issuing every payslip', () => {
    const approvedWithPayslips = {
      ...RUN,
      status: 'APPROVED' as const,
      journalEntry: { id: 'j1', reference: 'JE-2026-09-001' },
      lines: [{ ...LINE, payslipId: 'p1' }],
    }

    it('is not offered while the run is a draft', () => {
      show()
      expect(screen.queryByRole('button', { name: /Issue all payslips/ })).not.toBeInTheDocument()
    })

    it('is not offered before any payslip has been generated', () => {
      run.mockReturnValue({
        data: { ...RUN, status: 'APPROVED' }, isLoading: false, isError: false, refetch: vi.fn(),
      })
      show()
      expect(screen.queryByRole('button', { name: /Issue all payslips/ })).not.toBeInTheDocument()
    })

    it('CONFIRMS FIRST, NAMING HOW MANY PEOPLE WILL SEE THEIR PAY', async () => {
      const user = userEvent.setup()
      run.mockReturnValue({
        data: approvedWithPayslips, isLoading: false, isError: false, refetch: vi.fn(),
      })
      show()

      await user.click(screen.getByRole('button', { name: /Issue all payslips/ }))
      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText(/Issue 1 payslip\?/)).toBeInTheDocument()
      expect(within(dialog).getByText(/cannot be edited or withdrawn/)).toBeInTheDocument()
      // Nothing happens on opening the confirmation.
      expect(issuePayslips).not.toHaveBeenCalled()
    })

    it('issues them on confirming, and says what happened', async () => {
      const user = userEvent.setup()
      run.mockReturnValue({
        data: approvedWithPayslips, isLoading: false, isError: false, refetch: vi.fn(),
      })
      show()

      await user.click(screen.getByRole('button', { name: /Issue all payslips/ }))
      await user.click(screen.getByRole('button', { name: 'Issue them' }))

      await waitFor(() => expect(issuePayslips).toHaveBeenCalledWith('r1'))
      await waitFor(() =>
        expect(screen.getByText(/2 payslip\(s\) issued/)).toBeInTheDocument(),
      )
    })

    it('says so plainly when they were all out already', async () => {
      const user = userEvent.setup()
      issuePayslips.mockReturnValue({
        unwrap: async () => ({ runId: 'r1', issued: 0, alreadyIssued: 2, names: [] }),
      })
      run.mockReturnValue({
        data: approvedWithPayslips, isLoading: false, isError: false, refetch: vi.fn(),
      })
      show()

      await user.click(screen.getByRole('button', { name: /Issue all payslips/ }))
      await user.click(screen.getByRole('button', { name: 'Issue them' }))
      await waitFor(() =>
        expect(screen.getByText(/all 2 were already out/)).toBeInTheDocument(),
      )
    })
  })

  it('requires a reason to cancel the run', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Cancel run' }))
    expect(within(screen.getByRole('dialog')).getByLabelText(/Why \(required\)/)).toBeRequired()
  })

  it('surfaces the server’s refusal rather than failing silently', async () => {
    const user = userEvent.setup()
    approve.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 403,
          data: { message: 'Only a Super Admin may approve a payroll run.', code: 'SUPER_ADMIN_ONLY' },
        }
      },
    })
    run.mockReturnValue({
      data: { ...RUN, status: 'REVIEWED' }, isLoading: false, isError: false, refetch: vi.fn(),
    })
    show()
    await user.click(screen.getByRole('button', { name: /Approve/ }))
    await waitFor(() =>
      expect(screen.getByText('Only a Super Admin may approve a payroll run.')).toBeInTheDocument(),
    )
  })
})
