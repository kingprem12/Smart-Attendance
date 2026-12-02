/**
 * Employees + Departments module.
 *
 * These assertions are the reviewable form of the PRD rules this module
 * implements — history preservation, the employee/admin field split,
 * termination, and the department-scope rows of the authorization matrix.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { runCasualLeaveAccrual } from '../src/scheduler/jobs.js'

const app = createApp()
const PASSWORD = 'TestPass@123'
const suffix = `emp-${Date.now()}`

const api = '/api/v1'
let deptTech = ''
let deptMarketing = ''
let superToken = ''
let hrToken = ''
let deptAdminToken = ''
let employeeToken = ''
let seededEmployeeId = ''

const login = async (path: string, email: string) => {
  const res = await request(app).post(`${api}/auth/${path}`).send({ email, password: PASSWORD })
  return res.body.accessToken as string
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

const emails = {
  super: `super.${suffix}@test.local`,
  hr: `hr.${suffix}@test.local`,
  deptAdmin: `da.${suffix}@test.local`,
  employee: `emp.${suffix}@test.local`,
}
const createdEmployeeEmails: string[] = [emails.employee]

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  deptTech = (await prisma.department.create({ data: { name: `Tech ${suffix}` } })).id
  deptMarketing = (await prisma.department.create({ data: { name: `Marketing ${suffix}` } })).id

  await prisma.admin.createMany({
    data: [
      { name: 'Super', email: emails.super, passwordHash, role: 'SUPER_ADMIN' },
      { name: 'HR', email: emails.hr, passwordHash, role: 'HR_ADMIN' },
      { name: 'DA', email: emails.deptAdmin, passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: deptTech },
    ],
  })

  const employee = await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: 'Seed', lastName: 'Employee', email: emails.employee,
      passwordHash, joiningDate: new Date('2026-01-01'),
      departmentHistory: { create: { departmentId: deptTech, effectiveFrom: new Date('2026-01-01') } },
    },
  })
  seededEmployeeId = employee.id

  superToken = await login('admin/login', emails.super)
  hrToken = await login('admin/login', emails.hr)
  deptAdminToken = await login('admin/login', emails.deptAdmin)
  employeeToken = await login('employee/login', emails.employee)
})

afterAll(async () => {
  await prisma.$disconnect()
})

const createEmployee = async (token: string, overrides: Record<string, unknown> = {}) => {
  const email = `new.${Math.random().toString(36).slice(2, 8)}.${suffix}@test.local`
  createdEmployeeEmails.push(email)
  return request(app).post(`${api}/employees`).set(auth(token)).send({
    firstName: 'New', lastName: 'Hire', email, password: PASSWORD,
    joiningDate: '2026-05-10', departmentId: deptTech, ...overrides,
  })
}

/**
 * The months an employee joining on `joiningDate` should have accrued by now,
 * as `YYYY-MM-01` strings.
 *
 * Casual Leave accrues one row per month from the joining month through the
 * current one (D3), so the expected set grows as real time passes. These tests
 * previously asserted a fixed count, which was correct when written and became
 * wrong the moment the month rolled over.
 */
