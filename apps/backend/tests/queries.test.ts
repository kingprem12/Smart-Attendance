/**
 * Employee queries and feedback (PRD §76–§85, §105).
 *
 * Confidentiality is the rule with real consequences here: a Department Admin
 * must never see a confidential query, through any route.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let techEmp = ''
let empToken = ''
let otherToken = ''
let hrToken = ''
let superToken = ''
let deptToken = ''
let otherDeptToken = ''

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
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'TechDA', email: 'techda@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: tech.id },
      { name: 'SalesDA', email: 'salesda@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: sales.id },
    ],
  })

  const mk = async (email: string, deptId: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: 'X', email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: deptId, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  techEmp = await mk('emp@test.local', tech.id)
  await mk('other@test.local', sales.id)

  empToken = await login('employee', 'emp@test.local')
  otherToken = await login('employee', 'other@test.local')
  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  deptToken = await login('admin', 'techda@test.local')
  otherDeptToken = await login('admin', 'salesda@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

afterEach(async () => {
  // Notifications are asserted by count in several tests, so they must not
  // carry over between them.
  await prisma.query.deleteMany({})
  await prisma.notification.deleteMany({})
})

const raise = (token = empToken, body: Record<string, unknown> = {}) =>
  request(app).post(`${api}/queries`).set(auth(token))
    .send({ subject: 'Payslip question', body: 'Details here', ...body })

/**
 * Raise a query and fail loudly if setup did not work.
 *
 * Without this, a failed setup yields an undefined id, the next request goes to
 * a malformed URL, and the test reports a baffling 400 instead of the actual
 * problem. Setup should fail where it breaks, not three lines later.
 */
const raiseOrFail = async (token = empToken, body: Record<string, unknown> = {}) => {
  const res = await raise(token, body)
  expect(res.status).toBe(201)
  return res.body.id as string
}

const advance = (id: string, status: string, token = hrToken) =>
  request(app).patch(`${api}/queries/${id}/status`).set(auth(token)).send({ status })

describe('Raising a query (PRD §76, §77)', () => {
  it('lets an employee raise one, snapshotting their department', async () => {
    const res = await raise()
    expect(res.status).toBe(201)
    expect(res.body.status).toBe('PENDING')
    expect(res.body.departmentNameSnapshot).toBe('Tech')
  })

  it('gives admins no route to raise a query on someone’s behalf', async () => {
    expect((await raise(hrToken)).status).toBe(403)
  })

  it('notifies admins, but keeps a confidential query away from Department Admins', async () => {
    await raise(empToken, { isConfidential: true })
    const deptAdmin = await prisma.admin.findFirstOrThrow({ where: { email: 'techda@test.local' } })
    const hr = await prisma.admin.findFirstOrThrow({ where: { email: 'hr@test.local' } })
    expect(await prisma.notification.count({ where: { adminId: deptAdmin.id } })).toBe(0)
    expect(await prisma.notification.count({ where: { adminId: hr.id } })).toBe(1)
  })
})

describe('Confidentiality (PRD §84, §105, D8)', () => {
  it('hides a confidential query from a Department Admin entirely', async () => {
    const created = await raise(empToken, { isConfidential: true })

    const list = await request(app).get(`${api}/queries`).set(auth(deptToken))
    expect(list.body.meta.total).toBe(0)

    // Fetching it directly returns 404, not 403 — a 403 would confirm it exists.
    const direct = await request(app).get(`${api}/queries/${created.body.id}`).set(auth(deptToken))
    expect(direct.status).toBe(404)
  })

  it('cannot be coaxed into view by a query parameter', async () => {
    await raise(empToken, { isConfidential: true })
    const res = await request(app).get(`${api}/queries?isConfidential=true`).set(auth(deptToken))
    // The scope wins over the filter.
    expect(res.body.meta.total).toBe(0)
  })

  it('shows it to HR and Super Admin (PRD §84)', async () => {
    await raise(empToken, { isConfidential: true })
    expect((await request(app).get(`${api}/queries`).set(auth(hrToken))).body.meta.total).toBe(1)
    expect((await request(app).get(`${api}/queries`).set(auth(superToken))).body.meta.total).toBe(1)
  })

  it('blocks a Department Admin from acting on one through any route', async () => {
    const created = await raise(empToken, { isConfidential: true })
    const id = created.body.id
    expect((await advance(id, 'IN_REVIEW', deptToken)).status).toBe(404)
    const message = await request(app).post(`${api}/queries/${id}/messages`)
      .set(auth(deptToken)).send({ body: 'Let me help' })
    expect(message.status).toBe(404)
  })

  it('still lets the employee see their own confidential query', async () => {
    const created = await raise(empToken, { isConfidential: true })
    const res = await request(app).get(`${api}/queries/${created.body.id}`).set(auth(empToken))
    expect(res.status).toBe(200)
  })
})

