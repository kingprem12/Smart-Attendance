/**
 * Report access auditing (PRD §117).
 *
 * Reports are composed in the panel, so this endpoint records the access
 * rather than producing the data. The rule with consequences here is that the
 * audit log must not accept a claim about an employee the caller cannot see —
 * otherwise it becomes evidence of something that never happened.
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
let salesEmp = ''
let techDeptId = ''
let salesDeptId = ''
let empToken = ''
let hrToken = ''
let superToken = ''
let techDaToken = ''
let salesDaToken = ''

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

const AUGUST = { from: '2026-08-01', to: '2026-08-31' }

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const tech = await prisma.department.create({ data: { name: 'Tech' } })
  const sales = await prisma.department.create({ data: { name: 'Sales' } })
  techDeptId = tech.id
  salesDeptId = sales.id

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
        firstName: 'Asha', lastName: 'Nair', email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: deptId, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  techEmp = await mk('emp@test.local', tech.id)
  salesEmp = await mk('other@test.local', sales.id)

  empToken = await login('employee', 'emp@test.local')
  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  techDaToken = await login('admin', 'techda@test.local')
  salesDaToken = await login('admin', 'salesda@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

afterEach(async () => {
  await prisma.auditLog.deleteMany({})
})

const post = (token: string, body: Record<string, unknown>) =>
  request(app).post(`${api}/reports/access`).set(auth(token)).send(body)

describe('recording an individual report', () => {
  it('writes an audit entry naming who saw whose record, and for when', async () => {
    const res = await post(superToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE', employeeId: techEmp, ...AUGUST,
    })
    expect(res.status).toBe(204)

    // Logins are audited too, so the report entry is selected explicitly.
    const [entry] = await prisma.auditLog.findMany({ where: { entityType: 'Report' } })
    expect(entry.action).toBe('report.generate')
    expect(entry.entityType).toBe('Report')
    expect(entry.entityId).toBe(techEmp)
    expect(entry.actorEmailSnapshot).toBe('super@test.local')
    expect(entry.afterData).toMatchObject({
      reportType: 'INDIVIDUAL', from: '2026-08-01', to: '2026-08-31',
    })
  })

  // The period is the point of the record: "saw Asha's August" is a different
  // event from "saw Asha's whole year".
  it('records the employee identity as a snapshot, so it survives removal', async () => {
    await post(hrToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE', employeeId: techEmp, ...AUGUST,
    })
    const [entry] = await prisma.auditLog.findMany({ where: { entityType: 'Report' } })
    expect((entry.afterData as { employee: string }).employee).toContain('Asha Nair')
  })

  it('distinguishes a download from a generation', async () => {
    await post(hrToken, {
      reportType: 'INDIVIDUAL', action: 'DOWNLOAD', employeeId: techEmp, ...AUGUST,
    })
    const [entry] = await prisma.auditLog.findMany({ where: { entityType: 'Report' } })
    expect(entry.action).toBe('report.download')
  })

  it('lets a Department Admin record a report on their own employee', async () => {
    const res = await post(techDaToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE', employeeId: techEmp, ...AUGUST,
    })
    expect(res.status).toBe(204)
  })
})

describe('the audit log refuses claims outside the caller scope', () => {
  /**
   * The report data is already scoped by the endpoints the panel reads, so
   * this check is not what protects the data. It protects the log: without it
   * any admin could write "I viewed X's record" about anyone.
   */
  it('rejects a Department Admin recording a report on another department', async () => {
    const res = await post(techDaToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE', employeeId: salesEmp, ...AUGUST,
    })
    expect(res.status).toBe(404)
    expect(await prisma.auditLog.count({ where: { entityType: 'Report' } })).toBe(0)
  })

  // 404, not 403: a Department Admin must not learn that an employee exists
  // in another department.
  it('is indistinguishable from an employee that does not exist', async () => {
    const missing = await post(techDaToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE',
      employeeId: '00000000-0000-0000-0000-000000000000', ...AUGUST,
    })
    const otherDept = await post(techDaToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE', employeeId: salesEmp, ...AUGUST,
    })
    expect(missing.status).toBe(otherDept.status)
    expect(missing.body.code).toBe(otherDept.body.code)
  })

  it('rejects a Department Admin filtering a monthly report by another department', async () => {
    const res = await post(salesDaToken, {
      reportType: 'MONTHLY', action: 'GENERATE', departmentId: techDeptId, ...AUGUST,
    })
    expect(res.status).toBe(403)
    expect(await prisma.auditLog.count({ where: { entityType: 'Report' } })).toBe(0)
  })

  it('allows an org-wide admin any department', async () => {
    const res = await post(hrToken, {
      reportType: 'MONTHLY', action: 'GENERATE', departmentId: salesDeptId, ...AUGUST,
    })
    expect(res.status).toBe(204)
  })
})

describe('validation', () => {
  it('refuses an individual report with no employee', async () => {
    const res = await post(hrToken, { reportType: 'INDIVIDUAL', action: 'GENERATE', ...AUGUST })
    expect(res.status).toBe(422)
  })

  it('refuses a range that ends before it starts', async () => {
    const res = await post(hrToken, {
      reportType: 'MONTHLY', action: 'GENERATE', from: '2026-08-31', to: '2026-08-01',
    })
    expect(res.status).toBe(422)
  })

  it('refuses an unknown action', async () => {
    const res = await post(hrToken, {
      reportType: 'MONTHLY', action: 'DELETE', ...AUGUST,
    })
    expect(res.status).toBe(422)
  })
})

describe('who may record a report at all', () => {
  it('refuses an employee', async () => {
    const res = await post(empToken, {
      reportType: 'INDIVIDUAL', action: 'GENERATE', employeeId: techEmp, ...AUGUST,
    })
    expect(res.status).toBe(403)
  })

  it('refuses an unauthenticated caller', async () => {
    const res = await request(app).post(`${api}/reports/access`).send({
      reportType: 'MONTHLY', action: 'GENERATE', ...AUGUST,
    })
    expect(res.status).toBe(401)
  })
})