const accrualMonthsSince = (joiningDate: string) => {
  const join = new Date(`${joiningDate}T00:00:00.000Z`)
  const now = new Date()
  const months: string[] = []
  const cursor = new Date(Date.UTC(join.getUTCFullYear(), join.getUTCMonth(), 1))
  const currentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  while (cursor <= currentMonth) {
    months.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return months
}

/** The accrual months actually recorded for an employee, oldest first. */
const recordedAccrualMonths = async (employeeId: string) =>
  (await prisma.leaveLedgerEntry.findMany({
    where: { employeeId, entryType: 'ACCRUAL' },
    orderBy: { periodMonth: 'asc' },
  })).map((e) => e.periodMonth!.toISOString().slice(0, 10))

// ---------------------------------------------------------------- matrix ---
describe('Authorization matrix — employee records (§6)', () => {
  it('HR Admin can create an employee', async () => {
    expect((await createEmployee(hrToken)).status).toBe(201)
  })

  it('Department Admin CANNOT create an employee (PRD §24)', async () => {
    const res = await createEmployee(deptAdminToken)
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('INSUFFICIENT_ROLE')
  })

  it('Department Admin CANNOT terminate an employee', async () => {
    const res = await request(app)
      .post(`${api}/employees/${seededEmployeeId}/terminate`).set(auth(deptAdminToken)).send({})
    expect(res.status).toBe(403)
  })

  it('an employee token cannot reach admin employee routes', async () => {
    const res = await request(app).get(`${api}/employees`).set(auth(employeeToken))
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('ADMIN_ONLY')
  })

  it('only Super Admin may permanently delete (PRD §11)', async () => {
    const res = await request(app)
      .delete(`${api}/employees/${seededEmployeeId}`).set(auth(hrToken))
      .send({ confirmEmployeeCode: 'DEN-0001' })
    expect(res.status).toBe(403)
  })
})

describe('Department scoping', () => {
  it('a Department Admin sees only their own department', async () => {
    await createEmployee(hrToken, { departmentId: deptMarketing })
    const res = await request(app).get(`${api}/employees`).set(auth(deptAdminToken))
    expect(res.status).toBe(200)
    const names: string[] = res.body.data.map((e: { currentDepartment: { id: string } }) => e.currentDepartment.id)
    expect(names.every((id) => id === deptTech)).toBe(true)
  })

  it('ignores a departmentId filter pointing outside their scope', async () => {
    const res = await request(app)
      .get(`${api}/employees?departmentId=${deptMarketing}`).set(auth(deptAdminToken))
    expect(res.status).toBe(200)
    for (const e of res.body.data) expect(e.currentDepartment.id).toBe(deptTech)
  })

  it('returns 404 rather than 403 for an out-of-scope employee, leaking nothing', async () => {
    const outsider = await createEmployee(hrToken, { departmentId: deptMarketing })
    const res = await request(app)
      .get(`${api}/employees/${outsider.body.id}`).set(auth(deptAdminToken))
    expect(res.status).toBe(404)
  })
})

// ------------------------------------------------------------ behaviour ---
describe('Employee creation', () => {
  it('assigns a sequential DEN-#### code and never returns the password hash', async () => {
    const res = await createEmployee(hrToken)
    expect(res.body.employeeCode).toMatch(/^DEN-\d{4}$/)
    expect(JSON.stringify(res.body)).not.toContain('passwordHash')
  })

  it('accrues Casual Leave from the joining month, unprorated (D3)', async () => {
    const joiningDate = '2026-06-15'
    const res = await createEmployee(hrToken, { joiningDate })

    // Asserting the months themselves rather than how many: this proves the
    // series starts at the joining month and has no gaps or duplicates, which
    // is what D3 actually requires. A count proved none of that, and broke
    // every time the month changed.
    expect(await recordedAccrualMonths(res.body.id)).toEqual(accrualMonthsSince(joiningDate))

    // Joining mid-month still accrues the full 1.00 — never prorated.
    const entries = await prisma.leaveLedgerEntry.findMany({ where: { employeeId: res.body.id } })
    expect(entries.every((e) => Number(e.amount) === 1)).toBe(true)
  })

  it('accrues for interns identically (D31)', async () => {
    const joiningDate = '2026-07-01'
    const intern = await createEmployee(hrToken, { type: 'INTERN', joiningDate })
    const employee = await createEmployee(hrToken, { joiningDate })

    // "Identically" is the rule, so it is asserted against a non-intern on the
    // same joining date rather than against a number that happens to match.
    const internMonths = await recordedAccrualMonths(intern.body.id)
    expect(internMonths).toEqual(await recordedAccrualMonths(employee.body.id))
    expect(internMonths).toEqual(accrualMonthsSince(joiningDate))
  })

  it('refuses an inactive department', async () => {
    const dept = await prisma.department.create({ data: { name: `Dead ${suffix}`, status: 'INACTIVE' } })
    const res = await createEmployee(hrToken, { departmentId: dept.id })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('DEPARTMENT_INACTIVE')
    await prisma.department.delete({ where: { id: dept.id } })
  })

  it('refuses a duplicate email among active employees', async () => {
    const res = await createEmployee(hrToken, { email: emails.employee })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('EMAIL_TAKEN')
  })
})

describe('Employee-controlled vs admin-controlled fields (PRD §13, §14)', () => {
  it('lets an employee update their own permitted fields', async () => {
    const res = await request(app).patch(`${api}/me/profile`).set(auth(employeeToken))
      .send({ mobileNumber: '9876543210', emergencyName: 'Kin', emergencyRelation: 'Sibling' })
    expect(res.status).toBe(200)
    expect(res.body.mobileNumber).toBe('9876543210')
  })

  it('REFUSES an admin-controlled field outright rather than ignoring it', async () => {
    const res = await request(app).patch(`${api}/me/profile`).set(auth(employeeToken))
      .send({ mobileNumber: '9999999999', departmentId: deptMarketing })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('VALIDATION_FAILED')
  })

  it('refuses an attempt to change own email or password', async () => {
    const email = await request(app).patch(`${api}/me/profile`).set(auth(employeeToken))
      .send({ email: 'new@test.local' })
    const password = await request(app).patch(`${api}/me/profile`).set(auth(employeeToken))
      .send({ password: 'NewPass@123' })
    expect(email.status).toBe(422)
    expect(password.status).toBe(422)
  })
})

describe('Department transfer preserves history (PRD §21, §98)', () => {
  it('closes the old assignment and opens a new one without rewriting the past', async () => {
    const created = await createEmployee(hrToken, { joiningDate: '2026-02-01' })
    const id = created.body.id

    const transfer = await request(app).post(`${api}/employees/${id}/department`)
      .set(auth(hrToken)).send({ departmentId: deptMarketing, effectiveFrom: '2026-06-01' })
    expect(transfer.status).toBe(200)

    const history = await request(app).get(`${api}/employees/${id}/department-history`).set(auth(hrToken))
    expect(history.body).toHaveLength(2)
    // The original row still exists, still points at Tech, and now ends the
    // day before the new one begins.
    expect(history.body[0].departmentId).toBe(deptTech)
    expect(history.body[0].effectiveTo).toBe('2026-05-31')
    expect(history.body[1].departmentId).toBe(deptMarketing)
    expect(history.body[1].effectiveTo).toBeNull()
  })

  it('refuses a transfer into the department the employee is already in', async () => {
    const created = await createEmployee(hrToken)
    const res = await request(app).post(`${api}/employees/${created.body.id}/department`)
      .set(auth(hrToken)).send({ departmentId: deptTech, effectiveFrom: '2026-07-01' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ALREADY_IN_DEPARTMENT')
  })

  // Added 2026-10-15: a move is usually a role change too, and requiring a
  // second edit afterwards is how a stale title survives a promotion.
  it('can change the designation in the same action', async () => {
    const created = await createEmployee(hrToken, { designation: 'Junior Engineer' })
    const id = created.body.id

    const res = await request(app).post(`${api}/employees/${id}/department`)
      .set(auth(hrToken))
      .send({ departmentId: deptMarketing, effectiveFrom: '2026-06-01', designation: 'Marketing Lead' })
    expect(res.status).toBe(200)
    expect(res.body.designation).toBe('Marketing Lead')

    const after = await request(app).get(`${api}/employees/${id}`).set(auth(hrToken))
    expect(after.body.designation).toBe('Marketing Lead')
    expect(after.body.currentDepartment.id).toBe(deptMarketing)
  })

  it('leaves the designation alone when none is given', async () => {
    const created = await createEmployee(hrToken, { designation: 'Engineer' })
    const id = created.body.id

    await request(app).post(`${api}/employees/${id}/department`)
      .set(auth(hrToken)).send({ departmentId: deptMarketing, effectiveFrom: '2026-06-01' })
      .expect(200)

    const after = await request(app).get(`${api}/employees/${id}`).set(auth(hrToken))
    expect(after.body.designation).toBe('Engineer')
  })

  it('can clear the designation with null, for a role with no title yet', async () => {
    const created = await createEmployee(hrToken, { designation: 'Engineer' })
    const id = created.body.id

    await request(app).post(`${api}/employees/${id}/department`)
      .set(auth(hrToken))
      .send({ departmentId: deptMarketing, effectiveFrom: '2026-06-01', designation: null })
      .expect(200)

    const after = await request(app).get(`${api}/employees/${id}`).set(auth(hrToken))
    expect(after.body.designation).toBeNull()
  })

  // The department rows carry the dates; the title is a plain column, so the
  // audit entry is the only place the previous title survives.
  it('records the old and new title in the audit trail', async () => {
    const created = await createEmployee(hrToken, { designation: 'Junior Engineer' })
    const id = created.body.id

    await request(app).post(`${api}/employees/${id}/department`)
      .set(auth(hrToken))
      .send({ departmentId: deptMarketing, effectiveFrom: '2026-06-01', designation: 'Marketing Lead' })
      .expect(200)

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: 'employee.transfer_department' },
      orderBy: { createdAt: 'desc' },
    })
    expect(entry.beforeData).toMatchObject({ designation: 'Junior Engineer' })
    expect(entry.afterData).toMatchObject({ designation: 'Marketing Lead' })
  })

  it('does not mention the designation when it was not changed', async () => {
    const created = await createEmployee(hrToken, { designation: 'Engineer' })
    const id = created.body.id

    await request(app).post(`${api}/employees/${id}/department`)
      .set(auth(hrToken))
      .send({ departmentId: deptMarketing, effectiveFrom: '2026-06-01', designation: 'Engineer' })
      .expect(200)

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: 'employee.transfer_department' },
      orderBy: { createdAt: 'desc' },
    })
    // Sending the same title is not a change, so it stays out of the trail.
    expect(entry.afterData).not.toHaveProperty('designation')
  })
})

