/**
 * Shifts & Office Location (PRD §29–§34, §47–§51).
 *
 * The assertions that matter here are the ones Attendance will depend on:
 * overnight derivation, non-overlapping assignments, and exactly one active
 * office location.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { resolveShiftForDate } from '../src/shifts/shift.service.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let superToken = ''
let hrToken = ''
let deptToken = ''
let employeeToken = ''
let employeeA = ''
let employeeB = ''
let terminatedId = ''
/** Used only by the deactivation-guard tests, so their assignments do not
 *  appear in another test's history. */
let guardEmployee = ''
/** Likewise for the supersede tests: replacing an assignment rewrites the
 *  employee's history, which would move the ground under any test that reads
 *  it afterwards. */
let rotationEmployee = ''

const login = async (path: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${path}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Tech' } })

  await prisma.admin.createMany({
    data: [
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'DA', email: 'da@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: dept.id },
    ],
  })

  const mk = async (email: string, status: 'ACTIVE' | 'TERMINATED' = 'ACTIVE') =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: email[0]!.toUpperCase(), email, passwordHash, status,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  employeeA = await mk('a@test.local')
  employeeB = await mk('b@test.local')
  guardEmployee = await mk('guard@test.local')
  rotationEmployee = await mk('rotation@test.local')
  terminatedId = await mk('gone@test.local', 'TERMINATED')

  superToken = await login('admin', 'super@test.local')
  hrToken = await login('admin', 'hr@test.local')
  deptToken = await login('admin', 'da@test.local')
  employeeToken = await login('employee', 'a@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

const morning = { name: 'Morning', startMinute: 540, endMinute: 1080, breakType: 'LUNCH', breakDurationMinutes: 60 }
const night = { name: 'Night', startMinute: 1320, endMinute: 360, breakType: 'DINNER', breakDurationMinutes: 60 }

const createShift = (token: string, body: Record<string, unknown>) =>
  request(app).post(`${api}/shifts`).set(auth(token)).send(body)

describe('Shift configuration (PRD §47)', () => {
  it('derives isOvernight server-side rather than trusting the client', async () => {
    const day = await createShift(hrToken, morning)
    expect(day.status).toBe(201)
    expect(day.body.isOvernight).toBe(false)

    // 22:00 → 06:00 crosses midnight.
    const overnight = await createShift(hrToken, night)
    expect(overnight.body.isOvernight).toBe(true)

    // A client claiming otherwise is ignored — attendance uses this flag to
    // decide which business date a punch belongs to (D4).
    const lying = await createShift(hrToken, { ...night, name: 'Liar', isOvernight: false })
    expect(lying.body.isOvernight).toBe(true)
  })

  it('defaults the grace period to 10 minutes but keeps it configurable (PRD §34)', async () => {
    const res = await createShift(hrToken, { ...morning, name: 'Default Grace' })
    expect(res.body.graceMinutes).toBe(10)
    const custom = await createShift(hrToken, { ...morning, name: 'Custom Grace', graceMinutes: 25 })
    expect(custom.body.graceMinutes).toBe(25)
  })

  it('rejects out-of-range minutes and duplicate names', async () => {
    expect((await createShift(hrToken, { ...morning, name: 'Bad', startMinute: 1500 })).status).toBe(422)
    expect((await createShift(hrToken, { ...morning, name: 'Morning' })).status).toBe(409)
  })

  it('REFUSES deactivation while active employees are still rostered (OQ-14)', async () => {
    const shift = await createShift(hrToken, { ...morning, name: 'Still Used' })
    await request(app).post(`${api}/shift-assignments`).set(auth(hrToken))
      .send({ employeeIds: [guardEmployee], shiftId: shift.body.id, effectiveFrom: '2030-01-01' })
      .expect(201)

    const res = await request(app).patch(`${api}/shifts/${shift.body.id}`)
      .set(auth(hrToken)).send({ isActive: false })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('SHIFT_HAS_ACTIVE_ASSIGNMENTS')
  })

  it('allows deactivation once only past assignments remain (OQ-14)', async () => {
    const shift = await createShift(hrToken, { ...morning, name: 'Retired Shift' })
    await request(app).post(`${api}/shift-assignments`).set(auth(hrToken))
      .send({
        employeeIds: [guardEmployee], shiftId: shift.body.id,
        effectiveFrom: '2026-01-01', effectiveTo: '2026-01-31',
      })
      .expect(201)

    // A finished assignment is history and must not block retirement.
    const res = await request(app).patch(`${api}/shifts/${shift.body.id}`)
      .set(auth(hrToken)).send({ isActive: false })
    expect(res.status).toBe(200)
    expect(res.body.isActive).toBe(false)
  })

  it('recomputes isOvernight when times are edited', async () => {
    const created = await createShift(hrToken, { ...morning, name: 'Mutable' })
    expect(created.body.isOvernight).toBe(false)
    const res = await request(app).patch(`${api}/shifts/${created.body.id}`)
      .set(auth(hrToken)).send({ startMinute: 1320, endMinute: 360 })
    expect(res.body.isOvernight).toBe(true)
  })
})

describe('Shift authorization', () => {
  it('lets any authenticated subject read shifts, including employees', async () => {
    expect((await request(app).get(`${api}/shifts`).set(auth(employeeToken))).status).toBe(200)
    expect((await request(app).get(`${api}/shifts`).set(auth(deptToken))).status).toBe(200)
  })

  it('stops a Department Admin configuring or assigning shifts (D30)', async () => {
    expect((await createShift(deptToken, { ...morning, name: 'Nope' })).status).toBe(403)
    const assign = await request(app).post(`${api}/shift-assignments`).set(auth(deptToken))
      .send({ employeeIds: [employeeA], shiftId: 'x', effectiveFrom: '2026-09-01' })
    expect(assign.status).toBe(403)
  })

  it('stops an employee configuring shifts', async () => {
    expect((await createShift(employeeToken, { ...morning, name: 'Nope2' })).status).toBe(403)
  })
})

describe('Shift assignment (PRD §48–§50)', () => {
  let morningId = ''
  let nightId = ''

  beforeAll(async () => {
    morningId = (await prisma.shift.findFirstOrThrow({ where: { name: 'Morning' } })).id
    nightId = (await prisma.shift.findFirstOrThrow({ where: { name: 'Night' } })).id
  })

  const assign = (body: Record<string, unknown>) =>
    request(app).post(`${api}/shift-assignments`).set(auth(hrToken)).send(body)

  it('assigns one shift to several employees at once (PRD §48)', async () => {
    const res = await assign({
      employeeIds: [employeeA, employeeB], shiftId: morningId,
      effectiveFrom: '2026-09-01', effectiveTo: '2026-09-07',
    })
    expect(res.status).toBe(201)
    expect(res.body).toHaveLength(2)
  })

  it('supports rotation as successive assignments (PRD §50)', async () => {
    // Week 2: A moves to nights, B stays on mornings — no rotation engine
    // required, just consecutive date ranges.
    const rotate = await assign({
      employeeIds: [employeeA], shiftId: nightId,
      effectiveFrom: '2026-09-08', effectiveTo: '2026-09-14',
    })
    expect(rotate.status).toBe(201)

    const history = await request(app)
      .get(`${api}/shift-assignments?employeeId=${employeeA}`).set(auth(hrToken))
    expect(history.body).toHaveLength(2)
    expect(history.body[0].shiftName).toBe('Morning')
    expect(history.body[1].shiftName).toBe('Night')
  })

  it('REFUSES an overlapping assignment, keeping shift resolution unambiguous', async () => {
    const res = await assign({
      employeeIds: [employeeA], shiftId: nightId,
      effectiveFrom: '2026-09-05', effectiveTo: '2026-09-10',
    })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('SHIFT_ASSIGNMENT_OVERLAP')
    expect(res.body.message).toContain('DEN-')
  })

  it('replaces the current shift when asked to, closing it the day before', async () => {
    // The rotation an admin actually performs: "put them on nights from the
    // 10th", without first working out that the morning assignment has to be
    // ended on the 9th. Both ends of a range are inclusive, so ending it on
    // the 10th would still overlap — that arithmetic is what made same-day
    // changes impossible to get right by hand.
    await assign({
      employeeIds: [rotationEmployee], shiftId: morningId, effectiveFrom: '2027-03-01',
    })
    const res = await assign({
      employeeIds: [rotationEmployee], shiftId: nightId,
      effectiveFrom: '2027-03-10', supersede: true,
    })
    expect(res.status).toBe(201)

    const history = await request(app)
      .get(`${api}/shift-assignments?employeeId=${rotationEmployee}`).set(auth(hrToken))
    expect(history.body).toHaveLength(2)
    expect(history.body[0]).toMatchObject({ shiftName: 'Morning', effectiveTo: '2027-03-09' })
    expect(history.body[1]).toMatchObject({ shiftName: 'Night', effectiveTo: null })
  })

  it('hands over with no date covered twice and none left uncovered', async () => {
    // What the register actually asks. Two candidates on a date would make
    // late/early evaluation non-deterministic; none would refuse the check-in.
    const before = await resolveShiftForDate(rotationEmployee, new Date('2027-03-09T00:00:00Z'))
    const after = await resolveShiftForDate(rotationEmployee, new Date('2027-03-10T00:00:00Z'))
    expect(before?.name).toBe('Morning')
    expect(after?.name).toBe('Night')
  })

  it('drops an assignment the replacement starts on top of', async () => {
    // Superseding from the day the old one began leaves it covering nothing.
    // An empty range is noise in the history, not a record of work.
    await assign({
      employeeIds: [guardEmployee], shiftId: morningId, effectiveFrom: '2027-06-01',
    })
    const res = await assign({
      employeeIds: [guardEmployee], shiftId: nightId,
      effectiveFrom: '2027-06-01', supersede: true,
    })
    expect(res.status).toBe(201)

    const rows = await prisma.shiftAssignment.findMany({
      where: { employeeId: guardEmployee, effectiveFrom: new Date('2027-06-01T00:00:00Z') },
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.shiftId).toBe(nightId)
  })

  it('groups the roster by employee, chronological within each', async () => {
    // Ordering by date alone scattered one person's rotation across the whole
    // table, so checking that their assignments hand over to each other meant
    // hunting for rows.
    const all = await request(app).get(`${api}/shift-assignments`).set(auth(hrToken))
    expect(all.status).toBe(200)

    const rows = all.body as { employeeCode: string; effectiveFrom: string }[]
    // More than one employee, and someone with more than one assignment —
    // otherwise both assertions below pass without meaning anything.
    expect(new Set(rows.map((r) => r.employeeCode)).size).toBeGreaterThan(1)

    const runs: { code: string; dates: string[] }[] = []
    for (const row of rows) {
      const last = runs.at(-1)
      if (last?.code === row.employeeCode) last.dates.push(row.effectiveFrom)
      else runs.push({ code: row.employeeCode, dates: [row.effectiveFrom] })
    }

    // One run per employee: coming back to a code already left behind is
    // exactly the scattering this ordering exists to prevent.
    expect(runs.map((r) => r.code)).toHaveLength(new Set(runs.map((r) => r.code)).size)
    expect(runs.some((r) => r.dates.length > 1)).toBe(true)
    for (const run of runs) expect([...run.dates].sort()).toEqual(run.dates)
  })

  it('still refuses an overlap when replacement was not asked for', async () => {
    // Superseding is opt-in. An admin who meant to add an assignment and
    // clashed by accident must not silently lose the existing one.
    const res = await assign({
      employeeIds: [rotationEmployee], shiftId: morningId, effectiveFrom: '2027-04-01',
    })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('SHIFT_ASSIGNMENT_OVERLAP')
  })

  it('treats an open-ended assignment as overlapping everything after it', async () => {
    await assign({ employeeIds: [employeeB], shiftId: morningId, effectiveFrom: '2026-10-01' })
    const res = await assign({
      employeeIds: [employeeB], shiftId: nightId, effectiveFrom: '2027-01-01',
    })
    expect(res.status).toBe(409)
  })

  it('rejects the whole batch if any employee is terminated', async () => {
    const res = await assign({
      employeeIds: [employeeA, terminatedId], shiftId: morningId, effectiveFrom: '2028-01-01',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('EMPLOYEE_TERMINATED')
    // Nothing was written for the valid employee either — the batch is atomic.
    const count = await prisma.shiftAssignment.count({
      where: { employeeId: employeeA, effectiveFrom: new Date('2028-01-01T00:00:00Z') },
    })
    expect(count).toBe(0)
  })

  it('rejects an inactive shift', async () => {
    const dead = await createShift(hrToken, { ...morning, name: 'Retired', isActive: false })
    const res = await assign({
      employeeIds: [employeeA], shiftId: dead.body.id, effectiveFrom: '2029-01-01',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('SHIFT_INACTIVE')
  })

  it('resolves the shift applicable to a given work date', async () => {
    // The lookup attendance will use. Week 1 morning, week 2 night.
    const week1 = await resolveShiftForDate(employeeA, new Date('2026-09-03T00:00:00Z'))
    const week2 = await resolveShiftForDate(employeeA, new Date('2026-09-09T00:00:00Z'))
    const gap = await resolveShiftForDate(employeeA, new Date('2026-09-20T00:00:00Z'))
    expect(week1?.name).toBe('Morning')
    expect(week2?.name).toBe('Night')
    expect(gap).toBeNull()
  })

  it('records shift assignment in the audit trail (PRD §97)', async () => {
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'shift.assign' }, orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
    expect(audit?.actorNameSnapshot).toBe('HR')
  })
})

describe('Office location (PRD §29–§33)', () => {
  const office = { name: 'Head Office', latitude: 12.9158, longitude: 77.6165, radiusMeters: 200 }
  const create = (token: string, body: Record<string, unknown>) =>
    request(app).post(`${api}/office-locations`).set(auth(token)).send(body)

  /**
   * The FIRST location created is activated automatically — attendance cannot
   * function without an active one. Tests that need to activate something must
   * therefore ensure a location already exists, or the one they create is
   * already active and activating it returns 409.
   *
   * Calling this makes each test independent of which tests ran before it.
   */
  const ensureAnActiveLocationExists = async () => {
    const active = await prisma.officeLocation.count({ where: { isActive: true } })
    if (active === 0) {
      await prisma.officeLocation.create({
        data: { name: `Baseline ${Date.now()}`, ...office, isActive: true },
      })
    }
  }

  it('is Super Admin only (PRD §33)', async () => {
    expect((await create(hrToken, office)).status).toBe(403)
    expect((await create(deptToken, office)).status).toBe(403)
    const res = await create(superToken, office)
    expect(res.status).toBe(201)
    // The first location becomes active — attendance cannot work without one.
    expect(res.body.isActive).toBe(true)
  })

  it('creates later locations inactive and activates them explicitly', async () => {
    await ensureAnActiveLocationExists()
    const second = await create(superToken, { ...office, name: 'Annexe', radiusMeters: 150 })
    expect(second.body.isActive).toBe(false)

    const activated = await request(app)
      .post(`${api}/office-locations/${second.body.id}/activate`).set(auth(superToken))
    expect(activated.status).toBe(200)
    expect(activated.body.isActive).toBe(true)
  })

  it('keeps exactly one active location (PRD §31)', async () => {
    await ensureAnActiveLocationExists()
    // Activate a fresh one, then assert the previous became inactive — the
    // invariant, checked without relying on which tests ran before this.
    const first = await create(superToken, { ...office, name: 'Single A' })
    await request(app).post(`${api}/office-locations/${first.body.id}/activate`)
      .set(auth(superToken)).expect(200)
    const second = await create(superToken, { ...office, name: 'Single B' })
    await request(app).post(`${api}/office-locations/${second.body.id}/activate`)
      .set(auth(superToken)).expect(200)

    const active = await prisma.officeLocation.findMany({ where: { isActive: true } })
    expect(active).toHaveLength(1)
    expect(active[0]!.name).toBe('Single B')
  })

  it('refuses to re-activate the already-active location', async () => {
    await ensureAnActiveLocationExists()
    const created = await create(superToken, { ...office, name: 'Reactivate Me' })
    await request(app).post(`${api}/office-locations/${created.body.id}/activate`)
      .set(auth(superToken)).expect(200)

    const res = await request(app)
      .post(`${api}/office-locations/${created.body.id}/activate`).set(auth(superToken))
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ALREADY_ACTIVE')
  })

  it('validates coordinates and radius', async () => {
    expect((await create(superToken, { ...office, name: 'Bad', latitude: 91 })).status).toBe(422)
    expect((await create(superToken, { ...office, name: 'Bad2', radiusMeters: 9 })).status).toBe(422)
  })

  it('audits activation, so a geofence move is attributable (PRD §97)', async () => {
    // Self-contained: creates and activates its own location rather than
    // asserting on a row an earlier test happened to leave behind. An
    // order-dependent test passes in a full run and fails in isolation, which
    // is exactly when you most need it to be trustworthy.
    await ensureAnActiveLocationExists()
    const created = await create(superToken, { ...office, name: 'Audited Site' })
    await request(app)
      .post(`${api}/office-locations/${created.body.id}/activate`)
      .set(auth(superToken))
      .expect(200)

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'office_location.activate', entityId: created.body.id },
    })
    expect(audit?.actorNameSnapshot).toBe('Super')
  })
})

/**
 * Ending and deleting assignments (PRD §49, §50).
 *
 * Rotation is expressed as successive assignments and overlapping ranges are
 * refused — so without a way to close an open-ended assignment, every employee
 * on one would be permanently stuck on that shift. These cover that path and
 * the two guards on it: history must not be rewritten (§49), and an assignment
 * that attendance was judged against must not vanish.
 */
describe('Ending and deleting shift assignments (PRD §49–§50)', () => {
  let shiftId = ''
  let employeeId = ''

  const today = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

  const addDays = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00.000Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }

  beforeAll(async () => {
    shiftId = (await prisma.shift.findFirstOrThrow({ where: { name: 'Morning' } })).id
    const dept = await prisma.department.findFirstOrThrow()
    const employee = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Rota', lastName: 'Tester',
        email: `rota-${Date.now()}@test.local`,
        passwordHash: await bcrypt.hash(PASSWORD, 10),
        joiningDate: new Date('2026-01-01T00:00:00.000Z'),
        status: 'ACTIVE',
        departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })
    employeeId = employee.id
  })

  const openEnded = async () => {
    const created = await prisma.shiftAssignment.create({
      data: { employeeId, shiftId, effectiveFrom: new Date('2026-01-01T00:00:00.000Z') },
    })
    return created.id
  }

  const end = (id: string, effectiveTo: string) =>
    request(app).patch(`${api}/shift-assignments/${id}`).set(auth(hrToken)).send({ effectiveTo })

  const remove = (id: string) =>
    request(app).delete(`${api}/shift-assignments/${id}`).set(auth(hrToken))

  afterEach(async () => {
    await prisma.attendance.deleteMany({ where: { employeeId } })
    await prisma.shiftAssignment.deleteMany({ where: { employeeId } })
  })

  // The case that made rotation impossible: an open-ended assignment overlaps
  // every future date, so nothing could be assigned after it.
  it('lets an open-ended assignment be closed so another can follow it', async () => {
    const id = await openEnded()
    const stop = addDays(today(), 3)

    const ended = await end(id, stop)
    expect(ended.status).toBe(200)
    expect(ended.body.effectiveTo).toBe(stop)

    const next = await request(app)
      .post(`${api}/shift-assignments`).set(auth(hrToken))
      .send({ employeeIds: [employeeId], shiftId, effectiveFrom: addDays(stop, 1) })
    expect(next.status).toBe(201)
  })

  it('REFUSES an end date in the past, so history is not rewritten (PRD §49)', async () => {
    const id = await openEnded()
    const res = await end(id, addDays(today(), -1))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('END_DATE_IN_PAST')
  })

  it('accepts today itself as an end date', async () => {
    const id = await openEnded()
    expect((await end(id, today())).status).toBe(200)
  })

  it('REFUSES an end date before the assignment started', async () => {
    const start = addDays(today(), 10)
    const created = await prisma.shiftAssignment.create({
      data: { employeeId, shiftId, effectiveFrom: new Date(`${start}T00:00:00.000Z`) },
    })
    const res = await end(created.id, addDays(today(), 2))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('END_BEFORE_START')
  })

  it('deletes an assignment created in error', async () => {
    const id = await openEnded()
    expect((await remove(id)).status).toBe(200)
    expect(await prisma.shiftAssignment.count({ where: { id } })).toBe(0)
  })

  // Attendance stores its own shift snapshot, so deleting would not corrupt the
  // record — but it would erase why that shift applied.
  it('REFUSES deletion once attendance exists inside the range', async () => {
    const id = await openEnded()
    await prisma.attendance.create({
      data: {
        employeeId,
        workDate: new Date('2026-02-02T00:00:00.000Z'),
        status: 'PRESENT',
        shiftId,
        shiftNameSnapshot: 'Morning',
        shiftStartMinuteSnapshot: 540,
        shiftEndMinuteSnapshot: 1080,
        graceMinutesSnapshot: 10,
      },
    })
    const res = await remove(id)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('SHIFT_ASSIGNMENT_HAS_ATTENDANCE')
    expect(await prisma.shiftAssignment.count({ where: { id } })).toBe(1)
  })

  it('returns 404 for an assignment that does not exist', async () => {
    const res = await end('00000000-0000-4000-8000-000000000000', today())
    expect(res.status).toBe(404)
  })

  it('stops a Department Admin ending or deleting an assignment (D30)', async () => {
    const id = await openEnded()
    expect((await request(app)
      .patch(`${api}/shift-assignments/${id}`).set(auth(deptToken))
      .send({ effectiveTo: today() })).status).toBe(403)
    expect((await request(app)
      .delete(`${api}/shift-assignments/${id}`).set(auth(deptToken))).status).toBe(403)
  })

  it('records both operations in the audit trail (PRD §97)', async () => {
    const ended = await openEnded()
    await end(ended, today())
    const deleted = await openEnded()
    await remove(deleted)

    const actions = (await prisma.auditLog.findMany({
      where: { entityType: 'ShiftAssignment', entityId: { in: [ended, deleted] } },
      select: { action: true },
    })).map((a) => a.action)
    expect(actions).toContain('shift.assignment.end')
    expect(actions).toContain('shift.assignment.delete')
  })
})

