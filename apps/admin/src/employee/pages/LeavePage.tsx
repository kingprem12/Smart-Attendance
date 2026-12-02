import { type FormEvent, type ReactNode, useState } from 'react'
import { CalendarPlus, Clock, Home, Info } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import {
  useCancelLeaveMutation, useCancelPermissionMutation, useCancelWfhMutation,
  useCreateLeaveMutation, useCreatePermissionMutation, useCreateWfhMutation,
  useMyAccountQuery, useMyLeaveBalanceQuery, useMyLeavesQuery, useMyPermissionsQuery,
  useMyWfhQuery, useUploadCertificateMutation,
  type LeaveType, type RequestStatus,
} from '../employeeApi'
import { canCancelRequest, clockTime, describeDays, minutesAsDuration } from '../requests'

const STATUS_VARIANT: Record<RequestStatus, 'success' | 'warning' | 'destructive' | 'secondary'> = {
  APPROVED: 'success', PENDING: 'warning', REJECTED: 'destructive', CANCELLED: 'secondary',
}

const TYPE_LABEL: Record<LeaveType, string> = {
  CASUAL: 'Casual leave', SICK: 'Sick leave', LOSS_OF_PAY: 'Loss of pay',
}

/**
 * One request, however it was made.
 *
 * A row inside its section rather than a Card of its own: three lists of cards
 * stacked inside three more cards was a box in a box in a box, and the nesting
 * carried no meaning. The colour down the left edge repeats what the badge
 * says, so the state of a list is readable before any of it is read — and it
 * is never the only thing saying it, which matters for anyone who cannot tell
 * amber from green.
 *
 * Cancel is offered only while the server would accept it: pending always,
 * approved until its first day (D70). An admin's rejection reason is shown
 * where there is one — it is the answer to "why".
 */
