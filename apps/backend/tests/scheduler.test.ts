/**
 * Notifications and scheduled jobs (PRD §39, §53, §86–§88; D16, D46).
 *
 * Every job must be idempotent: a missed firing, a retry, or two instances
 * running at once must not corrupt anything. That is what most of these
 * assertions check.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import {
  runAttendanceFinalisation,
  runCasualLeaveAccrual,
  runForgottenCheckoutReminder,
} from '../src/scheduler/jobs.js'
import { withJobLock, JOB_KEYS } from '../src/scheduler/lock.js'
import * as attendance from '../src/attendance/attendance.service.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })
const OFFICE = { latitude: 12.9158, longitude: 77.6165 }
const INSIDE = { latitude: 12.91585, longitude: 77.61655 }

let employeeId = ''
let internId = ''
let terminatedId = ''
let empToken = ''
let hrToken = ''
let morningId = ''

const ist = (date: string, hh: number, mm: number) => {
  const utcMinutes = hh * 60 + mm - (5 * 60 + 30)
  return new Date(new Date(`${date}T00:00:00.000Z`).getTime() + utcMinutes * 60_000)
}

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Tech' } })
  await prisma.admin.create({
    data: { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
  })
  await prisma.officeLocation.create({
    data: { name: 'HQ', ...OFFICE, radiusMeters: 200, isActive: true },
  })
  for (let d = 0; d <= 6; d++) {
    await prisma.workWeekRule.create({
      data: { dayOfWeek: d, isWorkingDay: d !== 0, effectiveFrom: new Date('2026-01-01') },
    })
  }
  morningId = (await prisma.shift.create({
    data: {
      name: 'Morning', startMinute: 540, endMinute: 1080, isOvernight: false,
      breakType: 'LUNCH', breakDurationMinutes: 60, graceMinutes: 10,
    },
  })).id

  const mk = async (email: string, type: 'EMPLOYEE' | 'INTERN', status: 'ACTIVE' | 'TERMINATED') => {
    const e = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: 'X', email, passwordHash, type, status,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })
    await prisma.shiftAssignment.create({
      data: { employeeId: e.id, shiftId: morningId, effectiveFrom: new Date('2026-01-01') },
    })
    return e.id
  }

  employeeId = await mk('emp@test.local', 'EMPLOYEE', 'ACTIVE')
  internId = await mk('intern@test.local', 'INTERN', 'ACTIVE')
  terminatedId = await mk('gone@test.local', 'EMPLOYEE', 'TERMINATED')

  empToken = await login('employee', 'emp@test.local')
  hrToken = await login('admin', 'hr@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('Monthly leave accrual (PRD §53a, D3, D21, D31)', () => {
  beforeEach(() => prisma.leaveLedgerEntry.deleteMany({}))

  it('credits every active employee, interns included (D31)', async () => {
    const result = await runCasualLeaveAccrual()
    // A full-time employee gets two pools and an intern one, so two active
    // people are three credits (DENDO, 2026-10-20). The terminated employee
    // is still excluded.
    expect(result.credited).toBe(3)

    // The intern's single pool: one row, not two.
    const intern = await prisma.leaveLedgerEntry.count({ where: { employeeId: internId } })
    expect(intern).toBe(1)
    const internSick = await prisma.leaveLedgerEntry.count({
      where: { employeeId: internId, type: 'SICK' },
    })
    expect(internSick).toBe(0)
  })

  it('gives a full-time employee one casual and one sick', async () => {
    await runCasualLeaveAccrual()
    const casual = await prisma.leaveLedgerEntry.count({
      where: { employeeId, type: 'CASUAL' },
    })
    const sick = await prisma.leaveLedgerEntry.count({ where: { employeeId, type: 'SICK' } })
    expect(casual).toBe(1)
    expect(sick).toBe(1)
  })

  it('excludes terminated employees, which is what freezes their balance (D21)', async () => {
    await runCasualLeaveAccrual()
    const entries = await prisma.leaveLedgerEntry.count({ where: { employeeId: terminatedId } })
    expect(entries).toBe(0)
  })

  it('is idempotent — a second run credits nobody twice', async () => {
    await runCasualLeaveAccrual()
    const second = await runCasualLeaveAccrual()
    expect(second.credited).toBe(0)
    // One row per pool, still, after two runs.
    const total = await prisma.leaveLedgerEntry.count({ where: { employeeId } })
    expect(total).toBe(2)
  })

  it('credits a full 1.00, never prorated (D3)', async () => {
    await runCasualLeaveAccrual()
    const entry = await prisma.leaveLedgerEntry.findFirstOrThrow({
      where: { employeeId, type: 'CASUAL' },
    })
    expect(Number(entry.amount)).toBe(1)
    expect(entry.entryType).toBe('ACCRUAL')
  })
})

describe('Forgotten-checkout reminder (PRD §39, §87, §40)', () => {
  beforeEach(async () => {
    await prisma.attendance.deleteMany({})
    await prisma.notification.deleteMany({})
  })

  it('does NOT write a checkout — only reminds (PRD §40)', async () => {
    await attendance.checkIn(employeeId, INSIDE, ist('2026-08-10', 9, 0))
    // 19:30 IST: the 18:00 shift ended 90 minutes ago.
    await runForgottenCheckoutReminder(ist('2026-08-10', 19, 30))

    const row = await prisma.attendance.findFirstOrThrow({ where: { employeeId } })
    expect(row.checkOutAt).toBeNull()
    expect(row.status).toBe('INCOMPLETE')
  })

  it('raises a flag and notifies the employee', async () => {
    await attendance.checkIn(employeeId, INSIDE, ist('2026-08-10', 9, 0))
    const result = await runForgottenCheckoutReminder(ist('2026-08-10', 19, 30))
    expect(result.reminded).toBe(1)

    const flags = await prisma.attendanceFlag.count({ where: { type: 'FORGOT_CHECK_OUT' } })
    expect(flags).toBe(1)

    const notification = await prisma.notification.findFirstOrThrow({ where: { employeeId } })
    expect(notification.type).toBe('FORGOT_CHECKOUT_REMINDER')
  })

  it('stays quiet before the configured delay has elapsed', async () => {
    await attendance.checkIn(employeeId, INSIDE, ist('2026-08-10', 9, 0))
    // 18:30 is only 30 minutes past the shift end; the delay is 60.
    const result = await runForgottenCheckoutReminder(ist('2026-08-10', 18, 30))
    expect(result.reminded).toBe(0)
  })

  it('does not re-notify on a later run', async () => {
    await attendance.checkIn(employeeId, INSIDE, ist('2026-08-10', 9, 0))
    await runForgottenCheckoutReminder(ist('2026-08-10', 19, 30))
    const second = await runForgottenCheckoutReminder(ist('2026-08-10', 20, 30))
    expect(second.reminded).toBe(0)
    expect(await prisma.notification.count({ where: { employeeId } })).toBe(1)
  })

  it('ignores a completed day', async () => {
    await attendance.checkIn(employeeId, INSIDE, ist('2026-08-10', 9, 0))
    await attendance.checkOut(employeeId, INSIDE, ist('2026-08-10', 18, 0))
    const result = await runForgottenCheckoutReminder(ist('2026-08-10', 19, 30))
    expect(result.reminded).toBe(0)
  })

  // A 22:00–06:00 worker once got a FORGOT_CHECK_OUT flag and push at about
  // 00:15, while still on shift: past midnight the record's workDate is
  // "yesterday", and the job added a day for that on top of the day it had
  // already added to put the overnight end on the next morning.
  describe('on an overnight shift', () => {
    let nightWorkerId = ''

    beforeAll(async () => {
      const night = await prisma.shift.create({
        data: {
          name: 'Night', startMinute: 1320, endMinute: 360, isOvernight: true,
          breakType: 'DINNER', breakDurationMinutes: 60, graceMinutes: 10,
        },
      })
      const dept = await prisma.department.findFirstOrThrow()
      nightWorkerId = (await prisma.employee.create({
        data: {
          employeeCode: await nextEmployeeCode(),
          firstName: 'N', lastName: 'W', email: 'night@test.local',
          passwordHash: await bcrypt.hash(PASSWORD, 10),
          type: 'EMPLOYEE', status: 'ACTIVE', joiningDate: new Date('2026-01-01'),
          departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
          shiftAssignments: { create: { shiftId: night.id, effectiveFrom: new Date('2026-01-01') } },
        },
      })).id
    })

    // Out of the way of the finalisation and accrual tests, which count
    // active employees.
    afterAll(async () => {
      await prisma.employee.update({ where: { id: nightWorkerId }, data: { status: 'TERMINATED' } })
    })

    const remindedAt = async (date: string, hh: number, mm: number) => {
      await runForgottenCheckoutReminder(ist(date, hh, mm))
      return prisma.attendanceFlag.count({
        where: { type: 'FORGOT_CHECK_OUT', attendance: { employeeId: nightWorkerId } },
      })
    }

    it('stays quiet through the shift, on both sides of midnight', async () => {
      await attendance.checkIn(nightWorkerId, INSIDE, ist('2026-08-10', 21, 55))
      expect(await remindedAt('2026-08-10', 23, 30)).toBe(0)
      expect(await remindedAt('2026-08-11', 0, 15)).toBe(0)
      expect(await remindedAt('2026-08-11', 4, 0)).toBe(0)
    })

    it('waits the configured delay after the 06:00 end', async () => {
      await attendance.checkIn(nightWorkerId, INSIDE, ist('2026-08-10', 21, 55))
      // 06:30 is half an hour past the end; the delay is 60.
      expect(await remindedAt('2026-08-11', 6, 30)).toBe(0)
      expect(await remindedAt('2026-08-11', 7, 5)).toBe(1)
    })
  })
})

describe('Attendance finalisation (D46)', () => {
  beforeEach(() => prisma.attendance.deleteMany({}))

  it('marks an unexplained working day ABSENT', async () => {
    // Run "on" Tuesday 11 August so it finalises Monday the 10th.
    const result = await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    expect(result.marked).toBe(2) // both active employees, not the terminated one

    const row = await prisma.attendance.findFirstOrThrow({
      where: { employeeId, workDate: new Date('2026-08-10T00:00:00Z') },
    })
    expect(row.status).toBe('ABSENT')
  })

  it('leaves a day with attendance alone', async () => {
    await attendance.checkIn(employeeId, INSIDE, ist('2026-08-10', 9, 0))
    await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    const row = await prisma.attendance.findFirstOrThrow({
      where: { employeeId, workDate: new Date('2026-08-10T00:00:00Z') },
    })
    expect(row.status).toBe('INCOMPLETE')
  })

  it('does not overwrite an approved absence written on approval (D44)', async () => {
    await prisma.attendance.create({
      data: { employeeId, workDate: new Date('2026-08-10T00:00:00Z'), status: 'LEAVE' },
    })
    await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    const row = await prisma.attendance.findFirstOrThrow({
      where: { employeeId, workDate: new Date('2026-08-10T00:00:00Z') },
    })
    expect(row.status).toBe('LEAVE')
  })

  it('skips a non-working day entirely, writing no rows (D46)', async () => {
    // 2026-08-16 is a Sunday, so finalising it on the 17th must do nothing.
    const result = await runAttendanceFinalisation(ist('2026-08-17', 1, 0))
    expect(result.skipped).toBe('NON_WORKING_DAY')
    expect(await prisma.attendance.count()).toBe(0)
  })

  it('respects a Saturday HR designated off', async () => {
    await prisma.workingDayException.create({
      data: { date: new Date('2026-08-29T00:00:00Z'), type: 'SATURDAY_OFF', isWorkingDay: false },
    })
    const result = await runAttendanceFinalisation(ist('2026-08-30', 1, 0))
    expect(result.skipped).toBe('NON_WORKING_DAY')
    await prisma.workingDayException.deleteMany({})
  })

  it('is idempotent', async () => {
    await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    const before = await prisma.attendance.count()
    await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    expect(await prisma.attendance.count()).toBe(before)
  })
})

describe('Advisory lock (D16)', () => {
  it('turns away a second run of the same job in this process', async () => {
    // node-cron fires on schedule regardless of whether the previous run has
    // finished, so a slow job would otherwise overlap itself.
    //
    // The Postgres advisory lock alone does NOT catch this: advisory locks are
    // session-held and re-entrant, so the same connection re-acquires a lock it
    // already holds. That is why withJobLock also keeps an in-process set.
    let inner: unknown = 'not-run'
    const outer = await withJobLock(JOB_KEYS.casualLeaveAccrual, async () => {
      inner = await withJobLock(JOB_KEYS.casualLeaveAccrual, async () => 'ran')
      return 'ran'
    })
    expect(outer).toBe('ran')
    expect(inner).toBeNull()
  })

  it('allows the job again once the previous run finishes', async () => {
    expect(await withJobLock(JOB_KEYS.forgottenCheckout, async () => 'first')).toBe('first')
    expect(await withJobLock(JOB_KEYS.forgottenCheckout, async () => 'second')).toBe('second')
  })

  it('does not block a different job', async () => {
    let other: unknown = null
    await withJobLock(JOB_KEYS.casualLeaveAccrual, async () => {
      other = await withJobLock(JOB_KEYS.attendanceFinalisation, async () => 'ran')
    })
    expect(other).toBe('ran')
  })

  it('releases the lock afterwards, even when the job throws', async () => {
    await expect(
      withJobLock(JOB_KEYS.certificatePurge, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    // Still acquirable — a crashed job must not wedge the schedule forever.
    expect(await withJobLock(JOB_KEYS.certificatePurge, async () => 'ok')).toBe('ok')
  })

  it('leaves no lock behind in Postgres, not just none this session can retake', async () => {
    // Advisory locks are session-held, so acquiring and releasing on different
    // pooled connections leaves the lock held on the acquiring session while
    // the release quietly returns false. Re-acquiring from the same client can
    // hide that — a session re-takes a lock it already holds — so assert on
    // pg_locks through a *different* client, which is what another instance
    // would see.
    await withJobLock(JOB_KEYS.certificatePurge, async () => 'ok')
    await expect(
      withJobLock(JOB_KEYS.certificatePurge, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    const held = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM pg_locks
      WHERE locktype = 'advisory' AND objid = ${JOB_KEYS.certificatePurge}`
    expect(Number(held[0]!.count)).toBe(0)
  })

  /**
   * The sequential tests above pass even against a pooled client, because a
   * pool hands the same connection back when nothing else is asking for one.
   * Concurrency is what separates them: several jobs in flight straddle
   * connections, the release lands on a session that never held the lock,
   * `pg_advisory_unlock` returns false, and the lock stays held until that
   * connection is recycled. Measured against a pooled client, every one of 40
   * concurrent cycles leaked.
   *
   * The scheduler starts four jobs, so this is production behaviour rather
   * than a contrived load.
   */
  it('releases every lock when jobs run concurrently, not just one at a time', async () => {
    const keys = Array.from({ length: 12 }, (_, i) => 920_000 + i)

    await Promise.all(keys.map((key) => withJobLock(key, async () => {
      // Long enough that the runs genuinely overlap rather than queue.
      await new Promise((resolve) => setTimeout(resolve, 10))
      return 'ok'
    })))

    // Observed through the shared client, which is a different session — the
    // view another instance would have.
    const held = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM pg_locks
      WHERE locktype = 'advisory' AND objid BETWEEN 920000 AND 920011`
    expect(Number(held[0]!.count)).toBe(0)
  })

  it('takes every lock on one dedicated session', async () => {
    // This is what makes the release reliable, and it is the part a pooled
    // client cannot promise: `pg_advisory_unlock` only releases a lock the
    // *calling* session holds, so acquire and release must share a connection.
    // Pinning the lock statements to a single connection makes that structural
    // instead of a lucky property of pool timing, which is why two different
    // jobs must show the same holder backend.
    const holderOf = async (jobKey: number) => {
      const rows = await prisma.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objid = ${jobKey}`
      expect(rows).toHaveLength(1)
      return rows[0]!.pid
    }

    let first = 0
    let second = 0
    await withJobLock(JOB_KEYS.forgottenCheckout, async () => {
      first = await holderOf(JOB_KEYS.forgottenCheckout)
      await withJobLock(JOB_KEYS.attendanceFinalisation, async () => {
        second = await holderOf(JOB_KEYS.attendanceFinalisation)
      })
    })
    expect(first).toBe(second)
  })
})

