/**
 * Attendance (PRD §26–§46).
 *
 * The rules under test are the ones the PRD calls critical: geofencing,
 * the 10-minute grace period, one break per shift, and above all §40 — the
 * system must never invent a checkout.
 *
 * Time-sensitive cases call the service directly with an injected `now`, since
 * the behaviour depends on the hour in Asia/Kolkata (D15). IST is UTC+05:30, so
 * 09:05 IST is 03:35 UTC.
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
const INSIDE = { latitude: 12.91585, longitude: 77.61655 }   // a few metres away
const OUTSIDE = { latitude: 12.9338, longitude: 77.6165 }    // ~2 km away

let dayWorker = ''
let nightWorker = ''
let otherDeptWorker = ''
let dayToken = ''
let hrToken = ''
let deptToken = ''
let morningShiftId = ''

const ist = (date: string, hh: number, mm: number) => {
  // Convert an IST wall-clock time to the UTC instant it corresponds to.
  const utcMinutes = hh * 60 + mm - (5 * 60 + 30)
  const base = new Date(`${date}T00:00:00.000Z`)
  return new Date(base.getTime() + utcMinutes * 60_000)
}

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const tech = await prisma.department.create({ data: { name: 'Tech' } })
  const sales = await prisma.department.create({ data: { name: 'Sales' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'DA', email: 'da@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: tech.id },
    ],
  })

  await prisma.officeLocation.create({
    data: { name: 'HQ', ...OFFICE, radiusMeters: 200, isActive: true },
  })

  const morning = await prisma.shift.create({
    data: {
      name: 'Morning', startMinute: 540, endMinute: 1080, isOvernight: false,
      breakType: 'LUNCH', breakDurationMinutes: 60, graceMinutes: 10,
    },
  })
  morningShiftId = morning.id
  const night = await prisma.shift.create({
    data: {
      name: 'Night', startMinute: 1320, endMinute: 360, isOvernight: true,
      breakType: 'DINNER', breakDurationMinutes: 60, graceMinutes: 10,
    },
  })

  const mk = async (email: string, deptId: string, shiftId: string | null) => {
    const e = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: email[0]!.toUpperCase(), email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: deptId, effectiveFrom: new Date('2026-01-01') } },
      },
    })
    if (shiftId) {
      await prisma.shiftAssignment.create({
        data: { employeeId: e.id, shiftId, effectiveFrom: new Date('2026-01-01') },
      })
    }
    return e.id
  }

  dayWorker = await mk('day@test.local', tech.id, morning.id)
  nightWorker = await mk('night@test.local', tech.id, night.id)
  otherDeptWorker = await mk('sales@test.local', sales.id, morning.id)

  dayToken = await login('employee', 'day@test.local')
  hrToken = await login('admin', 'hr@test.local')
  deptToken = await login('admin', 'da@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

const clearAttendance = () => prisma.attendance.deleteMany({})

describe('Geofencing (PRD §27, §101)', () => {
  afterEach(clearAttendance)

  it('accepts a check-in inside the radius and stores the distance', async () => {
    const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    expect(res.status).toBe('INCOMPLETE')
    expect(res.checkInDistanceMeters).toBeLessThanOrEqual(200)
  })

  it('survives simultaneous check-ins without a 500', async () => {
    // What a double tap in the app produces. The button stays live for up to
    // twenty seconds while a GPS fix is acquired, so the first press looks
    // like it did nothing and people press again.
    //
    // Prisma's upsert is a read then a write, not one statement: both requests
    // saw no row, both took the create branch, and the loser violated the
    // unique index on (employeeId, workDate) — surfacing to the employee as
    // "An unexpected error occurred" on a day that had in fact been recorded.
    // Distinct times so an overwrite is visible: an upsert's update branch
    // silently replaced the recorded arrival with the later tap's, which is
    // the difference between on time and late.
    const results = await Promise.allSettled([
      attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5)),
      attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 6)),
      attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 7)),
    ])

    const fulfilled = results.filter((r) => r.status === 'fulfilled')
    const rejected = results.filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)

    // Every loser reports the fact, not a fault: the same 409 the sequential
    // path gives, which the app already knows how to show.
    for (const failure of rejected) {
      expect((failure as PromiseRejectedResult).reason).toMatchObject({
        code: 'ALREADY_CHECKED_IN', status: 409,
      })
    }

    // Exactly one row, and the arrival stored is the one that won — not a
    // later tap's time written over it.
    const rows = await prisma.attendance.findMany({ where: { employeeId: dayWorker } })
    expect(rows).toHaveLength(1)
    const winner = (fulfilled[0] as PromiseFulfilledResult<{ checkInAt: Date | null }>).value
    expect(rows[0]!.checkInAt?.toISOString()).toBe(
      (winner.checkInAt as unknown as Date).toISOString(),
    )
  })

  /**
   * A penetration test on 22 September 2026 rewrote the coordinates in the
   * request body with an intercepting proxy and checked in from anywhere. The
   * server computing the distance itself does not fix that — it computes it
   * from numbers the client supplied. These cover the controls that do not
   * depend on the client's word, and the toggles that decide whether they run.
   */
  describe('network and policy controls', () => {
    const setPolicy = async (values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values)) {
        await prisma.systemSetting.upsert({
          where: { key }, create: { key, value: value as never }, update: { value: value as never },
        })
      }
    }
    afterEach(async () => {
      await prisma.systemSetting.deleteMany({
        where: { key: { startsWith: 'attendance' } },
      })
    })

    it('lets an admin turn the geofence off, and still records the distance', async () => {
      await setPolicy({ attendanceGeofenceEnabled: false })
      const res = await attendance.checkIn(dayWorker, OUTSIDE, ist('2026-09-01', 9, 5))

      expect(res.checkInAt).not.toBeNull()
      // Measured even when not enforced, so switching it back on can be judged
      // against real punches rather than guessed at.
      expect(res.checkInDistanceMeters).toBeGreaterThan(1000)
    })

    it('still enforces the radius while the geofence is on', async () => {
      await setPolicy({ attendanceGeofenceEnabled: true })
      await expect(attendance.checkIn(dayWorker, OUTSIDE, ist('2026-09-01', 9, 5)))
        .rejects.toMatchObject({ code: 'OUTSIDE_GEOFENCE' })
    })

    it('refuses a check-in from off the office network', async () => {
      await setPolicy({
        attendanceIpCheckEnabled: true,
        attendanceAllowedIpRanges: ['203.0.113.0/24'],
      })
      await expect(
        attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5), '198.51.100.9'),
      ).rejects.toMatchObject({ code: 'OFF_OFFICE_NETWORK', status: 422 })
    })

    it('accepts a check-in from the office network and records the address', async () => {
      await setPolicy({
        attendanceIpCheckEnabled: true,
        attendanceAllowedIpRanges: ['203.0.113.0/24'],
      })
      await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5), '203.0.113.42')

      const row = await prisma.attendance.findFirst({ where: { employeeId: dayWorker } })
      expect(row?.checkInIpAddress).toBe('203.0.113.42')
    })

    it('does not lock the office out when the check is on but no range is set', async () => {
      // The dangerous misconfiguration: an admin enables the check before
      // filling in the address. Refusing everyone would be a self-inflicted
      // outage at the front door.
      await setPolicy({ attendanceIpCheckEnabled: true, attendanceAllowedIpRanges: [] })
      const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5), '198.51.100.9')
      expect(res.checkInAt).not.toBeNull()
    })

    it('ignores the address entirely while the check is off', async () => {
      await setPolicy({
        attendanceIpCheckEnabled: false,
        attendanceAllowedIpRanges: ['203.0.113.0/24'],
      })
      const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5), '198.51.100.9')
      expect(res.checkInAt).not.toBeNull()
    })

    it('flags rather than refuses a check-out from off the network', async () => {
      // Same reasoning as the geofence: a day with no check-out is worse data
      // than one recorded from the wrong network.
      await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5), '203.0.113.42')
      await setPolicy({
        attendanceIpCheckEnabled: true,
        attendanceAllowedIpRanges: ['203.0.113.0/24'],
      })
      const res = await attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0), '198.51.100.9')

      expect(res.checkOutAt).not.toBeNull()
      const flags = await prisma.attendanceFlag.findMany({
        where: { attendance: { employeeId: dayWorker } },
      })
      expect(flags.map((f) => f.type)).toContain('CHECK_OUT_OFF_OFFICE_NETWORK')
    })

    it('flags coordinates identical to the previous check-in', async () => {
      // Two real fixes are never equal to six decimal places. A replayed or
      // hand-edited body is.
      await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
      await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-02', 9, 5))

      const flags = await prisma.attendanceFlag.findMany({
        where: { attendance: { employeeId: dayWorker, workDate: new Date('2026-09-02') } },
      })
      expect(flags.map((f) => f.type)).toContain('SUSPICIOUS_LOCATION')
    })

    it('flags an accuracy no real GPS reports', async () => {
      await attendance.checkIn(
        dayWorker, { ...INSIDE, accuracyMeters: 0 }, ist('2026-09-01', 9, 5),
      )
      const flags = await prisma.attendanceFlag.findMany({
        where: { attendance: { employeeId: dayWorker } },
      })
      expect(flags.map((f) => f.type)).toContain('SUSPICIOUS_LOCATION')
    })

    /**
     * The whole control rests on `req.ip` being the address the packet really
     * came from, and `req.ip` rests on `trust proxy` agreeing with how Nginx
     * writes the header. Nginx uses `$proxy_add_x_forwarded_for`, which
     * APPENDS the real address to whatever the caller already put there — so
     * an attacker who sends a forged office IP produces
     * `X-Forwarded-For: <forged>, <real>`, and `trust proxy: 1` must take the
     * real one on the right. These go through HTTP rather than calling the
     * service, because the wiring is what is being tested.
     */
    it('takes the address Nginx appended, not one the caller forged', async () => {
      await setPolicy({
        attendanceIpCheckEnabled: true,
        attendanceAllowedIpRanges: ['203.0.113.0/24'],
      })
      const res = await request(app)
        .post(`${api}/attendance/check-in`)
        .set('Authorization', `Bearer ${dayToken}`)
        // Forged office address first, real address appended by the proxy.
        .set('X-Forwarded-For', '203.0.113.7, 198.51.100.9')
        .send(INSIDE)

      expect(res.status).toBe(422)
      expect(res.body.code).toBe('OFF_OFFICE_NETWORK')
    })

    it('accepts the punch when the appended address really is the office', async () => {
      await setPolicy({
        attendanceIpCheckEnabled: true,
        attendanceAllowedIpRanges: ['203.0.113.0/24'],
      })
      const res = await request(app)
        .post(`${api}/attendance/check-in`)
        .set('Authorization', `Bearer ${dayToken}`)
        .set('X-Forwarded-For', '203.0.113.42')
        .send(INSIDE)

      expect(res.status).toBe(201)
    })

    /**
     * Decided 2026-10-10. DENDO checks attendance by office network, and with
     * the geofence off the clients no longer ask the device for a location —
     * that wait, up to twenty seconds, was the delay employees complained of.
     */
    describe('punching without a location', () => {
      const office = { attendanceIpCheckEnabled: true, attendanceAllowedIpRanges: ['203.0.113.0/24'] }
      const punch = (path: 'check-in' | 'check-out', body: Record<string, unknown>, ip = '203.0.113.42') =>
        request(app).post(`${api}/attendance/${path}`)
          .set('Authorization', `Bearer ${dayToken}`).set('X-Forwarded-For', ip).send(body)

      it('accepts a check-in and check-out with no coordinates once the geofence is off', async () => {
        await setPolicy({ attendanceGeofenceEnabled: false, ...office })

        const inRes = await punch('check-in', {})
        expect(inRes.status).toBe(201)
        const outRes = await punch('check-out', {})
        expect(outRes.status).toBe(200)

        const row = await prisma.attendance.findFirstOrThrow({ where: { employeeId: dayWorker } })
        expect(row.checkInAt).not.toBeNull()
        expect(row.checkOutAt).not.toBeNull()
        // Nothing invented: no position was given, so none is stored.
        expect(row.checkInLatitude).toBeNull()
        expect(row.checkInDistanceMeters).toBeNull()
        expect(row.checkOutLatitude).toBeNull()
        // The network is what vouched for it, and that is on the record.
        expect(row.checkInIpAddress).toBe('203.0.113.42')
        const flags = await prisma.attendanceFlag.findMany({ where: { attendanceId: row.id } })
        expect(flags.map((f) => f.type)).not.toContain('SUSPICIOUS_LOCATION')
        expect(flags.map((f) => f.type)).not.toContain('CHECK_OUT_OUTSIDE_GEOFENCE')
      })

      it('still refuses a location-less check-in from off the office network', async () => {
        await setPolicy({ attendanceGeofenceEnabled: false, ...office })
        const res = await punch('check-in', {}, '198.51.100.9')
        expect(res.status).toBe(422)
        expect(res.body.code).toBe('OFF_OFFICE_NETWORK')
      })

      // Otherwise leaving the coordinates out would be the way round the radius.
      it('REFUSES a check-in without coordinates while the geofence is on', async () => {
        await setPolicy({ attendanceGeofenceEnabled: true })
        const res = await punch('check-in', {})
        expect(res.status).toBe(422)
        expect(res.body.code).toBe('LOCATION_REQUIRED')
        expect(await prisma.attendance.count({ where: { employeeId: dayWorker } })).toBe(0)
      })

      it('REFUSES a check-out without coordinates while the geofence is on', async () => {
        await setPolicy({ attendanceGeofenceEnabled: true })
        await punch('check-in', INSIDE).expect(201)
        const res = await punch('check-out', {})
        expect(res.status).toBe(422)
        expect(res.body.code).toBe('LOCATION_REQUIRED')
      })

      it('rejects half a position', async () => {
        await setPolicy({ attendanceGeofenceEnabled: false })
        const res = await punch('check-in', { latitude: INSIDE.latitude })
        expect(res.status).toBe(422)
      })

      // The app already on employees' phones sends coordinates regardless.
      it('still measures and stores coordinates an older app sends with the geofence off', async () => {
        await setPolicy({ attendanceGeofenceEnabled: false })
        await punch('check-in', INSIDE).expect(201)
        const row = await prisma.attendance.findFirstOrThrow({ where: { employeeId: dayWorker } })
        expect(row.checkInLatitude).not.toBeNull()
        expect(row.checkInDistanceMeters).not.toBeNull()
      })
    })

    it('leaves an ordinary check-in unflagged', async () => {
      // The guard against noise: these flags are read by a person, so a false
      // one costs someone's morning.
      await attendance.checkIn(dayWorker, { ...INSIDE, accuracyMeters: 12 }, ist('2026-09-01', 9, 5))
      const flags = await prisma.attendanceFlag.findMany({
        where: { attendance: { employeeId: dayWorker } },
      })
      expect(flags.map((f) => f.type)).not.toContain('SUSPICIOUS_LOCATION')
    })

    it('does not flag a punch whose phone reported no accuracy', async () => {
      // The app leaves accuracyMeters out when the phone gave none, rather
      // than sending 0. Unknown is not suspicious; only an impossible value is.
      const res = await request(app)
        .post(`${api}/attendance/check-in`)
        .set('Authorization', `Bearer ${dayToken}`)
        .send({ latitude: INSIDE.latitude, longitude: INSIDE.longitude })
      expect(res.status).toBe(201)

      const flags = await prisma.attendanceFlag.findMany({
        where: { attendance: { employeeId: dayWorker } },
      })
      expect(flags.map((f) => f.type)).not.toContain('SUSPICIOUS_LOCATION')
    })
  })

  it('rejects a check-in outside the radius', async () => {
    await expect(attendance.checkIn(dayWorker, OUTSIDE, ist('2026-09-01', 9, 5)))
      .rejects.toMatchObject({ code: 'OUTSIDE_GEOFENCE', status: 422 })
  })

  it('is decided server-side — a client cannot claim a bogus accuracy to widen it', async () => {
    await expect(
      attendance.checkIn(dayWorker, { ...OUTSIDE, accuracyMeters: 99_000 }, ist('2026-09-01', 9, 5)),
    ).rejects.toMatchObject({ code: 'OUTSIDE_GEOFENCE' })
  })

  it('lets an employee check out from anywhere, and flags where they were', async () => {
    // Forgetting to check out is an ordinary mistake. Refusing the punch
    // leaves the day with no check-out at all, which is an absence of data
    // rather than an inaccuracy in it, and needs an admin correction for
    // something nobody did wrong.
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    const res = await attendance.checkOut(dayWorker, OUTSIDE, ist('2026-09-01', 18, 0))

    expect(res.checkOutAt).not.toBeNull()
    expect(res.status).toBe('PRESENT')

    // The information HR had before is not lost — it moves from a refusal to
    // a flag they can see and judge.
    const flag = res.flags.find((f) => f.type === 'CHECK_OUT_OUTSIDE_GEOFENCE')
    expect(flag).toBeTruthy()
    expect(flag!.detail).toMatch(/outside the \d+ m radius/)
  })

  it('records how far away the check-out was, not just that it was far', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    await attendance.checkOut(dayWorker, OUTSIDE, ist('2026-09-01', 18, 0))
    const stored = await prisma.attendance.findFirstOrThrow({ where: { employeeId: dayWorker } })
    // ~2 km. Stored so an admin can tell "left the building" from "went home".
    expect(stored.checkOutDistanceMeters).toBeGreaterThan(1000)
  })

  it('raises no flag when the check-out is inside the radius', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    const res = await attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0))
    expect(res.flags.some((f) => f.type === 'CHECK_OUT_OUTSIDE_GEOFENCE')).toBe(false)
  })

  it('still lets them check out when no office location is active', async () => {
    // Check-in already established they were on site; a misconfiguration
    // afterwards must not strand them mid-shift.
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    await prisma.officeLocation.updateMany({ data: { isActive: false } })
    const res = await attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0))
    expect(res.checkOutAt).not.toBeNull()
    expect(res.flags.some((f) => f.type === 'CHECK_OUT_OUTSIDE_GEOFENCE')).toBe(false)
    await prisma.officeLocation.updateMany({ data: { isActive: true } })
  })

  it('rejects a punch when no office location is active', async () => {
    await prisma.officeLocation.updateMany({ data: { isActive: false } })
    await expect(attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5)))
      .rejects.toMatchObject({ code: 'NO_ACTIVE_OFFICE_LOCATION' })
    await prisma.officeLocation.updateMany({ where: { name: 'HQ' }, data: { isActive: true } })
  })
})

