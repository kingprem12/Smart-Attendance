import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { type PayslipDocumentData, PayslipDocument } from '../PayslipDocument'
import { amountInWords } from '@/lib/amountInWords'

const PAYSLIP: PayslipDocumentData = {
  month: '2026-07',
  payDate: '2026-08-05',
  paymentMode: 'Bank Transfer',
  employeeCode: 'DEN0007',
  employeeName: 'Ragavi Ravikumar',
  department: 'Development',
  designation: 'Technical Intern (App/Web Development)',
  bankAccount: '289810100004207',
  bankName: 'Union Bank',
  totalEarnings: 13000,
  totalDeductions: 1000,
  netPay: 12000,
  companyName: 'DENDO',
  companyAddress: '',
  companySecondAddress: null,
  companyPan: null,
  companyGstin: null,
  footerNote: '',
  attendance: null,
  leaveLines: [],
  grossYearToDate: null,
  lines: [
    { id: 'l1', name: 'Basic Stipend', type: 'EARNING', amount: 6500, yearToDate: null },
    { id: 'l2', name: 'Housing Allowance', type: 'EARNING', amount: 6500, yearToDate: null },
    { id: 'l3', name: 'TDS', type: 'DEDUCTION', amount: 1000, yearToDate: null },
  ],
}

describe('amountInWords', () => {
  // A payslip states the net in words as well as figures, and the Indian
  // grouping is lakh and crore, not million.
  it.each([
    [0, 'Zero rupees only'],
    [1, 'One rupee only'],
    [12_000, 'Twelve thousand rupees only'],
    [13_500, 'Thirteen thousand five hundred rupees only'],
    [1_25_000, 'One lakh twenty-five thousand rupees only'],
    [2_50_00_000, 'Two crore fifty lakh rupees only'],
    [1_01_101, 'One lakh one thousand one hundred and one rupees only'],
  ])('writes %s as "%s"', (amount, words) => {
    expect(amountInWords(amount)).toBe(words)
  })

  it('states the paise when there are any', () => {
    expect(amountInWords(12_000.5)).toBe('Twelve thousand rupees and fifty paise only')
  })
})

