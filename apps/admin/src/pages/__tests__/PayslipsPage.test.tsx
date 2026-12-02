import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const payslips = vi.fn()
const components = vi.fn()
const generate = vi.fn()
const update = vi.fn()
const publish = vi.fn()
const remove = vi.fn()
const suggest = vi.fn()

const salaryHistory = vi.fn()

vi.mock('@/features/payroll/payrollApi', async () => ({
  ...(await vi.importActual<object>('@/features/payroll/payrollApi')),
  usePayslipsQuery: (params: unknown) => payslips(params),
  usePayComponentsQuery: (params: unknown) => components(params),
  useGeneratePayslipMutation: () => [generate, { isLoading: false }],
  useUpdatePayslipMutation: () => [update, { isLoading: false }],
  usePublishPayslipMutation: () => [publish, { isLoading: false }],
  useDeletePayslipMutation: () => [remove, { isLoading: false }],
  useLazyPayslipSuggestionQuery: () => [suggest, { isFetching: false }],
  useSalaryHistoryQuery: (id: string, opts: unknown) => salaryHistory(id, opts),
}))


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
  }),
}))

const { PayslipsPage } = await import('../PayslipsPage')

const DRAFT = {
  id: 'p1', employeeId: 'e1', month: '2026-07', status: 'DRAFT' as const,
  payDate: '2026-08-05', paymentMode: 'Bank Transfer', monthlyGross: 13000,
  employeeCode: 'DEN0007', employeeName: 'Ragavi Ravikumar', department: 'Development',
  designation: 'Technical Intern', bankAccount: '289810100004207', bankName: 'Union Bank',
  totalEarnings: 13000, totalDeductions: 1000, netPay: 12000, publishedAt: null,
  companyName: 'DENDO', companyAddress: null, companySecondAddress: null,
  companyPan: null, companyGstin: null, footerNote: null,
  attendance: null, leaveLines: [], grossYearToDate: null,
  lines: [
    { id: 'l1', name: 'Basic Stipend', type: 'EARNING' as const, amount: 13000, yearToDate: null },
    { id: 'l2', name: 'TDS', type: 'DEDUCTION' as const, amount: 1000, yearToDate: null },
  ],
}
const ISSUED = { ...DRAFT, id: 'p2', status: 'PUBLISHED' as const, publishedAt: '2026-08-01T05:00:00.000Z' }