describe('Termination (PRD §10, D38, D39)', () => {
  it('disables login immediately and cancels pending requests', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id
    const token = await login('employee/login', created.body.email)

    await prisma.leaveRequest.create({
      data: {
        employeeId: id, type: 'CASUAL', fromDate: new Date('2026-09-01'),
        toDate: new Date('2026-09-02'), days: 2, calendarDays: 2, reason: 'trip',
      },
    })

    const res = await request(app).post(`${api}/employees/${id}/terminate`)
      .set(auth(hrToken)).send({ reason: 'Resigned' })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('TERMINATED')

    // The live access token dies at once (PRD §6.5).
    const me = await request(app).get(`${api}/auth/me`).set(auth(token))
    expect(me.status).toBe(401)

    // Pending requests are cleared so nothing stale sits in HR's queue (D39).
    const leave = await prisma.leaveRequest.findFirst({ where: { employeeId: id } })
    expect(leave?.status).toBe('CANCELLED')

    // History survives — the assignment is ended, not deleted (PRD §98).
    const history = await prisma.employeeDepartmentAssignment.findMany({ where: { employeeId: id } })
    expect(history).toHaveLength(1)
    expect(history[0]!.effectiveTo).not.toBeNull()
  })

  it('is not repeatable', async () => {
    const created = await createEmployee(hrToken)
    await request(app).post(`${api}/employees/${created.body.id}/terminate`).set(auth(hrToken)).send({})
    const again = await request(app)
      .post(`${api}/employees/${created.body.id}/terminate`).set(auth(hrToken)).send({})
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ALREADY_TERMINATED')
  })

  it('frees the email so a rehire can reuse it on a new record (D38)', async () => {
    const created = await createEmployee(hrToken)
    const reusedEmail = created.body.email
    await request(app).post(`${api}/employees/${created.body.id}/terminate`).set(auth(hrToken)).send({})

    const rehire = await createEmployee(hrToken, { email: reusedEmail })
    expect(rehire.status).toBe(201)
    // A NEW record with a NEW code — service periods stay separate.
    expect(rehire.body.id).not.toBe(created.body.id)
    expect(rehire.body.employeeCode).not.toBe(created.body.employeeCode)
  })

  it('excludes terminated employees from the default list (PRD §9)', async () => {
    const res = await request(app).get(`${api}/employees?pageSize=100`).set(auth(hrToken))
    expect(res.body.data.every((e: { status: string }) => e.status === 'ACTIVE')).toBe(true)
  })
})