describe('PayslipDocument', () => {
  it('names the person, the month and how they were paid', () => {
    render(<PayslipDocument payslip={PAYSLIP} />)
    expect(screen.getByText('Ragavi Ravikumar')).toBeInTheDocument()
    expect(screen.getByText('DEN0007')).toBeInTheDocument()
    expect(screen.getByText('July 2026')).toBeInTheDocument()
    expect(screen.getByText('Bank Transfer')).toBeInTheDocument()
  })

  it('puts the earnings and the deductions in their own columns', () => {
    render(<PayslipDocument payslip={PAYSLIP} />)
    expect(screen.getByText('Basic Stipend')).toBeInTheDocument()
    expect(screen.getByText('TDS')).toBeInTheDocument()
    // Each total equals its one line here, so both figures appear twice —
    // on the line and again on the totals row.
    expect(screen.getAllByText('₹6,500.00')).toHaveLength(2)
    expect(screen.getAllByText('₹13,000.00')).toHaveLength(1)
    expect(screen.getAllByText('₹1,000.00')).toHaveLength(2)
  })

  it('states the net pay in figures and in words', () => {
    render(<PayslipDocument payslip={PAYSLIP} />)
    expect(screen.getByText('₹12,000.00')).toBeInTheDocument()
    expect(screen.getByText('Twelve thousand rupees only')).toBeInTheDocument()
  })

  // The server masks it; this is the check that the page prints what it was
  // given rather than reaching for a fuller number somewhere else.
  it('shows the account exactly as the server masked it', () => {
    render(<PayslipDocument payslip={PAYSLIP} />)
    expect(screen.getByText('289810100004207')).toBeInTheDocument()
  })

  // DENDO's own mark, not the app icon it shipped with first (Raj, 2026-10-16).
  it('carries the DENDO logo', () => {
    const { container } = render(<PayslipDocument payslip={PAYSLIP} />)
    const logo = container.querySelector('img')!
    expect(logo).toHaveAttribute('src', '/brand/dendo-logo.png')
    // Decorative: the company name is beside it as text, so a screen reader
    // should not read the mark as well.
    expect(logo).toHaveAttribute('alt', '')
  })

  it('leaves the address and the closing note off while they are unset', () => {
    const { container } = render(<PayslipDocument payslip={PAYSLIP} />)
    // Rather than printing an empty line where an address would go.
    expect(container.textContent).toContain('DENDO')
    expect(screen.queryByText('', { selector: 'p.whitespace-pre-line' })).not.toBeInTheDocument()
  })

  // Statutory identifiers (DENDO, 2026-10-20): each left off while unset,
  // because a made-up PAN on a pay document is worse than no PAN.
  it('prints PAN and GSTIN once they are set, and neither while they are not', () => {
    const { container } = render(<PayslipDocument payslip={PAYSLIP} />)
    expect(container.textContent).not.toContain('PAN:')
    expect(container.textContent).not.toContain('GSTIN:')

    render(
      <PayslipDocument
        payslip={{ ...PAYSLIP, companyPan: 'AAFCI3189J', companyGstin: '33AAFCI3189J1ZD' }}
      />,
    )
    expect(screen.getByText(/PAN: AAFCI3189J/)).toBeInTheDocument()
    expect(screen.getByText(/GSTIN: 33AAFCI3189J1ZD/)).toBeInTheDocument()
  })

  it('prints one of them when only one is set', () => {
    render(<PayslipDocument payslip={{ ...PAYSLIP, companyPan: 'AAFCI3189J' }} />)
    const line = screen.getByText(/PAN: AAFCI3189J/)
    expect(line.textContent).not.toContain('GSTIN')
    // No stray separator left behind by the missing one.
    expect(line.textContent).not.toContain('|')
  })

  // Off by default: a company with one office prints one.
  it('prints the second address only when there is one', () => {
    const { container } = render(<PayslipDocument payslip={PAYSLIP} />)
    expect(container.textContent).not.toContain('Admin Office')

    render(
      <PayslipDocument
        payslip={{ ...PAYSLIP, companySecondAddress: 'Admin Office: Coimbatore 641014' }}
      />,
    )
    expect(screen.getByText(/Admin Office: Coimbatore 641014/)).toBeInTheDocument()
  })

  it('prints the address and note once HR has set them', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          companyAddress: 'Tiruppur, Tamil Nadu',
          footerNote: 'Queries within 7 days.',
        }}
      />,
    )
    expect(screen.getByText('Tiruppur, Tamil Nadu')).toBeInTheDocument()
    expect(screen.getByText('Queries within 7 days.')).toBeInTheDocument()
  })

  it('pads the shorter column so the two stay side by side', () => {
    render(<PayslipDocument payslip={PAYSLIP} />)
    // Two earnings against one deduction: three body rows would mean the
    // columns had been stacked instead.
    const rows = screen.getAllByRole('row')
    // Header + 2 body rows + the totals row.
    expect(rows).toHaveLength(4)
  })
})

/**
 * The month worked, the leave summary and year to date (DENDO, 2026-10-20).
 *
 * Each block appears only when HR filled it in — a column of blanks on a pay
 * document is worse than no column.
 */