describe('Deleting a deactivated shift (2026-10-10)', () => {
  const retired = async (name: string) => {
    const shift = await createShift(hrToken, { ...morning, name })
    await request(app).patch(`${api}/shifts/${shift.body.id}`)
      .set(auth(hrToken)).send({ isActive: false }).expect(200)
    return shift.body.id as string
  }
  const remove = (token: string, id: string) =>
    request(app).delete(`${api}/shifts/${id}`).set(auth(token))

  it('REFUSES to delete a shift that is still active', async () => {
    const shift = await createShift(hrToken, { ...morning, name: 'Delete While Active' })
    const res = await remove(hrToken, shift.body.id)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('SHIFT_STILL_ACTIVE')
  })

  it('removes a deactivated shift from every list', async () => {
    const id = await retired('Delete Me')
    expect((await remove(hrToken, id)).status).toBe(200)

    const all = await request(app).get(`${api}/shifts`).set(auth(hrToken))
    expect(all.body.map((s: { id: string }) => s.id)).not.toContain(id)
    const inactive = await request(app).get(`${api}/shifts?isActive=false`).set(auth(hrToken))
    expect(inactive.body.map((s: { id: string }) => s.id)).not.toContain(id)
  })

  // PRD §49: historical assignments must not be overwritten. The row is hidden,
  // not removed, so the roster still says which shift applied.
  it('keeps the roster history that points at the deleted shift (PRD §49)', async () => {
    const shift = await createShift(hrToken, { ...morning, name: 'Deleted With History' })
    await request(app).post(`${api}/shift-assignments`).set(auth(hrToken))
      .send({
        employeeIds: [guardEmployee], shiftId: shift.body.id,
        effectiveFrom: '2025-03-01', effectiveTo: '2025-03-31',
      })
      .expect(201)
    await request(app).patch(`${api}/shifts/${shift.body.id}`)
      .set(auth(hrToken)).send({ isActive: false }).expect(200)
    await remove(hrToken, shift.body.id).expect(200)

    const roster = await request(app)
      .get(`${api}/shift-assignments?employeeId=${guardEmployee}`).set(auth(hrToken))
    const row = roster.body.find((a: { shiftId: string }) => a.shiftId === shift.body.id)
    expect(row).toBeDefined()
    expect(row.shiftName).toBe('Deleted With History')
    expect(await prisma.shiftAssignment.count({ where: { shiftId: shift.body.id } })).toBe(1)
  })

  it('frees the name for a new shift', async () => {
    const id = await retired('Reusable Name')
    await remove(hrToken, id).expect(200)
    const again = await createShift(hrToken, { ...morning, name: 'Reusable Name' })
    expect(again.status).toBe(201)
    expect(again.body.id).not.toBe(id)
  })

  it('treats a deleted shift as gone: no edit, no second delete, no new assignment', async () => {
    const id = await retired('Gone For Good')
    await remove(hrToken, id).expect(200)

    expect((await remove(hrToken, id)).status).toBe(404)
    const edit = await request(app).patch(`${api}/shifts/${id}`)
      .set(auth(hrToken)).send({ isActive: true })
    expect(edit.status).toBe(404)
    const assign = await request(app).post(`${api}/shift-assignments`).set(auth(hrToken))
      .send({ employeeIds: [employeeA], shiftId: id, effectiveFrom: '2031-01-01' })
    expect(assign.status).toBe(422)
    expect(assign.body.code).toBe('SHIFT_NOT_FOUND')
  })

  it('is HR and Super Admin only, like the rest of shift configuration (D30)', async () => {
    const id = await retired('Role Check')
    expect((await remove(deptToken, id)).status).toBe(403)
    expect((await remove(employeeToken, id)).status).toBe(403)
    expect((await remove(superToken, id)).status).toBe(200)
  })

  it('records the deletion in the audit trail (PRD §97)', async () => {
    const id = await retired('Audited Delete')
    await remove(hrToken, id).expect(200)
    const entry = await prisma.auditLog.findFirst({
      where: { entityType: 'Shift', entityId: id, action: 'shift.delete' },
    })
    expect(entry).not.toBeNull()
  })
})