describe('Grace period and lateness (PRD §34, §35)', () => {
  afterEach(clearAttendance)

  it('is not late within the 10-minute grace', async () => {
    const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 10))
    expect(res.isLate).toBe(false)
    expect(res.flags).toHaveLength(0)
  })

  it('is late beyond the grace, and flags it (PRD §43)', async () => {
    // The PRD's own worked example: shift 09:00, grace 10, check-in 09:12.
    const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 12))
    expect(res.isLate).toBe(true)
    expect(res.lateByMinutes).toBe(12)
    expect(res.flags.map((f) => f.type)).toContain('LATE_CHECK_IN')
  })

  it('stores the actual check-in time unchanged when late (PRD §35)', async () => {
    const at = ist('2026-09-01', 9, 42)
    const res = await attendance.checkIn(dayWorker, INSIDE, at)
    expect(res.checkInAt?.toISOString()).toBe(at.toISOString())
  })

  it('refuses a second check-in for the same shift', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    await expect(attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 30)))
      .rejects.toMatchObject({ code: 'ALREADY_CHECKED_IN' })
  })
})

describe('Overnight shifts stay one record (D4)', () => {
  afterEach(clearAttendance)

  it('files a 22:00 check-in and a 05:30 next-day check-out under ONE workDate', async () => {
    const checkedIn = await attendance.checkIn(nightWorker, INSIDE, ist('2026-09-05', 22, 5))
    expect(checkedIn.workDate).toBe('2026-09-05')

    // 05:30 IST on the 6th still belongs to the shift that began on the 5th.
    const checkedOut = await attendance.checkOut(nightWorker, INSIDE, ist('2026-09-06', 5, 30))
    expect(checkedOut.workDate).toBe('2026-09-05')

    const rows = await prisma.attendance.findMany({ where: { employeeId: nightWorker } })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.workedMinutes).toBe(445) // 22:05 → 05:30
  })

  it('does not treat a day worker’s morning punch as belonging to yesterday', async () => {
    const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-06', 9, 5))
    expect(res.workDate).toBe('2026-09-06')
  })

  it('measures early checkout across midnight without wrapping', async () => {
    await attendance.checkIn(nightWorker, INSIDE, ist('2026-09-05', 22, 0))
    // Leaving at 04:00 is two hours before the 06:00 end — not 22 hours.
    const res = await attendance.checkOut(nightWorker, INSIDE, ist('2026-09-06', 4, 0))
    expect(res.isEarlyCheckOut).toBe(true)
    expect(res.earlyByMinutes).toBe(120)
  })
})