describe('Credentials (PRD §6.3, §6.4)', () => {
  it('lets an admin reset a password and kills existing sessions', async () => {
    const created = await createEmployee(hrToken)
    const token = await login('employee/login', created.body.email)
    expect((await request(app).get(`${api}/auth/me`).set(auth(token))).status).toBe(200)

    const res = await request(app).patch(`${api}/employees/${created.body.id}/credentials`)
      .set(auth(hrToken)).send({ password: 'Rotated@123' })
    expect(res.status).toBe(204)

    const refreshTokens = await prisma.refreshToken.findMany({
      where: { employeeId: created.body.id, revokedAt: null },
    })
    expect(refreshTokens).toHaveLength(0)
  })

  it('never writes the password into the audit trail', async () => {
    const created = await createEmployee(hrToken)
    await request(app).patch(`${api}/employees/${created.body.id}/credentials`)
      .set(auth(hrToken)).send({ password: 'Secret@12345' })
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'employee.credentials_update', entityId: created.body.id },
    })
    expect(JSON.stringify(audit)).not.toContain('Secret@12345')
    expect(audit?.afterData).toMatchObject({ passwordChanged: true })
  })
})

describe('Permanent deletion (PRD §11)', () => {
  it('requires a matching employee code and leaves the audit trail behind', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id

    const wrong = await request(app).delete(`${api}/employees/${id}`)
      .set(auth(superToken)).send({ confirmEmployeeCode: 'DEN-0000' })
    expect(wrong.status).toBe(409)
    expect(await prisma.employee.findUnique({ where: { id } })).not.toBeNull()

    const ok = await request(app).delete(`${api}/employees/${id}`)
      .set(auth(superToken)).send({ confirmEmployeeCode: created.body.employeeCode })
    expect(ok.status).toBe(204)
    expect(await prisma.employee.findUnique({ where: { id } })).toBeNull()

    // AuditLog holds no FK to Employee, so the record of the deletion survives.
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'employee.permanent_delete', entityId: id },
    })
    expect(audit).not.toBeNull()
    expect(audit?.beforeData).toMatchObject({ employeeCode: created.body.employeeCode })
  })
})