const RequestCard = ({
  title, when, detail, status, rejectionReason, onCancel, children,
}: {
  title: string; when: string; detail?: ReactNode; status: RequestStatus
  rejectionReason: string | null; onCancel?: () => void; children?: ReactNode
}) => (
  <PanelRow accent={STATUS_VARIANT[status]}>
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <p className="font-medium leading-tight">{title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          <span>{when}</span>
          {detail ? (
            <>
              <span aria-hidden> · </span>
              <span>{detail}</span>
            </>
          ) : null}
        </p>
      </div>
      <Badge variant={STATUS_VARIANT[status]}>{status.toLowerCase()}</Badge>
    </div>
    <div className="space-y-1.5 [&:not(:empty)]:mt-2">{children}</div>
    {rejectionReason ? (
      <p className="mt-2 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Reason given:</span> {rejectionReason}
      </p>
    ) : null}
    {onCancel ? (
      <Button variant="outline" size="sm" className="mt-3" onClick={onCancel}>Cancel request</Button>
    ) : null}
  </PanelRow>
)

export const LeavePage = () => {
  const { data: me } = useMyAccountQuery()
  const balance = useMyLeaveBalanceQuery()
  const leaves = useMyLeavesQuery({ page: 1 })
  const permissions = useMyPermissionsQuery({ page: 1 })
  const wfh = useMyWfhQuery({ page: 1 })
  const [cancelLeave] = useCancelLeaveMutation()
  const [cancelPermission] = useCancelPermissionMutation()
  const [cancelWfh] = useCancelWfhMutation()
  const [open, setOpen] = useState<'LEAVE' | 'PERMISSION' | 'WFH' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const withdraw = async (run: () => Promise<unknown>) => {
    setError(null)
    try {
      await run()
    } catch (caught) {
      // Most likely REQUEST_ALREADY_STARTED on a tab left open past midnight,
      // and the server's wording is the accurate one.
      setError(parseApiError(caught).message)
    }
  }

  if (leaves.isLoading || balance.isLoading) {
    return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  }
  if (leaves.isError || !leaves.data) {
    return <ErrorState message="Could not load your requests." onRetry={leaves.refetch} />
  }

  const available = balance.data?.balance ?? 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave and requests"
        description="Shortening a request means cancelling it and applying again — a request is approved or rejected whole."
      />

      {/* Each pool is its own tile with a meter, rather than two bare numbers
          side by side. "7 available" alone does not say 7 out of what, and the
          entitlement is the thing people are actually trying to work out. The
          meter is never the only statement of it — the figures are written
          underneath. */}
      <Card>
        <CardContent className="p-0 sm:p-0">
          <div className="grid gap-px bg-border sm:grid-cols-2">
            {(balance.data?.pools ?? []).map((pool) => {
              const used = Math.max(0, pool.consumedTotal)
              const accrued = Math.max(used, pool.accruedTotal)
              return (
                <div key={pool.type} className="bg-card p-5">
                  <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {pool.label}
                  </p>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-3xl font-semibold tabular-nums leading-none">{pool.balance}</span>
                    <span className="text-sm text-muted-foreground">
                      day{pool.balance === 1 ? '' : 's'} available
                    </span>
                  </div>
                  <div
                    className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
                    role="img"
                    aria-label={`${used} of ${accrued} day(s) used`}
                  >
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: accrued > 0 ? `${(used / accrued) * 100}%` : '0%' }}
                    />
                  </div>
                  <p className="mt-2 text-xs tabular-nums text-muted-foreground">
                    {used} of {accrued} earned so far this year used
                  </p>
                </div>
              )
            })}
          </div>
          {/* The policy in one line, and it has to be accurate: unused days
              used to carry forward and no longer do (DENDO, 2026-10-20). */}
          <div className="flex gap-2.5 border-t border-border px-5 py-3.5">
            <Info className="mt-px h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <p className="text-sm leading-relaxed text-muted-foreground">
              {balance.data?.employeeType === 'INTERN'
                ? 'You earn one leave day a month, to use as casual or sick. Unused days are not carried past March — the year starts again in April.'
                : 'You earn one casual and one sick leave day a month, up to 12 of each. Unused days are not carried past March — the year starts again in April.'}
            </p>
          </div>
        </CardContent>
      </Card>

      <FormError message={error} />

      <Panel
        title="Leave"
        count={leaves.data.data.length}
        action={
          <Button onClick={() => setOpen('LEAVE')}>
            <CalendarPlus className="h-4 w-4" />
            Apply for leave
          </Button>
        }
      >
        {leaves.data.data.length === 0 ? (
          <Nothing title="No leave applied for yet" hint="Apply above when you need a day." />
        ) : (
          leaves.data.data.map((leave) => (
            <RequestCard
              key={leave.id}
              title={TYPE_LABEL[leave.type]}
              when={
                leave.fromDate === leave.toDate
                  ? formatDate(leave.fromDate)
                  : `${formatDate(leave.fromDate)} – ${formatDate(leave.toDate)}`
              }
              detail={describeDays(leave.days, leave.calendarDays)}
              status={leave.status}
              rejectionReason={leave.rejectionReason}
              onCancel={
                canCancelRequest(leave.status, leave.fromDate)
                  ? () => void withdraw(() => cancelLeave(leave.id).unwrap())
                  : undefined
              }
            >
              <p className="text-sm text-muted-foreground">{leave.reason}</p>
              {/* The part no balance covered. One absence stays one request;
                  the shortfall is unpaid rather than refused (D68). */}
              {Number(leave.unpaidDays ?? 0) > 0 ? (
                <p className="text-sm text-amber-700">
                  {leave.unpaidDays} day(s) of this are unpaid — your balance did not cover them.
                </p>
              ) : null}
            </RequestCard>
          ))
        )}
      </Panel>

      <Panel
        title="Permission"
        count={permissions.data?.data.length ?? 0}
        action={
          <Button variant="outline" onClick={() => setOpen('PERMISSION')}>
            <Clock className="h-4 w-4" />
            Request permission
          </Button>
        }
      >
        {permissions.data?.data.length === 0 ? (
          <Nothing title="No permission requested" hint="A few hours away during your shift." />
        ) : (
          permissions.data?.data.map((permission) => (
            <RequestCard
              key={permission.id}
              title="Permission"
              when={formatDate(permission.date)}
              detail={`${clockTime(permission.startTime)} – ${clockTime(permission.endTime)} · ${minutesAsDuration(permission.durationMinutes)}`}
              status={permission.status}
              rejectionReason={permission.rejectionReason}
              onCancel={
                canCancelRequest(permission.status, permission.date)
                  ? () => void withdraw(() => cancelPermission(permission.id).unwrap())
                  : undefined
              }
            >
              <p className="text-sm text-muted-foreground">{permission.reason}</p>
            </RequestCard>
          ))
        )}
      </Panel>

      <Panel
        title="Work from home"
        count={wfh.data?.data.length ?? 0}
        action={
          <Button variant="outline" onClick={() => setOpen('WFH')}>
            <Home className="h-4 w-4" />
            Request work from home
          </Button>
        }
      >
        {wfh.data?.data.length === 0 ? (
          <Nothing title="No work from home requested" hint="Ask to work a day from home." />
        ) : (
          wfh.data?.data.map((request) => (
            <RequestCard
              key={request.id}
              title="Work from home"
              when={
                request.fromDate === request.toDate
                  ? formatDate(request.fromDate)
                  : `${formatDate(request.fromDate)} – ${formatDate(request.toDate)}`
              }
              status={request.status}
              rejectionReason={request.rejectionReason}
              onCancel={
                canCancelRequest(request.status, request.fromDate)
                  ? () => void withdraw(() => cancelWfh(request.id).unwrap())
                  : undefined
              }
            >
              {request.reason ? <p className="text-sm text-muted-foreground">{request.reason}</p> : null}
            </RequestCard>
          ))
        )}
      </Panel>

      <ApplyLeaveDialog
        open={open === 'LEAVE'}
        onClose={() => setOpen(null)}
        balance={available}
        isIntern={me?.type === 'INTERN'}
      />
      <PermissionDialog open={open === 'PERMISSION'} onClose={() => setOpen(null)} />
      <WfhDialog open={open === 'WFH'} onClose={() => setOpen(null)} />
    </div>
  )
}