describe('Check-out (PRD §36, §40)', () => {
  afterEach(clearAttendance)

  it('never happens automatically — a day with no checkout stays INCOMPLETE', async () => {
    const res = await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    expect(res.status).toBe('INCOMPLETE')
    expect(res.checkOutAt).toBeNull()

    // Nothing in the system writes a checkout on its own (PRD §40).
    const stored = await prisma.attendance.findFirstOrThrow({ where: { employeeId: dayWorker } })
    expect(stored.checkOutAt).toBeNull()
  })

  it('completes the day and computes worked minutes net of breaks', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await attendance.breakOut(dayWorker, ist('2026-09-01', 13, 0))
    await attendance.breakIn(dayWorker, ist('2026-09-01', 13, 45))
    const res = await attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0))

    expect(res.status).toBe('PRESENT')
    expect(res.totalBreakMinutes).toBe(45)
    expect(res.workedMinutes).toBe(540 - 45)
    expect(res.isEarlyCheckOut).toBe(false)
  })

  it('flags an early checkout (PRD §36)', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    const res = await attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 17, 0))
    expect(res.isEarlyCheckOut).toBe(true)
    expect(res.earlyByMinutes).toBe(60)
    expect(res.flags.map((f) => f.type)).toContain('EARLY_CHECK_OUT')
  })

  it('refuses a checkout with no check-in, and a repeat checkout', async () => {
    await expect(attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0)))
      .rejects.toMatchObject({ code: 'NOT_CHECKED_IN' })

    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0))
    await expect(attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 30)))
      .rejects.toMatchObject({ code: 'ALREADY_CHECKED_OUT' })
  })

  it('refuses a checkout while a break is still open', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await attendance.breakOut(dayWorker, ist('2026-09-01', 13, 0))
    await expect(attendance.checkOut(dayWorker, INSIDE, ist('2026-09-01', 18, 0)))
      .rejects.toMatchObject({ code: 'BREAK_IN_PROGRESS' })
  })
})

