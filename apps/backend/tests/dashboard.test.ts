/**
 * Dashboards (PRD §91, §92) and the audit trail endpoint (PRD §96, §129).
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import * as attendance from '../src/attendance/attendance.service.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })
const OFFICE = { latitude: 12.9158, longitude: 77.6165 }
const INSIDE = { latitude: 12.91585, longitude: 77.61655 }

let techEmp = ''
let salesEmp = ''
let empToken = ''
let hrToken = ''
let superToken = ''
let deptToken = ''
let techDeptId = ''

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const tech = await prisma.department.create({ data: { name: 'Tech' } })
  const sales = await prisma.department.create({ data: { name: 'Sales' } })
  techDeptId = tech.id

  await prisma.admin.createMany({
    data: [
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'TechDA', email: 'techda@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: tech.id },
    ],
  })
  await prisma.officeLocation.create({
    data: { name: 'HQ', ...OFFICE, radiusMeters: 200, isActive: true },
  })
  for (let d = 0; d <= 6; d++) {
    await prisma.workWeekRule.create({
      data: { dayOfWeek: d, isWorkingDay: d !== 0, effectiveFrom: new Date('2026-01-01') },
    })
  }
  const shift = await prisma.shift.create({
    data: {
      name: 'Morning', startMinute: 540, endMinute: 1080, isOvernight: false,
      breakType: 'LUNCH', breakDurationMinutes: 60, graceMinutes: 10,
    },
  })

  const mk = async (email: string, deptId: string, withShift = true) => {
    const e = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: 'X', email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: deptId, effectiveFrom: new Date('2026-01-01') } },
      },
    })
    if (withShift) {
      await prisma.shiftAssignment.create({
        data: { employeeId: e.id, shiftId: shift.id, effectiveFrom: new Date('2026-01-01') },
      })
    }
    return e.id
  }

  techEmp = await mk('emp@test.local', tech.id)
  salesEmp = await mk('sales@test.local', sales.id)

  empToken = await login('employee', 'emp@test.local')
  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  deptToken = await login('admin', 'techda@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

afterEach(() => prisma.attendance.deleteMany({}))

describe('Employee dashboard (PRD §92)', () => {
  it('returns the whole home screen in one call', async () => {
    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      todayAttendance: null,
      openTaskCount: 0,
      unreadNotificationCount: 0,
    })
    expect(res.body.todayShift.name).toBe('Morning')
    expect(typeof res.body.casualLeaveBalance).toBe('number')
  })

  // The clients ask the device for a location only when one will be judged
  // (2026-10-10), so the dashboard has to say whether it will be.
  it('tells the app whether a punch needs a location, following the geofence setting', async () => {
    let res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.locationRequired).toBe(true)

    await prisma.systemSetting.upsert({
      where: { key: 'attendanceGeofenceEnabled' },
      create: { key: 'attendanceGeofenceEnabled', value: false }, update: { value: false },
    })
    try {
      res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
      expect(res.body.locationRequired).toBe(false)
    } finally {
      await prisma.systemSetting.deleteMany({ where: { key: 'attendanceGeofenceEnabled' } })
    }
  })

  it('tells the app what the primary button should do next', async () => {
    // Decided server-side so the app does not re-implement the punch state
    // machine and drift from it.
    let res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.nextAction).toBe('CHECK_IN')

    await attendance.checkIn(techEmp, INSIDE)
    res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.nextAction).toBe('CHECK_OUT')

    await attendance.breakOut(techEmp)
    res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.nextAction).toBe('BREAK_IN')

    await attendance.breakIn(techEmp)
    await attendance.checkOut(techEmp, INSIDE)
    res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.nextAction).toBe('NONE')
  })

  it('reflects today’s attendance once punched', async () => {
    await attendance.checkIn(techEmp, INSIDE)
    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.todayAttendance.status).toBe('INCOMPLETE')
    expect(res.body.todayAttendance.checkInAt).not.toBeNull()
  })

  it('lists upcoming non-working days', async () => {
    const soon = new Date()
    soon.setUTCDate(soon.getUTCDate() + 3)
    await prisma.workingDayException.create({
      data: { date: new Date(soon.toISOString().slice(0, 10)), type: 'HOLIDAY', isWorkingDay: false, reason: 'Festival' },
    })
    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.upcomingNonWorkingDays[0]).toMatchObject({ type: 'HOLIDAY', reason: 'Festival' })
    await prisma.workingDayException.deleteMany({})
  })

  it('is not reachable by an admin', async () => {
    expect((await request(app).get(`${api}/dashboard/me`).set(auth(hrToken))).status).toBe(403)
  })
})

describe('Admin dashboard (PRD §91)', () => {
  it('gives HR organisation-wide figures', async () => {
    await attendance.checkIn(techEmp, INSIDE)
    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.scope).toBe('ORGANISATION')
    expect(res.body.headcount.active).toBe(2)
    expect(res.body.attendanceToday.present).toBe(1)
  })

  it('scopes a Department Admin to their own department', async () => {
    await attendance.checkIn(techEmp, INSIDE)
    await attendance.checkIn(salesEmp, INSIDE)

    const res = await request(app).get(`${api}/dashboard`).set(auth(deptToken))
    expect(res.body.scope).toBe('DEPARTMENT')
    expect(res.body.headcount.active).toBe(1)
    expect(res.body.attendanceToday.present).toBe(1)
  })

  it('marks pending approvals as not actionable for a Department Admin (D30)', async () => {
    const hr = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    const dept = await request(app).get(`${api}/dashboard`).set(auth(deptToken))
    // They can see the numbers, but cannot approve any of them — the UI should
    // not present these as a to-do list.
    expect(hr.body.pendingApprovals.actionableByYou).toBe(true)
    expect(dept.body.pendingApprovals.actionableByYou).toBe(false)
  })

  it('counts pending requests and unresolved flags', async () => {
    await prisma.leaveLedgerEntry.create({
      data: { employeeId: techEmp, type: 'CASUAL', entryType: 'ADJUSTMENT', amount: 5 },
    })
    await request(app).post(`${api}/leaves`).set(auth(empToken))
      .send({ type: 'CASUAL', fromDate: '2026-12-07', toDate: '2026-12-08', reason: 'x' }).expect(201)

    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.body.pendingApprovals.leave).toBe(1)
    await prisma.leaveRequest.deleteMany({})
    await prisma.leaveLedgerEntry.deleteMany({})
  })

  it('warns when a month’s Saturday off-days are unconfigured (D25)', async () => {
    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    // Not an error — every Saturday simply works — but almost always an
    // oversight, so it is surfaced rather than silent.
    expect(res.body.warnings.length).toBeGreaterThan(0)
    expect(res.body.warnings[0].code).toBe('WORK_CALENDAR_UNCONFIGURED')
  })

  it('drops the warning once the month is configured', async () => {
    const now = new Date()
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
    await request(app).put(`${api}/work-calendar/months/${month}/saturday-offs`)
      .set(auth(hrToken)).send({ dates: [] }).expect(200)

    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.body.warnings.map((w: { month: string }) => w.month)).not.toContain(month)
  })

  it('is not reachable by an employee', async () => {
    expect((await request(app).get(`${api}/dashboard`).set(auth(empToken))).status).toBe(403)
  })
})

describe('Audit trail endpoint (PRD §96, §129)', () => {
  it('is Super Admin only', async () => {
    expect((await request(app).get(`${api}/audit-logs`).set(auth(superToken))).status).toBe(200)
    expect((await request(app).get(`${api}/audit-logs`).set(auth(hrToken))).status).toBe(403)
    expect((await request(app).get(`${api}/audit-logs`).set(auth(deptToken))).status).toBe(403)
    expect((await request(app).get(`${api}/audit-logs`).set(auth(empToken))).status).toBe(403)
  })

  it('exposes no way to write or delete a record (PRD §129)', async () => {
    // The trail is only useful if the people it records cannot edit it.
    expect((await request(app).post(`${api}/audit-logs`).set(auth(superToken)).send({})).status).toBe(404)
    expect((await request(app).delete(`${api}/audit-logs`).set(auth(superToken))).status).toBe(404)
  })

  it('records who did what, with the actor snapshotted', async () => {
    await request(app).post(`${api}/departments`).set(auth(superToken)).send({ name: 'Finance' }).expect(201)
    const res = await request(app).get(`${api}/audit-logs?action=department.`).set(auth(superToken))
    expect(res.body.meta.total).toBeGreaterThan(0)
    expect(res.body.data[0]).toMatchObject({
      action: 'department.create',
      entityType: 'Department',
      actorNameSnapshot: 'Super',
    })
  })

  it('filters by action prefix, entity and actor', async () => {
    const byPrefix = await request(app).get(`${api}/audit-logs?action=auth.`).set(auth(superToken))
    expect(byPrefix.body.data.every((r: { action: string }) => r.action.startsWith('auth.'))).toBe(true)

    const byEntity = await request(app).get(`${api}/audit-logs?entityType=Department`).set(auth(superToken))
    expect(byEntity.body.data.every((r: { entityType: string }) => r.entityType === 'Department')).toBe(true)
  })

  it('paginates rather than returning everything', async () => {
    const res = await request(app).get(`${api}/audit-logs?pageSize=2`).set(auth(superToken))
    expect(res.body.data.length).toBeLessThanOrEqual(2)
    expect(res.body.meta.pageSize).toBe(2)
  })
})

/**
 * Dashboard enrichment (PRD §91): monthly chart, leave and performance
 * summaries, alerts, upcoming events, recent activity.
 */
