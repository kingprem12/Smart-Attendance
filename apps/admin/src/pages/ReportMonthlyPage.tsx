import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { useDepartmentsQuery } from '@/features/departments/departmentsApi'
import { useRole } from '@/features/auth/useRole'
import {
  useMonthlyAttendanceReportQuery, useRecordReportAccessMutation, monthBounds,
} from '@/features/reports/reportsApi'
import { formatDate } from '@/lib/utils'
import { Button, ErrorState, Input, Label, Spinner } from '@/components/ui'
import { Select } from '@/components/ui/dialog'
import { Table, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'
import { currentMonth, formatHours } from './ReportsPage'

const Stat = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="rounded-md border bg-card px-3 py-2">
    <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className="mt-0.5 text-xl font-semibold">{value}</p>
  </div>
)

export const ReportMonthlyPage = () => {
  const { isOrgWide } = useRole()
  const [month, setMonth] = useState(currentMonth())
  const [departmentId, setDepartmentId] = useState('')
  const [search, setSearch] = useState('')

  const { data, isLoading, isError, isFetching, refetch } = useMonthlyAttendanceReportQuery({
    month,
    departmentId: departmentId || undefined,
  })
  const { data: departments } = useDepartmentsQuery({ status: 'ACTIVE' })
  const [recordAccess] = useRecordReportAccessMutation()

  // Keyed on the filters, not on `data`, so a focus refetch does not record a
  // second access for a report nobody asked for again (PRD §117).
  useEffect(() => {
    if (!data) return
    const { from, to } = monthBounds(month)
    void recordAccess({
      reportType: 'MONTHLY',
      action: 'GENERATE',
      departmentId: departmentId || undefined,
      from,
      to,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, departmentId, Boolean(data)])

  // Filtering the assembled rows rather than refetching: the month is already
  // in memory, and the employee list endpoint's search would not narrow the
  // attendance that has been joined onto it.
  const rows = (data?.rows ?? []).filter((r) =>
    search
      ? `${r.name} ${r.employeeCode} ${r.department}`.toLowerCase().includes(search.toLowerCase())
      : true,
  )

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3 print:hidden">
        <div className="space-y-1.5">
          <Label htmlFor="rm-month" className="text-xs text-muted-foreground">Month</Label>
          <Input id="rm-month" type="month" className="w-40" value={month}
            onChange={(e) => setMonth(e.target.value)} />
        </div>

        {isOrgWide ? (
          <div className="space-y-1.5">
            <Label htmlFor="rm-dept" className="text-xs text-muted-foreground">Department</Label>
            <Select id="rm-dept" className="w-48" value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">All departments</option>
              {departments?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="rm-search" className="text-xs text-muted-foreground">Search</Label>
          <Input id="rm-search" className="w-56" placeholder="Name or code"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>

        <Button
          variant="outline"
          disabled={!data || rows.length === 0}
          onClick={() => {
            const { from, to } = monthBounds(month)
            void recordAccess({
              reportType: 'MONTHLY',
              action: 'DOWNLOAD',
              departmentId: departmentId || undefined,
              from,
              to,
            })
            window.print()
          }}
        >
          <Printer className="h-4 w-4" />
          Download PDF
        </Button>

        {isFetching && !isLoading ? <Spinner className="mb-2.5" /> : null}
      </div>

      {isError ? (
        <ErrorState message="Could not build this report." onRetry={refetch} />
      ) : (
        <div id="report-sheet">
          <div className="mb-4 hidden print:block">
            <h1 className="text-xl font-semibold">Monthly attendance report</h1>
            <p className="text-sm text-muted-foreground">
              {data ? `${formatDate(data.range.from)} to ${formatDate(data.range.to)}` : month}
              {departmentId && departments
                ? ` · ${departments.find((d) => d.id === departmentId)?.name}`
                : ' · all departments'}
              {' · generated '}{formatDate(new Date())}
            </p>
          </div>

          {data && data.truncated.length > 0 ? (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              This month holds more {data.truncated.join(' and ')} records than one report can read,
              so the figures below are incomplete. Filter by department to bring it within range.
            </p>
          ) : null}

          {data ? (
            <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Stat label="Employees" value={data.totals.employees} />
              <Stat label="Present days" value={data.totals.present} />
              <Stat label="Absent days" value={data.totals.absent} />
              <Stat label="Leave days" value={data.totals.leave} />
              <Stat label="Hours worked" value={formatHours(data.totals.workedMinutes)} />
            </div>
          ) : null}

          <Table>
            <THead>
              <TR>
                <TH>Code</TH><TH>Employee</TH><TH>Department</TH>
                <TH>Working days</TH><TH>Present</TH><TH>Absent</TH><TH>Leave</TH><TH>WFH</TH>
                <TH>Half day</TH><TH>Incomplete</TH><TH>Late</TH><TH>Early out</TH>
                <TH>Hours</TH><TH>Attendance</TH>
              </TR>
            </THead>
            <TBody>
              <TableState
                isLoading={isLoading}
                isError={isError}
                isEmpty={rows.length === 0}
                colSpan={13}
                emptyTitle={search ? 'No employee matches that search' : 'Nothing recorded this month'}
                emptyDescription={
                  search
                    ? undefined
                    : 'Attendance appears here once employees punch in through the mobile app.'
                }
                onRetry={refetch}
              >
                {rows.map((r) => (
                  <TR key={r.employeeId}>
                    <TD className="whitespace-nowrap">{r.employeeCode}</TD>
                    <TD className="whitespace-nowrap font-medium">{r.name}</TD>
                    <TD>{r.department}</TD>
                    <TD>{r.workingDays}</TD>
                    <TD>{r.present}</TD>
                    <TD>{r.absent}</TD>
                    <TD>{r.leave}</TD>
                    <TD>{r.wfh}</TD>
                    <TD>{r.halfDay}</TD>
                    <TD>{r.incomplete}</TD>
                    <TD>{r.lateDays}</TD>
                    <TD>{r.earlyOutDays}</TD>
                    <TD className="whitespace-nowrap">{formatHours(r.workedMinutes)}</TD>
                    <TD>{r.attendanceRate === null ? '—' : `${r.attendanceRate}%`}</TD>
                  </TR>
                ))}
              </TableState>
            </TBody>
          </Table>

          <p className="mt-3 text-xs text-muted-foreground">
            Attendance percentage counts present, WFH and half days against the days the employee
            was expected in. Holidays, weekly offs and approved leave are excluded from both sides,
            so an authorised absence never reduces the figure.
          </p>
        </div>
      )}
    </div>
  )
}
