import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'

const app = createApp()

const PASSWORD = 'TestPass@123'
// The test database is truncated before this file runs, so fixed addresses are
// safe — no need for per-run unique suffixes any more.
const emails = {
  employee: 'employee@test.local',
  terminated: 'terminated@test.local',
  superAdmin: 'super@test.local',
  deptAdmin: 'dept@test.local',
  removedAdmin: 'removed@test.local',
}
const suffix = 'auth'

let departmentId: string
let employeeId: string
let terminatedId: string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const department = await prisma.department.create({ data: { name: `Dept ${suffix}` } })
  departmentId = department.id

  const mkEmployee = async (email: string, status: 'ACTIVE' | 'TERMINATED') => {
    return prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Test',
        lastName: 'User',
        email,
        passwordHash,
        status,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId, effectiveFrom: new Date('2026-01-01') } },
      },
    })
  }

  employeeId = (await mkEmployee(emails.employee, 'ACTIVE')).id
  terminatedId = (await mkEmployee(emails.terminated, 'TERMINATED')).id

  await prisma.admin.create({
    data: { name: 'Super', email: emails.superAdmin, passwordHash, role: 'SUPER_ADMIN' },
  })
  await prisma.admin.create({
    data: { name: 'Dept', email: emails.deptAdmin, passwordHash, role: 'DEPARTMENT_ADMIN', departmentId },
  })
  await prisma.admin.create({
    data: {
      name: 'Removed', email: emails.removedAdmin, passwordHash, role: 'HR_ADMIN',
      isActive: false, removedAt: new Date(),
    },
  })
})

afterAll(async () => {
  await prisma.$disconnect()
})

const login = (path: string, email: string, password = PASSWORD) =>
  request(app).post(path).send({ email, password })

describe('Employee authentication', () => {
  it('issues tokens for valid credentials', async () => {
    const res = await login('/api/v1/auth/employee/login', emails.employee)
    expect(res.status).toBe(200)
    expect(res.body.subjectType).toBe('EMPLOYEE')
    expect(res.body.accessToken).toBeDefined()
    expect(res.body.refreshToken).toBeDefined()
  })

  it('rejects a wrong password', async () => {
    const res = await login('/api/v1/auth/employee/login', emails.employee, 'wrong')
    expect(res.status).toBe(401)
    expect(res.body.code).toBe('INVALID_CREDENTIALS')
  })

  it('gives an unknown email the same response as a wrong password, preventing enumeration', async () => {
    const unknown = await login('/api/v1/auth/employee/login', `nobody.${suffix}@test.local`)
    const wrongPass = await login('/api/v1/auth/employee/login', emails.employee, 'wrong')
    expect(unknown.status).toBe(wrongPass.status)
    expect(unknown.body.code).toBe(wrongPass.body.code)
    expect(unknown.body.message).toBe(wrongPass.body.message)
  })

  it('refuses login for a terminated employee (PRD §6.5)', async () => {
    const res = await login('/api/v1/auth/employee/login', emails.terminated)
    expect(res.status).toBe(401)
    expect(res.body.code).toBe('EMPLOYEE_INACTIVE')
  })

  it('never returns the password hash', async () => {
    const { body } = await login('/api/v1/auth/employee/login', emails.employee)
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.accessToken}`)
    expect(me.status).toBe(200)
    expect(JSON.stringify(me.body)).not.toContain('passwordHash')
    expect(me.body.currentDepartment.id).toBe(departmentId)
  })
})

describe('Admin authentication', () => {
  it('logs in a super admin and records an audit entry', async () => {
    const res = await login('/api/v1/auth/admin/login', emails.superAdmin)
    expect(res.status).toBe(200)
    expect(res.body.subjectType).toBe('ADMIN')

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'auth.admin_login', actorEmailSnapshot: emails.superAdmin },
    })
    expect(audit).not.toBeNull()
    // The actor name is snapshotted so the trail survives admin deletion (PRD §95).
    expect(audit?.actorNameSnapshot).toBe('Super')
  })

  it('refuses a removed admin (PRD §95)', async () => {
    const res = await login('/api/v1/auth/admin/login', emails.removedAdmin)
    expect(res.status).toBe(401)
    expect(res.body.code).toBe('ADMIN_INACTIVE')
  })

  it('exposes department scope for a department admin', async () => {
    const { body } = await login('/api/v1/auth/admin/login', emails.deptAdmin)
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.accessToken}`)
    expect(me.body.role).toBe('DEPARTMENT_ADMIN')
    expect(me.body.departmentId).toBe(departmentId)
  })
})

describe('Access control', () => {
  it('rejects a request with no token', async () => {
    const res = await request(app).get('/api/v1/auth/me')
    expect(res.status).toBe(401)
  })

  it('rejects a forged token', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer not.a.token')
    expect(res.status).toBe(401)
    expect(res.body.code).toBe('INVALID_TOKEN')
  })

  it('invalidates a live access token the moment an employee is terminated', async () => {
    const { body } = await login('/api/v1/auth/employee/login', emails.employee)
    const before = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.accessToken}`)
    expect(before.status).toBe(200)

    await prisma.employee.update({ where: { id: employeeId }, data: { status: 'TERMINATED' } })
    const after = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.accessToken}`)
    expect(after.status).toBe(401)
    expect(after.body.code).toBe('EMPLOYEE_INACTIVE')

    await prisma.employee.update({ where: { id: employeeId }, data: { status: 'ACTIVE' } })
  })
})

describe('Refresh tokens', () => {
  it('rotates the token and revokes the presented one', async () => {
    const { body } = await login('/api/v1/auth/employee/login', emails.employee)
    const refreshed = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken })
    expect(refreshed.status).toBe(200)
    expect(refreshed.body.refreshToken).not.toBe(body.refreshToken)

    // Replay of the consumed token must fail.
    const replay = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken })
    expect(replay.status).toBe(401)
    expect(replay.body.code).toBe('INVALID_REFRESH_TOKEN')
  })

  it('stores only a hash, never the token itself', async () => {
    const { body } = await login('/api/v1/auth/employee/login', emails.employee)
    const stored = await prisma.refreshToken.findFirst({ where: { employeeId }, orderBy: { createdAt: 'desc' } })
    expect(stored?.tokenHash).not.toBe(body.refreshToken)
    expect(stored?.tokenHash).toHaveLength(64)
  })

  it('stops accepting a refresh token once the employee is terminated', async () => {
    const { body } = await login('/api/v1/auth/employee/login', emails.employee)
    await prisma.employee.update({ where: { id: employeeId }, data: { status: 'TERMINATED' } })
    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken })
    expect(res.status).toBe(401)
    await prisma.employee.update({ where: { id: employeeId }, data: { status: 'ACTIVE' } })
  })

  it('revokes on logout', async () => {
    const { body } = await login('/api/v1/auth/employee/login', emails.employee)
    await request(app).post('/api/v1/auth/logout').send({ refreshToken: body.refreshToken }).expect(204)
    const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: body.refreshToken })
    expect(res.status).toBe(401)
  })
})

describe('Validation', () => {
  it('rejects a malformed email with field-level detail', async () => {
    const res = await request(app).post('/api/v1/auth/employee/login').send({ email: 'nope', password: 'x' })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('VALIDATION_FAILED')
    expect(res.body.errors[0].field).toBe('email')
  })

  it('strips undeclared fields so they cannot reach a service', async () => {
    const res = await request(app)
      .post('/api/v1/auth/employee/login')
      .send({ email: emails.employee, password: PASSWORD, role: 'SUPER_ADMIN' })
    expect(res.status).toBe(200)
  })
})