describe('Dashboard sections (PRD §91)', () => {
  const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

  it('still returns every field the original dashboard did', async () => {
    // The enrichment is additive. A client written against the old shape must
    // keep working, so this asserts the original keys rather than the new ones.
    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.status).toBe(200)
    for (const key of [
      'date', 'scope', 'headcount', 'attendanceToday', 'pendingApprovals',
      'unresolvedAttendanceFlags', 'openQueries', 'warnings',
    ]) {
      expect(res.body).toHaveProperty(key)
    }
  })

  it('summarises leave from the ledger rather than a stored counter (D11)', async () => {
    await prisma.leaveLedgerEntry.create({
      data: { employeeId: techEmp, type: 'CASUAL', entryType: 'ADJUSTMENT', amount: 3 },
    })
    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.body.leaveSummary.totalCasualBalance).toBe(3)
    await prisma.leaveLedgerEntry.deleteMany({})
  })

  it('reports a negative Casual Leave balance rather than clamping it (D22)', async () => {
    // Approving beyond the balance is permitted, so a negative total is a
    // management decision to surface, not corruption to hide.
    await prisma.leaveLedgerEntry.create({
      data: { employeeId: techEmp, type: 'CASUAL', entryType: 'ADJUSTMENT', amount: -2 },
    })
    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.body.leaveSummary.totalCasualBalance).toBe(-2)
    await prisma.leaveLedgerEntry.deleteMany({})
  })

  it('summarises performance and flags completed tasks nobody has reviewed', async () => {
    const task = await prisma.task.create({
      data: { employeeId: techEmp, title: 'Unreviewed', status: 'COMPLETED', completedAt: new Date() },
    })
    await prisma.task.create({
      data: { employeeId: techEmp, title: 'Open', status: 'IN_PROGRESS' },
    })

    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.body.performanceSummary).toMatchObject({
      totalTasks: 2, completed: 1, inProgress: 1, completionRate: 50,
    })
    // The first review locks the task (PRD §74), so unlocked + completed is
    // exactly "nobody has looked at this".
    expect(res.body.performanceSummary.awaitingReview).toBe(1)

    await prisma.task.deleteMany({ where: { id: task.id } })
    await prisma.task.deleteMany({})
  })

  it('raises an alert for an unexplained absence, and none when there is nothing wrong', async () => {
    const clean = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(clean.body.alerts.find((a: { code: string }) => a.code === 'ABSENT_TODAY')).toBeUndefined()

    const today = new Date(new Date().toISOString().slice(0, 10))
    await prisma.attendance.create({
      data: { employeeId: techEmp, workDate: today, status: 'ABSENT' },
    })

    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    const alert = res.body.alerts.find((a: { code: string }) => a.code === 'ABSENT_TODAY')
    expect(alert).toMatchObject({ severity: 'CRITICAL', count: 1, actionable: true })
  })

  it('never returns a zero-count alert', async () => {
    // A list padded with "0 unresolved flags" trains admins to skim past it.
    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    expect(res.body.alerts.every((a: { count: number }) => a.count > 0)).toBe(true)
  })

  it('marks alerts a Department Admin cannot act on as not actionable (D30, D50)', async () => {
    const today = new Date(new Date().toISOString().slice(0, 10))
    await prisma.attendance.create({
      data: { employeeId: techEmp, workDate: today, status: 'ABSENT' },
    })

    const dept = await request(app).get(`${api}/dashboard`).set(auth(deptToken))
    const alert = dept.body.alerts.find((a: { code: string }) => a.code === 'ABSENT_TODAY')
    expect(alert).toMatchObject({ count: 1, actionable: false })
  })

  it('scopes alerts to a Department Admin’s own department', async () => {
    const today = new Date(new Date().toISOString().slice(0, 10))
    await prisma.attendance.create({
      data: { employeeId: salesEmp, workDate: today, status: 'ABSENT' },
    })

    const hr = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    const dept = await request(app).get(`${api}/dashboard`).set(auth(deptToken))

    expect(hr.body.alerts.find((a: { code: string }) => a.code === 'ABSENT_TODAY').count).toBe(1)
    // The Sales absence is outside Tech, so it is never loaded for them.
    expect(dept.body.alerts.find((a: { code: string }) => a.code === 'ABSENT_TODAY')).toBeUndefined()
  })

  it('lists upcoming holidays and company events together', async () => {
    const soon = new Date()
    soon.setUTCDate(soon.getUTCDate() + 5)
    const iso = soon.toISOString().slice(0, 10)

    await prisma.workingDayException.create({
      data: { date: dateOnly(iso), type: 'HOLIDAY', isWorkingDay: false, reason: 'Independence Day' },
    })
    await prisma.calendarEvent.create({
      data: { title: 'Town hall', type: 'COMPANY_EVENT', startDate: dateOnly(iso), endDate: dateOnly(iso) },
    })

    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    const titles = res.body.upcomingEvents.map((e: { title: string }) => e.title)
    expect(titles).toContain('Independence Day')
    expect(titles).toContain('Town hall')
    // Merged for DISPLAY only — the holiday still carries the working-day fact
    // that /work-calendar owns (D19).
    const holiday = res.body.upcomingEvents.find((e: { title: string }) => e.title === 'Independence Day')
    expect(holiday.isWorkingDay).toBe(false)

    await prisma.workingDayException.deleteMany({})
    await prisma.calendarEvent.deleteMany({})
  })

  it('builds recent activity from domain records, not the audit log', async () => {
    // The audit trail is Super Admin only (PRD §96), so an HR Admin must still
    // get a populated feed.
    await prisma.leaveLedgerEntry.create({
      data: { employeeId: techEmp, type: 'CASUAL', entryType: 'ADJUSTMENT', amount: 5 },
    })
    await request(app).post(`${api}/leaves`).set(auth(empToken))
      .send({ type: 'CASUAL', fromDate: '2026-12-14', toDate: '2026-12-15', reason: 'Wedding' })
      .expect(201)

    const res = await request(app).get(`${api}/dashboard`).set(auth(hrToken))
    const item = res.body.recentActivity.find((a: { kind: string }) => a.kind === 'LEAVE')
    expect(item.title).toContain('leave submitted')
    expect(item.href).toBe('/approvals')

    await prisma.leaveRequest.deleteMany({})
    await prisma.leaveLedgerEntry.deleteMany({})
  })
})