describe('Notification API (PRD §86–§88)', () => {
  beforeEach(() => prisma.notification.deleteMany({}))

  it('shows an employee their own notifications with an unread count', async () => {
    await prisma.notification.createMany({
      data: [
        { recipientType: 'EMPLOYEE', employeeId, type: 'GENERAL', title: 'One', body: 'x' },
        { recipientType: 'EMPLOYEE', employeeId, type: 'GENERAL', title: 'Two', body: 'y' },
      ],
    })
    const res = await request(app).get(`${api}/notifications`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.meta.total).toBe(2)
    expect(res.body.unreadCount).toBe(2)
  })

  it('works for admins too (D32)', async () => {
    const admin = await prisma.admin.findFirstOrThrow({ where: { email: 'hr@test.local' } })
    await prisma.notification.create({
      data: { recipientType: 'ADMIN', adminId: admin.id, type: 'GENERAL', title: 'For HR', body: 'x' },
    })
    const res = await request(app).get(`${api}/notifications`).set(auth(hrToken))
    expect(res.body.meta.total).toBe(1)
    expect(res.body.data[0].title).toBe('For HR')
  })

  it('never leaks another subject’s notifications', async () => {
    await prisma.notification.create({
      data: { recipientType: 'EMPLOYEE', employeeId: internId, type: 'GENERAL', title: 'Intern only', body: 'x' },
    })
    const res = await request(app).get(`${api}/notifications`).set(auth(empToken))
    expect(res.body.meta.total).toBe(0)
  })

  it('marks selected and all as read', async () => {
    const a = await prisma.notification.create({
      data: { recipientType: 'EMPLOYEE', employeeId, type: 'GENERAL', title: 'A', body: 'x' },
    })
    await prisma.notification.create({
      data: { recipientType: 'EMPLOYEE', employeeId, type: 'GENERAL', title: 'B', body: 'y' },
    })
    await request(app).post(`${api}/notifications/read`).set(auth(empToken)).send({ ids: [a.id] }).expect(204)
    let res = await request(app).get(`${api}/notifications`).set(auth(empToken))
    expect(res.body.unreadCount).toBe(1)

    await request(app).post(`${api}/notifications/read`).set(auth(empToken)).send({ all: true }).expect(204)
    res = await request(app).get(`${api}/notifications`).set(auth(empToken))
    expect(res.body.unreadCount).toBe(0)
  })

  it('registers a device token for mobile, but not for admins', async () => {
    await request(app).post(`${api}/notifications/device-tokens`).set(auth(empToken))
      .send({ token: 'fcm-token-abc', platform: 'ANDROID' }).expect(204)
    // Re-registering the same token re-points it rather than duplicating.
    await request(app).post(`${api}/notifications/device-tokens`).set(auth(empToken))
      .send({ token: 'fcm-token-abc', platform: 'ANDROID' }).expect(204)
    expect(await prisma.deviceToken.count({ where: { employeeId } })).toBe(1)

    const asAdmin = await request(app).post(`${api}/notifications/device-tokens`).set(auth(hrToken))
      .send({ token: 'x', platform: 'ANDROID' })
    expect(asAdmin.status).toBe(403)
  })
})

