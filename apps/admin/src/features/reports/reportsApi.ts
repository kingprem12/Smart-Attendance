import type { FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query'
import { api } from '@/app/api'
import type { Employee, Paginated } from '@/app/types'
import type { AttendanceRecord } from '@/features/attendance/attendanceApi'
import type {
  LeaveBalance, LeaveRequest, PermissionRequest, WfhRequest,
} from '@/features/approvals/approvalsApi'
import type { Task } from '@/features/performance/performanceApi'
import type { DepartmentAssignment } from '@/features/employees/employeesApi'
import type { ShiftAssignment } from '@/features/shifts/shiftsApi'

/**
 * Reports are ASSEMBLED IN THE CLIENT from the existing endpoints.
 *
 * The API has no /reports resource, and adding one would mean new backend
 * routes, tests and an OpenAPI change — outside "use the existing API
 * structure". Each report therefore issues the same calls an admin could make
 * by hand and joins the results here.
 *
 * That inherits the API's authorization exactly: a Department Admin's queries
 * are scoped in the backend's query builder, so their report contains their
 * department and nothing else, without this file knowing the rule (PRD §25).
 */

/**
 * What RTK Query hands a `queryFn` as its fourth argument. It may resolve
 * synchronously, so the return type is deliberately a union rather than a
 * Promise — `await` copes with both.
 */
type BQResult = { data?: unknown; error?: FetchBaseQueryError }
// PromiseLike, not Promise: RTK types this as MaybePromise, which is
// `T | PromiseLike<T>`, and a Promise-only signature does not accept it.
type FetchFn = (arg: string | FetchArgs) => BQResult | PromiseLike<BQResult>

/** The API's ceiling (paginationSchema: max 100). */
const PAGE_SIZE = 100

/**
 * Pages hold at 20 (2 000 rows). Reports are read across a month or a year and
 * a runaway loop would hammer the API, so the cap is explicit and the caller is
 * told when it bites rather than being handed a silently short list.
 */
const MAX_PAGES = 20

interface PagedResult<T> {
  rows: T[]
  truncated: boolean
  error?: FetchBaseQueryError
}

const fetchAllPages = async <T>(
  fetchWithBQ: FetchFn,
  url: string,
  params: Record<string, string | number | undefined>,
): Promise<PagedResult<T>> => {
  const rows: T[] = []
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== ''),
  )

  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await fetchWithBQ({ url, params: { ...clean, page, pageSize: PAGE_SIZE } })
    if (result.error) return { rows, truncated: false, error: result.error }

    const body = result.data as Paginated<T>
    rows.push(...body.data)
    if (page >= body.meta.totalPages || body.data.length === 0) {
      return { rows, truncated: false }
    }
  }
  return { rows, truncated: true }
}

/** `YYYY-MM` to the first and last dates of that month. */
/**
 * A task belongs to a reporting window if it was open during it — the same
 * overlap test used for leave and WFH. Matching only tasks *due* inside the
 * window dropped anything worked on all month but due next month, and took
 * its logged hours with it. An absent start or due date is unbounded on that
 * side, so a task with neither is always open.
 */
export const taskOverlapsWindow = (
  task: Pick<Task, 'startDate' | 'dueDate'>,
  from: string,
  to: string,
) =>
  (!task.startDate || task.startDate.slice(0, 10) <= to) &&
  (!task.dueDate || task.dueDate.slice(0, 10) >= from)

/**
 * Effort logged inside the window only. A task's `totalMinutes` is its
 * lifetime total, so summing that would report every hour of a two-month task
 * against whichever month the reader happened to open.
 */
export const minutesLoggedInWindow = (
  tasks: Pick<Task, 'timeEntries'>[],
  from: string,
  to: string,
) =>
  tasks.reduce(
    (total, task) =>
      total +
      (task.timeEntries ?? [])
        .filter((entry) => entry.workDate.slice(0, 10) >= from && entry.workDate.slice(0, 10) <= to)
        .reduce((sum, entry) => sum + entry.minutes, 0),
    0,
  )

/** A calendar year, for the year option of the period filter (PRD §117). */
export const yearBounds = (year: string) => ({ from: `${year}-01-01`, to: `${year}-12-31` })