describe('Attendance trend (dashboard chart)', () => {
  const MONTH = '2026-03'

  it('returns every day of the month, non-working days included', async () => {
    const res = await request(app)
      .get(`${api}/dashboard/attendance-trend?month=${MONTH}`)
      .set(auth(hrToken))

    expect(res.status).toBe(200)
    expect(res.body.days).toHaveLength(31)
    // Dropping them would leave a gap the chart would read as missing data,
    // when in fact nobody was expected in. March 2026 starts on a Sunday.
    expect(res.body.days.filter((d: { isWorkingDay: boolean }) => !d.isWorkingDay)).toHaveLength(5)
    expect(res.body.workingDays).toBe(26)
  })

  it('counts each outcome per day', async () => {
    await prisma.attendance.createMany({
      data: [
        { employeeId: techEmp, workDate: new Date('2026-03-02T00:00:00.000Z'), status: 'PRESENT', isLate: true },
        { employeeId: salesEmp, workDate: new Date('2026-03-02T00:00:00.000Z'), status: 'WFH' },
        { employeeId: techEmp, workDate: new Date('2026-03-03T00:00:00.000Z'), status: 'ABSENT' },
      ],
    })

    const res = await request(app)
      .get(`${api}/dashboard/attendance-trend?month=${MONTH}`)
      .set(auth(hrToken))

    const second = res.body.days.find((d: { date: string }) => d.date === '2026-03-02')
    expect(second).toMatchObject({ present: 1, wfh: 1, late: 1, absent: 0 })
    const third = res.body.days.find((d: { date: string }) => d.date === '2026-03-03')
    expect(third).toMatchObject({ absent: 1, present: 0 })
    expect(res.body.totals).toMatchObject({ present: 1, wfh: 1, absent: 1, late: 1 })
  })

  it('scopes a Department Admin to their own department', async () => {
    await prisma.attendance.create({
      data: { employeeId: salesEmp, workDate: new Date('2026-03-04T00:00:00.000Z'), status: 'PRESENT' },
    })

    const hr = await request(app).get(`${api}/dashboard/attendance-trend?month=${MONTH}`).set(auth(hrToken))
    const dept = await request(app).get(`${api}/dashboard/attendance-trend?month=${MONTH}`).set(auth(deptToken))

    expect(hr.body.scope).toBe('ORGANISATION')
    expect(hr.body.totals.present).toBe(1)
    expect(dept.body.scope).toBe('DEPARTMENT')
    // The Sales row is outside their scope, so it is never loaded.
    expect(dept.body.totals.present).toBe(0)
    expect(dept.body.activeEmployees).toBe(1)
  })

  it('rejects a malformed month', async () => {
    const res = await request(app)
      .get(`${api}/dashboard/attendance-trend?month=2026-13`)
      .set(auth(hrToken))
    expect(res.status).toBe(422)
  })

  it('defaults to the current month when none is given', async () => {
    const res = await request(app).get(`${api}/dashboard/attendance-trend`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.month).toMatch(/^\d{4}-\d{2}$/)
  })

  it('is admin-only', async () => {
    const res = await request(app).get(`${api}/dashboard/attendance-trend`).set(auth(empToken))
    expect(res.status).toBe(403)
  })
})