/**
 * Interns apply through one form and say whether the reason is personal or
 * medical (D31, revised 2026-08-26). The choice maps to the types employees
 * pick by hand, so the certificate rule and the balance check stay the
 * server's, unchanged.
 */
const INTERN_REASONS: { value: LeaveType; label: string }[] = [
  { value: 'CASUAL', label: 'Personal reason' },
  { value: 'SICK', label: 'Medical reason' },
]

const ApplyLeaveDialog = ({
  open, onClose, balance, isIntern,
}: { open: boolean; onClose: () => void; balance: number; isIntern: boolean }) => {
  const [createLeave, { isLoading }] = useCreateLeaveMutation()
  const [uploadCertificate, { isLoading: uploading }] = useUploadCertificateMutation()
  const [type, setType] = useState<LeaveType>('CASUAL')
  const [certificate, setCertificate] = useState<{ id: string; name: string } | null>(null)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  /** Shown when an intern's balance cannot cover the days (D57). */
  const [offerUnpaid, setOfferUnpaid] = useState<{ fromDate: string; toDate: string; reason: string } | null>(null)

  const close = () => {
    setType('CASUAL'); setCertificate(null); setError(null); setOfferUnpaid(null)
    onClose()
  }

  const attach = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      const uploaded = await uploadCertificate(file).unwrap()
      setCertificate({ id: uploaded.id, name: file.name })
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const send = async (
    body: { fromDate: string; toDate: string; reason: string },
    leaveType: LeaveType,
  ) => {
    await createLeave({
      type: leaveType, ...body,
      ...(certificate ? { medicalCertificateFileId: certificate.id } : {}),
    }).unwrap()
  }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const fromDate = String(form.get('fromDate'))
    const body = {
      fromDate,
      // Blank means a single day, which is the common case.
      toDate: String(form.get('toDate') || fromDate),
      reason: String(form.get('reason')),
    }
    try {
      await send(body, type)
      close()
    } catch (caught) {
      const parsed = parseApiError(caught)
      /**
       * An intern picks a reason, not a leave type, so there is no Loss of Pay
       * option for them to choose. Rather than refuse and leave them unable to
       * request unavoidable time off, offer it — on the server's own
       * working-day count rather than one guessed at here (D57).
       */
      if (isIntern && parsed.code === 'CL_INSUFFICIENT_BALANCE') {
        setOfferUnpaid(body)
        return
      }
      // Covers the per-request cap and the certificate rule too, each of which
      // the server explains better than a generic message would.
      setError(parsed)
    }
  }

  const submitUnpaid = async () => {
    if (!offerUnpaid) return
    setError(null)
    try {
      await send(offerUnpaid, 'LOSS_OF_PAY')
      close()
    } catch (caught) {
      setOfferUnpaid(null)
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog open={open} onClose={close} title="Apply for leave">
      {offerUnpaid ? (
        <div className="space-y-4">
          <p className="text-sm">
            You have {balance} day(s) available, which does not cover these dates. Submit this as
            unpaid leave instead?
          </p>
          <FormError message={error?.message} />
          <div className="flex gap-2">
            <Button disabled={isLoading} onClick={() => void submitUnpaid()}>Submit as unpaid</Button>
            <Button variant="outline" onClick={() => setOfferUnpaid(null)}>Go back</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="leaveType">{isIntern ? 'Reason' : 'Type'}</Label>
            <Select
              id="leaveType"
              value={type}
              onChange={(event) => setType(event.target.value as LeaveType)}
            >
              {(isIntern
                ? INTERN_REASONS
                : (['CASUAL', 'SICK', 'LOSS_OF_PAY'] as const).map((value) => ({
                    value, label: TYPE_LABEL[value],
                  }))
              ).map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">
              {type === 'CASUAL'
                ? `You have ${balance} day(s) available. Anything your balance cannot cover is unpaid.`
                : type === 'SICK'
                  ? 'More than one day needs a medical certificate.'
                  : 'Unpaid. Use this when your leave balance cannot cover the days.'}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fromDate">From</Label>
              <Input id="fromDate" name="fromDate" type="date" required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="toDate">To</Label>
              <Input id="toDate" name="toDate" type="date" />
              <p className="text-xs text-muted-foreground">Leave blank for a single day.</p>
            </div>
          </div>

          {/* Sick leave beyond one day is refused without a certificate (PRD
              §57), so the attachment belongs on the form rather than being
              discovered through a rejection. */}
          {type === 'SICK' ? (
            <div className="space-y-1.5">
              <Label htmlFor="certificate">Medical certificate</Label>
              {certificate ? (
                <p className="flex items-center gap-2 text-sm">
                  {certificate.name}
                  <Button type="button" variant="ghost" size="sm" onClick={() => setCertificate(null)}>
                    Remove
                  </Button>
                </p>
              ) : (
                <Input
                  id="certificate"
                  type="file"
                  accept="application/pdf,image/png,image/jpeg"
                  disabled={uploading}
                  onChange={(event) => void attach(event.target.files?.[0])}
                />
              )}
              {uploading ? <p className="text-xs text-muted-foreground">Uploading…</p> : null}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="reason">Reason</Label>
            <Input id="reason" name="reason" required maxLength={500} />
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>Cancel</Button>
            <Button type="submit" disabled={isLoading || uploading}>Submit request</Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

const PermissionDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const [createPermission, { isLoading }] = useCreatePermissionMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const close = () => { setError(null); onClose() }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await createPermission({
        date: String(form.get('date')),
        startTime: String(form.get('startTime')),
        endTime: String(form.get('endTime')),
        reason: String(form.get('reason')),
      }).unwrap()
      close()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Request permission"
      description="A few hours away during your shift. There is no maximum — your admin decides."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="permissionDate">Date</Label>
          <Input id="permissionDate" name="date" type="date" required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="startTime">From</Label>
            <Input id="startTime" name="startTime" type="time" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="endTime">To</Label>
            <Input id="endTime" name="endTime" type="time" required />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="permissionReason">Reason</Label>
          <Input id="permissionReason" name="reason" required maxLength={500} />
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Submit request</Button>
        </div>
      </form>
    </Dialog>
  )
}

const WfhDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const [createWfh, { isLoading }] = useCreateWfhMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const close = () => { setError(null); onClose() }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const fromDate = String(form.get('fromDate'))
    const reason = String(form.get('reason') ?? '').trim()
    try {
      await createWfh({
        fromDate,
        toDate: String(form.get('toDate') || fromDate),
        // Optional (PRD §62), so an empty box is left out rather than sent as
        // an empty string the schema would refuse.
        ...(reason ? { reason } : {}),
      }).unwrap()
      close()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Request work from home"
      description="Apply before the day, not after — it needs approval first."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wfhFrom">From</Label>
            <Input id="wfhFrom" name="fromDate" type="date" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wfhTo">To</Label>
            <Input id="wfhTo" name="toDate" type="date" />
            <p className="text-xs text-muted-foreground">Leave blank for a single day.</p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wfhReason">Reason</Label>
          <Input id="wfhReason" name="reason" maxLength={500} />
          <p className="text-xs text-muted-foreground">Optional.</p>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Submit request</Button>
        </div>
      </form>
    </Dialog>
  )
}