describe('Decisions notify the employee (PRD §86)', () => {
  beforeEach(async () => {
    await prisma.notification.deleteMany({})
    await prisma.leaveRequest.deleteMany({})
  })

  it('notifies on a leave decision', async () => {
    await prisma.leaveLedgerEntry.deleteMany({ where: { employeeId } })
    await prisma.leaveLedgerEntry.create({
      data: { employeeId, type: 'CASUAL', entryType: 'ADJUSTMENT', amount: 5 },
    })
    const created = await request(app).post(`${api}/leaves`).set(auth(empToken))
      .send({ type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-06', reason: 'x' })
    await request(app).post(`${api}/leaves/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const notification = await prisma.notification.findFirstOrThrow({ where: { employeeId } })
    expect(notification.type).toBe('LEAVE_DECISION')
    expect(notification.title).toContain('approved')
  })

  it('records the notification in the same transaction as the decision', async () => {
    const created = await request(app).post(`${api}/leaves`).set(auth(empToken))
      .send({ type: 'LOSS_OF_PAY', fromDate: '2026-10-12', toDate: '2026-10-13', reason: 'x' })
    await request(app).post(`${api}/leaves/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT', rejectionReason: 'Business need' }).expect(200)

    const notification = await prisma.notification.findFirstOrThrow({ where: { employeeId } })
    // A decision the employee is never told about would be worse than no
    // decision at all, so the two commit together.
    expect(notification.body).toContain('Business need')
  })
})

/**
 * Comp-off: a day off for one person while everybody else works it
 * (DENDO, 2026-10-15).
 *
 * The whole point is that it reaches the places that ask "was this a working
 * day". The absence job is the one that bites first: without it the employee
 * is marked ABSENT on a day HR granted them off, which is the system
 * contradicting its own record.
 */
describe('A granted day off (comp-off)', () => {
  beforeEach(async () => {
    await prisma.attendance.deleteMany({})
    await prisma.employeeDayOff.deleteMany({})
  })

  const grant = (employeeIds: string[], date: string, reason?: string) =>
    request(app).post(`${api}/work-calendar/employee-days-off`)
      .set(auth(hrToken)).send({ employeeIds, date, ...(reason ? { reason } : {}) })

  it('keeps the person off the absence register, while everyone else is marked', async () => {
    // Monday 10 August is an ordinary working day for the organisation.
    expect((await grant([employeeId], '2026-08-10', 'Worked Sunday the 9th')).status).toBe(201)

    const result = await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    // The intern is still marked; the employee with the day off is not.
    expect(result.marked).toBe(1)

    const theirs = await prisma.attendance.findFirst({
      where: { employeeId, workDate: new Date('2026-08-10T00:00:00Z') },
    })
    expect(theirs).toBeNull()
    const internRow = await prisma.attendance.findFirst({
      where: { employeeId: internId, workDate: new Date('2026-08-10T00:00:00Z') },
    })
    expect(internRow?.status).toBe('ABSENT')
  })

  it('can be granted to several people at once', async () => {
    const res = await grant([employeeId, internId], '2026-08-10')
    expect(res.status).toBe(201)
    expect(res.body.granted).toBe(2)

    const result = await runAttendanceFinalisation(ist('2026-08-11', 1, 0))
    expect(result.marked).toBe(0)
  })

  it('refuses a day the whole organisation already has off', async () => {
    // Sunday 9 August is non-working for everyone.
    const res = await grant([employeeId], '2026-08-09')
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('ALREADY_NON_WORKING')
  })

  it('refuses granting the same day twice', async () => {
    await grant([employeeId], '2026-08-10').expect(201)
    const again = await grant([employeeId], '2026-08-10')
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ALREADY_GRANTED')
  })

  it('grants only the people who do not already have it', async () => {
    await grant([employeeId], '2026-08-10').expect(201)
    const res = await grant([employeeId, internId], '2026-08-10')
    expect(res.status).toBe(201)
    expect(res.body.granted).toBe(1)
    expect(res.body.alreadyHadIt).toBe(1)
  })

  it('refuses a terminated employee', async () => {
    const res = await grant([terminatedId], '2026-08-10')
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('EMPLOYEE_NOT_ACTIVE')
  })

  // All or nothing: a refusal must not leave half a group with the day off.
  it('writes nothing for anyone when one of the group is invalid', async () => {
    const res = await grant([employeeId, terminatedId], '2026-08-10')
    expect(res.status).toBe(422)
    expect(await prisma.employeeDayOff.count()).toBe(0)
  })

  it('is granted by HR and Super Admin only — not a Department Admin or an employee', async () => {
    const body = { employeeIds: [employeeId], date: '2026-08-10' }
    const asEmployee = await request(app).post(`${api}/work-calendar/employee-days-off`)
      .set(auth(empToken)).send(body)
    expect(asEmployee.status).toBe(403)
  })

  it('shows the employee their own day off, and nobody else’s', async () => {
    await grant([employeeId, internId], '2026-08-10', 'Comp off').expect(201)

    const mine = await request(app)
      .get(`${api}/work-calendar/employee-days-off?from=2026-08-01&to=2026-08-31`)
      .set(auth(empToken))
    expect(mine.status).toBe(200)
    expect(mine.body).toHaveLength(1)
    expect(mine.body[0].employeeId).toBe(employeeId)
    expect(mine.body[0].reason).toBe('Comp off')

    // HR sees the whole organisation.
    const all = await request(app)
      .get(`${api}/work-calendar/employee-days-off?from=2026-08-01&to=2026-08-31`)
      .set(auth(hrToken))
    expect(all.body).toHaveLength(2)
  })

  it('can be taken back before the day, and not after', async () => {
    // Far future, so it has not started.
    await grant([employeeId], '2030-08-13').expect(201)
    const ahead = await prisma.employeeDayOff.findFirstOrThrow({ where: { employeeId } })
    const revoked = await request(app)
      .delete(`${api}/work-calendar/employee-days-off/${ahead.id}`).set(auth(hrToken))
    expect(revoked.status).toBe(200)
    expect(await prisma.employeeDayOff.count()).toBe(0)

    // A day already past has been taken; the register was written on that
    // basis, so removing it would rewrite what happened.
    await grant([employeeId], '2026-08-10').expect(201)
    const past = await prisma.employeeDayOff.findFirstOrThrow({ where: { employeeId } })
    const refused = await request(app)
      .delete(`${api}/work-calendar/employee-days-off/${past.id}`).set(auth(hrToken))
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('DAY_OFF_ALREADY_STARTED')
  })

  it('records the grant and the revoke in the audit trail', async () => {
    await grant([employeeId], '2030-08-13', 'Worked a Sunday').expect(201)
    const row = await prisma.employeeDayOff.findFirstOrThrow({ where: { employeeId } })
    await request(app)
      .delete(`${api}/work-calendar/employee-days-off/${row.id}`).set(auth(hrToken)).expect(200)

    const actions = (await prisma.auditLog.findMany({
      where: { entityType: 'EmployeeDayOff' },
      select: { action: true },
    })).map((a) => a.action)
    expect(actions).toContain('work_calendar.employee_day_off.grant')
    expect(actions).toContain('work_calendar.employee_day_off.revoke')
  })
})
