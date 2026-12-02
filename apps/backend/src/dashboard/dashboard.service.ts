import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { businessDate, businessDateString, dateOnlyString, addDays } from '../common/time.js'
import { getCasualLeaveBalance } from '../leave/leave.service.js'
import { resolveWorkDate } from '../attendance/attendance.service.js'
import { getMonthCalendar, resolveWorkingDays } from '../work-calendar/work-calendar.service.js'
import { isOrgWide } from '../middleware/authorize.js'
import { forbidden, unprocessable } from '../common/errors.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { readAttendancePolicy } from '../settings/settings.service.js'

/**
 * Dashboards (PRD §91, §92).
 *
 * Each is ONE endpoint returning everything the screen needs. The alternative —
 * a client firing six requests on load — is slower on mobile and makes the
 * screen's data dependent on six separate failure modes.
 */

export const getEmployeeDashboard = async (employeeId: string, now = new Date()) => {
  const today = businessDate(now)
  const { workDate, shift } = await resolveWorkDate(employeeId, now)

  /**
   * The working week, Monday to Sunday, in the organisation's timezone
   * (DENDO, 2026-10-27).
   *
   * Monday rather than Sunday because that is how DENDO's week reads on the
   * work calendar, and a summary that disagrees with the calendar beside it
   * is worse than no summary.
   */
  const weekStart = addDays(today, -((today.getUTCDay() + 6) % 7))
  const weekEnd = addDays(weekStart, 6)

  const [policy, attendance, balance, openTasks, unread, upcoming] = await Promise.all([
    readAttendancePolicy(),
    prisma.attendance.findUnique({
      where: { employeeId_workDate: { employeeId, workDate } },
      include: { breaks: true, flags: true },
    }),
    getCasualLeaveBalance(employeeId),
    prisma.task.count({ where: { employeeId, status: { in: ['TODO', 'IN_PROGRESS', 'BLOCKED'] } } }),
    prisma.notification.count({ where: { employeeId, readAt: null } }),
    prisma.workingDayException.findMany({
      where: { date: { gte: today, lte: addDays(today, 30) }, isWorkingDay: false },
      orderBy: { date: 'asc' },
      take: 5,
    }),
  ])

  const openBreak = attendance?.breaks.find((b) => !b.breakInAt)

  /**
   * This week so far, and what is waiting on somebody else (DENDO,
   * 2026-10-27).
   *
   * Loaded in a second batch rather than a third request: the home screen is
   * one endpoint by design (see above), and these depend on the week bounds
   * computed from the business date.
   *
   * The week counts stop at TODAY. A Monday showing "0 of 5 days present"
   * because Thursday has not happened yet reads as a problem rather than a
   * week in progress.
   */
  const [weekDays, weekAttendance, pendingLeave, pendingPermission, pendingWfh] =
    await Promise.all([
      resolveWorkingDays(weekStart, today, employeeId),
      prisma.attendance.findMany({
        where: { employeeId, workDate: { gte: weekStart, lte: today } },
        select: { status: true, isLate: true },
      }),
      prisma.leaveRequest.findMany({
        where: { employeeId, status: 'PENDING' },
        orderBy: { fromDate: 'asc' },
        select: { id: true, type: true, fromDate: true, toDate: true, days: true },
      }),
      prisma.permissionRequest.findMany({
        where: { employeeId, status: 'PENDING' },
        orderBy: { date: 'asc' },
        select: { id: true, date: true, durationMinutes: true },
      }),
      prisma.wfhRequest.findMany({
        where: { employeeId, status: 'PENDING' },
        orderBy: { fromDate: 'asc' },
        select: { id: true, fromDate: true, toDate: true },
      }),
    ])

  const scheduledSoFar = [...weekDays.values()].filter((day) => day.isWorkingDay).length
  const countWhere = (match: (status: string) => boolean) =>
    weekAttendance.filter((row) => match(row.status)).length

  /**
   * Everything still waiting on an approver, as one list.
   *
   * Three kinds in one list because the employee does not think of them as
   * three queues — they think "what have I asked for that has not come back".
   */
  const pendingRequests = [
    ...pendingLeave.map((r) => ({
      id: r.id,
      kind: 'LEAVE' as const,
      label: `${r.type.replace('_', ' ').toLowerCase()} leave`,
      detail: `${Number(r.days)} day${Number(r.days) === 1 ? '' : 's'}`,
      fromDate: dateOnlyString(r.fromDate),
      toDate: dateOnlyString(r.toDate),
    })),
    ...pendingPermission.map((r) => ({
      id: r.id,
      kind: 'PERMISSION' as const,
      label: 'permission',
      detail: `${r.durationMinutes} min`,
      fromDate: dateOnlyString(r.date),
      toDate: dateOnlyString(r.date),
    })),
    ...pendingWfh.map((r) => ({
      id: r.id,
      kind: 'WFH' as const,
      label: 'work from home',
      detail: '',
      fromDate: dateOnlyString(r.fromDate),
      toDate: dateOnlyString(r.toDate),
    })),
  ].sort((a, b) => a.fromDate.localeCompare(b.fromDate))

  return {
    workDate: dateOnlyString(workDate),
    todayShift: shift
      ? { id: shift.id, name: shift.name, startMinute: shift.startMinute, endMinute: shift.endMinute }
      : null,
    todayAttendance: attendance
      ? {
          status: attendance.status,
          checkInAt: attendance.checkInAt,
          checkOutAt: attendance.checkOutAt,
          isLate: attendance.isLate,
          flags: attendance.flags.map((f) => f.type),
        }
      : null,
    // What the home screen's primary button should do next, decided server-side
    // so the app does not re-derive the punch state machine.
    nextAction: !shift
      ? 'NONE'
      : !attendance?.checkInAt
        ? 'CHECK_IN'
        : openBreak
          ? 'BREAK_IN'
          : !attendance.checkOutAt
            ? 'CHECK_OUT'
            : 'NONE',
    // Whether a punch must carry coordinates — the geofence setting. Told to
    // the client so it asks the device for a location only when one will be
    // judged; with the geofence off the punch is immediate.
    locationRequired: policy.geofenceEnabled,
    casualLeaveBalance: balance.balance,
    openTaskCount: openTasks,
    unreadNotificationCount: unread,
    upcomingNonWorkingDays: upcoming.map((e) => ({
      date: dateOnlyString(e.date),
      type: e.type,
      reason: e.reason,
    })),
    /** Monday to today, so a week in progress does not read as a bad week. */
    thisWeek: {
      from: dateOnlyString(weekStart),
      to: dateOnlyString(weekEnd),
      scheduledSoFar,
      present: countWhere((s) => s === 'PRESENT' || s === 'WFH' || s === 'HALF_DAY'),
      late: weekAttendance.filter((row) => row.isLate).length,
      absent: countWhere((s) => s === 'ABSENT'),
      onLeave: countWhere((s) => s === 'LEAVE'),
    },
    pendingRequests,
  }
}

