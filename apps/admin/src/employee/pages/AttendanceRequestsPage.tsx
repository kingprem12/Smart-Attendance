import { type FormEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatTime } from '@/lib/utils'
import {
  Badge, Button, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination } from '@/components/ui/table'
import {
  useCreateAttendanceRequestMutation, useMyAttendanceRequestsQuery, type RequestStatus,
} from '../employeeApi'
import { indiaToday, istInstant } from '../requests'

const STATUS_VARIANT: Record<RequestStatus, 'success' | 'warning' | 'destructive' | 'secondary'> = {
  APPROVED: 'success', PENDING: 'warning', REJECTED: 'destructive', CANCELLED: 'secondary',
}

const TYPE_LABEL = {
  MANUAL_ATTENDANCE: 'Missing attendance',
  CORRECTION: 'Correction',
} as const

/**
 * Where an employee asks HR to fix a day (PRD §41, §42).
 *
 * Nothing here writes attendance. An approval does, and it is stamped as a
 * manual entry — the only path to a time the employee did not punch (PRD §40).
 */
export const AttendanceRequestsPage = () => {
  const [page, setPage] = useState(1)
  const [asking, setAsking] = useState(false)
  const { data, isLoading, isError, refetch } = useMyAttendanceRequestsQuery({ page })

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) return <ErrorState message="Could not load your requests." onRetry={refetch} />

  return (
    <div className="space-y-4">
      <Link to="/my/attendance" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        My attendance
      </Link>

      <PageHeader
        title="Attendance corrections"
        description="Ask HR to record or correct a day. Attendance is never changed without their approval, and the reason is what they decide on."
      />

      <Panel
        title="Your requests"
        count={data.meta.total}
        action={<Button onClick={() => setAsking(true)}>New request</Button>}
        footer={
          <Pagination
            page={data.meta.page} pageSize={data.meta.pageSize}
            total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing
            title="No requests"
            hint="If you forgot to check in or out, ask here rather than leaving the day wrong."
          />
        ) : (
          data.data.map((request) => (
            <PanelRow key={request.id} accent={STATUS_VARIANT[request.status]}>
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <div className="min-w-0">
                  <p className="font-medium leading-tight">{TYPE_LABEL[request.type]}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    <span>{formatDate(request.workDate)}</span>
                    {request.requestedCheckInAt || request.requestedCheckOutAt ? (
                      <>
                        <span aria-hidden> · </span>
                        <span>
                          {request.requestedCheckInAt ? `in ${formatTime(request.requestedCheckInAt)}` : null}
                          {request.requestedCheckInAt && request.requestedCheckOutAt ? ', ' : null}
                          {request.requestedCheckOutAt ? `out ${formatTime(request.requestedCheckOutAt)}` : null}
                        </span>
                      </>
                    ) : null}
                  </p>
                </div>
                <Badge variant={STATUS_VARIANT[request.status]}>{request.status.toLowerCase()}</Badge>
              </div>
              <p className="mt-2 text-sm">{request.reason}</p>
              {request.rejectionReason ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Reason given:</span> {request.rejectionReason}
                </p>
              ) : null}
            </PanelRow>
          ))
        )}
      </Panel>

      <NewRequestDialog open={asking} onClose={() => setAsking(false)} />
    </div>
  )
}

const NewRequestDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const [createRequest, { isLoading }] = useCreateAttendanceRequestMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const close = () => { setError(null); onClose() }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const workDate = String(form.get('workDate'))
    const checkIn = String(form.get('checkIn') ?? '')
    const checkOut = String(form.get('checkOut') ?? '')

    // The server needs at least one time, and refusing here says so against
    // the fields rather than as an error after the round trip.
    if (!checkIn && !checkOut) {
      setError({ message: 'Give the check-in time, the check-out time, or both.', code: undefined, fields: undefined })
      return
    }
    const requestedCheckInAt = checkIn ? istInstant(workDate, checkIn) : undefined
    const requestedCheckOutAt = checkOut ? istInstant(workDate, checkOut) : undefined
    if ((checkIn && !requestedCheckInAt) || (checkOut && !requestedCheckOutAt)) {
      setError({ message: 'Enter the times as HH:MM on a 24-hour clock.', code: undefined, fields: undefined })
      return
    }

    void (async () => {
      try {
        await createRequest({
          workDate,
          type: String(form.get('type')) as 'MANUAL_ATTENDANCE' | 'CORRECTION',
          ...(requestedCheckInAt ? { requestedCheckInAt } : {}),
          ...(requestedCheckOutAt ? { requestedCheckOutAt } : {}),
          reason: String(form.get('reason')),
        }).unwrap()
        close()
      } catch (caught) {
        // Covers a future date and a duplicate pending request, both of which
        // the server explains better than a guess here would.
        setError(parseApiError(caught))
      }
    })()
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="New attendance request"
      description="HR reviews this. Your reason is what they decide on, so say what happened."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="type">What is wrong</Label>
          <Select id="type" name="type" defaultValue="MANUAL_ATTENDANCE">
            <option value="MANUAL_ATTENDANCE">The day has no attendance at all</option>
            <option value="CORRECTION">A time on the day is wrong</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workDate">Date</Label>
          {/* A future date is refused by the server; the picker stops it being
              offered in the first place. */}
          <Input id="workDate" name="workDate" type="date" required max={indiaToday()} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="checkIn">Check-in time</Label>
            <Input id="checkIn" name="checkIn" type="time" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="checkOut">Check-out time</Label>
            <Input id="checkOut" name="checkOut" type="time" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Fill in whichever is wrong or missing. Times are read as India time.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="reason">What happened</Label>
          <textarea
            id="reason"
            name="reason"
            required
            rows={3}
            maxLength={1000}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Send request</Button>
        </div>
      </form>
    </Dialog>
  )
}
