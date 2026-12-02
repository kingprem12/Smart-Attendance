import { useState } from 'react'
import { Link } from 'react-router-dom'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatTime } from '@/lib/utils'
import { Badge, ErrorState, PageHeader, Spinner } from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Pagination } from '@/components/ui/table'
import { useMyAttendanceQuery, type MyAttendance } from '../employeeApi'
import { hoursAndMinutes } from '../requests'

const STATUS_VARIANT = (status: string) =>
  status === 'PRESENT' ? 'success'
  : status === 'ABSENT' ? 'destructive'
  : status === 'INCOMPLETE' ? 'warning'
  : 'secondary'

const readable = (value: string) => value.replaceAll('_', ' ').toLowerCase()

const Day = ({ record }: { record: MyAttendance }) => (
  <PanelRow accent={STATUS_VARIANT(record.status)} className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-baseline gap-2">
        <p className="font-semibold">{formatDate(record.workDate)}</p>
        <p className="text-xs text-muted-foreground">{record.shiftNameSnapshot ?? 'No shift'}</p>
      </div>
      <Badge variant={STATUS_VARIANT(record.status)}>{readable(record.status)}</Badge>
    </div>

    {/* Capped: spread over the full width of a desktop card, "Worked" ended
        up 1,000px from "In" and the three stopped reading as one line. */}
    <dl className="grid max-w-md grid-cols-3 gap-2 text-sm">
      <div>
        <dt className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">In</dt>
        <dd className="font-medium tabular-nums">{formatTime(record.checkInAt)}</dd>
      </div>
      <div>
        <dt className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Out</dt>
        <dd className="font-medium tabular-nums">{formatTime(record.checkOutAt)}</dd>
      </div>
      <div>
        <dt className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Worked</dt>
        <dd className="font-medium tabular-nums">{hoursAndMinutes(record.workedMinutes)}</dd>
      </div>
    </dl>

    {/* Each break, not just the total: worked hours are check-in to check-out
        minus breaks, so an employee querying a short day needs to see which
        break accounted for it. */}
    {record.breaks.length ? (
      <div className="space-y-1 border-t border-border pt-2 text-sm text-muted-foreground">
        <p>Breaks · {hoursAndMinutes(record.totalBreakMinutes)}</p>
        {record.breaks.map((entry) => (
          <div key={entry.id} className="flex justify-between gap-3">
            <span>
              {entry.type === 'DINNER' ? 'Dinner' : 'Lunch'} ·{' '}
              {formatTime(entry.breakOutAt)} – {entry.breakInAt ? formatTime(entry.breakInAt) : 'ongoing'}
            </span>
            <span className="tabular-nums">
              {entry.durationMinutes === null ? '—' : `${entry.durationMinutes} min`}
            </span>
          </div>
        ))}
      </div>
    ) : null}

    {/* Flags are the employee's own record of what HR sees, so they are
        shown rather than hidden. */}
    {record.flags.length ? (
      <ul className="flex flex-wrap gap-1.5 border-t border-border pt-2">
        {record.flags.map((flag) => (
          <li key={flag.id}>
            <Badge variant="warning" title={flag.detail ?? undefined}>{readable(flag.type)}</Badge>
          </li>
        ))}
      </ul>
    ) : null}
  </PanelRow>
)

export const AttendancePage = () => {
  const [page, setPage] = useState(1)
  const { data, isLoading, isError, error, refetch } = useMyAttendanceQuery({ page })

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) {
    return <ErrorState message={isError ? parseApiError(error).message : 'Could not load your attendance.'} onRetry={refetch} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="My attendance"
        description="Your own record, as HR sees it. A day that looks wrong goes to HR as a correction request — attendance is never changed without their approval."
      />

      <Panel
        title="Your days"
        count={data.meta.total}
        action={
          <Link
            to="/my/attendance/requests"
            className="inline-flex h-9 items-center rounded-md border border-input bg-card px-3.5 text-sm font-medium shadow-xs transition-colors hover:border-border-strong hover:bg-accent"
          >
            Corrections
          </Link>
        }
        footer={
          <Pagination
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            totalPages={data.meta.totalPages}
            onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing
            title="No attendance recorded yet"
            hint="Days appear here once you have checked in."
          />
        ) : (
          data.data.map((record) => <Day key={record.id} record={record} />)
        )}
      </Panel>
    </div>
  )
}
