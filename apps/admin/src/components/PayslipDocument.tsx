import { DEFAULT_LOGO } from '@/components/BrandLogo'
import { amountInWords } from '@/lib/amountInWords'
import { formatDate, formatMoney, formatMonth } from '@/lib/utils'

/**
 * What a payslip needs to print itself.
 *
 * Declared structurally rather than imported from either side's API slice: the
 * admin panel and the employee website both render this component, and the
 * employee bundle must not reach into the admin side (see the boundary test).
 */
export interface PayslipDocumentData {
  month: string
  payDate: string
  paymentMode: string | null
  employeeCode: string
  employeeName: string
  department: string | null
  designation: string | null
  bankAccount: string | null
  bankName: string | null
  totalEarnings: number
  totalDeductions: number
  netPay: number
  /** The month worked. Null means HR left the block off. */
  attendance: {
    workingDays: number | null
    absentDays: number | null
    paymentDays: number | null
    unmarkedDays: number | null
    lossOfPayDays: number | null
  } | null
  /** The leave summary. Empty means no table is printed. */
  leaveLines: { id: string; label: string; allocated: number; used: number; balance: number }[]
  grossYearToDate: number | null
  companyName: string
  companyAddress: string | null
  /** The operations/admin office, already carrying its own label. */
  companySecondAddress: string | null
  companyPan: string | null
  companyGstin: string | null
  footerNote: string | null
  /** This payslip's own reference, e.g. PS-2026-10-004. */
  reference?: string | null
  /** Snapshotted at generation. Decides what the document shows. */
  employeeType?: 'EMPLOYEE' | 'INTERN'
  /** The monthly run that produced it, if one did. */
  payrollRunReference?: string | null
  /** The payroll entry for one issued outside a run, e.g. PE-2027-03-001. */
  payrollEntryReference?: string | null
  journalEntryReference?: string | null
  lines: {
    id: string
    name: string
    type: 'EARNING' | 'DEDUCTION'
    amount: number
    yearToDate: number | null
  }[]
}

const Field = ({ label, value }: { label: string; value: string }) => (
  <div className="flex gap-3 py-[0.3rem] text-[0.8rem] leading-6">
    <dt className="w-[7.5rem] shrink-0 text-muted-foreground print:text-black/55">{label}</dt>
    <dd className="min-w-0 flex-1 font-medium">{value}</dd>
  </div>
)

/**
 * A payslip, laid out for reading on screen and for printing (DENDO,
 * 2026-10-15; redrawn 2026-10-16).
 *
 * Built as a document rather than a panel screen: a ruled frame, a letterhead,
 * the person's details, earnings beside deductions, and the net in figures and
 * in words. Raj's note on the first version was that it read as cramped, so
 * the rows breathe and every section is separated by a rule instead of by
 * whitespace alone — which is what makes a payslip look like a payslip rather
 * than a table someone exported.
 *
 * Every figure comes from the payslip itself; nothing here is computed from
 * the component library, because the payslip's own lines are what HR approved.
 *
 * Printing is handled by `printPayslip`, which flattens the dialog around this
 * and leaves everything inside untouched — so what prints is this, exactly.
 */