export const getAdminDashboard = async (subject: AuthSubject, now = new Date()) => {
  if (subject.type !== 'ADMIN') throw forbidden()
  const today = businessDate(now)

  // Department Admins see their own department; org-wide roles see everything.
  const departmentId = isOrgWide(subject) ? undefined : subject.departmentId ?? undefined
  if (!isOrgWide(subject) && !departmentId) {
    throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
  }

  const employeeScope = departmentId
    ? { departmentHistory: { some: { departmentId, effectiveTo: null } } }
    : {}
  const scoped = { employee: employeeScope }

  const [
    activeEmployees,
    interns,
    presentToday,
    absentToday,
    onLeaveToday,
    unresolvedFlags,
    pendingLeave,
    pendingPermission,
    pendingWfh,
    pendingAttendance,
    openQueries,
  ] = await Promise.all([
    prisma.employee.count({ where: { status: 'ACTIVE', ...employeeScope } }),
    prisma.employee.count({ where: { status: 'ACTIVE', type: 'INTERN', ...employeeScope } }),
    prisma.attendance.count({ where: { workDate: today, status: { in: ['PRESENT', 'INCOMPLETE'] }, ...scoped } }),
    prisma.attendance.count({ where: { workDate: today, status: 'ABSENT', ...scoped } }),
    prisma.attendance.count({ where: { workDate: today, status: { in: ['LEAVE', 'HALF_DAY', 'WFH'] }, ...scoped } }),
    prisma.attendanceFlag.count({ where: { resolvedAt: null, attendance: scoped } }),
    prisma.leaveRequest.count({ where: { status: 'PENDING', ...scoped } }),
    prisma.permissionRequest.count({ where: { status: 'PENDING', ...scoped } }),
    prisma.wfhRequest.count({ where: { status: 'PENDING', ...scoped } }),
    prisma.attendanceRequest.count({ where: { status: 'PENDING', ...scoped } }),
    prisma.query.count({
      where: {
        status: { in: ['PENDING', 'IN_REVIEW'] },
        ...(departmentId ? { departmentIdSnapshot: departmentId, isConfidential: false } : {}),
      },
    }),
  ])

  // Warn about months whose Saturday-off configuration has not been set (D25).
  // An unconfigured month is not an error — every Saturday simply works — but
  // it is almost always an oversight, so it is surfaced rather than silent.
  const monthsToCheck = [0, 1].map((offset) => {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  })
  const calendars = await Promise.all(monthsToCheck.map((m) => getMonthCalendar(m)))
  const unconfiguredMonths = calendars.filter((c) => !c.isConfigured).map((c) => c.month)

  // The enriched sections (leave, performance, alerts, events, activity) are
  // gathered in one pass alongside the counts above, keeping the dashboard the
  // ONE call PRD §91 describes.
  const [leaveSummary, performanceSummary, alerts, upcomingEvents, recentActivity] =
    await Promise.all([
      getLeaveSummary(employeeScope, today),
      getPerformanceSummary(employeeScope, today),
      getAlerts(scoped, employeeScope, today, isOrgWide(subject)),
      getUpcomingEvents(today),
      getRecentActivity(scoped, departmentId),
    ])

  return {
    leaveSummary,
    performanceSummary,
    alerts,
    upcomingEvents,
    recentActivity,
    date: dateOnlyString(today),
    scope: departmentId ? 'DEPARTMENT' : 'ORGANISATION',
    headcount: { active: activeEmployees, interns },
    attendanceToday: { present: presentToday, absent: absentToday, onLeaveOrWfh: onLeaveToday },
    pendingApprovals: {
      leave: pendingLeave,
      permission: pendingPermission,
      wfh: pendingWfh,
      attendanceCorrections: pendingAttendance,
      // What this admin can actually act on. A Department Admin sees the
      // numbers but cannot approve any of them (D30), so the UI should not
      // present them as a to-do list.
      actionableByYou: isOrgWide(subject),
    },
    unresolvedAttendanceFlags: unresolvedFlags,
    openQueries,
    warnings: unconfiguredMonths.map((month) => ({
      code: 'WORK_CALENDAR_UNCONFIGURED',
      message: `Saturday off-days have not been set for ${month}. All Saturdays are treated as working days.`,
      month,
    })),
  }
}