describe('Breaks — one per shift (PRD §44–§46)', () => {
  afterEach(clearAttendance)

  it('records the break and its duration', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    const out = await attendance.breakOut(dayWorker, ist('2026-09-01', 13, 0))
    expect(out.type).toBe('LUNCH')
    const back = await attendance.breakIn(dayWorker, ist('2026-09-01', 13, 30))
    expect(back.durationMinutes).toBe(30)
  })

  it('names the break after the shift — dinner on nights (PRD §46)', async () => {
    await attendance.checkIn(nightWorker, INSIDE, ist('2026-09-05', 22, 0))
    const out = await attendance.breakOut(nightWorker, ist('2026-09-06', 1, 0))
    expect(out.type).toBe('DINNER')
  })

  it('REFUSES a second break in the same shift', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await attendance.breakOut(dayWorker, ist('2026-09-01', 13, 0))
    await attendance.breakIn(dayWorker, ist('2026-09-01', 13, 30))
    await expect(attendance.breakOut(dayWorker, ist('2026-09-01', 16, 0)))
      .rejects.toMatchObject({ code: 'BREAK_ALREADY_TAKEN' })
  })

  it('flags an over-long break (PRD §45)', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await attendance.breakOut(dayWorker, ist('2026-09-01', 13, 0))
    await attendance.breakIn(dayWorker, ist('2026-09-01', 14, 30)) // 90 min vs 60 allowed
    const flags = await prisma.attendanceFlag.findMany({ where: { type: 'EXCESSIVE_BREAK' } })
    expect(flags).toHaveLength(1)
  })

  it('refuses a break-in with no break open', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await expect(attendance.breakIn(dayWorker, ist('2026-09-01', 13, 0)))
      .rejects.toMatchObject({ code: 'NO_OPEN_BREAK' })
  })
})