describe('Departments (PRD §17–§19)', () => {
  it('only Super Admin can create one', async () => {
    const asHr = await request(app).post(`${api}/departments`).set(auth(hrToken)).send({ name: `X ${suffix}` })
    expect(asHr.status).toBe(403)
    const asSuper = await request(app).post(`${api}/departments`).set(auth(superToken)).send({ name: `X ${suffix}` })
    expect(asSuper.status).toBe(201)
    await prisma.department.delete({ where: { id: asSuper.body.id } })
  })

  it('REFUSES deactivation while active employees remain (PRD §19)', async () => {
    const res = await request(app).patch(`${api}/departments/${deptTech}`)
      .set(auth(superToken)).send({ status: 'INACTIVE' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('DEPARTMENT_HAS_ACTIVE_EMPLOYEES')
  })

  it('allows deactivation once only terminated employees remain', async () => {
    const dept = await prisma.department.create({ data: { name: `Empty ${suffix}` } })
    const created = await createEmployee(hrToken, { departmentId: dept.id })
    // Blocked while the employee is active...
    const blocked = await request(app).patch(`${api}/departments/${dept.id}`)
      .set(auth(superToken)).send({ status: 'INACTIVE' })
    expect(blocked.status).toBe(409)

    // ...and permitted once they are terminated (PRD §19).
    await request(app).post(`${api}/employees/${created.body.id}/terminate`).set(auth(hrToken)).send({})
    const allowed = await request(app).patch(`${api}/departments/${dept.id}`)
      .set(auth(superToken)).send({ status: 'INACTIVE' })
    expect(allowed.status).toBe(200)
    expect(allowed.body.status).toBe('INACTIVE')
  })

  it('renaming preserves historical references (PRD §18)', async () => {
    const dept = await prisma.department.create({ data: { name: `Before ${suffix}` } })
    const created = await createEmployee(hrToken, { departmentId: dept.id })
    await request(app).patch(`${api}/departments/${dept.id}`)
      .set(auth(superToken)).send({ name: `After ${suffix}` })

    const history = await request(app)
      .get(`${api}/employees/${created.body.id}/department-history`).set(auth(hrToken))
    // Same assignment row, resolving to the new name — nothing was orphaned.
    expect(history.body[0].departmentId).toBe(dept.id)
    expect(history.body[0].departmentName).toBe(`After ${suffix}`)
  })
})

/**
 * Joining-date filtering on the employee directory.
 *
 * `joiningDate` is a `@db.Date`, which is where this can quietly go wrong: an
 * upper bound built as a plain timestamp lands at midnight and silently drops
 * everyone who joined on the closing date itself. The boundary cases below are
 * the point of these tests.
 */
describe('Employee list — joining-date filter', () => {
  const codes: string[] = []
  const joiners = [
    { first: 'Jan', date: '2026-01-15' },
    { first: 'Apr', date: '2026-04-01' },
    { first: 'Jun', date: '2026-06-30' },
    { first: 'Sep', date: '2026-09-10' },
  ]

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash(PASSWORD, 10)
    for (const joiner of joiners) {
      const email = `joined.${joiner.first.toLowerCase()}.${suffix}@test.local`
      createdEmployeeEmails.push(email)
      const created = await prisma.employee.create({
        data: {
          employeeCode: await nextEmployeeCode(),
          firstName: joiner.first, lastName: 'Joiner', email, passwordHash,
          joiningDate: new Date(`${joiner.date}T00:00:00.000Z`),
          departmentHistory: {
            create: { departmentId: deptTech, effectiveFrom: new Date(`${joiner.date}T00:00:00.000Z`) },
          },
        },
      })
      codes.push(created.employeeCode)
    }
  })

  /**
   * Names matching a query.
   *
   * Every call narrows with `search=Joiner`: earlier describe blocks in this
   * file create their own employees, and without that these assertions would
   * depend on what ran before them.
   */
  const names = async (queryString: string, token = hrToken) => {
    const res = await request(app).get(`${api}/employees?${queryString}`).set(auth(token))
    expect(res.status).toBe(200)
    return (res.body.data as { firstName: string }[]).map((e) => e.firstName).sort()
  }

  it('filters to a closed range', async () => {
    expect(await names('joinedFrom=2026-04-01&joinedTo=2026-06-30&search=Joiner&pageSize=100')).toEqual(['Apr', 'Jun'])
  })

  it('includes both boundary dates', async () => {
    // The bound that matters: an upper bound treated as a timestamp lands at
    // midnight and would drop the employee who joined ON that date.
    expect(await names('joinedFrom=2026-04-01&joinedTo=2026-04-01&search=Joiner&pageSize=100')).toEqual(['Apr'])
    expect(await names('joinedFrom=2026-06-30&joinedTo=2026-06-30&search=Joiner&pageSize=100')).toEqual(['Jun'])
  })

  it('accepts an open-ended lower bound', async () => {
    expect(await names('joinedFrom=2026-06-30&search=Joiner&pageSize=100')).toEqual(['Jun', 'Sep'])
  })

  it('accepts an open-ended upper bound', async () => {
    const result = await names('joinedTo=2026-01-15&search=Joiner&pageSize=100')
    expect(result).toContain('Jan')
    expect(result).not.toContain('Apr')
  })

  it('returns an empty page rather than an error when nothing matches', async () => {
    const res = await request(app)
      .get(`${api}/employees?joinedFrom=2030-01-01&pageSize=100`)
      .set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([])
    expect(res.body.meta.total).toBe(0)
  })

  it('rejects a reversed range instead of silently returning nothing', async () => {
    // An empty list would read as "nobody joined then", hiding the mistake.
    const res = await request(app)
      .get(`${api}/employees?joinedFrom=2026-06-01&joinedTo=2026-04-01`)
      .set(auth(hrToken))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('VALIDATION_FAILED')
  })

  it('rejects a malformed date', async () => {
    const res = await request(app).get(`${api}/employees?joinedFrom=15-01-2026`).set(auth(hrToken))
    expect(res.status).toBe(422)
  })

  it('combines with search and paginates', async () => {
    const res = await request(app)
      .get(`${api}/employees?joinedFrom=2026-01-01&joinedTo=2026-12-31&search=Joiner&pageSize=2`)
      .set(auth(hrToken))
    expect(res.body.data).toHaveLength(2)
    expect(res.body.meta.total).toBe(4)
  })

  it('stays inside a Department Admin’s scope', async () => {
    const passwordHash = await bcrypt.hash(PASSWORD, 10)
    const email = `joined.outside.${suffix}@test.local`
    createdEmployeeEmails.push(email)
    await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Outside', lastName: 'Joiner', email, passwordHash,
        joiningDate: new Date('2026-04-15T00:00:00.000Z'),
        departmentHistory: {
          create: { departmentId: deptMarketing, effectiveFrom: new Date('2026-04-15T00:00:00.000Z') },
        },
      },
    })

    // The date filter must not widen scope: Marketing is outside Tech, so the
    // row is never loaded regardless of matching the range.
    const scoped = await names('joinedFrom=2026-04-01&joinedTo=2026-04-30&search=Joiner&pageSize=100', deptAdminToken)
    expect(scoped).not.toContain('Outside')
    const orgWide = await names('joinedFrom=2026-04-01&joinedTo=2026-04-30&search=Joiner&pageSize=100')
    expect(orgWide).toContain('Outside')
  })
})