// ===========================================================================
// Dashboard sections (PRD §91)
//
// Each is a small, self-contained aggregate, so the dashboard stays one call
// while the pieces remain readable and separately testable. Every one takes an
// already-built department scope rather than re-deriving it: one place decides
// what an admin may see (PRD §107), and these consume that decision.
// ===========================================================================

type EmployeeScope = Prisma.EmployeeWhereInput
/** `{ employee: <scope> }`, for models that reach an employee by relation. */
type RelationScope = { employee: EmployeeScope }

const startOfMonth = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))

const monthString = (date: Date) =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`

const monthBounds = (month: string) => {
  const [year, mon] = month.split('-').map(Number)
  if (!year || !mon || mon < 1 || mon > 12) {
    throw unprocessable('INVALID_MONTH', 'Expected a month in YYYY-MM form.')
  }
  return {
    from: new Date(Date.UTC(year, mon - 1, 1)),
    // Day 0 of the next month is the last day of this one, leap years included.
    to: new Date(Date.UTC(year, mon, 0)),
  }
}

const round2 = (value: number) => Number(value.toFixed(2))

/**
 * Leave this month, plus the balance position across the scope.
 *
 * `totalCasualBalance` is summed from the ledger rather than read from a
 * counter — there is no counter, by design (D11). It can legitimately be
 * negative: an admin may approve a CASUAL request beyond the balance (D22), and
 * a negative total is a management decision to surface, not corruption to hide.
 */
const getLeaveSummary = async (employeeScope: EmployeeScope, today: Date) => {
  const monthStart = startOfMonth(today)
  const scoped = { employee: employeeScope }

  const [byType, pending, onLeaveToday, ledger, upcoming] = await Promise.all([
    // Overlap, not containment: a leave that began last month and runs into
    // this one is part of this month's picture.
    prisma.leaveRequest.groupBy({
      by: ['type'],
      where: { status: 'APPROVED', fromDate: { lte: today }, toDate: { gte: monthStart }, ...scoped },
      _sum: { days: true },
      _count: { _all: true },
    }),
    prisma.leaveRequest.count({ where: { status: 'PENDING', ...scoped } }),
    prisma.attendance.count({ where: { workDate: today, status: 'LEAVE', ...scoped } }),
    prisma.leaveLedgerEntry.aggregate({
      where: { type: 'CASUAL', employee: employeeScope },
      _sum: { amount: true },
    }),
    // Approved leave that has not started yet — what the roster looks like next.
    prisma.leaveRequest.count({
      where: { status: 'APPROVED', fromDate: { gt: today }, ...scoped },
    }),
  ])

  const daysFor = (type: string) =>
    round2(Number(byType.find((row) => row.type === type)?._sum.days ?? 0))

  return {
    month: monthString(monthStart),
    approvedRequests: byType.reduce((total, row) => total + row._count._all, 0),
    daysThisMonth: {
      casual: daysFor('CASUAL'),
      sick: daysFor('SICK'),
      lossOfPay: daysFor('LOSS_OF_PAY'),
    },
    pendingRequests: pending,
    onLeaveToday,
    upcomingApprovedLeaves: upcoming,
    totalCasualBalance: round2(Number(ledger._sum.amount ?? 0)),
  }
}

/** Task activity this month, and what is waiting on an admin. */
const getPerformanceSummary = async (employeeScope: EmployeeScope, today: Date) => {
  const monthStart = startOfMonth(today)
  const scoped = { employee: employeeScope }

  const [byStatus, completedThisMonth, awaitingReview, minutes] = await Promise.all([
    prisma.task.groupBy({ by: ['status'], where: scoped, _count: { _all: true } }),
    prisma.task.count({ where: { status: 'COMPLETED', completedAt: { gte: monthStart }, ...scoped } }),
    // Completed but never reviewed. The first review locks the task (PRD §74),
    // so an unlocked completed task is one nobody has looked at yet.
    prisma.task.count({ where: { status: 'COMPLETED', isLocked: false, ...scoped } }),
    prisma.taskTimeEntry.aggregate({
      where: { workDate: { gte: monthStart, lte: today }, task: scoped },
      _sum: { minutes: true },
    }),
  ])

  const countFor = (status: string) =>
    byStatus.find((row) => row.status === status)?._count._all ?? 0

  const total = byStatus.reduce((sum, row) => sum + row._count._all, 0)
  const completed = countFor('COMPLETED')

  return {
    month: monthString(monthStart),
    totalTasks: total,
    todo: countFor('TODO'),
    inProgress: countFor('IN_PROGRESS'),
    blocked: countFor('BLOCKED'),
    completed,
    completionRate: total === 0 ? 0 : round2((completed / total) * 100),
    completedThisMonth,
    awaitingReview,
    hoursLoggedThisMonth: round2((minutes._sum.minutes ?? 0) / 60),
  }
}

export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL'

export interface DashboardAlert {
  code: string
  severity: AlertSeverity
  title: string
  message: string
  count: number
  href: string
  /** Whether THIS admin can act on it, or is only being kept informed. */
  actionable: boolean
}

/**
 * Attendance alerts.
 *
 * Only NON-ZERO conditions are returned. A dashboard that lists "0 unresolved
 * flags" as an alert trains admins to skim past the alert list, which is the
 * one thing it must not do.
 *
 * `actionable` records whether this admin can do anything about it. A
 * Department Admin sees the numbers but cannot resolve flags or decide requests
 * (D30, D50), so the UI must not present those as their to-do list — the same
 * reasoning as `pendingApprovals.actionableByYou`.
 */
const getAlerts = async (
  scoped: RelationScope,
  employeeScope: EmployeeScope,
  today: Date,
  isOrgWideAdmin: boolean,
): Promise<DashboardAlert[]> => {
  const yesterday = addDays(today, -1)
  const staleBefore = addDays(today, -3)

  const [
    unresolvedFlags,
    absentToday,
    lateToday,
    missingCheckout,
    staleLeave,
    staleAttendance,
    noShift,
  ] = await Promise.all([
    prisma.attendanceFlag.count({ where: { resolvedAt: null, attendance: scoped } }),
    // ABSENT is written only for UNEXPLAINED working days (D46) — approved
    // leave produces a LEAVE row — so this is genuinely unaccounted for.
    prisma.attendance.count({ where: { workDate: today, status: 'ABSENT', ...scoped } }),
    prisma.attendance.count({ where: { workDate: today, isLate: true, ...scoped } }),
    // The system never synthesises a checkout (PRD §40), so yesterday's
    // INCOMPLETE rows stay incomplete until someone files a correction.
    prisma.attendance.count({ where: { workDate: yesterday, status: 'INCOMPLETE', ...scoped } }),
    prisma.leaveRequest.count({
      where: { status: 'PENDING', createdAt: { lt: staleBefore }, ...scoped },
    }),
    prisma.attendanceRequest.count({
      where: { status: 'PENDING', createdAt: { lt: staleBefore }, ...scoped },
    }),
    // An active employee with no shift covering today cannot check in at all,
    // and would otherwise surface tomorrow as an unexplained absence.
    prisma.employee.count({
      where: {
        status: 'ACTIVE',
        ...employeeScope,
        shiftAssignments: {
          none: {
            effectiveFrom: { lte: today },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
          },
        },
      },
    }),
  ])

  const alerts: DashboardAlert[] = []
  const add = (
    count: number,
    code: string,
    severity: AlertSeverity,
    title: string,
    message: string,
    href: string,
    actionable = true,
  ) => {
    if (count > 0) alerts.push({ code, severity, title, message, count, href, actionable })
  }

  add(
    absentToday, 'ABSENT_TODAY', 'CRITICAL', 'Unexplained absences today',
    'No punch and no approved leave recorded for today.',
    '/attendance', isOrgWideAdmin,
  )
  add(
    missingCheckout, 'MISSING_CHECKOUT', 'WARNING', 'Missing checkouts yesterday',
    'Checked in but never checked out. The system will not invent a time.',
    '/attendance/requests', isOrgWideAdmin,
  )
  add(
    unresolvedFlags, 'UNRESOLVED_FLAGS', 'WARNING', 'Unresolved attendance flags',
    'Flags waiting to be reviewed and cleared.',
    '/attendance/flags', isOrgWideAdmin,
  )
  add(
    staleLeave + staleAttendance, 'STALE_APPROVALS', 'WARNING', 'Approvals pending over 3 days',
    'Leave and attendance requests still awaiting a decision.',
    '/approvals', isOrgWideAdmin,
  )
  add(
    noShift, 'NO_SHIFT_ASSIGNED', 'WARNING', 'Employees without a shift today',
    'Active employees with no shift covering today cannot check in.',
    '/shifts', isOrgWideAdmin,
  )
  add(
    lateToday, 'LATE_TODAY', 'INFO', 'Late check-ins today',
    'Employees who checked in after their grace period.',
    '/attendance', true,
  )

  return alerts
}

/**
 * The next 30 days of holidays, non-working Saturdays, and company events.
 *
 * Two sources deliberately: WorkingDayException decides whether a date is a
 * working day (D19); CalendarEvent is informational (PRD §89). They are merged
 * for DISPLAY only — this never becomes a second answer to "was this a working
 * day", which is exactly the drift D19 exists to prevent.
 */
const getUpcomingEvents = async (today: Date) => {
  const horizon = addDays(today, 30)

  const [exceptions, events] = await Promise.all([
    prisma.workingDayException.findMany({
      where: { date: { gte: today, lte: horizon } },
      orderBy: { date: 'asc' },
    }),
    prisma.calendarEvent.findMany({
      // Overlap, not containment: an event already running still applies.
      where: { startDate: { lte: horizon }, endDate: { gte: today } },
      orderBy: { startDate: 'asc' },
    }),
  ])

  const merged = [
    ...exceptions.map((e) => ({
      id: e.id,
      date: dateOnlyString(e.date),
      endDate: dateOnlyString(e.date),
      type: e.type as string,
      title:
        e.type === 'HOLIDAY'
          ? (e.reason ?? 'Holiday')
          : e.type === 'SATURDAY_OFF'
            ? 'Saturday off'
            : 'Compensatory working day',
      description: e.reason,
      isWorkingDay: e.isWorkingDay as boolean | null,
    })),
    ...events.map((e) => ({
      id: e.id,
      date: dateOnlyString(e.startDate),
      endDate: dateOnlyString(e.endDate),
      type: e.type as string,
      title: e.title,
      description: e.description,
      isWorkingDay: null as boolean | null,
    })),
  ]

  merged.sort((a, b) => a.date.localeCompare(b.date))
  return merged.slice(0, 8)
}

export type ActivityKind = 'LEAVE' | 'PERMISSION' | 'WFH' | 'ATTENDANCE' | 'QUERY' | 'PERFORMANCE'

/**
 * Recent activity across the modules this admin can already see.
 *
 * Built from DOMAIN records, deliberately NOT from the audit log: the trail is
 * Super Admin only (PRD §96), so sourcing the feed from it would either leak it
 * to HR and Department Admins or leave the panel permanently empty for them.
 * Every row here is one they can open.
 */
const getRecentActivity = async (scoped: RelationScope, departmentId?: string) => {
  const take = 6
  const employeeName = { select: { firstName: true, lastName: true, employeeCode: true } }

  const [leaves, permissions, wfh, corrections, queries, reviews] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: scoped, orderBy: { updatedAt: 'desc' }, take, include: { employee: employeeName },
    }),
    prisma.permissionRequest.findMany({
      where: scoped, orderBy: { updatedAt: 'desc' }, take, include: { employee: employeeName },
    }),
    prisma.wfhRequest.findMany({
      where: scoped, orderBy: { updatedAt: 'desc' }, take, include: { employee: employeeName },
    }),
    prisma.attendanceRequest.findMany({
      where: scoped, orderBy: { updatedAt: 'desc' }, take, include: { employee: employeeName },
    }),
    prisma.query.findMany({
      // A Department Admin sees their own department's NON-CONFIDENTIAL queries
      // only (D8, PRD §85). A confidential subject line surfacing in an
      // activity feed would defeat the entire feature.
      where: departmentId ? { departmentIdSnapshot: departmentId, isConfidential: false } : {},
      orderBy: { updatedAt: 'desc' },
      take,
      include: { employee: employeeName },
    }),
    prisma.taskReview.findMany({
      where: { task: scoped },
      orderBy: { createdAt: 'desc' },
      take,
      include: { task: { include: { employee: employeeName } }, admin: { select: { name: true } } },
    }),
  ])

  const who = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`
  const sentence = (value: string) => value.replace(/_/g, ' ').toLowerCase()
  const verb = (status: string) => (status === 'PENDING' ? 'submitted' : sentence(status))

  const items: {
    id: string
    at: string
    kind: ActivityKind
    title: string
    detail: string
    href: string
  }[] = [
    ...leaves.map((r) => ({
      id: `leave-${r.id}`, at: r.updatedAt.toISOString(), kind: 'LEAVE' as const,
      title: `${who(r.employee)} - leave ${verb(r.status)}`,
      detail: `${sentence(r.type)}, ${Number(r.days)} day(s)`,
      href: '/approvals',
    })),
    ...permissions.map((r) => ({
      id: `permission-${r.id}`, at: r.updatedAt.toISOString(), kind: 'PERMISSION' as const,
      title: `${who(r.employee)} - permission ${verb(r.status)}`,
      detail: `${r.durationMinutes} minutes on ${dateOnlyString(r.date)}`,
      href: '/approvals',
    })),
    ...wfh.map((r) => ({
      id: `wfh-${r.id}`, at: r.updatedAt.toISOString(), kind: 'WFH' as const,
      title: `${who(r.employee)} - WFH ${verb(r.status)}`,
      detail: `${dateOnlyString(r.fromDate)} to ${dateOnlyString(r.toDate)}`,
      href: '/approvals',
    })),
    ...corrections.map((r) => ({
      id: `correction-${r.id}`, at: r.updatedAt.toISOString(), kind: 'ATTENDANCE' as const,
      title: `${who(r.employee)} - attendance correction ${verb(r.status)}`,
      detail: dateOnlyString(r.workDate),
      href: '/attendance/requests',
    })),
    ...queries.map((r) => ({
      id: `query-${r.id}`, at: r.updatedAt.toISOString(), kind: 'QUERY' as const,
      title: `${who(r.employee)} - query ${sentence(r.status)}`,
      detail: r.subject,
      href: `/queries/${r.id}`,
    })),
    ...reviews.map((r) => ({
      id: `review-${r.id}`, at: r.createdAt.toISOString(), kind: 'PERFORMANCE' as const,
      title: `${r.admin.name} reviewed a task by ${who(r.task.employee)}`,
      detail: r.task.title,
      href: `/performance/${r.taskId}`,
    })),
  ]

  items.sort((a, b) => b.at.localeCompare(a.at))
  return items.slice(0, 10)
}

