import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, FileText, Pencil } from 'lucide-react'
import {
  type PayrollRun, type PayrollRunLine,
  useApprovePayrollRunMutation, useCancelPayrollRunMutation,
  useGenerateRunPayslipsMutation, useIssueRunPayslipsMutation,
  useJournalEntryQuery, useMarkPayrollRunPaidMutation,
  usePayrollRunQuery, useRecalculatePayrollRunMutation, useReviewPayrollRunMutation,
  useRunLinePayslipQuery, useSetRunWorkingDaysMutation, useUpdateRunLineMutation,
} from '@/features/payroll/payrollApi'
import { PayslipDocument } from '@/components/PayslipDocument'
import { useBrandLogo } from '@/components/BrandLogo'
import { parseApiError } from '@/lib/apiError'
import { formatMoney } from '@/lib/utils'
import { Badge, Button, Card, CardContent, ErrorState, Input, Label, Spinner } from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'
import { Table, TablePanel, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { RUN_STATUS } from './PayrollRunsPage'

/** Why a line cannot be paid, in words HR can act on. */
const PROBLEM: Record<string, string> = {
  NO_SALARY: 'No monthly figure on record',
  NO_BREAKDOWN: 'No salary structure assigned',
  WORKING_DAYS_NOT_SET: 'Working days not set',
  NO_WORKING_DAYS: 'Loss of pay with no working days to price it against',
  LOP_EXCEEDS_WORKING_DAYS: 'More loss-of-pay days than working days',
  NEGATIVE_NET: 'Deductions come to more than the earnings',
}

const DAY_FIELDS = [
  { key: 'workingDays', label: 'Working days' },
  { key: 'workedDays', label: 'Worked' },
  { key: 'paidLeaveDays', label: 'Paid leave' },
  { key: 'lopDays', label: 'Loss of pay' },
  { key: 'absentDays', label: 'Absent' },
  { key: 'unmarkedDays', label: 'Unmarked' },
] as const

const MONTH_LABEL = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  })

/**
 * One payroll run (DENDO, 2026-10-22).
 *
 * The page is built around one distinction: a figure taken from the records
 * and a figure HR typed are not the same thing, and must not look the same.
 * An overridden figure is marked, and the reason HR gave is on the line
 * rather than buried in an audit log nobody opens.
 *
 * Every mutation returns the whole run, because any of them can move the
 * totals or the status — a partial refresh would leave the page disagreeing
 * with itself.
 */