describe('History is not rewritten by configuration changes (PRD §30, §32, §98)', () => {
  afterEach(clearAttendance)

  it('keeps the shift and office values that applied at punch time', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 5))
    const before = await prisma.attendance.findFirstOrThrow({ where: { employeeId: dayWorker } })

    // Move the office and rewrite the shift — the kind of change PRD §98 says
    // must not reach back into history.
    await prisma.officeLocation.updateMany({
      where: { isActive: true },
      data: { latitude: 1, longitude: 1, radiusMeters: 10 },
    })
    await prisma.shift.update({
      where: { id: morningShiftId },
      data: { startMinute: 600, graceMinutes: 0, name: 'Renamed' },
    })

    const after = await prisma.attendance.findUniqueOrThrow({ where: { id: before.id } })
    expect(after.shiftNameSnapshot).toBe('Morning')
    expect(after.shiftStartMinuteSnapshot).toBe(540)
    expect(after.graceMinutesSnapshot).toBe(10)
    expect(Number(after.officeLatSnapshot)).toBeCloseTo(OFFICE.latitude, 4)
    expect(after.officeRadiusSnapshot).toBe(200)
    expect(after.isLate).toBe(false) // not recomputed under the harsher grace

    // Restore for later tests.
    await prisma.officeLocation.updateMany({
      where: { isActive: true },
      data: { ...OFFICE, radiusMeters: 200 },
    })
    await prisma.shift.update({
      where: { id: morningShiftId },
      data: { startMinute: 540, graceMinutes: 10, name: 'Morning' },
    })
  })
})

describe('Authorization', () => {
  afterEach(clearAttendance)

  it('stops an admin punching on an employee’s behalf (PRD §40)', async () => {
    const res = await request(app).post(`${api}/attendance/check-in`).set(auth(hrToken)).send(INSIDE)
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('EMPLOYEE_ONLY')
  })

  it('stops an employee reading the organisation-wide register', async () => {
    const res = await request(app).get(`${api}/attendance`).set(auth(dayToken))
    expect(res.status).toBe(403)
  })

  it('scopes a Department Admin to their own department', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    await attendance.checkIn(otherDeptWorker, INSIDE, ist('2026-09-01', 9, 0))

    const res = await request(app).get(`${api}/attendance`).set(auth(deptToken))
    expect(res.status).toBe(200)
    const ids = res.body.data.map((a: { employeeId: string }) => a.employeeId)
    expect(ids).toContain(dayWorker)
    expect(ids).not.toContain(otherDeptWorker)

    const hr = await request(app).get(`${api}/attendance`).set(auth(hrToken))
    expect(hr.body.meta.total).toBe(2)
  })

  it('lets an employee read only their own history', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 0))
    const res = await request(app).get(`${api}/attendance/me`).set(auth(dayToken))
    expect(res.status).toBe(200)
    expect(res.body.data.every((a: { employeeId: string }) => a.employeeId === dayWorker)).toBe(true)
  })
})