describe('PayslipDocument — the optional blocks', () => {
  it('prints none of them when HR left them off', () => {
    const { container } = render(<PayslipDocument payslip={PAYSLIP} />)
    expect(container.textContent).not.toContain('Working days')
    expect(container.textContent).not.toContain('Year to date')
    expect(screen.queryByText('Allocated')).not.toBeInTheDocument()
  })

  it('prints the month worked when it is there', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          attendance: {
            workingDays: 26, absentDays: 1, paymentDays: 25,
            unmarkedDays: 0, lossOfPayDays: 1,
          },
        }}
      />,
    )
    expect(screen.getByText('Working days').nextSibling).toHaveTextContent('26')
    expect(screen.getByText('Payment days').nextSibling).toHaveTextContent('25')
    expect(screen.getByText('Loss of pay').nextSibling).toHaveTextContent('1')
  })

  // A figure HR did not fill in is left out, not printed as a zero they never
  // chose.
  it('leaves out a figure HR did not fill in', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          attendance: {
            workingDays: 26, paymentDays: 26,
            absentDays: null, unmarkedDays: null, lossOfPayDays: null,
          },
        }}
      />,
    )
    expect(screen.getByText('Working days')).toBeInTheDocument()
    expect(screen.queryByText('Absent')).not.toBeInTheDocument()
    expect(screen.queryByText('Unmarked')).not.toBeInTheDocument()
  })

  /**
   * Unmarked days are never printed, even when there is a figure for them
   * (Raj, 2026-10-23).
   *
   * They cost the employee nothing — only loss-of-pay days are deducted — so
   * they are information for HR, not for the person being paid. And the two
   * figures come from different places: working days are HR's figure for the
   * run, the unmarked count comes from the calendar, so a payslip could read
   * "Working 26, Unmarked 27" and look as though it could not count.
   */
  /**
   * Every payslip carries its own number (Raj, 2026-10-26), so a payslip
   * issued outside a run does not look half-finished beside one from a run.
   */
  /**
   * All three numbers on a payslip issued outside a run (Raj, 2026-10-26):
   * its own, its payroll entry, and its journal entry. The payroll entry is
   * a PE- number in its own series, because a PR- number means a monthly run
   * and this payslip was never part of one.
   */
  /**
   * Two references, not three (Raj, 2026-10-26). The payslip's own PS- number
   * stays on the record so HR can quote any payslip, but printing it beside
   * the payroll entry told the reader the same thing twice.
   */
  it('PRINTS THE PAYROLL ENTRY AND THE JOURNAL ENTRY, NOT THE PAYSLIP NUMBER', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          reference: 'PS-2027-03-001',
          payrollRunReference: null,
          payrollEntryReference: 'PE-2027-03-001',
          journalEntryReference: 'JE-2027-03-001',
        }}
      />,
    )
    expect(screen.getByText('Payroll entry')).toBeInTheDocument()
    expect(screen.getByText('PE-2027-03-001')).toBeInTheDocument()
    expect(screen.getByText('JE-2027-03-001')).toBeInTheDocument()
    // Its own number is on the record, not on the document.
    expect(screen.queryByText('Payslip no.')).not.toBeInTheDocument()
    expect(screen.queryByText('PS-2027-03-001')).not.toBeInTheDocument()
  })

  it('prefers the run’s number when a run produced it', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          payrollRunReference: 'PR-2026-10-001',
          payrollEntryReference: null,
        }}
      />,
    )
    expect(screen.getByText('PR-2026-10-001')).toBeInTheDocument()
  })

  it('shows no payroll-entry line when there is neither a run nor a standalone entry', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          reference: 'PS-2026-10-004',
          payrollRunReference: null,
          payrollEntryReference: null,
          journalEntryReference: 'JE-2026-10-007',
        }}
      />,
    )
    expect(screen.queryByText('Payroll entry')).not.toBeInTheDocument()
    expect(screen.getByText('JE-2026-10-007')).toBeInTheDocument()
  })

  /**
   * An intern's payslip does not print the journal entry number (Raj,
   * 2026-10-26). The accounting reference is DENDO's record of how the pay
   * was booked; it says nothing about what the intern was paid.
   *
   * Hidden on the document rather than on one view of it, so a PDF HR
   * downloads and sends carries no more than the intern sees in the app.
   */
  it('HIDES THE JOURNAL ENTRY ON AN INTERN’S PAYSLIP', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          employeeType: 'INTERN',
          reference: 'PS-2026-10-004',
          payrollRunReference: 'PR-2026-10-001',
          journalEntryReference: 'JE-2026-10-001',
        }}
      />,
    )
    // The payroll entry is still theirs to see.
    expect(screen.getByText('PR-2026-10-001')).toBeInTheDocument()
    expect(screen.queryByText('Journal entry')).not.toBeInTheDocument()
    expect(screen.queryByText('JE-2026-10-001')).not.toBeInTheDocument()
  })

  /**
   * The journal entry is the ONLY difference between the two documents
   * (Raj, 2026-10-26). Asserted by rendering the same payslip as each and
   * diffing the text, so a second difference added later fails here rather
   * than reaching an intern's payslip unnoticed.
   *
   * What an intern's payslip really does show differently — a stipend line
   * instead of a salary one, one leave pool instead of two — comes from
   * their salary structure and the leave policy, which is data, not from the
   * document branching on who they are.
   */
  it('IS THE ONLY DIFFERENCE BETWEEN AN EMPLOYEE’S PAYSLIP AND AN INTERN’S', () => {
    const base = {
      ...PAYSLIP,
      payrollRunReference: 'PR-2026-10-001',
      journalEntryReference: 'JE-2026-10-001',
    }

    const { container: employee, unmount } = render(
      <PayslipDocument payslip={{ ...base, employeeType: 'EMPLOYEE' }} />,
    )
    const employeeText = employee.textContent ?? ''
    unmount()

    const { container: intern } = render(
      <PayslipDocument payslip={{ ...base, employeeType: 'INTERN' }} />,
    )
    const internText = intern.textContent ?? ''

    // Everything the employee's payslip says, minus the journal entry, is
    // exactly what the intern's says.
    expect(employeeText.replace('Journal entry', '').replace('JE-2026-10-001', ''))
      .toBe(internText)
  })

  it('shows it on a full-time employee’s payslip', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          employeeType: 'EMPLOYEE',
          journalEntryReference: 'JE-2026-10-001',
        }}
      />,
    )
    expect(screen.getByText('Journal entry')).toBeInTheDocument()
    expect(screen.getByText('JE-2026-10-001')).toBeInTheDocument()
  })

  it('NEVER PRINTS UNMARKED DAYS, EVEN WHEN THERE IS A FIGURE', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          attendance: {
            workingDays: 26, paymentDays: 24,
            absentDays: 0, unmarkedDays: 27, lossOfPayDays: 2,
          },
        }}
      />,
    )
    expect(screen.getByText('Working days')).toBeInTheDocument()
    expect(screen.getByText('Loss of pay')).toBeInTheDocument()
    expect(screen.queryByText('Unmarked')).not.toBeInTheDocument()
    // And the figure itself is nowhere on the document either.
    expect(screen.queryByText('27')).not.toBeInTheDocument()
  })

  it('prints the leave summary when there is one', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          leaveLines: [
            { id: 'v1', label: 'Casual Leave', allocated: 7, used: 2, balance: 5 },
            { id: 'v2', label: 'Sick Leave', allocated: 7, used: 0, balance: 7 },
          ],
        }}
      />,
    )
    expect(screen.getByText('Casual Leave')).toBeInTheDocument()
    expect(screen.getByText('Sick Leave')).toBeInTheDocument()
    expect(screen.getByText('Allocated')).toBeInTheDocument()
  })

  it('adds the year-to-date columns only when the lines carry them', () => {
    render(
      <PayslipDocument
        payslip={{
          ...PAYSLIP,
          grossYearToDate: 26000,
          lines: PAYSLIP.lines.map((line, index) => ({
            ...line,
            yearToDate: index === 0 ? 13000 : null,
          })),
        }}
      />,
    )
    expect(screen.getAllByText('Year to date')).toHaveLength(2)
    // 13,000 is both the Basic line's year-to-date and the earnings total.
    expect(screen.getAllByText('₹13,000.00')).toHaveLength(2)
    expect(screen.getByText('₹26,000.00')).toBeInTheDocument()
  })
})