/**
 * Blood group (DENDO, 2026-08-27).
 *
 * Employee-maintained like the emergency contact beside it: HR does not
 * collect it at onboarding, so the person it concerns is the only one who can
 * supply it. Admins read it and cannot set it.
 */
describe('blood group', () => {
  it('lets an employee set their own', async () => {
    const res = await request(app)
      .patch(`${api}/me/profile`).set(auth(employeeToken)).send({ bloodGroup: 'O+' })
    expect(res.status).toBe(200)
    expect(res.body.bloodGroup).toBe('O+')
  })

  it('shows it back on the employee profile', async () => {
    await request(app).patch(`${api}/me/profile`).set(auth(employeeToken)).send({ bloodGroup: 'AB-' })
    const res = await request(app).get(`${api}/me/profile`).set(auth(employeeToken))
    expect(res.body.bloodGroup).toBe('AB-')
  })

  it('lets an employee clear it', async () => {
    await request(app).patch(`${api}/me/profile`).set(auth(employeeToken)).send({ bloodGroup: 'A+' })
    const res = await request(app)
      .patch(`${api}/me/profile`).set(auth(employeeToken)).send({ bloodGroup: null })
    expect(res.body.bloodGroup).toBeNull()
  })

  // A typo in the field somebody reads in an emergency is worse than a blank.
  it.each(['o+ve', 'O positive', 'C+', ''])('refuses %p', async (value) => {
    const res = await request(app)
      .patch(`${api}/me/profile`).set(auth(employeeToken)).send({ bloodGroup: value })
    expect(res.status).toBe(422)
  })

  it('is visible to an admin reading the employee', async () => {
    await request(app).patch(`${api}/me/profile`).set(auth(employeeToken)).send({ bloodGroup: 'B+' })
    const res = await request(app).get(`${api}/employees/${seededEmployeeId}`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.bloodGroup).toBe('B+')
  })

  // Admin-controlled fields are refused outright by the strict schema, and the
  // reverse holds too: this is the employee's to set, not HR's.
  it('is not something an admin can set on the employee', async () => {
    const res = await request(app)
      .patch(`${api}/employees/${seededEmployeeId}`).set(auth(hrToken)).send({ bloodGroup: 'O-' })
    expect(res.status).toBe(422)
  })
})