describe('Department scoping of ordinary queries (D8)', () => {
  it('shows a Department Admin only their own department', async () => {
    await raise(empToken)
    await raise(otherToken)

    expect((await request(app).get(`${api}/queries`).set(auth(deptToken))).body.meta.total).toBe(1)
    expect((await request(app).get(`${api}/queries`).set(auth(otherDeptToken))).body.meta.total).toBe(1)
    expect((await request(app).get(`${api}/queries`).set(auth(hrToken))).body.meta.total).toBe(2)
  })

  it('matches on the snapshot, so a transfer does not move old queries', async () => {
    const created = await raise(empToken)
    const sales = await prisma.department.findFirstOrThrow({ where: { name: 'Sales' } })

    // Move the employee to Sales after they raised the query.
    await prisma.employeeDepartmentAssignment.updateMany({
      where: { employeeId: techEmp, effectiveTo: null },
      data: { effectiveTo: new Date() },
    })
    await prisma.employeeDepartmentAssignment.create({
      data: { employeeId: techEmp, departmentId: sales.id, effectiveFrom: new Date() },
    })

    // The query stays with Tech, where it was raised (PRD §98).
    expect((await request(app).get(`${api}/queries`).set(auth(deptToken))).body.meta.total).toBe(1)
    expect((await request(app).get(`${api}/queries`).set(auth(otherDeptToken))).body.meta.total).toBe(0)
    expect(created.body.departmentNameSnapshot).toBe('Tech')

    // Restore.
    await prisma.employeeDepartmentAssignment.deleteMany({ where: { employeeId: techEmp } })
    const tech = await prisma.department.findFirstOrThrow({ where: { name: 'Tech' } })
    await prisma.employeeDepartmentAssignment.create({
      data: { employeeId: techEmp, departmentId: tech.id, effectiveFrom: new Date('2026-01-01') },
    })
  })

  it('shows an employee only their own', async () => {
    await raise(empToken)
    await raise(otherToken)
    const res = await request(app).get(`${api}/queries`).set(auth(empToken))
    expect(res.body.meta.total).toBe(1)
    expect(res.body.data[0].employeeId).toBe(techEmp)
  })
})

describe('Status lifecycle (PRD §78–§82)', () => {
  it('follows PENDING → IN_REVIEW → RESOLVED → CLOSED', async () => {
    const created = await raise()
    expect((await advance(created.body.id, 'IN_REVIEW')).body.status).toBe('IN_REVIEW')
    const resolved = await advance(created.body.id, 'RESOLVED')
    expect(resolved.body.status).toBe('RESOLVED')
    expect(resolved.body.resolvedAt).not.toBeNull()
    expect((await advance(created.body.id, 'CLOSED')).body.status).toBe('CLOSED')
  })

  it('refuses to skip a step or move backwards', async () => {
    const created = await raise()
    const skip = await advance(created.body.id, 'RESOLVED')
    expect(skip.status).toBe(409)
    expect(skip.body.code).toBe('INVALID_STATUS_TRANSITION')

    await advance(created.body.id, 'IN_REVIEW')
    const back = await advance(created.body.id, 'IN_REVIEW')
    expect(back.status).toBe(409)
  })

  it('notifies the employee on resolution', async () => {
    const created = await raise()
    await advance(created.body.id, 'IN_REVIEW')
    await advance(created.body.id, 'RESOLVED')
    const notification = await prisma.notification.findFirst({
      where: { employeeId: techEmp, type: 'QUERY_RESPONSE' }, orderBy: { createdAt: 'desc' },
    })
    expect(notification?.title).toContain('resolved')
  })
})

