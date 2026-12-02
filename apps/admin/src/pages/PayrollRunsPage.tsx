import { type FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import {
  type PayrollRunStatus,
  useCreatePayrollRunMutation, usePayrollRunsQuery,
} from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { formatMoney } from '@/lib/utils'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'
import { TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

/** How each status reads, and how urgently. */
export const RUN_STATUS: Record<
  PayrollRunStatus,
  { label: string; variant: 'success' | 'secondary' | 'warning' | 'destructive' }
> = {
  DRAFT: { label: 'Draft', variant: 'warning' },
  REVIEWED: { label: 'Reviewed', variant: 'secondary' },
  APPROVED: { label: 'Approved', variant: 'success' },
  PAID: { label: 'Paid', variant: 'success' },
  CANCELLED: { label: 'Cancelled', variant: 'destructive' },
}

const thisMonth = () => new Date().toISOString().slice(0, 7)

/** The last day of a `YYYY-MM`, which is the usual pay date. */
const lastDayOf = (month: string) => {
  const [year, m] = month.split('-').map(Number)
  if (!year || !m) return `${month}-28`
  return new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10)
}

const MONTH_LABEL = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  })

/**
 * The monthly payroll dashboard (DENDO, 2026-10-22).
 *
 * One run covers one month for everybody. The list is deliberately the totals
 * and nothing else — which month, where it stands, how many people, what it
 * comes to — because the figures per person belong on the run itself.
 */
export const PayrollRunsPage = () => {
  const { data, isLoading, isError, refetch } = usePayrollRunsQuery({})
  const [createRun, { isLoading: isCreating }] = useCreatePayrollRunMutation()

  const [opening, setOpening] = useState(false)
  const [month, setMonth] = useState(thisMonth)
  const [payDate, setPayDate] = useState(() => lastDayOf(thisMonth()))
  const [workingDays, setWorkingDays] = useState('26')
  const [note, setNote] = useState('')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const open = () => {
    setError(null)
    const m = thisMonth()
    setMonth(m)
    setPayDate(lastDayOf(m))
    setWorkingDays('26')
    setNote('')
    setOpening(true)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      await createRun({
        month,
        payDate,
        workingDays: Number(workingDays || 0),
        ...(note ? { note } : {}),
      }).unwrap()
      setOpening(false)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <div>
      <div className="mb-4">
        <p className="max-w-3xl text-sm text-muted-foreground">
          One run per month, covering everybody. You set the month&rsquo;s working days, correct
          anything the records got wrong, and a Super Admin approves it — only then can payslips
          and the accounting entry be made.
        </p>
      </div>

      <TablePanel
        title="Monthly runs"
        count={data?.length}
        action={
          <Button onClick={open}>
            <Plus className="h-4 w-4" />
            New payroll run
          </Button>
        }
      >
        <THead>
          <TR>
            <TH>Reference</TH>
            <TH>Month</TH>
            <TH>Status</TH>
            <TH className="text-right">People</TH>
            <TH className="text-right">Working days</TH>
            <TH className="text-right">Net payable</TH>
            <TH>Entry</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.length}
            colSpan={8}
            emptyTitle="No payroll runs yet"
            emptyDescription="Open one for this month to see everybody's figures from the records."
            onRetry={refetch}
          >
            {data?.map((run) => (
              <TR key={run.id}>
                <TD className="font-medium">
                  <Link className="underline-offset-2 hover:underline" to={`/payroll/runs/${run.id}`}>
                    {run.reference}
                  </Link>
                </TD>
                <TD>{MONTH_LABEL(run.month)}</TD>
                <TD>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant={RUN_STATUS[run.status].variant}>
                      {RUN_STATUS[run.status].label}
                    </Badge>
                    {run.needsReapproval ? (
                      <Badge variant="warning">Changed since review</Badge>
                    ) : null}
                    {run.blockingCount > 0 ? (
                      <Badge variant="destructive">
                        {run.blockingCount} to resolve
                      </Badge>
                    ) : null}
                  </div>
                </TD>
                <TD className="text-right">{run.people}</TD>
                <TD className="text-right">{run.workingDays}</TD>
                <TD className="text-right font-medium">{formatMoney(run.totalNet)}</TD>
                <TD>
                  {run.journalEntry ? (
                    <span className="text-sm">{run.journalEntry.reference}</span>
                  ) : (
                    <span className="text-sm text-muted-foreground">—</span>
                  )}
                </TD>
                <TD className="text-right">
                  <Link
                    to={`/payroll/runs/${run.id}`}
                    className="text-sm font-medium text-primary underline-offset-2 hover:underline"
                  >
                    Open
                  </Link>
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <Dialog
        open={opening}
        onClose={() => setOpening(false)}
        title="New payroll run"
        description="Everybody active is included. You can exclude somebody once it is open, with a reason."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="run-month">Month being paid for</Label>
              <Input
                id="run-month" type="month" required value={month}
                onChange={(e) => {
                  setMonth(e.target.value)
                  if (e.target.value) setPayDate(lastDayOf(e.target.value))
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="run-pay-date">Pay date</Label>
              <Input
                id="run-pay-date" type="date" required value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="run-working-days">Working days this month</Label>
            <Input
              id="run-working-days" type="number" required min="0.5" max="366" step="0.5"
              value={workingDays}
              onChange={(e) => setWorkingDays(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Applies to everybody, and you can change it for one person afterwards — somebody
              who joined mid-month has fewer. This is also what a day of loss of pay is worth:
              the monthly figure divided by these days.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="run-note">Note (optional)</Label>
            <Input
              id="run-note" maxLength={300} value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpening(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating}>
              {isCreating ? 'Opening…' : 'Open the run'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}