describe('Hold — a temporary suspension, not a departure', () => {
  const hold = (id: string, body: Record<string, unknown> = {}) =>
    request(app).post(`${api}/employees/${id}/hold`).set(auth(hrToken)).send(body)
  const resume = (id: string) =>
    request(app).post(`${api}/employees/${id}/resume`).set(auth(hrToken)).send({})

  it('stops access at once, the way termination does', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id
    const token = await login('employee/login', created.body.email)

    const res = await hold(id, { reason: 'Semester exams', expectedReturnOn: '2026-12-01' })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('INACTIVE')
    expect(res.body.holdReason).toBe('Semester exams')
    expect(res.body.expectedReturnOn).toBe('2026-12-01')

    // The live token dies now, not at the next expiry.
    expect((await request(app).get(`${api}/auth/me`).set(auth(token))).status).toBe(401)
    // And they cannot log back in.
    const relogin = await request(app).post(`${api}/auth/employee/login`)
      .send({ email: created.body.email, password: PASSWORD })
    expect(relogin.status).toBe(401)
  })

  it('leaves pending requests and the department assignment alone', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id
    await prisma.leaveRequest.create({
      data: {
        employeeId: id, type: 'CASUAL', fromDate: new Date('2026-09-01'),
        toDate: new Date('2026-09-02'), days: 2, calendarDays: 2, reason: 'trip',
      },
    })

    await hold(id, { reason: 'Exams' })

    // This is the whole difference from termination: the person is coming
    // back, so nothing is closed and nothing has to be re-created.
    const leave = await prisma.leaveRequest.findFirst({ where: { employeeId: id } })
    expect(leave?.status).toBe('PENDING')
    const open = await prisma.employeeDepartmentAssignment.findFirst({
      where: { employeeId: id, effectiveTo: null },
    })
    expect(open).not.toBeNull()
  })

  it('pauses the monthly leave accrual, and resumes it on return', async () => {
    const created = await createEmployee(hrToken)
    expect(created.status).toBe(201)
    const id = created.body.id as string
    expect(id).toBeTruthy()
    expect((await hold(id, {})).status).toBe(200)

    // Creation back-fills accrual up to the CURRENT month, so the held and
    // returning months must lie after it. They were once fixed to October and
    // November 2026, which made this test fail the day October arrived.
    const now = new Date()
    const heldMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
    const returnMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1))
    const accrualFor = (periodMonth: Date) =>
      prisma.leaveLedgerEntry.count({
        where: { employeeId: id, entryType: 'ACCRUAL', periodMonth },
      })
    // 00:05 UTC on the 1st is 05:35 IST, the same business date.
    const runOn = (month: Date) => runCasualLeaveAccrual(new Date(month.getTime() + 5 * 60_000))

    await runOn(heldMonth)
    expect(await accrualFor(heldMonth)).toBe(0)

    await resume(id)
    await runOn(returnMonth)
    // Two pools for a full-time employee since 2026-10-20: casual and sick.
    expect(await accrualFor(returnMonth)).toBe(2)
    // The paused month is not credited retrospectively on return.
    expect(await accrualFor(heldMonth)).toBe(0)
  })

  it('brings them back with the balance they left with', async () => {
    const created = await createEmployee(hrToken)
    expect(created.status).toBe(201)
    const id = created.body.id as string
    expect(id).toBeTruthy()
    await prisma.leaveLedgerEntry.create({
      data: { employeeId: id, type: 'CASUAL', entryType: 'ADJUSTMENT', amount: 4, note: 'fixture' },
    })

    const balance = async () =>
      Number(
        (await prisma.leaveLedgerEntry.aggregate({
          where: { employeeId: id }, _sum: { amount: true },
        }))._sum.amount ?? 0,
      )

    // A month after the current one: creation has already credited every month
    // up to now, so an accrual run for any of those would add nothing whether
    // or not the hold worked, and this test would pass without testing it.
    const now = new Date()
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 5))

    const before = await balance()
    await hold(id, {})
    await runCasualLeaveAccrual(nextMonth)
    await resume(id)

    // Held through an accrual date and back with exactly what they left with.
    expect(await balance()).toBe(before)
  })

  it('restores login and clears the hold on resume', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id
    await hold(id, { reason: 'Exams', expectedReturnOn: '2026-12-01' })

    const res = await resume(id)
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ACTIVE')
    // Cleared, not left behind to make a returning employee look suspended.
    expect(res.body.holdReason).toBeNull()
    expect(res.body.expectedReturnOn).toBeNull()

    const relogin = await request(app).post(`${api}/auth/employee/login`)
      .send({ email: created.body.email, password: PASSWORD })
    expect(relogin.status).toBe(200)
  })

  it('is not repeatable, and resume only works on someone held', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id
    await hold(id, {})
    expect((await hold(id, {})).body.code).toBe('ALREADY_ON_HOLD')

    await resume(id)
    expect((await resume(id)).body.code).toBe('NOT_ON_HOLD')
  })

  it('refuses to hold someone who has left', async () => {
    const created = await createEmployee(hrToken)
    const id = created.body.id
    await request(app).post(`${api}/employees/${id}/terminate`).set(auth(hrToken)).send({})

    // Termination is permanent (D38); offering a hold would suggest a way back
    // that does not exist.
    const res = await hold(id, {})
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('EMPLOYEE_TERMINATED')
  })

  it('is HR and Super Admin only, like termination (D30)', async () => {
    const created = await createEmployee(hrToken)
    const res = await request(app).post(`${api}/employees/${created.body.id}/hold`)
      .set(auth(deptAdminToken)).send({})
    expect(res.status).toBe(403)
  })
})