describe('Messages', () => {
  it('records a thread and notifies the employee of an admin reply', async () => {
    const created = await raise()
    await request(app).post(`${api}/queries/${created.body.id}/messages`)
      .set(auth(empToken)).send({ body: 'Any update?' }).expect(201)
    await request(app).post(`${api}/queries/${created.body.id}/messages`)
      .set(auth(hrToken)).send({ body: 'Looking into it' }).expect(201)

    const res = await request(app).get(`${api}/queries/${created.body.id}`).set(auth(empToken))
    expect(res.body.messages).toHaveLength(2)
    expect(res.body.messages[1].authorName).toBe('HR')

    const notification = await prisma.notification.count({
      where: { employeeId: techEmp, type: 'QUERY_RESPONSE' },
    })
    expect(notification).toBe(1)
  })

  it('does NOT reopen a resolved query when the employee replies (PRD §83)', async () => {
    const created = await raise()
    await advance(created.body.id, 'IN_REVIEW')
    await advance(created.body.id, 'RESOLVED')

    await request(app).post(`${api}/queries/${created.body.id}/messages`)
      .set(auth(empToken)).send({ body: 'This is still not fixed!' }).expect(201)

    const res = await request(app).get(`${api}/queries/${created.body.id}`).set(auth(empToken))
    // Replying is not reopening — that needs an explicit request.
    expect(res.body.status).toBe('RESOLVED')
  })

  it('refuses messages on a closed query', async () => {
    const id = await raiseOrFail()
    await advance(id, 'IN_REVIEW').expect(200)
    await advance(id, 'RESOLVED').expect(200)
    await advance(id, 'CLOSED').expect(200)

    const res = await request(app).post(`${api}/queries/${id}/messages`)
      .set(auth(empToken)).send({ body: 'Hello?' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('QUERY_CLOSED')
  })
})

describe('Reopening (PRD §83)', () => {
  const resolveOne = async () => {
    const id = await raiseOrFail()
    await advance(id, 'IN_REVIEW').expect(200)
    await advance(id, 'RESOLVED').expect(200)
    return id
  }

  const askReopen = (id: string, reason = 'Not addressed') =>
    request(app).post(`${api}/queries/${id}/reopen-requests`).set(auth(empToken)).send({ reason })

  it('requires a reason and a resolved query', async () => {
    const created = await raise()
    const tooEarly = await askReopen(created.body.id)
    expect(tooEarly.body.code).toBe('QUERY_NOT_RESOLVED')

    const id = await resolveOne()
    const noReason = await request(app).post(`${api}/queries/${id}/reopen-requests`)
      .set(auth(empToken)).send({})
    expect(noReason.status).toBe(422)
  })

  it('moves RESOLVED → IN_REVIEW when approved', async () => {
    const id = await resolveOne()
    const reopen = await askReopen(id)
    expect(reopen.status).toBe(201)

    await request(app).post(`${api}/queries/reopen-requests/${reopen.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const res = await request(app).get(`${api}/queries/${id}`).set(auth(empToken))
    expect(res.body.status).toBe('IN_REVIEW')
    expect(res.body.resolvedAt).toBeNull()
  })

  it('leaves it RESOLVED when rejected, and tells the employee why', async () => {
    const id = await resolveOne()
    const reopen = await askReopen(id)
    await request(app).post(`${api}/queries/reopen-requests/${reopen.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT', rejectionReason: 'Already addressed in full' })
      .expect(200)

    const res = await request(app).get(`${api}/queries/${id}`).set(auth(empToken))
    expect(res.body.status).toBe('RESOLVED')

    const notification = await prisma.notification.findFirst({
      where: { employeeId: techEmp, type: 'QUERY_REOPEN_DECISION' }, orderBy: { createdAt: 'desc' },
    })
    expect(notification?.body).toBe('Already addressed in full')
  })

  it('refuses a second pending reopen request', async () => {
    const id = await resolveOne()
    await askReopen(id)
    const again = await askReopen(id)
    expect(again.body.code).toBe('REOPEN_ALREADY_PENDING')
  })

  it('cannot be decided twice', async () => {
    const id = await resolveOne()
    const reopen = await askReopen(id)
    await request(app).post(`${api}/queries/reopen-requests/${reopen.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    const again = await request(app).post(`${api}/queries/reopen-requests/${reopen.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT' })
    expect(again.body.code).toBe('REQUEST_ALREADY_DECIDED')
  })
})