describe('Manual attendance and corrections (PRD §41, §42)', () => {
  afterEach(async () => {
    await prisma.attendanceRequest.deleteMany({})
    await clearAttendance()
  })

  const submit = (token: string, body: Record<string, unknown>) =>
    request(app).post(`${api}/attendance-requests`).set(auth(token)).send(body)

  // Dates here are in the PAST relative to the test run — a request for a
  // future date is refused, which the FUTURE_DATE case below asserts.
  it('requires a reason (PRD §41)', async () => {
    const res = await submit(dayToken, { workDate: '2026-08-01', type: 'MANUAL_ATTENDANCE', requestedCheckInAt: ist('2026-08-01', 9, 0).toISOString() })
    expect(res.status).toBe(422)
  })

  it('accepts a request for a missed check-in', async () => {
    const res = await submit(dayToken, {
      workDate: '2026-08-01', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: ist('2026-08-01', 9, 0).toISOString(),
      requestedCheckOutAt: ist('2026-08-01', 18, 0).toISOString(),
      reason: 'Phone battery died',
    })
    expect(res.status).toBe(201)
    expect(res.body.status).toBe('PENDING')
  })

  it('refuses a future date and a duplicate pending request', async () => {
    const future = await submit(dayToken, {
      workDate: '2099-01-01', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: ist('2026-08-01', 9, 0).toISOString(), reason: 'x',
    })
    expect(future.body.code).toBe('FUTURE_DATE')

    const body = {
      workDate: '2026-08-02', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: ist('2026-08-02', 9, 0).toISOString(), reason: 'x',
    }
    await submit(dayToken, body)
    const dup = await submit(dayToken, body)
    expect(dup.body.code).toBe('REQUEST_ALREADY_PENDING')
  })

  it('lets HR approve, writing attendance marked as a manual entry (PRD §40)', async () => {
    const created = await submit(dayToken, {
      workDate: '2026-08-03', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: ist('2026-08-03', 9, 0).toISOString(),
      requestedCheckOutAt: ist('2026-08-03', 18, 0).toISOString(),
      reason: 'Forgot to punch',
    })
    const res = await request(app)
      .post(`${api}/attendance-requests/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' })
    expect(res.status).toBe(200)

    const row = await prisma.attendance.findFirstOrThrow({
      where: { employeeId: dayWorker, workDate: new Date('2026-08-03T00:00:00Z') },
    })
    // The one legitimate way a time the employee did not punch gets written.
    expect(row.isManualEntry).toBe(true)
    expect(row.status).toBe('PRESENT')
  })

  it('stops a Department Admin deciding requests (D30)', async () => {
    const created = await submit(dayToken, {
      workDate: '2026-08-04', type: 'CORRECTION',
      requestedCheckOutAt: ist('2026-08-04', 18, 0).toISOString(), reason: 'left late',
    })
    const res = await request(app)
      .post(`${api}/attendance-requests/${created.body.id}/decision`)
      .set(auth(deptToken)).send({ decision: 'APPROVE' })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('INSUFFICIENT_ROLE')
  })

  it('records a rejection with its reason and does not write attendance', async () => {
    const created = await submit(dayToken, {
      workDate: '2026-08-05', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: ist('2026-08-05', 9, 0).toISOString(), reason: 'forgot',
    })
    await request(app).post(`${api}/attendance-requests/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT', rejectionReason: 'No supporting evidence' })
      .expect(200)

    const stored = await prisma.attendanceRequest.findUniqueOrThrow({ where: { id: created.body.id } })
    expect(stored.status).toBe('REJECTED')
    expect(stored.rejectionReason).toBe('No supporting evidence')
    const written = await prisma.attendance.count({
      where: { employeeId: dayWorker, workDate: new Date('2026-08-05T00:00:00Z') },
    })
    expect(written).toBe(0)
  })

  it('is not decidable twice', async () => {
    const created = await submit(dayToken, {
      workDate: '2026-08-06', type: 'MANUAL_ATTENDANCE',
      requestedCheckInAt: ist('2026-08-06', 9, 0).toISOString(), reason: 'forgot',
    })
    await request(app).post(`${api}/attendance-requests/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    const again = await request(app).post(`${api}/attendance-requests/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT' })
    expect(again.body.code).toBe('REQUEST_ALREADY_DECIDED')
  })
})

describe('HR flag queue (PRD §43)', () => {
  afterEach(clearAttendance)

  it('surfaces unresolved flags with the employee and date', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))
    const res = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.data[0]).toMatchObject({ type: 'LATE_CHECK_IN', workDate: '2026-09-01' })
    expect(res.body.data[0].employeeCode).toMatch(/^DEN-/)
  })

  it('lets HR resolve a flag, so the queue can actually be cleared (PRD §43)', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))
    const queue = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    const flagId = queue.body.data[0].id

    const res = await request(app).post(`${api}/attendance/flags/${flagId}/resolve`)
      .set(auth(hrToken)).send({ note: 'Spoke to employee; traffic delay' })
    expect(res.status).toBe(200)
    expect(res.body.resolvedAt).not.toBeNull()
    // The original detail survives — the record still explains what happened,
    // not merely that somebody closed it.
    expect(res.body.detail).toContain('minutes after shift start')
    expect(res.body.detail).toContain('Spoke to employee')

    // It leaves the unresolved queue and appears in the resolved one.
    const unresolved = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    expect(unresolved.body.meta.total).toBe(0)
    const resolved = await request(app).get(`${api}/attendance/flags?resolved=true`).set(auth(hrToken))
    expect(resolved.body.meta.total).toBe(1)
  })

  it('refuses resolution by a Department Admin (D30), and refuses it twice', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))
    const queue = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    const flagId = queue.body.data[0].id

    const byDept = await request(app).post(`${api}/attendance/flags/${flagId}/resolve`)
      .set(auth(deptToken)).send({})
    expect(byDept.status).toBe(403)
    expect(byDept.body.code).toBe('INSUFFICIENT_ROLE')

    await request(app).post(`${api}/attendance/flags/${flagId}/resolve`)
      .set(auth(hrToken)).send({}).expect(200)
    const again = await request(app).post(`${api}/attendance/flags/${flagId}/resolve`)
      .set(auth(hrToken)).send({})
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('FLAG_ALREADY_RESOLVED')
  })

  it('records who cleared a flag (PRD §97)', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))
    const queue = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    await request(app).post(`${api}/attendance/flags/${queue.body.data[0].id}/resolve`)
      .set(auth(hrToken)).send({}).expect(200)
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'attendance_flag.resolve' }, orderBy: { createdAt: 'desc' },
    })
    expect(audit?.actorNameSnapshot).toBe('HR')
  })

  it('treats ?resolved=false as unresolved, not as truthy (query booleans)', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))

    // z.coerce.boolean() would turn the string "false" into true, so this
    // returned resolved flags — i.e. nothing — while the UI asked for open ones.
    const explicit = await request(app).get(`${api}/attendance/flags?resolved=false`).set(auth(hrToken))
    const implicit = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    expect(explicit.body.meta.total).toBe(implicit.body.meta.total)
    expect(explicit.body.meta.total).toBe(1)

    const asResolved = await request(app).get(`${api}/attendance/flags?resolved=true`).set(auth(hrToken))
    expect(asResolved.body.meta.total).toBe(0)
  })

  it('filters by flag type', async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))
    const late = await request(app).get(`${api}/attendance/flags?type=LATE_CHECK_IN`).set(auth(hrToken))
    const early = await request(app).get(`${api}/attendance/flags?type=EARLY_CHECK_OUT`).set(auth(hrToken))
    expect(late.body.meta.total).toBe(1)
    expect(early.body.meta.total).toBe(0)
  })
})