// ------------------------------------------------------ attendance trend ---

/**
 * Per-day attendance for a month, for the dashboard chart.
 *
 * Non-working days are RETURNED with a flag rather than dropped: a gap in the
 * chart would read as missing data, when in fact nobody was expected in. They
 * carry no attendance rows at all (D46), so their counts are genuinely zero.
 *
 * Aggregated with one groupBy rather than a query per day — 31 round-trips to
 * answer what two queries settle.
 */
export const getAttendanceTrend = async (
  subject: AuthSubject,
  query: { month?: string },
  now = new Date(),
) => {
  if (subject.type !== 'ADMIN') throw forbidden()

  const departmentId = isOrgWide(subject) ? undefined : (subject.departmentId ?? undefined)
  if (!isOrgWide(subject) && !departmentId) {
    throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
  }
  const employeeScope: EmployeeScope = departmentId
    ? { departmentHistory: { some: { departmentId, effectiveTo: null } } }
    : {}

  // "Current" is the BUSINESS month (D15): before 05:30 IST on the 1st, UTC is
  // still in the previous month and the default would be a month behind.
  const month = query.month ?? businessDateString(now).slice(0, 7)
  const { from, to } = monthBounds(month)

  const [workingDayMap, groups, lateGroups, headcount] = await Promise.all([
    resolveWorkingDays(from, to),
    prisma.attendance.groupBy({
      by: ['workDate', 'status'],
      where: { workDate: { gte: from, lte: to }, employee: employeeScope },
      _count: { _all: true },
    }),
    prisma.attendance.groupBy({
      by: ['workDate'],
      where: { workDate: { gte: from, lte: to }, isLate: true, employee: employeeScope },
      _count: { _all: true },
    }),
    prisma.employee.count({ where: { status: 'ACTIVE', ...employeeScope } }),
  ])

  const byDate = new Map<string, Map<string, number>>()
  for (const group of groups) {
    const key = dateOnlyString(group.workDate)
    const forDate = byDate.get(key) ?? new Map<string, number>()
    forDate.set(group.status, group._count._all)
    byDate.set(key, forDate)
  }
  const lateByDate = new Map(lateGroups.map((g) => [dateOnlyString(g.workDate), g._count._all]))

  const days = [...workingDayMap.entries()].map(([date, meta]) => {
    const counts = byDate.get(date) ?? new Map<string, number>()
    const at = (status: string) => counts.get(status) ?? 0
    return {
      date,
      isWorkingDay: meta.isWorkingDay,
      exceptionType: meta.exceptionType,
      present: at('PRESENT'),
      wfh: at('WFH'),
      leave: at('LEAVE'),
      absent: at('ABSENT'),
      halfDay: at('HALF_DAY'),
      incomplete: at('INCOMPLETE'),
      late: lateByDate.get(date) ?? 0,
    }
  })

  const sum = (pick: (d: (typeof days)[number]) => number) =>
    days.reduce((total, day) => total + pick(day), 0)

  const workingDays = days.filter((d) => d.isWorkingDay).length
  // INCOMPLETE counts as attended: the employee was present, and it is the
  // checkout that is missing (PRD §39, §40).
  const attended = sum((d) => d.present + d.wfh + d.incomplete + d.halfDay * 0.5)
  const expected = workingDays * headcount

  return {
    month,
    scope: departmentId ? 'DEPARTMENT' : 'ORGANISATION',
    activeEmployees: headcount,
    workingDays,
    totals: {
      present: sum((d) => d.present),
      wfh: sum((d) => d.wfh),
      leave: sum((d) => d.leave),
      absent: sum((d) => d.absent),
      halfDay: sum((d) => d.halfDay),
      incomplete: sum((d) => d.incomplete),
      late: sum((d) => d.late),
    },
    // Measured against working days × CURRENT headcount, so it is approximate
    // for a month in which people joined or left. Named a rate rather than a
    // count so it is not mistaken for an exact figure.
    attendanceRate: expected === 0 ? 0 : round2((attended / expected) * 100),
    days,
  }
}