const showing = (rows: unknown[]) =>
  payslips.mockReturnValue({
    data: { data: rows, meta: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([DRAFT, ISSUED])
  // The monthly figure the loss-of-pay preview is a fraction of: 26,000 over
  // 26 working days is a tidy 1,000 a day.
  salaryHistory.mockReturnValue({
    data: [
      {
        id: 's1', employeeId: 'e1', monthlyGross: 26000, effectiveFrom: '2026-01-01',
        note: null, structureId: null, structureName: null, lines: [],
      },
    ],
    isLoading: false,
  })
  components.mockReturnValue({
    data: [
      {
        id: 'c1', name: 'Basic Stipend', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', appliesTo: 'ALL' as const,
        defaultValue: 50, isActive: true, displayOrder: 1,
      },
      {
        id: 'c2', name: 'TDS', type: 'DEDUCTION', calculation: 'FIXED', appliesTo: 'ALL' as const,
        defaultValue: 0, isActive: true, displayOrder: 2,
      },
      {
        id: 'c3', name: 'Old Allowance', type: 'EARNING', calculation: 'FIXED', appliesTo: 'ALL' as const,
        defaultValue: 0, isActive: false, displayOrder: 3,
      },
    ],
  })
  generate.mockReturnValue({ unwrap: async () => DRAFT })
  update.mockReturnValue({ unwrap: async () => DRAFT })
  publish.mockReturnValue({ unwrap: async () => ISSUED })
  remove.mockReturnValue({ unwrap: async () => ({ id: 'p1', deleted: true }) })
  suggest.mockReturnValue({
    unwrap: async () => ({
      employeeId: 'e1', month: '2026-07',
      attendance: {
        workingDays: 26, absentDays: 1, paymentDays: 25, unmarkedDays: 0, lossOfPayDays: 1,
      },
      leave: [{ label: 'Casual Leave', allocated: 7, used: 2, balance: 5 }],
      yearToDate: {
        leaveYearStart: '2026-04-01', payslipsCounted: 2, grossYearToDate: 26000,
        lines: [{ name: 'Basic Stipend', amount: 13000 }],
      },
    }),
  })
})

const rowFor = (code: string, status: string) =>
  screen
    .getAllByRole('row')
    .find((row) => row.textContent?.includes(code) && row.textContent?.includes(status))!

describe('PayslipsPage', () => {
  it('lists each payslip with its totals and status', () => {
    render(<PayslipsPage />)
    expect(screen.getAllByText('Ragavi Ravikumar')).toHaveLength(2)
    // Scoped to the rows: "Draft" and "Issued" are also the filter's options.
    expect(within(rowFor('DEN0007', 'Draft')).getByText('Draft')).toBeInTheDocument()
    expect(within(rowFor('DEN0007', 'Issued')).getByText('Issued')).toBeInTheDocument()
    expect(screen.getAllByText('₹12,000.00')).toHaveLength(2)
  })

  // An issued payslip is final. Offering Edit or Issue on it would be offering
  // something the server refuses.
  it('offers no edit, issue or discard on an issued payslip', () => {
    render(<PayslipsPage />)
    const issued = rowFor('DEN0007', 'Issued')
    expect(within(issued).getByRole('button', { name: /View/ })).toBeInTheDocument()
    expect(within(issued).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(within(issued).queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument()
    expect(within(issued).queryByRole('button', { name: /Discard/ })).not.toBeInTheDocument()
  })

  it('offers all three on a draft', () => {
    render(<PayslipsPage />)
    const draft = rowFor('DEN0007', 'Draft')
    expect(within(draft).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(within(draft).getByRole('button', { name: 'Issue' })).toBeInTheDocument()
    expect(within(draft).getByRole('button', { name: /Discard/ })).toBeInTheDocument()
  })

  // The real pay date differs every month, so there is nothing sensible to
  // prefill and HR must type it (DENDO, 2026-10-15).
  it('leaves the pay date empty when generating', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))
    expect(screen.getByLabelText('Pay date')).toHaveValue('')
  })

  /**
   * Loss of pay (Raj, 2026-10-22).
   *
   * Reported as "even when I increase the LOP days count, it won't affect the
   * salary": the month-worked block was printed and nothing more. The server
   * now deducts it, and the dialog has to show that happening while HR types
   * rather than only once the draft is saved.
   */
  describe('loss of pay', () => {
    const openWithDays = async (
      user: ReturnType<typeof userEvent.setup>,
      days: string,
      workingDays = '26',
    ) => {
      render(<PayslipsPage />)
      await user.click(screen.getByRole('button', { name: /Generate payslip/ }))
      await user.click(screen.getByRole('button', { name: 'Edit the month worked' }))

      const working = screen.getByLabelText('Working')
      await user.clear(working)
      if (workingDays) await user.type(working, workingDays)

      const lop = screen.getByLabelText('Loss of pay')
      await user.clear(lop)
      if (days) await user.type(lop, days)
    }

    it('SAYS WHAT A DAY COSTS AND WHAT THE DAYS COME TO', async () => {
      const user = userEvent.setup()
      await openWithDays(user, '2')

      // 26,000 a month over 26 working days is 1,000 a day.
      expect(screen.getByText(/2 unpaid days × ₹1,000\.00 a day/)).toBeInTheDocument()
      expect(screen.getByText(/deducted as its own line/)).toBeInTheDocument()
    })

    it('MOVES THE NET AS THE DAYS GO UP', async () => {
      const user = userEvent.setup()
      await openWithDays(user, '2')

      // Scoped to the dialog: "Net pay" is also a column heading on the
      // table behind it.
      const net = () =>
        within(screen.getByRole('dialog')).getByText('Net pay').parentElement!
      const before = within(net()).getByText(/₹/).textContent

      const lop = screen.getByLabelText('Loss of pay')
      await user.clear(lop)
      await user.type(lop, '4')

      const after = within(net()).getByText(/₹/).textContent
      expect(after).not.toBe(before)
    })

    it('says so rather than guessing when the working days are missing', async () => {
      const user = userEvent.setup()
      await openWithDays(user, '2', '')
      expect(screen.getByText(/without them there is nothing to price it against/))
        .toBeInTheDocument()
    })

    it('shows no loss-of-pay note when there are no unpaid days', async () => {
      const user = userEvent.setup()
      await openWithDays(user, '')
      expect(screen.queryByText(/unpaid day/)).not.toBeInTheDocument()
    })

    it('says the deduction comes from the monthly figure, not the earnings', async () => {
      const user = userEvent.setup()
      await openWithDays(user, '1')
      expect(screen.getByText(/priced from the monthly figure on record/))
        .toBeInTheDocument()
      expect(screen.getByText(/\(₹26,000\.00\)/)).toBeInTheDocument()
    })
  })

  it('ticks the components in use and leaves out the retired one', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    expect(screen.getByRole('checkbox', { name: /Basic Stipend/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /TDS/ })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /Old Allowance/ })).not.toBeInTheDocument()
  })

  // Raj, 2026-10-20: changing what a line starts at used to mean editing the
  // library default, which applies to everybody, in order to change one
  // person's month.
  it('prefills each line from the component, and lets HR change it here', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    expect(screen.getByLabelText('Basic Stipend amount')).toHaveValue(50)
    expect(screen.getByLabelText('Basic Stipend calculation')).toHaveValue('PERCENT_OF_GROSS')
    expect(screen.getByLabelText('TDS amount')).toHaveValue(0)
    expect(screen.getByLabelText('TDS calculation')).toHaveValue('FIXED')
  })

  it('sends the figures HR typed, in the form they chose', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    await user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')
    await user.type(screen.getByLabelText('Pay date'), '2026-08-05')

    // Basic from 50% to 60%, and TDS from a percentage to a fixed amount.
    await user.clear(screen.getByLabelText('Basic Stipend amount'))
    await user.type(screen.getByLabelText('Basic Stipend amount'), '60')
    await user.clear(screen.getByLabelText('TDS amount'))
    await user.type(screen.getByLabelText('TDS amount'), '1200')
    await user.click(screen.getByRole('button', { name: 'Create draft' }))

    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({
          components: [
            { componentId: 'c1', calculation: 'PERCENT_OF_GROSS', value: 60 },
            { componentId: 'c2', calculation: 'FIXED', value: 1200 },
          ],
        }),
      ),
    )
  })

  // A percentage over 100 would pay more than the gross it is a share of.
  it('caps a percentage line at 100 in the field itself', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    expect(screen.getByLabelText('Basic Stipend amount')).toHaveAttribute('max', '100')
    // Switching TDS to a percentage caps it too.
    await user.selectOptions(screen.getByLabelText('TDS calculation'), 'PERCENT_OF_GROSS')
    expect(screen.getByLabelText('TDS amount')).toHaveAttribute('max', '100')
  })

  it('leaves an unticked line out of the breakdown entirely', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    await user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')
    await user.type(screen.getByLabelText('Pay date'), '2026-08-05')
    await user.click(screen.getByRole('checkbox', { name: /TDS/ }))
    await user.click(screen.getByRole('button', { name: 'Create draft' }))

    await waitFor(() => expect(generate).toHaveBeenCalled())
    const sent = generate.mock.calls[0]![0] as { components: { componentId: string }[] }
    expect(sent.components.map((c) => c.componentId)).toEqual(['c1'])
  })

  it('greys out the figure of a line that is not ticked', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    await user.click(screen.getByRole('checkbox', { name: /TDS/ }))
    expect(screen.getByLabelText('TDS amount')).toBeDisabled()
    expect(screen.getByLabelText('TDS calculation')).toBeDisabled()
  })

  it('generates a draft from the chosen person, month and components', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))

    await user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')
    await user.clear(screen.getByLabelText('Month being paid for'))
    await user.type(screen.getByLabelText('Month being paid for'), '2026-07')
    await user.type(screen.getByLabelText('Pay date'), '2026-08-05')
    await user.click(screen.getByRole('checkbox', { name: /TDS/ })) // drop it for this person
    await user.click(screen.getByRole('button', { name: 'Create draft' }))

    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({
          employeeId: 'e1',
          month: '2026-07',
          payDate: '2026-08-05',
          components: [{ componentId: 'c1', calculation: 'PERCENT_OF_GROSS', value: 50 }],
          paymentMode: 'Bank Transfer',
        }),
      ),
    )
  })

  it('opens the figures straight after generating, because a prefill is not the final amount', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(screen.getByRole('button', { name: /Generate payslip/ }))
    await user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')
    await user.type(screen.getByLabelText('Pay date'), '2026-08-05')
    await user.click(screen.getByRole('button', { name: 'Create draft' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument(),
    )
    expect(screen.getByLabelText('Line 1 amount')).toHaveValue(13000)
  })

  it('recomputes the net as HR edits an amount, before anything is saved', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(within(rowFor('DEN0007', 'Draft')).getByRole('button', { name: 'Edit' }))

    // A pay cut: HR drops the stipend line to 11,000.
    await user.clear(screen.getByLabelText('Line 1 amount'))
    await user.type(screen.getByLabelText('Line 1 amount'), '11000')

    // The running total beside the lines, not the column heading in the table
    // behind the dialog.
    const net = screen.getByRole('dialog').querySelector('dl')!
    expect(within(net).getByText('₹10,000.00')).toBeInTheDocument()
  })

  it('saves the lines HR left, dropping the ones they removed', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(within(rowFor('DEN0007', 'Draft')).getByRole('button', { name: 'Edit' }))

    await user.click(screen.getByRole('button', { name: 'Remove line 2' }))
    await user.click(screen.getByRole('button', { name: 'Save draft' }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 'p1',
        body: {
          payDate: '2026-08-05',
          lines: [{ name: 'Basic Stipend', type: 'EARNING', amount: 13000 }],
        },
      }),
    )
  })

  // Issuing cannot be undone, so it is never one click from the table.
  it('asks before issuing, and names the net pay in the question', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(within(rowFor('DEN0007', 'Draft')).getByRole('button', { name: 'Issue' }))

    expect(screen.getByText(/nothing on it can be changed afterwards/)).toBeInTheDocument()
    expect(publish).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Issue payslip' }))
    await waitFor(() => expect(publish).toHaveBeenCalledWith('p1'))
  })

  it('asks before discarding a draft', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(within(rowFor('DEN0007', 'Draft')).getByRole('button', { name: /Discard/ }))

    expect(remove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('p1'))
  })

  it('shows the whole payslip, and offers to save it', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)
    await user.click(within(rowFor('DEN0007', 'Issued')).getByRole('button', { name: /View/ }))

    expect(screen.getByText('Twelve thousand rupees only')).toBeInTheDocument()
    expect(screen.getByText('289810100004207')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Download or print/ })).toBeInTheDocument()
  })

  it('narrows the list by month, status and person', async () => {
    const user = userEvent.setup()
    render(<PayslipsPage />)

    await user.selectOptions(screen.getByLabelText('Status'), 'DRAFT')
    await user.selectOptions(screen.getByLabelText('Person'), 'e1')

    await waitFor(() =>
      expect(payslips).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'DRAFT', employeeId: 'e1', page: 1 }),
      ),
    )
  })

  /**
   * The month worked, the leave summary and year to date (DENDO, 2026-10-21).
   *
   * All three arrive FILLED from the records as soon as there is a person and
   * a month, and locked. HR should not have to ask for figures the system
   * already has; editing is the exception.
   */
  describe('the three blocks', () => {
    const openGenerate = async (user: ReturnType<typeof userEvent.setup>) => {
      render(<PayslipsPage />)
      await user.click(screen.getByRole('button', { name: /Generate payslip/ }))
    }

    const chooseSomebody = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')
      await waitFor(() => expect(screen.getByLabelText('Working')).toHaveValue(26))
    }

    it('fills itself once a person and a month are chosen', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      expect(screen.getByLabelText('Working')).toHaveValue(null)

      await chooseSomebody(user)

      expect(screen.getByLabelText('Payment')).toHaveValue(25)
      expect(screen.getByLabelText('Loss of pay')).toHaveValue(1)
      expect(screen.getByLabelText('Leave row 1 type')).toHaveValue('Casual Leave')
      expect(screen.getByLabelText('Gross year to date (₹)')).toHaveValue(26000)
    })

    // Locked by default, so the figures read as settled rather than as
    // something waiting to be typed.
    it('locks all three until HR asks to edit', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)

      expect(screen.getByLabelText('Working')).toBeDisabled()
      expect(screen.getByLabelText('Leave row 1 type')).toBeDisabled()
      expect(screen.getByLabelText('Gross year to date (₹)')).toBeDisabled()
    })

    it('unlocks one block at a time', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)

      await user.click(screen.getByRole('button', { name: 'Edit the month worked' }))

      expect(screen.getByLabelText('Working')).toBeEnabled()
      // The other two are untouched by unlocking the first.
      expect(screen.getByLabelText('Leave row 1 type')).toBeDisabled()
      expect(screen.getByLabelText('Gross year to date (₹)')).toBeDisabled()
    })

    it('lets HR change a figure once unlocked, and sends what they left', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)
      await user.type(screen.getByLabelText('Pay date'), '2026-08-05')

      await user.click(screen.getByRole('button', { name: 'Edit the month worked' }))
      await user.clear(screen.getByLabelText('Working'))
      await user.type(screen.getByLabelText('Working'), '24')
      await user.click(screen.getByRole('button', { name: 'Create draft' }))

      await waitFor(() =>
        expect(generate).toHaveBeenCalledWith(
          expect.objectContaining({
            attendance: expect.objectContaining({ workingDays: 24, paymentDays: 25 }),
            leaveLines: [{ label: 'Casual Leave', allocated: 7, used: 2, balance: 5 }],
            grossYearToDate: 26000,
          }),
        ),
      )
    })

    // The per-figure wands are for putting one back after a correction, so
    // they only make sense while the block is unlocked.
    it('offers the per-figure fill only while editing', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)

      expect(
        screen.queryByRole('button', { name: 'Fill working from records' }),
      ).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Edit the month worked' }))
      for (const label of ['working', 'payment', 'absent', 'loss of pay', 'unmarked']) {
        expect(
          screen.getByRole('button', { name: `Fill ${label} from records` }),
        ).toBeInTheDocument()
      }
    })

    it('puts one figure back without touching the others', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)
      await user.click(screen.getByRole('button', { name: 'Edit the month worked' }))

      await user.clear(screen.getByLabelText('Working'))
      await user.type(screen.getByLabelText('Working'), '5')
      await user.clear(screen.getByLabelText('Absent'))
      await user.type(screen.getByLabelText('Absent'), '9')

      await user.click(screen.getByRole('button', { name: 'Fill working from records' }))
      await waitFor(() => expect(screen.getByLabelText('Working')).toHaveValue(26))
      // The one HR edited and did not ask about is left alone.
      expect(screen.getByLabelText('Absent')).toHaveValue(9)
    })

    it('says what it had to go on', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)
      expect(screen.getByText(/counting 2 issued payslip/)).toBeInTheDocument()
    })

    // The first year is partial, and saying so beats a figure that looks wrong.
    it('warns when there is nothing issued this year to count', async () => {
      const user = userEvent.setup()
      suggest.mockReturnValue({
        unwrap: async () => ({
          employeeId: 'e1', month: '2026-07',
          attendance: { workingDays: 26, absentDays: 0, paymentDays: 26, unmarkedDays: 0, lossOfPayDays: 0 },
          leave: [],
          yearToDate: { leaveYearStart: '2026-04-01', payslipsCounted: 0, grossYearToDate: 0, lines: [] },
        }),
      })
      await openGenerate(user)
      await user.selectOptions(screen.getByLabelText('Employee or intern'), 'e1')

      await waitFor(() =>
        expect(screen.getByText(/No payslips have been issued this year/)).toBeInTheDocument(),
      )
    })

    it('reads the records once per person and month', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)
      expect(suggest).toHaveBeenCalledTimes(1)
    })

    it('reads nothing until somebody is chosen', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      expect(suggest).not.toHaveBeenCalled()
    })

    // A full-timer has a salary and no stipend; an intern has the reverse
    // (Raj, 2026-10-21). The server decides, from the component's own
    // audience rather than its name.
    it('asks the server for the components that suit the chosen person', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)

      expect(components).toHaveBeenLastCalledWith({ forEmployeeType: 'INTERN' })
    })

    it('asks for nothing in particular before anybody is chosen', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      expect(components).toHaveBeenLastCalledWith(undefined)
    })

    it('names the leave columns, rather than three unlabelled boxes', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)

      const dialog = screen.getByRole('dialog')
      expect(within(dialog).getByText('Allocated')).toBeInTheDocument()
      expect(within(dialog).getByText('Used')).toBeInTheDocument()
      expect(within(dialog).getByText('Balance')).toBeInTheDocument()
    })

    it('lets HR add and remove leave rows once unlocked', async () => {
      const user = userEvent.setup()
      await openGenerate(user)
      await chooseSomebody(user)

      await user.click(screen.getByRole('button', { name: 'Edit the leave summary' }))
      await user.click(screen.getByRole('button', { name: /Add a row/ }))

      expect(screen.getByLabelText('Leave row 2 type')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Remove leave row 2' }))
      expect(screen.queryByLabelText('Leave row 2 type')).not.toBeInTheDocument()
    })
  })

  it('says so rather than showing an empty table', () => {
    showing([])
    render(<PayslipsPage />)
    expect(screen.getByText('No payslips for this month')).toBeInTheDocument()
  })
})
