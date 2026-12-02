import { type FormEvent, useState } from 'react'
import {
  useAttendanceRequestsQuery, useDecideAttendanceRequestMutation,
  useDecideAttendanceRequestsMutation, type AttendanceRequestRow,
} from '@/features/attendance/attendanceApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatTime } from '@/lib/utils'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_VARIANT = {
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'destructive', CANCELLED: 'secondary',
} as const

export const AttendanceRequestsPage = () => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const [decision, setDecision] = useState<{ row: AttendanceRequestRow; action: 'APPROVE' | 'REJECT' } | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [bulk, setBulk] = useState<{ scope: 'selected' | 'all'; action: 'APPROVE' | 'REJECT' } | null>(null)

  const { data, isLoading, isError, refetch } = useAttendanceRequestsQuery({ page, pageSize: 25 })
  // "All pending" must count pending requests, not rows. The list is unfiltered
  // — it shows decided ones too — so its total would overstate what the button
  // is about to do.
  const { data: pendingPage } = useAttendanceRequestsQuery({ page: 1, pageSize: 1, status: 'PENDING' })
  const pendingTotal = pendingPage?.meta.total ?? 0

  const rows = data?.data ?? []
  // Only pending rows can be decided, so only those are selectable — ticking a
  // row that is already approved would promise something the button cannot do.
  const pending = rows.filter((r) => r.status === 'PENDING')
  const visibleSelected = selected.filter((id) => pending.some((r) => r.id === id))
  const allPendingTicked = pending.length > 0 && visibleSelected.length === pending.length
  const canDecide = isOrgWide

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    )

  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">
        Approving a request writes or amends the attendance record and marks it as a manual
        entry — the only way a time the employee did not punch is recorded.
      </p>

      {canDecide && pending.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm" disabled={visibleSelected.length === 0}
            onClick={() => setBulk({ scope: 'selected', action: 'APPROVE' })}
          >
            Approve selected ({visibleSelected.length})
          </Button>
          <Button
            size="sm" variant="outline" disabled={visibleSelected.length === 0}
            onClick={() => setBulk({ scope: 'selected', action: 'REJECT' })}
          >
            Reject selected ({visibleSelected.length})
          </Button>
          <Button
            size="sm" variant="outline" disabled={pendingTotal === 0}
            onClick={() => setBulk({ scope: 'all', action: 'APPROVE' })}
          >
            Approve all pending ({pendingTotal})
          </Button>
          <span className="text-xs text-muted-foreground">
            “All pending” reaches every open request, not just this page.
          </span>
        </div>
      ) : null}

      <TablePanel
        title="Correction requests"
        count={data?.meta.total}
        footer={data ? (
            <Pagination
              page={data.meta.page} pageSize={data.meta.pageSize}
              total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
            />
        ) : null}
      >
        <THead>
          <TR>
            {canDecide ? (
              <TH className="w-8">
                <input
                  type="checkbox" aria-label="Select all pending on this page"
                  checked={allPendingTicked}
                  disabled={pending.length === 0}
                  onChange={() => setSelected(allPendingTicked ? [] : pending.map((r) => r.id))}
                />
              </TH>
            ) : null}
            <TH>Work date</TH>
            <TH>Type</TH>
            <TH>Requested</TH>
            <TH>Reason</TH>
            <TH>Status</TH>
            {canDecide ? <TH className="text-right">Decision</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length}
            colSpan={canDecide ? 7 : 5}
            emptyTitle="No correction requests"
            emptyDescription="Employees raise these when a punch is missing or wrong."
            onRetry={refetch}
          >
            {rows.map((row) => (
              <TR key={row.id}>
                {canDecide ? (
                  <TD>
                    {row.status === 'PENDING' ? (
                      <input
                        type="checkbox"
                        aria-label={`Select correction for ${formatDate(row.workDate)}`}
                        checked={selected.includes(row.id)}
                        onChange={() => toggle(row.id)}
                      />
                    ) : null}
                  </TD>
                ) : null}
                <TD className="whitespace-nowrap font-medium">{formatDate(row.workDate)}</TD>
                <TD className="text-sm text-muted-foreground">
                  {row.type === 'CORRECTION' ? 'Correction' : 'Manual attendance'}
                </TD>
                <TD className="whitespace-nowrap text-sm">
                  {row.requestedCheckInAt ? <p>In: {formatTime(row.requestedCheckInAt)}</p> : null}
                  {row.requestedCheckOutAt ? <p>Out: {formatTime(row.requestedCheckOutAt)}</p> : null}
                </TD>
                <TD className="max-w-sm text-sm">{row.reason}</TD>
                <TD>
                  <Badge variant={STATUS_VARIANT[row.status]}>{row.status.toLowerCase()}</Badge>
                  {row.rejectionReason ? (
                    <p className="mt-1 text-xs text-muted-foreground">{row.rejectionReason}</p>
                  ) : null}
                </TD>
                {canDecide ? (
                  <TD className="text-right">
                    {row.status === 'PENDING' ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline"
                          onClick={() => setDecision({ row, action: 'REJECT' })}>
                          Reject
                        </Button>
                        <Button size="sm" onClick={() => setDecision({ row, action: 'APPROVE' })}>
                          Approve
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {row.decisionAt ? formatDate(row.decisionAt) : '—'}
                      </span>
                    )}
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <DecisionDialog decision={decision} onClose={() => setDecision(null)} />
      <BulkDecisionDialog
        bulk={bulk}
        count={bulk?.scope === 'selected' ? visibleSelected.length : pendingTotal}
        requestIds={visibleSelected}
        onClose={(decided) => { setBulk(null); if (decided) setSelected([]) }}
      />
    </div>
  )
}

const DecisionDialog = ({
  decision, onClose,
}: {
  decision: { row: AttendanceRequestRow; action: 'APPROVE' | 'REJECT' } | null
  onClose: () => void
}) => {
  const [decide, { isLoading }] = useDecideAttendanceRequestMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!decision) return
    setError(null)
    const reason = String(new FormData(event.currentTarget).get('rejectionReason') || '')
    try {
      await decide({
        id: decision.row.id,
        decision: decision.action,
        rejectionReason: reason || undefined,
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const approving = decision?.action === 'APPROVE'

  return (
    <Dialog
      open={Boolean(decision)} onClose={onClose}
      title={approving ? 'Approve correction' : 'Reject correction'}
      description={decision ? `${formatDate(decision.row.workDate)} · ${decision.row.reason}` : undefined}
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {approving ? (
          <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
            The attendance record will be created or updated with the requested times and
            marked as a manual entry.
          </p>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="rejectionReason">Reason (optional)</Label>
            <Input id="rejectionReason" name="rejectionReason" autoFocus
              placeholder="e.g. No supporting evidence" />
            <p className="text-xs text-muted-foreground">
              Shown to the employee with the decision.
            </p>
          </div>
        )}
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={approving ? 'default' : 'destructive'} disabled={isLoading}>
            {approving ? 'Approve' : 'Reject'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Confirms deciding several correction requests at once.
 *
 * Heavier than clearing flags: approving writes or amends an attendance record
 * and notifies each employee, and none of that can be taken back from here. So
 * the count is stated, and "all pending" says plainly that it reaches rows
 * this page does not show.
 */
const BulkDecisionDialog = ({
  bulk, count, requestIds, onClose,
}: {
  bulk: { scope: 'selected' | 'all'; action: 'APPROVE' | 'REJECT' } | null
  count: number
  requestIds: string[]
  onClose: (decided: boolean) => void
}) => {
  const [decideMany, { isLoading }] = useDecideAttendanceRequestsMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [outcome, setOutcome] = useState<{ decided: number; skipped: number; remaining: number } | null>(null)

  const approving = bulk?.action === 'APPROVE'

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!bulk) return
    setError(null)
    const reason = String(new FormData(event.currentTarget).get('rejectionReason') || '') || undefined
    try {
      const result = await decideMany({
        ...(bulk.scope === 'all' ? { all: true as const } : { requestIds }),
        decision: bulk.action,
        rejectionReason: reason,
      }).unwrap()
      setOutcome(result)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  /** `decided` says whether anything actually happened — cancelling must not
   *  throw away ticks the admin spent time making. */
  const close = (decided: boolean) => { setOutcome(null); setError(null); onClose(decided) }

  return (
    <Dialog
      open={Boolean(bulk)} onClose={() => close(false)}
      title={approving ? 'Approve corrections' : 'Reject corrections'}
      description={
        bulk?.scope === 'all'
          ? `Every pending request (${count}), including any on other pages. This cannot be undone.`
          : `${count} request(s). This cannot be undone.`
      }
    >
      {outcome === null ? (
        <form onSubmit={onSubmit} className="space-y-4">
          {approving ? (
            <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
              Each approval writes or amends that day's attendance and marks it a manual entry.
              The employee is notified.
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="bulk-reason">Reason</Label>
              <Input
                id="bulk-reason" name="rejectionReason" autoFocus
                placeholder="e.g. Raised after the cut-off"
              />
              <p className="text-xs text-muted-foreground">
                Sent to every employee whose request this rejects, so write it for all of them.
              </p>
            </div>
          )}
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" disabled={isLoading || count === 0}>
              {approving ? 'Approve' : 'Reject'} {count}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">
            {outcome.decided} decided
            {outcome.skipped > 0 ? `, ${outcome.skipped} skipped as already decided` : ''}.
            {outcome.remaining > 0 ? ` ${outcome.remaining} still pending.` : ' Nothing left pending.'}
          </p>
          <div className="flex justify-end">
            <Button onClick={() => close(true)}>Done</Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
