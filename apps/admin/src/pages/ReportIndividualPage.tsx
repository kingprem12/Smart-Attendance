import { useEffect, useMemo, useState } from 'react'
import { Printer, Search } from 'lucide-react'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import {
  useIndividualReportQuery, monthBounds, yearBounds, minutesLoggedInWindow,
  useRecordReportAccessMutation,
} from '@/features/reports/reportsApi'
import { employmentTypeLabel, formatClockTime, formatDate, formatTime } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState,
  Input, Label, Spinner,
} from '@/components/ui'
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table'
import { currentMonth, formatHours } from './ReportsPage'

/** One label/value line, used throughout the printed sheet. */
const Row = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex gap-3 py-1.5 text-sm">
    <span className="w-44 shrink-0 text-muted-foreground">{label}</span>
    <span className="min-w-0">{value}</span>
  </div>
)

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card className="mb-4 break-inside-avoid">
    <CardHeader className="pb-3">
      <CardTitle className="text-base">{title}</CardTitle>
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
)

const Stat = ({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) => (
  <div className="rounded-md border px-3 py-2">
    <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className="mt-0.5 text-xl font-semibold">{value}</p>
    {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
  </div>
)

export const ReportIndividualPage = () => {
  const [search, setSearch] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [month, setMonth] = useState(currentMonth())
  // PRD §117 asks for date, month and year. A year is expressible as a range,
  // but making someone type both ends to see an appraisal period is friction
  // for the most common report there is.
  const [period, setPeriod] = useState<'month' | 'year' | 'range'>('month')
  const [year, setYear] = useState(currentMonth().slice(0, 4))
  const [range, setRange] = useState(monthBounds(currentMonth()))

  const effective =
    period === 'month' ? monthBounds(month) : period === 'year' ? yearBounds(year) : range
  const [recordAccess] = useRecordReportAccessMutation()

  // Search is server-side, matching the employee directory (PRD §9, §99).
  const { data: employees, isFetching: searching } = useEmployeesQuery({
    pageSize: 25,
    search: search || undefined,
  })

  const { data, isLoading, isError, refetch } = useIndividualReportQuery(
    { employeeId, from: effective.from, to: effective.to },
    { skip: !employeeId },
  )

  /**
   * Keyed on the subject and period rather than on `data`, so a background
   * refetch — RTK Query refetches on window focus — does not record a second
   * access for a report nobody asked for again. `data` gates it so a failed
   * fetch is not recorded as a report anyone saw.
   */
  useEffect(() => {
    if (!employeeId || !data) return
    void recordAccess({
      reportType: 'INDIVIDUAL',
      action: 'GENERATE',
      employeeId,
      from: effective.from,
      to: effective.to,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId, effective.from, effective.to, Boolean(data)])

  const performance = useMemo(() => {
    if (!data) return null
    const { attendance, tasks, range } = data
    const expected = attendance.filter(
      (a) => a.status !== 'HOLIDAY' && a.status !== 'WEEKLY_OFF' && a.status !== 'LEAVE',
    ).length
    const attended =
      attendance.filter((a) => a.status === 'PRESENT' || a.status === 'WFH').length +
      attendance.filter((a) => a.status === 'HALF_DAY').length * 0.5
    const withCheckIn = attendance.filter((a) => a.checkInAt).length
    const onTime = attendance.filter((a) => a.checkInAt && !a.isLate).length
    const completed = tasks.filter((t) => t.status === 'COMPLETED').length

    return {
      expected,
      attended,
      attendanceRate: expected ? Math.round((attended / expected) * 1000) / 10 : null,
      punctuality: withCheckIn ? Math.round((onTime / withCheckIn) * 1000) / 10 : null,
      lateDays: attendance.filter((a) => a.isLate).length,
      earlyOutDays: attendance.filter((a) => a.isEarlyCheckOut).length,
      workedMinutes: attendance.reduce((s, a) => s + (a.workedMinutes ?? 0), 0),
      taskTotal: tasks.length,
      taskCompleted: completed,
      taskCompletionRate: tasks.length ? Math.round((completed / tasks.length) * 1000) / 10 : null,
      taskMinutes: minutesLoggedInWindow(tasks, range.from, range.to),
    }
  }, [data])

  const selected = employees?.data.find((e) => e.id === employeeId)

  return (
    <div>
      {/* Controls never print — the sheet should carry the report, not the UI. */}
      <div className="mb-5 flex flex-wrap items-end gap-3 print:hidden">
        <div className="space-y-1.5">
          <Label htmlFor="emp-search" className="text-xs text-muted-foreground">Find employee</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              id="emp-search"
              className="w-64 pl-8"
              placeholder="Name, code or email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="emp-pick" className="text-xs text-muted-foreground">Employee</Label>
          <select
            id="emp-pick"
            className="flex h-9 w-72 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
          >
            <option value="">Select an employee…</option>
            {employees?.data.map((e) => (
              <option key={e.id} value={e.id}>
                {e.employeeCode} · {e.firstName} {e.lastName}
                {e.status === 'ACTIVE' ? '' : ` (${e.status.toLowerCase()})`}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="period" className="text-xs text-muted-foreground">Period</Label>
          <select
            id="period"
            className="flex h-9 w-32 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
            value={period}
            onChange={(e) => setPeriod(e.target.value as 'month' | 'year' | 'range')}
          >
            <option value="month">Month</option>
            <option value="year">Year</option>
            <option value="range">Date range</option>
          </select>
        </div>

        {period === 'month' ? (
          <div className="space-y-1.5">
            <Label htmlFor="month" className="text-xs text-muted-foreground">Month</Label>
            <Input id="month" type="month" className="w-40" value={month}
              onChange={(e) => setMonth(e.target.value)} />
          </div>
        ) : period === 'year' ? (
          <div className="space-y-1.5">
            <Label htmlFor="year" className="text-xs text-muted-foreground">Year</Label>
            <Input id="year" type="number" min="2000" max="2100" className="w-28" value={year}
              onChange={(e) => setYear(e.target.value)} />
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="from" className="text-xs text-muted-foreground">From</Label>
              <Input id="from" type="date" className="w-40" value={range.from}
                onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="to" className="text-xs text-muted-foreground">To</Label>
              <Input id="to" type="date" className="w-40" value={range.to}
                onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
            </div>
          </>
        )}

        <Button
          variant="outline"
          disabled={!data}
          onClick={() => {
            void recordAccess({
              reportType: 'INDIVIDUAL',
              action: 'DOWNLOAD',
              employeeId,
              from: effective.from,
              to: effective.to,
            })
            window.print()
          }}
        >
          <Printer className="h-4 w-4" />
          Download PDF
        </Button>

        {searching ? <Spinner className="mb-2.5" /> : null}
      </div>

      {!employeeId ? (
        <EmptyState
          title="Choose an employee"
          description="Search by name, code or email, then pick a period."
        />
      ) : isLoading ? (
        <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
      ) : isError || !data ? (
        <ErrorState message="Could not build this report." onRetry={refetch} />
      ) : (
        <div id="report-sheet">
          {/* Printed header. Hidden on screen, where the page already has one. */}
          <div className="mb-4 hidden print:block">
            <h1 className="text-xl font-semibold">Employee report — {data.employee.firstName} {data.employee.lastName}</h1>
            <p className="text-sm text-muted-foreground">
              {data.employee.employeeCode} · {formatDate(effective.from)} to {formatDate(effective.to)}
              {' · generated '}{formatDate(new Date())}
            </p>
          </div>

          {data.truncated.length > 0 ? (
            <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              This period holds more {data.truncated.join(', ')} records than one report can read.
              Narrow the dates for a complete picture.
            </p>
          ) : null}

          <Section title="Personal information">
            <div className="grid gap-x-8 md:grid-cols-2">
              <div>
                <Row label="Name" value={`${data.employee.firstName} ${data.employee.lastName}`} />
                <Row label="Employee code" value={data.employee.employeeCode} />
                <Row label="Email" value={data.employee.email} />
                <Row label="Mobile" value={data.employee.mobileNumber ?? '—'} />
              </div>
              <div>
                <Row label="Emergency contact" value={data.employee.emergencyName ?? '—'} />
                <Row label="Relationship" value={data.employee.emergencyRelation ?? '—'} />
                <Row label="Emergency mobile" value={data.employee.emergencyMobile ?? '—'} />
              </div>
            </div>
          </Section>

          <Section title="Employment details">
            <div className="grid gap-x-8 md:grid-cols-2">
              <div>
                <Row label="Department" value={data.employee.currentDepartment?.name ?? '—'} />
                <Row label="Designation" value={data.employee.designation ?? '—'} />
                <Row label="Employment type" value={employmentTypeLabel(data.employee.type)} />
              </div>
              <div>
                <Row label="Status" value={
                  <Badge variant={data.employee.status === 'ACTIVE' ? 'success' : data.employee.status === 'TERMINATED' ? 'destructive' : 'secondary'}>
                    {data.employee.status.toLowerCase()}
                  </Badge>
                } />
                <Row label="Joining date" value={formatDate(data.employee.joiningDate)} />
                {data.employee.terminatedAt ? (
                  <Row label="Terminated" value={formatDate(data.employee.terminatedAt)} />
                ) : null}
              </div>
            </div>

            {data.departmentHistory.length > 1 ? (
              <div className="mt-3 border-t pt-3">
                <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">Department history</p>
                {data.departmentHistory.map((h) => (
                  <Row key={h.id} label={h.departmentName}
                    value={`${formatDate(h.effectiveFrom)} → ${h.effectiveTo ? formatDate(h.effectiveTo) : 'present'}`} />
                ))}
              </div>
            ) : null}

            {data.shiftAssignments.length > 0 ? (
              <div className="mt-3 border-t pt-3">
                <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">Shift assignments</p>
                {data.shiftAssignments.map((s) => (
                  <Row key={s.id} label={s.shiftName}
                    value={`${formatDate(s.effectiveFrom)} → ${s.effectiveTo ? formatDate(s.effectiveTo) : 'open-ended'}`} />
                ))}
              </div>
            ) : null}
          </Section>

          <Section title="Overall performance">
            {/*
              Derived from the records below, not a rating. The PRD defines no
              performance formula, so nothing here is weighted into a single
              score — see the note under the table.
            */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Attendance" value={performance?.attendanceRate === null ? '—' : `${performance?.attendanceRate}%`}
                hint={`${performance?.attended ?? 0} of ${performance?.expected ?? 0} expected days`} />
              <Stat label="Punctuality" value={performance?.punctuality === null ? '—' : `${performance?.punctuality}%`}
                hint={`${performance?.lateDays ?? 0} late arrival(s)`} />
              <Stat label="Hours worked" value={formatHours(performance?.workedMinutes ?? 0)}
                hint={`${performance?.earlyOutDays ?? 0} early departure(s)`} />
              <Stat label="Tasks completed"
                value={performance?.taskCompletionRate === null ? '—' : `${performance?.taskCompletionRate}%`}
                hint={`${performance?.taskCompleted ?? 0} of ${performance?.taskTotal ?? 0}, ${formatHours(performance?.taskMinutes ?? 0)} logged`} />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Holidays, weekly offs and approved leave are excluded from the expected days, so an
              authorised absence is not counted as a miss. These are the components; the PRD does
              not define a combined performance rating, so none is shown.
            </p>
          </Section>

          <Section title={`Attendance — ${data.attendance.length} record(s)`}>
            {data.attendance.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No attendance recorded in this period.</p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Date</TH><TH>Status</TH><TH>Shift</TH><TH>In</TH><TH>Out</TH>
                    <TH>Worked</TH><TH>Break</TH><TH>Notes</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.attendance.map((a) => (
                    <TR key={a.id}>
                      <TD>{formatDate(a.workDate)}</TD>
                      <TD className="capitalize">{a.status.replace('_', ' ').toLowerCase()}</TD>
                      <TD>{a.shiftNameSnapshot ?? '—'}</TD>
                      <TD>{a.checkInAt ? formatTime(a.checkInAt) : '—'}</TD>
                      <TD>{a.checkOutAt ? formatTime(a.checkOutAt) : '—'}</TD>
                      <TD>{formatHours(a.workedMinutes)}</TD>
                      <TD>{formatHours(a.totalBreakMinutes)}</TD>
                      <TD className="text-xs text-muted-foreground">
                        {[
                          a.isLate ? `late ${a.lateByMinutes}m` : null,
                          a.isEarlyCheckOut ? `early ${a.earlyByMinutes}m` : null,
                          a.isManualEntry ? 'manual' : null,
                        ].filter(Boolean).join(', ') || '—'}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Section>

          <Section title="Leave">
            {data.leaveBalance ? (
              <p className="mb-3 text-sm">
                Casual Leave balance{' '}
                <span className="font-semibold">{Number(data.leaveBalance.balance).toFixed(2)}</span>
                <span className="text-muted-foreground">
                  {' '}· {Number(data.leaveBalance.accruedTotal).toFixed(2)} accrued,{' '}
                  {Number(data.leaveBalance.consumedTotal).toFixed(2)} consumed
                </span>
              </p>
            ) : null}
            {data.leaves.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No leave in this period.</p>
            ) : (
              <Table>
                <THead>
                  <TR><TH>Type</TH><TH>From</TH><TH>To</TH><TH>Days</TH><TH>Status</TH><TH>Reason</TH></TR>
                </THead>
                <TBody>
                  {data.leaves.map((l) => (
                    <TR key={l.id}>
                      <TD className="capitalize">{l.type.replace('_', ' ').toLowerCase()}</TD>
                      <TD>{formatDate(l.fromDate)}</TD>
                      <TD>{formatDate(l.toDate)}</TD>
                      <TD>{Number(l.days).toFixed(2)}</TD>
                      <TD className="capitalize">{l.status.toLowerCase()}</TD>
                      <TD className="max-w-xs truncate text-muted-foreground">{l.reason}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Section>

          <Section title="Permission requests">
            {data.permissions.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No permission requests in this period.</p>
            ) : (
              <Table>
                <THead>
                  <TR><TH>Date</TH><TH>From</TH><TH>To</TH><TH>Duration</TH><TH>Status</TH><TH>Reason</TH></TR>
                </THead>
                <TBody>
                  {data.permissions.map((p) => (
                    <TR key={p.id}>
                      <TD>{formatDate(p.date)}</TD>
                      <TD>{formatClockTime(p.startTime)}</TD>
                      <TD>{formatClockTime(p.endTime)}</TD>
                      <TD>{formatHours(p.durationMinutes)}</TD>
                      <TD className="capitalize">{p.status.toLowerCase()}</TD>
                      <TD className="max-w-xs truncate text-muted-foreground">{p.reason}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Section>

          <Section title="Work from home">
            {data.wfh.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No WFH requests in this period.</p>
            ) : (
              <Table>
                <THead>
                  <TR><TH>From</TH><TH>To</TH><TH>Status</TH><TH>Reason</TH></TR>
                </THead>
                <TBody>
                  {data.wfh.map((w) => (
                    <TR key={w.id}>
                      <TD>{formatDate(w.fromDate)}</TD>
                      <TD>{formatDate(w.toDate)}</TD>
                      <TD className="capitalize">{w.status.toLowerCase()}</TD>
                      <TD className="max-w-xs truncate text-muted-foreground">{w.reason ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Section>

          <Section title="Performance — tasks">
            {data.tasks.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No tasks in this period.</p>
            ) : (
              <Table>
                <THead>
                  <TR><TH>Task</TH><TH>Status</TH><TH>Due</TH><TH>Subtasks</TH><TH>Logged</TH><TH>Reviews</TH></TR>
                </THead>
                <TBody>
                  {data.tasks.map((t) => (
                    <TR key={t.id}>
                      <TD className="max-w-xs truncate">{t.title}</TD>
                      <TD className="capitalize">{t.status.replace('_', ' ').toLowerCase()}</TD>
                      <TD>{t.dueDate ? formatDate(t.dueDate) : '—'}</TD>
                      <TD>
                        {t.subtasks.length
                          ? `${t.subtasks.filter((s) => s.status === 'COMPLETED').length}/${t.subtasks.length}`
                          : '—'}
                      </TD>
                      <TD>{formatHours(t.totalMinutes)}</TD>
                      <TD>{t.reviews.length || '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Section>

          {selected ? null : null}
        </div>
      )}
    </div>
  )
}