export const PayrollRunDetailPage = () => {
  const { runId = '' } = useParams()
  const { data: run, isLoading, isError, refetch } = usePayrollRunQuery(runId, { skip: !runId })

  const [review] = useReviewPayrollRunMutation()
  const [approve] = useApprovePayrollRunMutation()
  const [markPaid] = useMarkPayrollRunPaidMutation()
  const [recalculate, { isLoading: isRecalculating }] = useRecalculatePayrollRunMutation()
  const [generatePayslips, { isLoading: isGenerating }] = useGenerateRunPayslipsMutation()
  const [issuePayslips, { isLoading: isIssuing }] = useIssueRunPayslipsMutation()
  const [cancelRun] = useCancelPayrollRunMutation()
  const [setWorkingDays] = useSetRunWorkingDaysMutation()

  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editingLine, setEditingLine] = useState<PayrollRunLine | null>(null)
  const [viewingLine, setViewingLine] = useState<PayrollRunLine | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [changingDays, setChangingDays] = useState(false)
  const [issuing, setIssuing] = useState(false)

  const act = async (what: () => Promise<unknown>, message?: string) => {
    setActionError(null)
    setNotice(null)
    try {
      await what()
      if (message) setNotice(message)
    } catch (caught) {
      setActionError(parseApiError(caught).message)
    }
  }

  if (isLoading) return <div className="flex justify-center p-12"><Spinner /></div>
  if (isError || !run) {
    return <ErrorState message="That payroll run could not be loaded." onRetry={refetch} />
  }

  const editable = run.status === 'DRAFT' || run.status === 'REVIEWED'
  const paying = run.lines.filter((l) => !l.isExcluded)

  return (
    <div className="space-y-6">
      <Link
        to="/payroll/runs"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        All payroll runs
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            {run.reference}
            <span className="ml-2 font-normal text-muted-foreground">
              {MONTH_LABEL(run.month)}
            </span>
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant={RUN_STATUS[run.status].variant}>
              {RUN_STATUS[run.status].label}
            </Badge>
            {run.needsReapproval ? (
              <Badge variant="warning">Changed after it was reviewed</Badge>
            ) : null}
            {run.blockingCount > 0 ? (
              <Badge variant="destructive">{run.blockingCount} line(s) to resolve</Badge>
            ) : null}
            <span className="text-sm text-muted-foreground">
              Monthly · paid {run.payDate} · {run.workingDays} working days
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {editable ? (
            <>
              <Button
                variant="outline" size="sm" disabled={isRecalculating}
                onClick={() => act(() => recalculate(run.id).unwrap(), 'Re-read from the records.')}
              >
                {isRecalculating ? 'Re-reading…' : 'Re-read the records'}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setChangingDays(true)}>
                Working days
              </Button>
            </>
          ) : null}
          {run.status === 'DRAFT' ? (
            <Button size="sm" onClick={() => act(() => review(run.id).unwrap(), 'Marked reviewed.')}>
              Mark reviewed
            </Button>
          ) : null}
          {run.status === 'REVIEWED' ? (
            <Button size="sm" onClick={() => act(() => approve(run.id).unwrap(), 'Approved.')}>
              Approve (Super Admin)
            </Button>
          ) : null}
          {/* No "Make the journal entry" button any more: the entry is made
              with the run and rebuilt as it changes (DENDO, 2026-10-26), so
              there is nothing left to press. */}
          {run.status === 'APPROVED' ? (
            <Button
              size="sm" disabled={isGenerating}
              onClick={() =>
                act(async () => {
                  const result = await generatePayslips(run.id).unwrap()
                  setNotice(
                    `${result.created} payslip(s) generated as drafts` +
                      (result.skipped.length ? `, ${result.skipped.length} already existed` : '') +
                      '. Issue them from the Payslips tab.',
                  )
                })
              }
            >
              {isGenerating ? 'Generating…' : 'Generate payslips'}
            </Button>
          ) : null}
          {/* One act rather than one per person (Raj, 2026-10-23), and still
              deliberate — this is what lets the employee read their payslip. */}
          {(run.status === 'APPROVED' || run.status === 'PAID')
            && paying.some((l) => l.payslipId) ? (
            <Button
              variant="outline" size="sm" disabled={isIssuing}
              onClick={() => setIssuing(true)}
            >
              {isIssuing ? 'Issuing…' : 'Issue all payslips'}
            </Button>
          ) : null}
          {run.status === 'APPROVED' && paying.every((l) => l.payslipId) ? (
            <Button
              size="sm"
              onClick={() => act(() => markPaid(run.id).unwrap(), 'Marked paid.')}
            >
              Mark paid (Super Admin)
            </Button>
          ) : null}
          {run.status !== 'PAID' && run.status !== 'CANCELLED' ? (
            <Button variant="outline" size="sm" onClick={() => setCancelling(true)}>
              Cancel run
            </Button>
          ) : null}
        </div>
      </div>

      {actionError ? <FormError message={actionError} /> : null}
      {notice ? (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
          {notice}
        </div>
      ) : null}

      {run.status === 'APPROVED' ? (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Approved, so no figure here can change. Approving did not pay anybody and neither does
          the journal entry — marking the run paid is a separate step, once the money has gone.
        </p>
      ) : null}
      {run.status === 'CANCELLED' ? (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Cancelled{run.cancelReason ? `: ${run.cancelReason}` : ''}. The month is free for
          another run.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          { label: 'Gross earnings', value: run.totalGross },
          { label: 'Loss of pay', value: run.totalLop },
          { label: 'Total deductions', value: run.totalDeductions },
          { label: 'Net payable', value: run.totalNet },
        ].map((total) => (
          <Card key={total.label}>
            <CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">{total.label}</p>
              <p className="mt-1 text-xl font-semibold">{formatMoney(total.value)}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <section>
        <h2 className="mb-3 text-lg font-semibold">
          People in this run
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {paying.length} being paid
            {run.lines.length - paying.length > 0
              ? `, ${run.lines.length - paying.length} excluded`
              : ''}
          </span>
        </h2>

        <Table>
          <THead>
            <TR>
              <TH>Person</TH>
              <TH className="text-right">Working</TH>
              <TH className="text-right">LOP</TH>
              <TH className="text-right">Payable</TH>
              <TH className="text-right">Monthly</TH>
              <TH className="text-right">Gross</TH>
              <TH className="text-right">Deductions</TH>
              <TH className="text-right">Net</TH>
              <TH>Payslip</TH>
              <TH className="text-right">Edit</TH>
            </TR>
          </THead>
          <TBody>
            {run.lines.map((line) => (
              <TR key={line.id} className={line.isExcluded ? 'opacity-60' : undefined}>
                <TD>
                  <div className="font-medium">{line.employeeName}</div>
                  <div className="text-xs text-muted-foreground">
                    {line.employeeCode} ·{' '}
                    {line.employeeType === 'INTERN' ? 'Intern' : 'Full-time'}
                    {line.department ? ` · ${line.department}` : ''}
                  </div>
                  {line.isExcluded ? (
                    <Badge variant="secondary" className="mt-1">
                      Excluded{line.excludeReason ? `: ${line.excludeReason}` : ''}
                    </Badge>
                  ) : null}
                  {line.validationCodes.length > 0 && !line.isExcluded ? (
                    <ul className="mt-1 space-y-0.5">
                      {line.validationCodes.map((code) => (
                        <li key={code} className="text-xs text-destructive">
                          {PROBLEM[code] ?? code}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </TD>
                {(['workingDays', 'lopDays'] as const).map((field) => (
                  <TD key={field} className="text-right">
                    {line[field]}
                    {line.overriddenFields.includes(field) ? (
                      <span
                        className="ml-1 text-xs text-primary"
                        title="Typed by HR, not taken from the records"
                      >
                        edited
                      </span>
                    ) : null}
                  </TD>
                ))}
                <TD className="text-right">{line.payableDays}</TD>
                <TD className="text-right">{formatMoney(line.monthlyGross)}</TD>
                <TD className="text-right">{formatMoney(line.grossEarnings)}</TD>
                <TD className="text-right">
                  {formatMoney(line.totalDeductions)}
                  {line.lopAmount > 0 ? (
                    <div className="text-xs text-muted-foreground">
                      incl. {formatMoney(line.lopAmount)} LOP
                    </div>
                  ) : null}
                </TD>
                <TD className="text-right font-medium">{formatMoney(line.netPay)}</TD>
                {/* Openable in both states (Raj, 2026-10-22): once it is
                    generated this is the document itself, and before that a
                    preview of the one this line will produce, so a month can
                    be checked before anything is issued. */}
                <TD>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-auto px-1 py-0.5 text-sm text-primary"
                    aria-label={`${line.payslipId ? 'View' : 'Preview'} the payslip for ${line.employeeName}`}
                    onClick={() => setViewingLine(line)}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {line.payslipId ? 'Generated' : 'Preview'}
                  </Button>
                </TD>
                <TD className="text-right">
                  <Button
                    variant="outline" size="sm" disabled={!editable}
                    aria-label={`Edit ${line.employeeName}`}
                    onClick={() => setEditingLine(line)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </section>

      {run.journalEntry ? <JournalEntryCard runId={run.id} /> : null}

      {editingLine ? (
        <EditLineDialog
          line={editingLine}
          onClose={() => setEditingLine(null)}
        />
      ) : null}

      {viewingLine ? (
        <LinePayslipDialog line={viewingLine} onClose={() => setViewingLine(null)} />
      ) : null}

      <WorkingDaysDialog
        open={changingDays}
        run={run}
        onClose={() => setChangingDays(false)}
        onSave={(workingDays) =>
          act(
            () => setWorkingDays({ id: run.id, workingDays }).unwrap(),
            'Working days changed, and every line re-priced.',
          )
        }
      />

      <IssueAllDialog
        open={issuing}
        people={paying.filter((l) => l.payslipId).length}
        onClose={() => setIssuing(false)}
        onConfirm={() =>
          act(async () => {
            const result = await issuePayslips(run.id).unwrap()
            setNotice(
              result.issued === 0
                ? `Nothing to issue — all ${result.alreadyIssued} were already out.`
                : `${result.issued} payslip(s) issued. Those people can now see theirs.`,
            )
          })
        }
      />

      <CancelDialog
        open={cancelling}
        reference={run.reference}
        onClose={() => setCancelling(false)}
        onConfirm={(reason) => act(() => cancelRun({ id: run.id, reason }).unwrap())}
      />
    </div>
  )
}

/**
 * The payslip for one person — the real one, or a preview of it.
 *
 * Fetched when the dialog opens rather than with the run, because a run of a
 * hundred people would otherwise carry a hundred payslips nobody asked for.
 *
 * A preview is labelled as one. It is built by the same code that generates
 * the real payslip, so it is not an approximation — but it has not been
 * issued, and a document that looks issued when it is not is the kind of
 * thing somebody emails by mistake.
 */
const LinePayslipDialog = ({
  line,
  onClose,
}: {
  line: PayrollRunLine
  onClose: () => void
}) => {
  const { data, isFetching, isError, refetch } = useRunLinePayslipQuery(line.id)
  const logoUrl = useBrandLogo()

  return (
    <Dialog
      open
      onClose={onClose}
      size="wider"
      title={`Payslip — ${line.employeeName}`}
      description={
        data?.isPreview === false
          ? 'The payslip as it was generated. Issue it from the Payslips tab.'
          : 'A preview of the payslip this line will produce. Nothing has been generated or issued yet.'
      }
    >
      {isFetching ? (
        <div className="flex justify-center p-10"><Spinner /></div>
      ) : isError || !data ? (
        <ErrorState message="That payslip could not be loaded." onRetry={refetch} />
      ) : (
        <div className="space-y-3">
          {data.isPreview ? (
            <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
              Preview — not issued. The journal entry reference is blank until the entry is
              made, and the figures follow this run until it is approved.
            </p>
          ) : null}
          <div className="max-h-[70vh] overflow-y-auto rounded-lg border border-border">
            <PayslipDocument payslip={data.payslip} logoUrl={logoUrl} />
          </div>
        </div>
      )}
    </Dialog>
  )
}

/** The accounting entry, once it has been made. */
const JournalEntryCard = ({ runId }: { runId: string }) => {
  const { data: entry } = useJournalEntryQuery(runId)
  if (!entry) return null

  return (
    <TablePanel
      title="Journal entry"
      action={
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">
            {entry.reference} · {entry.entryDate}
          </span>
          {entry.isBalanced ? (
            <Badge variant="success">Balanced</Badge>
          ) : (
            <Badge variant="destructive">Does not balance</Badge>
          )}
          <a
            className="text-sm text-primary underline-offset-2 hover:underline"
            href={`/api/v1/payroll/runs/${runId}/journal-entry.csv`}
          >
            Download CSV
          </a>
        </div>
      }
    >
        <THead>
          <TR>
            <TH>Account</TH>
            <TH>Code</TH>
            <TH className="text-right">Debit</TH>
            <TH className="text-right">Credit</TH>
          </TR>
        </THead>
        <TBody>
          {entry.lines.map((line) => (
            <TR key={line.id}>
              <TD className="font-medium">{line.accountName}</TD>
              <TD>{line.accountCode ?? '—'}</TD>
              <TD className="text-right">{line.debit ? formatMoney(line.debit) : ''}</TD>
              <TD className="text-right">{line.credit ? formatMoney(line.credit) : ''}</TD>
            </TR>
          ))}
          <TR>
            <TD className="font-semibold">Total</TD>
            <TD />
            <TD className="text-right font-semibold">{formatMoney(entry.totalDebit)}</TD>
            <TD className="text-right font-semibold">{formatMoney(entry.totalCredit)}</TD>
          </TR>
        </TBody>
    </TablePanel>
  )
}

/**
 * Correcting one person, with the reason the server insists on.
 *
 * The reason field is not politeness: who changed what and when is in the
 * database anyway, and the reason is the only part that is not.
 */
const EditLineDialog = ({
  line,
  onClose,
}: {
  line: PayrollRunLine
  onClose: () => void
}) => {
  const [updateLine, { isLoading }] = useUpdateRunLineMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [reason, setReason] = useState('')
  const [days, setDays] = useState<Record<string, string>>(() =>
    Object.fromEntries(DAY_FIELDS.map((f) => [f.key, String(line[f.key])])),
  )
  const [gross, setGross] = useState(String(line.monthlyGross))
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(line.components.map((c) => [c.name, String(c.amount)])),
  )

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)

    const body: Record<string, unknown> = { reason }
    for (const field of DAY_FIELDS) {
      const value = Number(days[field.key] ?? 0)
      if (value !== line[field.key]) body[field.key] = value
    }
    if (Number(gross) !== line.monthlyGross) body.monthlyGross = Number(gross)

    const changedComponents = line.components
      .filter((c) => Number(amounts[c.name] ?? c.amount) !== c.amount)
      .map((c) => ({ name: c.name, amount: Number(amounts[c.name] ?? c.amount) }))
    if (changedComponents.length) body.components = changedComponents

    try {
      await updateLine({ lineId: line.id, body }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="wide"
      title={`Correct ${line.employeeName}`}
      description="Change only what the records got wrong. Everything you leave alone stays as the records have it, and is re-read if the run is recalculated."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {DAY_FIELDS.map((field) => (
            <div key={field.key} className="space-y-1.5">
              <Label htmlFor={`line-${field.key}`}>
                {field.label}
                {line.overriddenFields.includes(field.key) ? (
                  <span className="ml-1 text-xs font-normal text-primary">edited</span>
                ) : null}
              </Label>
              <Input
                id={`line-${field.key}`} type="number" min="0" max="366" step="0.5"
                value={days[field.key] ?? ''}
                onChange={(e) => setDays({ ...days, [field.key]: e.target.value })}
              />
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="line-gross">Monthly salary or stipend (₹)</Label>
          <Input
            id="line-gross" type="number" min="0" step="0.01" value={gross}
            onChange={(e) => setGross(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            A day of loss of pay is this divided by the working days above — so{' '}
            {line.workingDays > 0
              ? formatMoney(Number(gross || 0) / Number(days.workingDays || line.workingDays))
              : '—'}{' '}
            a day.
          </p>
        </div>

        <div className="space-y-2">
          <Label>The breakdown for this month</Label>
          <p className="text-xs text-muted-foreground">
            Changing an amount here applies to this month only. The salary structure and the
            component library are both left alone.
          </p>
          <div className="space-y-2">
            {line.components.map((component) => (
              <div
                key={component.id}
                className="grid grid-cols-[1fr_9rem] items-center gap-2"
              >
                <span className="text-sm">
                  {component.name}
                  {component.type === 'DEDUCTION' ? (
                    <span className="ml-1 text-xs text-muted-foreground">(deduction)</span>
                  ) : null}
                  {component.isOverridden ? (
                    <span className="ml-1 text-xs text-primary">edited</span>
                  ) : null}
                </span>
                <Input
                  aria-label={`Amount for ${component.name}`}
                  type="number" min="0" step="0.01"
                  value={amounts[component.name] ?? ''}
                  onChange={(e) =>
                    setAmounts({ ...amounts, [component.name]: e.target.value })
                  }
                />
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="line-reason">Why (required)</Label>
          <Input
            id="line-reason" required minLength={3} maxLength={300} value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Joined on the 15th, so twelve working days"
          />
        </div>

        {line.overrides.length > 0 ? (
          <div className="rounded-md border p-3">
            <p className="mb-2 text-sm font-medium">What has already been changed</p>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {line.overrides.map((override) => (
                <li key={override.id}>
                  <span className="font-medium text-foreground">{override.field}</span>{' '}
                  {override.previousValue} → {override.newValue} — {override.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <FormError message={error?.message} fields={error?.fields} />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Save the correction</Button>
        </div>
      </form>
    </Dialog>
  )
}

const WorkingDaysDialog = ({
  open,
  run,
  onClose,
  onSave,
}: {
  open: boolean
  run: PayrollRun
  onClose: () => void
  onSave: (workingDays: number) => Promise<void>
}) => {
  const [value, setValue] = useState(String(run.workingDays))

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Working days this month"
      description="Applies to everybody except the people whose working days you have already set by hand — those keep yours."
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          await onSave(Number(value))
          onClose()
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="run-days">Working days</Label>
          <Input
            id="run-days" type="number" required min="0.5" max="366" step="0.5"
            value={value} onChange={(e) => setValue(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            This is also the divisor for loss of pay, so changing it re-prices every unpaid day
            in the run.
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit">Save and re-price</Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Issuing every payslip at once.
 *
 * Confirmed rather than immediate, and the confirmation names how many people
 * will be able to see their pay as a result — which is the part that cannot
 * be undone, since an issued payslip is locked.
 */
const IssueAllDialog = ({
  open,
  people,
  onClose,
  onConfirm,
}: {
  open: boolean
  people: number
  onClose: () => void
  onConfirm: () => Promise<void>
}) => (
  <Dialog
    open={open}
    onClose={onClose}
    title={`Issue ${people} payslip${people === 1 ? '' : 's'}?`}
    description="Each of these people will be able to see and download their payslip straight away, and an issued payslip is locked — it cannot be edited or withdrawn."
  >
    <div className="flex justify-end gap-2">
      <Button variant="outline" onClick={onClose}>Not yet</Button>
      <Button
        onClick={async () => {
          await onConfirm()
          onClose()
        }}
      >
        Issue them
      </Button>
    </div>
  </Dialog>
)

const CancelDialog = ({
  open,
  reference,
  onClose,
  onConfirm,
}: {
  open: boolean
  reference: string
  onClose: () => void
  onConfirm: (reason: string) => Promise<void>
}) => {
  const [reason, setReason] = useState('')

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Cancel ${reference}?`}
      description="The run is kept rather than deleted, so the month's history stays honest — and the month is then free for another run."
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault()
          await onConfirm(reason)
          onClose()
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="cancel-reason">Why (required)</Label>
          <Input
            id="cancel-reason" required minLength={3} maxLength={300} value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. The working days were wrong"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Keep it</Button>
          <Button type="submit" variant="destructive">Cancel the run</Button>
        </div>
      </form>
    </Dialog>
  )
}
