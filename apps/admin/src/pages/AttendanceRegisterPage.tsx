import { useState } from 'react'
import { useAttendanceQuery, type AttendanceStatus } from '@/features/attendance/attendanceApi'
import { useDepartmentsQuery } from '@/features/departments/departmentsApi'
import { useRole } from '@/features/auth/useRole'
import { formatDate, formatTime } from '@/lib/utils'
import { Badge, Input, Label } from '@/components/ui'
import { Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'
import { useDateRange } from './AttendancePage'

const STATUS_VARIANT: Record<AttendanceStatus, 'success' | 'secondary' | 'warning' | 'destructive' | 'outline'> = {
  PRESENT: 'success',
  ABSENT: 'destructive',
  LEAVE: 'secondary',
  WFH: 'secondary',
  HALF_DAY: 'secondary',
  // A day still in progress, or one that never got a checkout — the system
  // never invents one, so this is an honest state rather than an error.
  INCOMPLETE: 'warning',
  HOLIDAY: 'outline',
  WEEKLY_OFF: 'outline',
}

const minutesToHours = (minutes: number | null) => {
  if (minutes === null) return '—'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h}h ${String(m).padStart(2, '0')}m`
}

export const AttendanceRegisterPage = () => {
  const { isOrgWide } = useRole()
  const [range, setRange] = useDateRange()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [departmentId, setDepartmentId] = useState('')

  const { data, isLoading, isError, isFetching, refetch } = useAttendanceQuery({
    page, pageSize: 25, from: range.from, to: range.to,
    status: status || undefined,
    departmentId: departmentId || undefined,
  })
  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })

  return (
    <div>
      <TablePanel
        title="Days"
        count={data?.meta.total}
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="from" className="text-xs text-muted-foreground">From</Label>
            <Input
              id="from" type="date" className="w-40" value={range.from}
              onChange={(e) => { setRange((r) => ({ ...r, from: e.target.value })); setPage(1) }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="to" className="text-xs text-muted-foreground">To</Label>
            <Input
              id="to" type="date" className="w-40" value={range.to}
              onChange={(e) => { setRange((r) => ({ ...r, to: e.target.value })); setPage(1) }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="status" className="text-xs text-muted-foreground">Status</Label>
            <Select
              id="status" className="w-40" value={status}
              onChange={(e) => { setStatus(e.target.value); setPage(1) }}
            >
              <option value="">All statuses</option>
              {Object.keys(STATUS_VARIANT).map((s) => (
                <option key={s} value={s}>{s.replace('_', ' ').toLowerCase()}</option>
              ))}
            </Select>
          </div>
          {isOrgWide ? (
            <div className="space-y-1.5">
              <Label htmlFor="dept" className="text-xs text-muted-foreground">Department</Label>
              <Select
                id="dept" className="w-44" value={departmentId}
                onChange={(e) => { setDepartmentId(e.target.value); setPage(1) }}
              >
                <option value="">All departments</option>
                {departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </div>
          ) : null}
          {isFetching ? <span className="pb-2 text-xs text-muted-foreground">Updating…</span> : null}
        </>}
        footer={data ? (
            <Pagination
              page={data.meta.page} pageSize={data.meta.pageSize}
              total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
            />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Employee</TH>
            <TH>Date</TH>
            <TH>Shift</TH>
            <TH>In</TH>
            <TH>Out</TH>
            <TH>Worked</TH>
            <TH>Break</TH>
            <TH>Status</TH>
            <TH>Notes</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length} colSpan={9}
            emptyTitle="No attendance in this range"
            emptyDescription="Widen the dates, or clear the filters."
            onRetry={refetch}
          >
            {data?.data.map((row) => (
              <TR key={row.id}>
                {/* Without this the register lists absences nobody can attribute
                    to a person — the whole point of an org-wide view. */}
                <TD className="whitespace-nowrap">
                  <div className="font-medium">{row.employeeName}</div>
                  <div className="text-xs text-muted-foreground">{row.employeeCode}</div>
                </TD>
                <TD className="whitespace-nowrap font-medium">{formatDate(row.workDate)}</TD>
                <TD className="text-muted-foreground">{row.shiftNameSnapshot ?? '—'}</TD>
                <TD className="whitespace-nowrap">
                  {formatTime(row.checkInAt)}
                  {row.isLate ? (
                    <span className="ml-1 text-xs text-amber-700">+{row.lateByMinutes}m</span>
                  ) : null}
                </TD>
                <TD className="whitespace-nowrap">
                  {formatTime(row.checkOutAt)}
                  {row.isEarlyCheckOut ? (
                    <span className="ml-1 text-xs text-amber-700">−{row.earlyByMinutes}m</span>
                  ) : null}
                </TD>
                <TD>{minutesToHours(row.workedMinutes)}</TD>
                {/* The total alone cannot answer "why was this day short?" —
                    the times can, so each break is listed under it. */}
                <TD>
                  {minutesToHours(row.totalBreakMinutes)}
                  {row.breaks.length ? (
                    <div className="mt-0.5 space-y-0.5">
                      {row.breaks.map((entry) => (
                        <div key={entry.id} className="whitespace-nowrap text-xs text-muted-foreground">
                          {entry.type === 'DINNER' ? 'Dinner' : 'Lunch'}{' '}
                          {formatTime(entry.breakOutAt)}–
                          {entry.breakInAt ? formatTime(entry.breakInAt) : 'ongoing'}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </TD>
                <TD>
                  <Badge variant={STATUS_VARIANT[row.status]}>
                    {row.status.replace('_', ' ').toLowerCase()}
                  </Badge>
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    {/* Marks a record written from an approved correction rather
                        than a punch — the only way an unpunched time exists. */}
                    {row.isManualEntry ? <Badge variant="outline">Manual</Badge> : null}
                    {row.flags.map((flag) => (
                      <Badge key={flag.id} variant="warning" title={flag.detail ?? undefined}>
                        {flag.type.replace(/_/g, ' ').toLowerCase()}
                      </Badge>
                    ))}
                  </div>
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>
    </div>
  )
}