describe('Clearing the flag queue in bulk (PRD §43)', () => {
  afterEach(clearAttendance)

  /** Three flags of two kinds: two late check-ins and one late break-in. */
  const seedFlags = async () => {
    await attendance.checkIn(dayWorker, INSIDE, ist('2026-09-01', 9, 25))
    await attendance.checkIn(nightWorker, INSIDE, ist('2026-09-05', 22, 30))
    await attendance.checkOut(dayWorker, OUTSIDE, ist('2026-09-01', 18, 0))
    const queue = await request(app).get(`${api}/attendance/flags?pageSize=50`).set(auth(hrToken))
    return queue.body.data as { id: string; type: string }[]
  }

  const bulk = (token: string, body: Record<string, unknown>) =>
    request(app).post(`${api}/attendance/flags/resolve`).set(auth(token)).send(body)

  it('resolves only the rows that were ticked', async () => {
    const flags = await seedFlags()
    const chosen = flags.slice(0, 2).map((f) => f.id)

    const res = await bulk(hrToken, { flagIds: chosen })
    expect(res.status).toBe(200)
    expect(res.body.resolved).toBe(2)

    const open = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    expect(open.body.meta.total).toBe(flags.length - 2)
  })

  it('reports what is left in the queue, not what is left of the ids sent', async () => {
    const flags = await seedFlags()
    const res = await bulk(hrToken, { flagIds: [flags[0]!.id] })

    // Counting the ids would always say zero after clearing a selection, which
    // reads as "queue empty" when it is not.
    expect(res.body.remaining).toBe(flags.length - 1)
  })

  it('still reports the queue when every id sent was already resolved', async () => {
    const flags = await seedFlags()
    await bulk(hrToken, { flagIds: [flags[0]!.id] })

    // Nothing to do this time, but the queue behind those ids is untouched —
    // returning zero here would read as "queue empty".
    const res = await bulk(hrToken, { flagIds: [flags[0]!.id] })
    expect(res.body.resolved).toBe(0)
    expect(res.body.remaining).toBe(flags.length - 1)
  })

  it('resolves everything unresolved when asked for all', async () => {
    const flags = await seedFlags()
    const res = await bulk(hrToken, { all: true })
    expect(res.body.resolved).toBe(flags.length)
    // Nothing left, and it says so rather than leaving the caller to guess.
    expect(res.body.remaining).toBe(0)

    const open = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    expect(open.body.meta.total).toBe(0)
  })

  it('confines all to one flag type when given one', async () => {
    await seedFlags()
    const res = await bulk(hrToken, { all: true, type: 'LATE_CHECK_IN' })
    expect(res.body.resolved).toBeGreaterThan(0)

    const left = await request(app).get(`${api}/attendance/flags`).set(auth(hrToken))
    expect(left.body.data.every((f: { type: string }) => f.type !== 'LATE_CHECK_IN')).toBe(true)
    expect(left.body.meta.total).toBeGreaterThan(0)
  })

  it('refuses both flagIds and all together', async () => {
    const flags = await seedFlags()
    // "These two, and also everything" has no sensible reading, and guessing
    // wrong resolves rows nobody ticked — which cannot be undone.
    const res = await bulk(hrToken, { flagIds: [flags[0]!.id], all: true })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('VALIDATION_FAILED')
  })

  it('refuses neither', async () => {
    const res = await bulk(hrToken, {})
    expect(res.status).toBe(422)
  })

  it('skips ids already resolved instead of failing the whole batch', async () => {
    const flags = await seedFlags()
    await bulk(hrToken, { flagIds: [flags[0]!.id] })

    // An admin acting on a list loaded a minute ago must not lose the other
    // rows because one of them was cleared in the meantime.
    const res = await bulk(hrToken, { flagIds: flags.map((f) => f.id) })
    expect(res.status).toBe(200)
    expect(res.body.resolved).toBe(flags.length - 1)
  })

  it('writes one audit entry per flag, not one per batch', async () => {
    const flags = await seedFlags()
    await bulk(hrToken, { all: true, note: 'Power cut, whole shift affected.' })

    const entries = await prisma.auditLog.findMany({
      where: { action: 'attendance_flag.resolve', entityId: { in: flags.map((f) => f.id) } },
    })
    // "Who cleared this flag" must be answerable per flag, not only by knowing
    // a batch happened to include it.
    expect(entries).toHaveLength(flags.length)
  })

  it('appends the note to every flag it cleared', async () => {
    const flags = await seedFlags()
    await bulk(hrToken, { all: true, note: 'Power cut, whole shift affected.' })
    const stored = await prisma.attendanceFlag.findMany({ where: { id: { in: flags.map((f) => f.id) } } })
    expect(stored.every((f) => f.detail?.includes('Resolved: Power cut'))).toBe(true)
  })

  it('stops a Department Admin clearing the queue (D30)', async () => {
    const flags = await seedFlags()
    const res = await bulk(deptToken, { flagIds: [flags[0]!.id] })
    expect(res.status).toBe(403)
  })
})