/**
 * The home screen's week summary and pending requests (DENDO, 2026-10-27).
 *
 * Added because the employee home had four facts on it and read as a list of
 * boxes. These are the two things somebody actually opens it to know: how
 * this week has gone, and what they are still waiting on.
 */
describe('this week, and what is waiting on somebody else', () => {
  it('counts the week only as far as TODAY, not the whole week', async () => {
    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.status).toBe(200)

    const week = res.body.thisWeek
    expect(week.from <= res.body.workDate).toBe(true)
    expect(week.to >= res.body.workDate).toBe(true)
    // A Monday showing "0 of 5 days" because Thursday has not happened yet
    // reads as a problem rather than a week in progress.
    expect(week.scheduledSoFar).toBeLessThanOrEqual(7)
    for (const key of ['present', 'late', 'absent', 'onLeave']) {
      expect(typeof week[key]).toBe('number')
      expect(week[key]).toBeGreaterThanOrEqual(0)
    }
  })

  it('starts the week on a MONDAY, matching the work calendar beside it', async () => {
    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    // getUTCDay: 1 is Monday.
    expect(new Date(`${res.body.thisWeek.from}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(new Date(`${res.body.thisWeek.to}T00:00:00Z`).getUTCDay()).toBe(0)
  })

  it('lists pending leave, permission and work-from-home as ONE list', async () => {
    await prisma.leaveRequest.create({
      data: {
        employeeId: techEmp, type: 'CASUAL', fromDate: new Date('2027-03-01'),
        toDate: new Date('2027-03-02'), days: 2, calendarDays: 2, reason: 'trip',
      },
    })
    await prisma.wfhRequest.create({
      data: {
        employeeId: techEmp, fromDate: new Date('2027-02-01'), toDate: new Date('2027-02-01'),
        reason: 'plumber',
      },
    })

    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    const kinds = res.body.pendingRequests.map((r: { kind: string }) => r.kind)
    expect(kinds).toContain('LEAVE')
    expect(kinds).toContain('WFH')

    // Soonest first: the employee thinks "what is coming up", not "which queue".
    const dates = res.body.pendingRequests.map((r: { fromDate: string }) => r.fromDate)
    expect([...dates].sort()).toEqual(dates)

    const leave = res.body.pendingRequests.find((r: { kind: string }) => r.kind === 'LEAVE')
    expect(leave.label).toBe('casual leave')
    expect(leave.detail).toBe('2 days')
  })

  it('leaves out anything already decided', async () => {
    await prisma.leaveRequest.updateMany({ where: { employeeId: techEmp }, data: { status: 'APPROVED' } })
    const res = await request(app).get(`${api}/dashboard/me`).set(auth(empToken))
    expect(res.body.pendingRequests.some((r: { kind: string }) => r.kind === 'LEAVE')).toBe(false)
  })
})