export const PayslipDocument = ({
  payslip,
  logoUrl,
}: {
  payslip: PayslipDocumentData
  /**
   * The organisation's current logo. Taken as data rather than read from a
   * store, so this stays a pure document.
   *
   * Note that it is the CURRENT logo, not the one in force when the payslip
   * was issued — everything else on a payslip is snapshotted, and this is the
   * deliberate exception: DENDO asked that changing the logo change it
   * everywhere, payslips included (2026-10-16).
   */
  logoUrl?: string | null
}) => {
  const earnings = payslip.lines.filter((line) => line.type === 'EARNING')
  const deductions = payslip.lines.filter((line) => line.type === 'DEDUCTION')
  const rows = Math.max(earnings.length, deductions.length, 1)
  /**
   * The year-to-date columns appear only when HR filled them in.
   *
   * DENDO began issuing payslips in October 2026, so for this first year the
   * figures are partial — Raj accepted that, and a column of blanks would be
   * worse than no column (2026-10-20).
   */
  const showYearToDate = payslip.lines.some((line) => line.yearToDate !== null)

  return (
    <div
      id="payslip-document"
      className="mx-auto w-full max-w-[46rem] border border-border bg-card text-foreground print:max-w-none print:border-black/25 print:bg-white print:text-black"
    >
      {/* ------------------------------------------------------ letterhead */}
      <header className="flex items-start gap-4 border-b border-border px-7 py-6 print:border-black/25 print:px-8">
        <img
          src={logoUrl ?? DEFAULT_LOGO}
          alt=""
          className="h-14 w-14 shrink-0 object-contain"
          onError={(event) => {
            const image = event.currentTarget
            if (image.src.endsWith(DEFAULT_LOGO)) return
            image.src = DEFAULT_LOGO
          }}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[1.15rem] font-semibold leading-tight tracking-[-0.01em]">
            {payslip.companyName}
          </p>
          {payslip.companyAddress ? (
            <p className="mt-1 max-w-[24rem] whitespace-pre-line text-xs leading-relaxed text-muted-foreground print:text-black/60">
              {payslip.companyAddress}
            </p>
          ) : null}
          {payslip.companySecondAddress ? (
            <p className="mt-1 max-w-[24rem] whitespace-pre-line text-xs leading-relaxed text-muted-foreground print:text-black/60">
              {payslip.companySecondAddress}
            </p>
          ) : null}
          {/* Statutory identifiers on one line, in the order an Indian payslip
              conventionally carries them. Each is left out while unset. */}
          {payslip.companyPan || payslip.companyGstin ? (
            <p className="mt-1 text-[0.68rem] leading-relaxed text-muted-foreground print:text-black/60">
              {[
                payslip.companyPan ? `PAN: ${payslip.companyPan}` : null,
                payslip.companyGstin ? `GSTIN: ${payslip.companyGstin}` : null,
              ].filter(Boolean).join('  |  ')}
            </p>
          ) : null}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground print:text-black/55">
            Payslip
          </p>
          <p className="mt-1 text-[1.05rem] font-semibold leading-tight">
            {formatMonth(payslip.month)}
          </p>
        </div>
      </header>

      {/* --------------------------------------------------------- details */}
      <section className="border-b border-border px-7 py-5 print:border-black/25 print:px-8">
        <dl className="grid gap-x-10 sm:grid-cols-2">
          <Field label="Name" value={payslip.employeeName} />
          <Field label="Employee code" value={payslip.employeeCode} />
          <Field label="Designation" value={payslip.designation ?? '—'} />
          <Field label="Department" value={payslip.department ?? '—'} />
          <Field label="Pay date" value={formatDate(payslip.payDate)} />
          <Field label="Paid by" value={payslip.paymentMode ?? '—'} />
          <Field label="Bank" value={payslip.bankName ?? '—'} />
          {/* Printed in full since 2026-10-23 (D124). It was the last four
              until then, on the reasoning that a payslip travels by email;
              DENDO decided the document is expected to carry the whole
              number, and a partial one is no use against a bank statement. */}
          <Field label="Account" value={payslip.bankAccount ?? '—'} />
          {/* Two references on the document, not three (Raj, 2026-10-26).
              The payslip's own PS- number is kept on the record so HR can
              quote any payslip, but printing it beside the payroll entry
              told the reader the same thing twice. The payroll entry is the
              one that means something to them: a PR- number when a monthly
              run produced it, its own PE- number when it was issued on its
              own. */}
          {/* A monthly run's number, or — for a payslip issued outside one —
              its own PE- number (Raj, 2026-10-26). Separate series, so a
              PR- number always means a real run. */}
          {payslip.payrollRunReference || payslip.payrollEntryReference ? (
            <Field
              label="Payroll entry"
              value={payslip.payrollRunReference || payslip.payrollEntryReference || '—'}
            />
          ) : null}
          {/* An intern's payslip does not print the journal entry number
              (DENDO, 2026-10-26). The accounting reference is DENDO's own
              record of how the pay was booked; it tells the intern nothing
              about what they were paid, and it is not theirs to need.
              Hidden on the document itself rather than on one view of it, so
              a PDF that HR downloads and sends carries no more than the
              intern would see in the app. HR still has it on the payroll run
              and on the payslip record. */}
          {payslip.journalEntryReference && payslip.employeeType !== 'INTERN' ? (
            <Field label="Journal entry" value={payslip.journalEntryReference} />
          ) : null}
        </dl>
      </section>

      {/* ------------------------------------------------------ the month */}
      {payslip.attendance ? (
        <section className="border-b border-border px-7 py-4 print:border-black/25 print:px-8">
          <dl className="flex flex-wrap gap-x-10 gap-y-2">
            {/*
              * Unmarked days are deliberately NOT printed (Raj, 2026-10-23).
              *
              * An unmarked day is one the attendance register has no record
              * for — not present, not absent, not leave, simply nothing. It
              * costs the employee nothing, because only loss-of-pay days are
              * deducted, so it is information for HR rather than for the
              * person being paid.
              *
              * It also contradicted the figure beside it: working days are
              * HR's figure for the run, while the unmarked count comes from
              * the calendar, so a payslip could read "Working 26, Unmarked
              * 27" and look as though it could not count. HR still sees it on
              * the payroll run and in the generate dialog, where it is useful
              * — it flags days nobody has recorded.
              */}
            {([
              ['Working days', payslip.attendance.workingDays],
              ['Payment days', payslip.attendance.paymentDays],
              ['Absent', payslip.attendance.absentDays],
              ['Loss of pay', payslip.attendance.lossOfPayDays],
            ] as const)
              // A figure HR did not fill in is left out rather than printed as
              // a zero nobody chose.
              .filter(([, value]) => value !== null && value !== undefined)
              .map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[0.65rem] uppercase tracking-wider text-muted-foreground print:text-black/55">
                    {label}
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
          </dl>
        </section>
      ) : null}

      {/* ------------------------------------------------------- breakdown */}
      <section className="px-7 py-5 print:px-8">
        <table className="w-full border-collapse text-[0.8rem]">
          <thead>
            <tr className="border-b border-border text-left print:border-black/25">
              <th className="w-[34%] pb-2.5 pr-3 font-semibold uppercase tracking-wider text-[0.65rem] text-muted-foreground print:text-black/55">
                Earnings
              </th>
              <th className="pb-2.5 pl-3 text-right font-semibold uppercase tracking-wider text-[0.65rem] text-muted-foreground print:text-black/55">
                Amount
              </th>
              {showYearToDate ? (
                <th className="pb-2.5 pl-3 text-right font-semibold uppercase tracking-wider text-[0.65rem] text-muted-foreground print:text-black/55">
                  Year to date
                </th>
              ) : null}
              <th className="w-[30%] border-l border-border pb-2.5 pl-6 pr-3 font-semibold uppercase tracking-wider text-[0.65rem] text-muted-foreground print:border-black/25 print:text-black/55">
                Deductions
              </th>
              <th className="pb-2.5 pl-3 text-right font-semibold uppercase tracking-wider text-[0.65rem] text-muted-foreground print:text-black/55">
                Amount
              </th>
              {showYearToDate ? (
                <th className="pb-2.5 pl-3 text-right font-semibold uppercase tracking-wider text-[0.65rem] text-muted-foreground print:text-black/55">
                  Year to date
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, index) => {
              const earning = earnings[index]
              const deduction = deductions[index]
              return (
                <tr key={index} className="align-top">
                  <td className="py-2 pr-3">{earning?.name ?? ''}</td>
                  <td className="py-2 pl-3 text-right tabular-nums">
                    {earning ? formatMoney(earning.amount) : ''}
                  </td>
                  {showYearToDate ? (
                    <td className="py-2 pl-3 text-right tabular-nums text-muted-foreground print:text-black/65">
                      {earning?.yearToDate !== null && earning?.yearToDate !== undefined
                        ? formatMoney(earning.yearToDate)
                        : ''}
                    </td>
                  ) : null}
                  <td className="border-l border-border py-2 pl-6 pr-3 print:border-black/25">
                    {deduction?.name ?? ''}
                  </td>
                  <td className="py-2 pl-3 text-right tabular-nums">
                    {deduction ? formatMoney(deduction.amount) : ''}
                  </td>
                  {showYearToDate ? (
                    <td className="py-2 pl-3 text-right tabular-nums text-muted-foreground print:text-black/65">
                      {deduction?.yearToDate !== null && deduction?.yearToDate !== undefined
                        ? formatMoney(deduction.yearToDate)
                        : ''}
                    </td>
                  ) : null}
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold print:border-black/25">
              <td className="pt-3 pr-3">Total earnings</td>
              <td className="pt-3 pl-3 text-right tabular-nums">
                {formatMoney(payslip.totalEarnings)}
              </td>
              {showYearToDate ? (
                <td className="pt-3 pl-3 text-right tabular-nums">
                  {payslip.grossYearToDate === null ? '' : formatMoney(payslip.grossYearToDate)}
                </td>
              ) : null}
              <td className="border-l border-border pt-3 pl-6 pr-3 print:border-black/25">
                Total deductions
              </td>
              <td className="pt-3 pl-3 text-right tabular-nums">
                {formatMoney(payslip.totalDeductions)}
              </td>
              {showYearToDate ? <td /> : null}
            </tr>
          </tfoot>
        </table>
      </section>

      {/* --------------------------------------------------------- net pay */}
      <section className="border-y border-border bg-muted/50 px-7 py-5 print:border-black/25 print:bg-transparent print:px-8">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <p className="text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground print:text-black/55">
            Net pay
          </p>
          <p className="text-[1.6rem] font-semibold leading-none tabular-nums">
            {formatMoney(payslip.netPay)}
          </p>
        </div>
        <p className="mt-2.5 text-[0.78rem] italic text-muted-foreground print:text-black/65">
          {amountInWords(payslip.netPay)}
        </p>
      </section>

      {/* ------------------------------------------------ leave summary */}
      {payslip.leaveLines.length > 0 ? (
        <section className="border-b border-border px-7 py-5 print:border-black/25 print:px-8">
          <p className="mb-2.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground print:text-black/55">
            Leave
          </p>
          <table className="w-full border-collapse text-[0.8rem]">
            <thead>
              <tr className="border-b border-border text-left print:border-black/25">
                <th className="pb-2 pr-3 font-medium">Type</th>
                <th className="pb-2 pl-3 text-right font-medium">Allocated</th>
                <th className="pb-2 pl-3 text-right font-medium">Used</th>
                <th className="pb-2 pl-3 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {payslip.leaveLines.map((line) => (
                <tr key={line.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-3">{line.label}</td>
                  <td className="py-1.5 pl-3 text-right tabular-nums">{line.allocated}</td>
                  <td className="py-1.5 pl-3 text-right tabular-nums">{line.used}</td>
                  <td className="py-1.5 pl-3 text-right font-medium tabular-nums">
                    {line.balance}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* ---------------------------------------------------------- footer */}
      <footer className="space-y-2 px-7 py-5 print:px-8">
        {payslip.footerNote ? (
          <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground print:text-black/65">
            {payslip.footerNote}
          </p>
        ) : null}
        <p className="text-[0.68rem] leading-relaxed text-muted-foreground print:text-black/50">
          This is a computer-generated payslip and needs no signature.
        </p>
      </footer>
    </div>
  )
}