export const monthBounds = (month: string) => {
  const [year, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

const withinRange = (date: string | null, from: string, to: string) => {
  if (!date) return false
  const day = date.slice(0, 10)
  return day >= from && day <= to
}

/* ------------------------------------------------- individual report --- */

export interface IndividualReport {
  employee: Employee
  range: { from: string; to: string }
  departmentHistory: DepartmentAssignment[]
  shiftAssignments: ShiftAssignment[]
  attendance: AttendanceRecord[]
  leaves: LeaveRequest[]
  permissions: PermissionRequest[]
  wfh: WfhRequest[]
  tasks: Task[]
  leaveBalance: LeaveBalance | null
  /** Datasets that hit the page cap, so the UI can say the list is partial. */
  truncated: string[]
}

/* --------------------------------------------- monthly attendance --- */

export interface MonthlyAttendanceRow {
  employeeId: string
  employeeCode: string
  name: string
  department: string
  present: number
  absent: number
  leave: number
  wfh: number
  halfDay: number
  incomplete: number
  nonWorking: number
  /**
   * Days the employee was expected in — the denominator behind the attendance
   * percentage. PRD §117 lists it as a column of its own, and showing it lets
   * a reader check the percentage rather than having to trust it.
   */
  workingDays: number
  lateDays: number
  earlyOutDays: number
  workedMinutes: number
  /** Days counted as attended over days expected — see the page for the rule. */
  attendanceRate: number | null
}

export interface MonthlyAttendanceReport {
  month: string
  range: { from: string; to: string }
  rows: MonthlyAttendanceRow[]
  totals: {
    employees: number
    present: number
    absent: number
    leave: number
    wfh: number
    workedMinutes: number
  }
  truncated: string[]
}

const countBy = (records: AttendanceRecord[], status: string) =>
  records.filter((r) => r.status === status).length

/**
 * Days the employee was expected in: everything except holidays, weekly offs
 * and approved leave. Exported so the column and the percentage below share
 * one definition and cannot drift apart.
 */
export const expectedDays = (records: { status: string }[]) =>
  records.filter(
    (r) => r.status !== 'HOLIDAY' && r.status !== 'WEEKLY_OFF' && r.status !== 'LEAVE',
  ).length

/**
 * Attended days over days the employee was expected in.
 *
 * HOLIDAY and WEEKLY_OFF are excluded from both sides — counting a Sunday as a
 * missed day would make every rate wrong. Approved LEAVE and WFH are excluded
 * from the denominator too: they are authorised, and holding them against an
 * attendance percentage would misreport an approved absence as a failure.
 */
const attendanceRate = (records: AttendanceRecord[]) => {
  const attended = countBy(records, 'PRESENT') + countBy(records, 'WFH') + countBy(records, 'HALF_DAY') * 0.5
  const expected = expectedDays(records)
  if (expected === 0) return null
  return Math.round((attended / expected) * 1000) / 10
}

export const reportsApi = api.injectEndpoints({
  endpoints: (build) => ({
    individualReport: build.query<IndividualReport, { employeeId: string; from: string; to: string }>({
      queryFn: async ({ employeeId, from, to }, _api, _extra, fetchWithBQ) => {
        const employeeResult = await fetchWithBQ(`/employees/${employeeId}`)
        if (employeeResult.error) return { error: employeeResult.error as FetchBaseQueryError }
        const employee = employeeResult.data as Employee

        const [history, shifts, attendance, leaves, permissions, wfh, tasks, balance] =
          await Promise.all([
            fetchWithBQ(`/employees/${employeeId}/department-history`),
            fetchWithBQ({ url: '/shift-assignments', params: { employeeId } }),
            fetchAllPages<AttendanceRecord>(fetchWithBQ, '/attendance', { employeeId, from, to }),
            // The leave endpoint filters by employee but not by date, so the
            // range is applied here.
            fetchAllPages<LeaveRequest>(fetchWithBQ, '/leaves', { employeeId }),
            // Permission and WFH accept neither filter, so every row is read
            // and narrowed locally. See the module note in the page.
            fetchAllPages<PermissionRequest>(fetchWithBQ, '/permissions', {}),
            fetchAllPages<WfhRequest>(fetchWithBQ, '/wfh', {}),
            fetchAllPages<Task>(fetchWithBQ, '/tasks', { employeeId }),
            fetchWithBQ({ url: '/leaves/balance', params: { employeeId } }),
          ])

        for (const result of [attendance, leaves, permissions, wfh, tasks]) {
          if (result.error) return { error: result.error }
        }
        if (history.error) return { error: history.error as FetchBaseQueryError }

        const truncated = [
          attendance.truncated && 'attendance',
          leaves.truncated && 'leave',
          permissions.truncated && 'permission',
          wfh.truncated && 'WFH',
          tasks.truncated && 'tasks',
        ].filter(Boolean) as string[]

        return {
          data: {
            employee,
            range: { from, to },
            departmentHistory: (history.data as DepartmentAssignment[]) ?? [],
            shiftAssignments: (shifts.data as ShiftAssignment[]) ?? [],
            attendance: attendance.rows,
            leaves: leaves.rows.filter(
              (l) => l.fromDate.slice(0, 10) <= to && l.toDate.slice(0, 10) >= from,
            ),
            permissions: permissions.rows.filter(
              (p) => p.employeeId === employeeId && withinRange(p.date, from, to),
            ),
            wfh: wfh.rows.filter(
              (w) =>
                w.employeeId === employeeId &&
                w.fromDate.slice(0, 10) <= to &&
                w.toDate.slice(0, 10) >= from,
            ),
            tasks: tasks.rows.filter((t) => taskOverlapsWindow(t, from, to)),
            // The balance is a running total, not a windowed figure; a failure
            // here must not lose the rest of the report.
            leaveBalance: balance.error ? null : (balance.data as LeaveBalance),
            truncated,
          },
        }
      },
      providesTags: (_r, _e, { employeeId }) => [{ type: 'Employee', id: employeeId }, 'Attendance', 'Leave'],
    }),

    monthlyAttendanceReport: build.query<
      MonthlyAttendanceReport,
      { month: string; departmentId?: string }
    >({
      queryFn: async ({ month, departmentId }, _api, _extra, fetchWithBQ) => {
        const { from, to } = monthBounds(month)

        const employeesResult = await fetchAllPages<Employee>(fetchWithBQ, '/employees', {
          departmentId,
          // Terminated staff still worked part of a past month, so the report
          // covers every status rather than the default ACTIVE-only list.
          status: undefined,
        })
        if (employeesResult.error) return { error: employeesResult.error }

        const attendanceResult = await fetchAllPages<AttendanceRecord>(fetchWithBQ, '/attendance', {
          from, to, departmentId,
        })
        if (attendanceResult.error) return { error: attendanceResult.error }

        const byEmployee = new Map<string, AttendanceRecord[]>()
        for (const record of attendanceResult.rows) {
          const list = byEmployee.get(record.employeeId)
          if (list) list.push(record)
          else byEmployee.set(record.employeeId, [record])
        }

        const rows: MonthlyAttendanceRow[] = employeesResult.rows
          .map((employee) => {
            const records = byEmployee.get(employee.id) ?? []
            return {
              employeeId: employee.id,
              employeeCode: employee.employeeCode,
              name: `${employee.firstName} ${employee.lastName}`,
              department: employee.currentDepartment?.name ?? '—',
              present: countBy(records, 'PRESENT'),
              absent: countBy(records, 'ABSENT'),
              leave: countBy(records, 'LEAVE'),
              wfh: countBy(records, 'WFH'),
              halfDay: countBy(records, 'HALF_DAY'),
              incomplete: countBy(records, 'INCOMPLETE'),
              nonWorking: countBy(records, 'HOLIDAY') + countBy(records, 'WEEKLY_OFF'),
              workingDays: expectedDays(records),
              lateDays: records.filter((r) => r.isLate).length,
              earlyOutDays: records.filter((r) => r.isEarlyCheckOut).length,
              workedMinutes: records.reduce((sum, r) => sum + (r.workedMinutes ?? 0), 0),
              attendanceRate: attendanceRate(records),
            }
          })
          .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))

        return {
          data: {
            month,
            range: { from, to },
            rows,
            totals: {
              employees: rows.length,
              present: rows.reduce((s, r) => s + r.present, 0),
              absent: rows.reduce((s, r) => s + r.absent, 0),
              leave: rows.reduce((s, r) => s + r.leave, 0),
              wfh: rows.reduce((s, r) => s + r.wfh, 0),
              workedMinutes: rows.reduce((s, r) => s + r.workedMinutes, 0),
            },
            truncated: [
              employeesResult.truncated && 'employees',
              attendanceResult.truncated && 'attendance',
            ].filter(Boolean) as string[],
          },
        }
      },
      providesTags: ['Attendance', 'Employee'],
    }),

    /**
     * Records that a report was generated or downloaded (PRD §117). Reports
     * are assembled in the browser, so there is no server-side generation to
     * hang the record on — the panel reports the access itself.
     *
     * Deliberately not `invalidatesTags: ['Audit']`: recording an access must
     * not refetch the report that triggered it, which would record another.
     */
    recordReportAccess: build.mutation<
      void,
      {
        reportType: 'INDIVIDUAL' | 'MONTHLY'
        action: 'GENERATE' | 'DOWNLOAD'
        employeeId?: string
        departmentId?: string
        from: string
        to: string
      }
    >({
      query: (body) => ({ url: '/reports/access', method: 'POST', body }),
    }),
  }),
})

export const {
  useIndividualReportQuery, useMonthlyAttendanceReportQuery, useRecordReportAccessMutation,
} = reportsApi