describe('Deciding correction requests in bulk (PRD §41, §42)', () => {
  afterEach(async () => {
    await prisma.attendanceRequest.deleteMany({})
    await clearAttendance()
  })

  /** Three pending requests on consecutive days — one shift's worth. */
  const seedRequests = async () => {
    const ids: string[] = []
    for (const day of ['2026-08-10', '2026-08-11', '2026-08-12']) {
      const created = await request(app).post(`${api}/attendance-requests`).set(auth(dayToken)).send({
        workDate: day, type: 'MANUAL_ATTENDANCE',
        requestedCheckInAt: ist(day, 9, 0).toISOString(),
        requestedCheckOutAt: ist(day, 18, 0).toISOString(),
        reason: 'Door reader was down',
      })
      ids.push(created.body.id)
    }
    return ids
  }

  const bulk = (token: string, body: Record<string, unknown>) =>
    request(app).post(`${api}/attendance-requests/decision`).set(auth(token)).send(body)

  it('approves only the rows that were ticked, writing each attendance record', async () => {
    const ids = await seedRequests()
    const res = await bulk(hrToken, { requestIds: ids.slice(0, 2), decision: 'APPROVE' })
    expect(res.status).toBe(200)
    expect(res.body.decided).toBe(2)

    // The point of approving is the attendance, not the status change.
    const written = await prisma.attendance.findMany({
      where: { employeeId: dayWorker, isManualEntry: true },
    })
    expect(written).toHaveLength(2)
    expect(res.body.remaining).toBe(1)
  })

  it('approves every pending request when asked for all', async () => {
    const ids = await seedRequests()
    const res = await bulk(hrToken, { all: true, decision: 'APPROVE' })
    expect(res.body.decided).toBe(ids.length)
    expect(res.body.remaining).toBe(0)

    const stillPending = await prisma.attendanceRequest.count({ where: { status: 'PENDING' } })
    expect(stillPending).toBe(0)
  })

  it('rejects in bulk with one shared reason', async () => {
    const ids = await seedRequests()
    await bulk(hrToken, { all: true, decision: 'REJECT', rejectionReason: 'Raised after the cut-off.' })

    const rows = await prisma.attendanceRequest.findMany({ where: { id: { in: ids } } })
    expect(rows.every((r) => r.status === 'REJECTED')).toBe(true)
    expect(rows.every((r) => r.rejectionReason === 'Raised after the cut-off.')).toBe(true)
    // Rejecting must not write attendance.
    expect(await prisma.attendance.count({ where: { isManualEntry: true } })).toBe(0)
  })

  it('skips a request someone else already decided', async () => {
    const ids = await seedRequests()
    await request(app).post(`${api}/attendance-requests/${ids[0]}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' })

    // An admin acting on a list loaded a minute ago must not lose the rest
    // because one row moved under them.
    const res = await bulk(hrToken, { requestIds: ids, decision: 'APPROVE' })
    expect(res.status).toBe(200)
    expect(res.body.decided).toBe(ids.length - 1)
  })

  it('keeps the decisions it already made when a later one is skipped', async () => {
    const ids = await seedRequests()
    await request(app).post(`${api}/attendance-requests/${ids[2]}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' })

    await bulk(hrToken, { requestIds: ids, decision: 'APPROVE' })
    // Each request is its own transaction: an approval already made is a fact,
    // not something to roll back because a later row clashed.
    expect(await prisma.attendanceRequest.count({ where: { status: 'APPROVED' } })).toBe(3)
  })

  it('records one audit entry per request, not one per batch', async () => {
    const ids = await seedRequests()
    await bulk(hrToken, { all: true, decision: 'APPROVE' })
    const entries = await prisma.auditLog.findMany({
      where: { action: 'attendance_request.approve', entityId: { in: ids } },
    })
    expect(entries).toHaveLength(ids.length)
  })

  it('notifies every employee whose request was decided', async () => {
    const ids = await seedRequests()
    await bulk(hrToken, { all: true, decision: 'APPROVE' })
    const notes = await prisma.notification.findMany({
      where: { type: 'ATTENDANCE_REQUEST_DECISION', employeeId: dayWorker },
    })
    expect(notes.length).toBeGreaterThanOrEqual(ids.length)
  })

  it('filters the list by status', async () => {
    const ids = await seedRequests()
    await request(app).post(`${api}/attendance-requests/${ids[0]}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' })

    // The route validated with the bare pagination schema, and `validate`
    // replaces the query with the parsed value — so status was stripped before
    // the service saw it, and its filter had never once run.
    const open = await request(app)
      .get(`${api}/attendance-requests?status=PENDING`).set(auth(hrToken))
    expect(open.body.meta.total).toBe(ids.length - 1)

    const done = await request(app)
      .get(`${api}/attendance-requests?status=APPROVED`).set(auth(hrToken))
    expect(done.body.meta.total).toBe(1)
  })

  it('refuses both requestIds and all together', async () => {
    const ids = await seedRequests()
    const res = await bulk(hrToken, { requestIds: ids, all: true, decision: 'APPROVE' })
    expect(res.status).toBe(422)
  })

  it('stops a Department Admin deciding in bulk (D30)', async () => {
    const ids = await seedRequests()
    const res = await bulk(deptToken, { requestIds: ids, decision: 'APPROVE' })
    expect(res.status).toBe(403)
  })
})
