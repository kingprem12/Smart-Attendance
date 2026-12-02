import { type FormEvent, type ReactNode, useState } from 'react'
import { AlertTriangle, FileText } from 'lucide-react'
import {
  useDecideLeaveMutation, useDecidePermissionMutation, useDecideWfhMutation,
  useLeaveBalanceQuery, useLeavesQuery, usePermissionsQuery, useWfhRequestsQuery,
  type LeaveRequest,
} from '@/features/approvals/approvalsApi'
import { useLazyDownloadUrlQuery } from '@/features/files/filesApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { cn, formatClockTime, formatDate } from '@/lib/utils'
import type { RequestStatus } from '@/app/types'
import { Badge, Button, Input, Label, PageHeader } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_VARIANT = {
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'destructive', CANCELLED: 'secondary',
} as const

const LEAVE_LABEL = {
  CASUAL: 'Casual', SICK: 'Sick', LOSS_OF_PAY: 'Loss of pay',
} as const

type Tab = 'leave' | 'permission' | 'wfh'

export const ApprovalsPage = () => {
  const { isOrgWide } = useRole()
  const [tab, setTab] = useState<Tab>('leave')
  const [status, setStatus] = useState<RequestStatus>('PENDING')

  /* The tabs ARE the panel's heading, and the status filter its action:
     "Leave requests" written under a tab already reading "Leave" said the
     same thing twice. */
  const tabs = (
    <nav className="-mb-4 -mt-4 flex gap-1 self-stretch overflow-x-auto">
      {([['leave', 'Leave'], ['permission', 'Permission'], ['wfh', 'Work from home']] as const).map(
        ([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={cn(
              'shrink-0 whitespace-nowrap border-b-2 px-4 text-sm font-medium transition-colors',
              tab === value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ),
      )}
    </nav>
  )

  const statusFilter = (
    <div className="flex items-center gap-2">
      <Label htmlFor="status" className="text-xs text-muted-foreground">Status</Label>
      <Select
        id="status" className="h-9 w-40" value={status}
        onChange={(e) => setStatus(e.target.value as RequestStatus)}
      >
        <option value="PENDING">Pending</option>
        <option value="APPROVED">Approved</option>
        <option value="REJECTED">Rejected</option>
        <option value="CANCELLED">Cancelled</option>
      </Select>
    </div>
  )

  return (
    <div>
      <PageHeader
        title="Approvals"
        description={
          isOrgWide
            ? 'Leave, permission and work-from-home requests awaiting a decision.'
            : 'Requests from your department. Decisions are made by HR.'
        }
      />

      {tab === 'leave' ? <LeaveTab status={status} heading={tabs} action={statusFilter} /> : null}
      {tab === 'permission' ? <PermissionTab status={status} heading={tabs} action={statusFilter} /> : null}
      {tab === 'wfh' ? <WfhTab status={status} heading={tabs} action={statusFilter} /> : null}
    </div>
  )
}

/**
 * Opens the medical certificate attached to a sick-leave request.
 *
 * Previously the list only showed that a certificate existed, which made the
 * decision impossible to take properly — PRD §58 requires the reviewer to be
 * able to read it.
 */
/**
 * The approvals queue is organisation-wide. Without this the admin is deciding
 * on requests they cannot attribute to a person.
 */
const Requester = ({ name, code }: { name: string; code: string }) => (
  <TD className="whitespace-nowrap">
    <div className="font-medium">{name}</div>
    <div className="text-xs text-muted-foreground">{code}</div>
  </TD>
)

const CertificateLink = ({ fileId }: { fileId: string }) => {
  const [fetchUrl, { isLoading }] = useLazyDownloadUrlQuery()
  const [error, setError] = useState<string | null>(null)

  const open = async () => {
    setError(null)
    try {
      const { url } = await fetchUrl(fileId).unwrap()
      window.open(url, '_blank', 'noopener')
    } catch (caught) {
      // 410 when the retention period has passed — the record of the upload
      // survives even though the file does not.
      setError(parseApiError(caught).message)
    }
  }

  return (
    <>
      <button
        type="button" onClick={open} disabled={isLoading}
        className="ml-2 inline-flex items-center gap-1 text-xs text-primary hover:underline"
      >
        <FileText className="h-3 w-3" />
        {isLoading ? 'Opening…' : 'Certificate'}
      </button>
      {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
    </>
  )
}

/** Each tab renders the shared tab row and status filter in its own panel. */
type TabProps = { status: RequestStatus; heading: ReactNode; action: ReactNode }

// ------------------------------------------------------------------ leave ---

const LeaveTab = ({ status, heading, action }: TabProps) => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const { data, isLoading, isError, refetch } = useLeavesQuery({ page, pageSize: 25, status })
  const [target, setTarget] = useState<{ row: LeaveRequest; action: 'APPROVE' | 'REJECT' } | null>(null)

  return (
    <>
      <TablePanel
        title="Leave requests"
        heading={heading}
        action={action}
        count={data?.meta.total}
        footer={
          data ? (
                  <Pagination
                    page={data.meta.page} pageSize={data.meta.pageSize}
                    total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
                  />
                ) : null
        }
      >
        <THead>
          <TR>
            <TH>Employee</TH><TH>Type</TH>
            <TH>Dates</TH>
            <TH>Days</TH>
            <TH>Reason</TH>
            <TH>Status</TH>
            {isOrgWide ? <TH className="text-right">Decision</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length}
            colSpan={isOrgWide ? 7 : 6}
            emptyTitle={status === 'PENDING' ? 'Nothing awaiting a decision' : `No ${status.toLowerCase()} leave`}
            onRetry={refetch}
          >
            {data?.data.map((row) => (
              <TR key={row.id}>
                <Requester name={row.employeeName} code={row.employeeCode} />
                <TD>
                  <Badge variant={row.type === 'LOSS_OF_PAY' ? 'outline' : 'secondary'}>
                    {LEAVE_LABEL[row.type]}
                  </Badge>
                  {row.medicalCertificateFileId ? (
                    <CertificateLink fileId={row.medicalCertificateFileId} />
                  ) : null}
                </TD>
                <TD className="whitespace-nowrap">
                  {formatDate(row.fromDate)}
                  {row.fromDate !== row.toDate ? ` – ${formatDate(row.toDate)}` : null}
                  {row.fromTime ? (
                    <span className="ml-1 text-xs text-muted-foreground">part day</span>
                  ) : null}
                </TD>
                <TD>
                  <span className="font-medium">{row.days}</span>
                  {/* Working days only — the gap against the calendar span is
                      the non-working days excluded, not an error. */}
                  {/* Its own line, and not wrappable: inline it turned a
                      narrow Days column into a three-line stack that read as
                      nonsense — "4 · 2" over "paid," over "2 unpaid". */}
                  {Number(row.unpaidDays ?? 0) > 0 ? (
                    <div className="whitespace-nowrap text-xs text-amber-700">
                      {Number(row.days) - Number(row.unpaidDays)} paid ·{' '}
                      {Number(row.unpaidDays)} unpaid
                    </div>
                  ) : null}
                  {Number(row.days) !== row.calendarDays ? (
                    <span className="ml-1 text-xs text-muted-foreground">
                      of {row.calendarDays} days
                    </span>
                  ) : null}
                </TD>
                <TD className="max-w-sm text-sm">{row.reason}</TD>
                <TD>
                  <Badge variant={STATUS_VARIANT[row.status]}>{row.status.toLowerCase()}</Badge>
                  {row.approvedIntoNegativeBalance ? (
                    <Badge variant="warning" className="ml-1">Negative balance</Badge>
                  ) : null}
                  {row.rejectionReason ? (
                    <p className="mt-1 text-xs text-muted-foreground">{row.rejectionReason}</p>
                  ) : null}
                </TD>
                {isOrgWide ? (
                  <TD className="text-right">
                    {row.status === 'PENDING' ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => setTarget({ row, action: 'REJECT' })}>
                          Reject
                        </Button>
                        <Button size="sm" onClick={() => setTarget({ row, action: 'APPROVE' })}>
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

      <LeaveDecisionDialog target={target} onClose={() => setTarget(null)} />
    </>
  )
}

const LeaveDecisionDialog = ({
  target, onClose,
}: { target: { row: LeaveRequest; action: 'APPROVE' | 'REJECT' } | null; onClose: () => void }) => {
  const [decide, { isLoading }] = useDecideLeaveMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  // Paying an absence the balance cannot cover is still possible, but it is
  // now a choice the admin makes up front rather than a way past an error: the
  // server no longer raises CL_BALANCE_INSUFFICIENT_AT_APPROVAL, because a
  // shortfall is an unpaid portion, not a conflict.
  const [payInFull, setPayInFull] = useState(false)
  const { data: balance } = useLeaveBalanceQuery(target?.row.employeeId ?? '', { skip: !target })

  // What approving would actually do, computed from the balance NOW rather
  // than the split stored at submission — the server recomputes it the same
  // way at the moment of the decision, so the dialog must not promise
  // something different.
  const requested = Number(target?.row.days ?? 0)
  const available = Math.max(0, balance?.balance ?? 0)
  const shortfall = target?.row.type === 'CASUAL'
    ? Number(Math.max(0, requested - available).toFixed(2))
    : 0
  const paidDays = Number((requested - shortfall).toFixed(2))

  const close = () => {
    setPayInFull(false)
    setError(null)
    onClose()
  }

  const submit = async (event: FormEvent<HTMLFormElement>, allowNegativeBalance = false) => {
    event.preventDefault()
    if (!target) return
    setError(null)
    const reason = String(new FormData(event.currentTarget).get('rejectionReason') || '')
    try {
      await decide({
        id: target.row.id,
        decision: target.action,
        rejectionReason: reason || undefined,
        allowNegativeBalance: allowNegativeBalance || undefined,
      }).unwrap()
      close()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const approving = target?.action === 'APPROVE'

  return (
    <Dialog
      open={Boolean(target)} onClose={close}
      title={approving ? 'Approve leave' : 'Reject leave'}
      description={
        target
          ? `${LEAVE_LABEL[target.row.type]} · ${target.row.days} day(s) · ${formatDate(target.row.fromDate)}`
          : undefined
      }
    >
      <form onSubmit={(e) => submit(e, payInFull)} className="space-y-4">
        {approving && target?.row.type === 'CASUAL' && balance ? (
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <p>
              Casual Leave balance: <span className="font-medium">{balance.balance}</span> day(s)
            </p>
            {/* The split is recomputed server-side at the moment of approval,
                so this is what the decision will do — not what was true when
                the employee applied. */}
            {shortfall > 0 && !payInFull ? (
              <>
                <p className="mt-0.5 text-muted-foreground">
                  Approving charges <span className="font-medium">{paidDays}</span> day(s) to the
                  balance and records{' '}
                  <span className="font-medium">{shortfall}</span> as loss of pay, leaving{' '}
                  {(balance.balance - paidDays).toFixed(2)}.
                </p>
                <label className="mt-2 flex cursor-pointer items-start gap-2 text-xs">
                  <input
                    type="checkbox" className="mt-0.5" checked={payInFull}
                    onChange={(event) => setPayInFull(event.target.checked)}
                  />
                  <span>
                    Pay all {target.row.days} day(s) instead, taking the balance to{' '}
                    {(balance.balance - Number(target.row.days)).toFixed(2)}. Recorded against the
                    request as an override.
                  </span>
                </label>
              </>
            ) : (
              <p className="mt-0.5 text-muted-foreground">
                Approving deducts {target.row.days}, leaving{' '}
                {(balance.balance - Number(target.row.days)).toFixed(2)}.
                {payInFull ? ' Recorded as an override.' : ''}
              </p>
            )}
          </div>
        ) : null}

        {approving ? (
          <p className="text-sm text-muted-foreground">
            The covered working days will be marked on the attendance register, and the
            employee notified.
          </p>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="rejectionReason">Reason (optional)</Label>
            <Input id="rejectionReason" name="rejectionReason" autoFocus
              placeholder="e.g. Three days is not available due to business needs" />
            <p className="text-xs text-muted-foreground">
              Shown to the employee. To take fewer days they must cancel and re-apply.
            </p>
          </div>
        )}

        {payInFull && shortfall > 0 ? (
          <div className="flex items-start gap-3 rounded-md border border-amber-200 bg-amber-50 p-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="text-sm text-amber-900">
              <p className="font-medium">This takes the balance negative.</p>
              <p className="mt-0.5">
                The employee has {balance?.balance} day(s) and this pays {target?.row.days}.
                Recorded against the request so it is visible later.
              </p>
            </div>
          </div>
        ) : null}
        <FormError message={error?.message} fields={error?.fields} />

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button
            type="submit"
            variant={approving && !(payInFull && shortfall > 0) ? 'default' : 'destructive'}
            disabled={isLoading}
          >
            {payInFull && shortfall > 0
              ? 'Approve into negative balance'
              : approving ? 'Approve' : 'Reject'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

// ------------------------------------------------------------- permission ---

const PermissionTab = ({ status, heading, action }: TabProps) => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const { data, isLoading, isError, refetch } = usePermissionsQuery({ page, pageSize: 25, status })
  const [decide, { isLoading: isDeciding }] = useDecidePermissionMutation()

  const act = (id: string, decision: 'APPROVE' | 'REJECT') => decide({ id, decision })

  return (
    <>
      <TablePanel
        title="Permission requests"
        heading={heading}
        action={action}
        count={data?.meta.total}
        footer={
          data ? (
                  <Pagination page={data.meta.page} pageSize={data.meta.pageSize}
                    total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage} />
                ) : null
        }
      >
        <THead>
          <TR>
            <TH>Employee</TH><TH>Date</TH><TH>Time</TH><TH>Duration</TH><TH>Reason</TH><TH>Status</TH>
            {isOrgWide ? <TH className="text-right">Decision</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length}
            colSpan={isOrgWide ? 7 : 6}
            emptyTitle={status === 'PENDING' ? 'Nothing awaiting a decision' : 'Nothing here'}
            onRetry={refetch}
          >
            {data?.data.map((row) => (
              <TR key={row.id}>
                <Requester name={row.employeeName} code={row.employeeCode} />
                <TD className="whitespace-nowrap font-medium">{formatDate(row.date)}</TD>
                <TD className="whitespace-nowrap text-sm">
                  {formatClockTime(String(row.startTime))} – {formatClockTime(String(row.endTime))}
                </TD>
                <TD>{Math.floor(row.durationMinutes / 60)}h {row.durationMinutes % 60}m</TD>
                <TD className="max-w-sm text-sm">{row.reason}</TD>
                <TD><Badge variant={STATUS_VARIANT[row.status]}>{row.status.toLowerCase()}</Badge></TD>
                {isOrgWide ? (
                  <TD className="text-right">
                    {row.status === 'PENDING' ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" disabled={isDeciding}
                          onClick={() => act(row.id, 'REJECT')}>Reject</Button>
                        <Button size="sm" disabled={isDeciding}
                          onClick={() => act(row.id, 'APPROVE')}>Approve</Button>
                      </div>
                    ) : <span className="text-xs text-muted-foreground">—</span>}
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>
    </>
  )
}

// -------------------------------------------------------------------- wfh ---

const WfhTab = ({ status, heading, action }: TabProps) => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const { data, isLoading, isError, refetch } = useWfhRequestsQuery({ page, pageSize: 25, status })
  const [decide, { isLoading: isDeciding }] = useDecideWfhMutation()

  return (
    <>
      <TablePanel
        title="Work from home requests"
        heading={heading}
        action={action}
        count={data?.meta.total}
        footer={
          data ? (
                  <Pagination page={data.meta.page} pageSize={data.meta.pageSize}
                    total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage} />
                ) : null
        }
      >
        <THead>
          <TR>
            <TH>Employee</TH><TH>Dates</TH><TH>Reason</TH><TH>Status</TH>
            {isOrgWide ? <TH className="text-right">Decision</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length}
            colSpan={isOrgWide ? 5 : 4}
            emptyTitle={status === 'PENDING' ? 'Nothing awaiting a decision' : 'Nothing here'}
            onRetry={refetch}
          >
            {data?.data.map((row) => (
              <TR key={row.id}>
                <Requester name={row.employeeName} code={row.employeeCode} />
                <TD className="whitespace-nowrap font-medium">
                  {formatDate(row.fromDate)}
                  {row.fromDate !== row.toDate ? ` – ${formatDate(row.toDate)}` : null}
                </TD>
                {/* Optional by design (PRD §62), so blank is normal. */}
                <TD className="max-w-sm text-sm">{row.reason ?? '—'}</TD>
                <TD><Badge variant={STATUS_VARIANT[row.status]}>{row.status.toLowerCase()}</Badge></TD>
                {isOrgWide ? (
                  <TD className="text-right">
                    {row.status === 'PENDING' ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" disabled={isDeciding}
                          onClick={() => decide({ id: row.id, decision: 'REJECT' })}>Reject</Button>
                        <Button size="sm" disabled={isDeciding}
                          onClick={() => decide({ id: row.id, decision: 'APPROVE' })}>Approve</Button>
                      </div>
                    ) : <span className="text-xs text-muted-foreground">—</span>}
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>
    </>
  )
}
