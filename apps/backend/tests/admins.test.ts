/**
 * Admin accounts module (PRD §93–§95).
 *
 * The guards here are the ones with no recovery path: DENDO operates a single
 * Super Admin, so removing or demoting it would lock the organisation out of
 * admin management entirely (D41).
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase } from './helpers/db.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'

let deptId = ''
let superToken = ''
let hrToken = ''
let superAdminId = ''
let hrAdminId = ''

const auth = (token: string) => ({ Authorization: `Bearer ${token}` })
const login = async (email: string) => {
  const res = await request(app).post(`${api}/auth/admin/login`).send({ email, password: PASSWORD })
  return res.body.accessToken as string
}

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  deptId = (await prisma.department.create({ data: { name: 'Tech' } })).id

  superAdminId = (await prisma.admin.create({
    data: { name: 'Only Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
  })).id
  hrAdminId = (await prisma.admin.create({
    data: { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
  })).id

  superToken = await login('super@test.local')
  hrToken = await login('hr@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

const createAdmin = (token: string, body: Record<string, unknown>) =>
  request(app).post(`${api}/admins`).set(auth(token)).send(body)

describe('Authorization (PRD §93)', () => {
  it('only Super Admin may list admin accounts', async () => {
    expect((await request(app).get(`${api}/admins`).set(auth(superToken))).status).toBe(200)
    const asHr = await request(app).get(`${api}/admins`).set(auth(hrToken))
    expect(asHr.status).toBe(403)
    expect(asHr.body.code).toBe('INSUFFICIENT_ROLE')
  })

  it('HR Admin cannot create, update, or remove admin accounts', async () => {
    const created = await createAdmin(hrToken, {
      name: 'X', email: 'x@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    expect(created.status).toBe(403)
    const updated = await request(app).patch(`${api}/admins/${hrAdminId}`)
      .set(auth(hrToken)).send({ name: 'Renamed' })
    expect(updated.status).toBe(403)
    const removed = await request(app).delete(`${api}/admins/${hrAdminId}`).set(auth(hrToken))
    expect(removed.status).toBe(403)
  })
})

describe('Role and department pairing', () => {
  it('requires a department for a Department Admin', async () => {
    const res = await createAdmin(superToken, {
      name: 'DA', email: 'da1@test.local', password: PASSWORD, role: 'DEPARTMENT_ADMIN',
    })
    expect(res.status).toBe(422)
  })

  it('rejects a department on a non-departmental role', async () => {
    const res = await createAdmin(superToken, {
      name: 'HR2', email: 'hr2@test.local', password: PASSWORD, role: 'HR_ADMIN', departmentId: deptId,
    })
    expect(res.status).toBe(422)
  })

  it('creates a Department Admin scoped to a department', async () => {
    const res = await createAdmin(superToken, {
      name: 'DA', email: 'da@test.local', password: PASSWORD,
      role: 'DEPARTMENT_ADMIN', departmentId: deptId,
    })
    expect(res.status).toBe(201)
    expect(res.body.departmentId).toBe(deptId)
    expect(JSON.stringify(res.body)).not.toContain('passwordHash')
  })

  it('clears the department when promoting a Department Admin to HR Admin', async () => {
    const created = await createAdmin(superToken, {
      name: 'DA3', email: 'da3@test.local', password: PASSWORD,
      role: 'DEPARTMENT_ADMIN', departmentId: deptId,
    })
    const res = await request(app).patch(`${api}/admins/${created.body.id}`)
      .set(auth(superToken)).send({ role: 'HR_ADMIN', departmentId: null })
    expect(res.status).toBe(200)
    expect(res.body.departmentId).toBeNull()
  })

  it('refuses an inactive department', async () => {
    const dead = await prisma.department.create({ data: { name: 'Dead', status: 'INACTIVE' } })
    const res = await createAdmin(superToken, {
      name: 'DA4', email: 'da4@test.local', password: PASSWORD,
      role: 'DEPARTMENT_ADMIN', departmentId: dead.id,
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('DEPARTMENT_INACTIVE')
  })
})

describe('Last Super Admin guard (D41)', () => {
  it('refuses to remove the only Super Admin', async () => {
    // With a single Super Admin, the only account that could issue this request
    // is that same account, so self-removal is the guard that actually fires.
    // assertNotLastSuperAdmin still runs behind it as defence in depth for the
    // day a second Super Admin exists.
    const res = await request(app).delete(`${api}/admins/${superAdminId}`).set(auth(superToken))
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('CANNOT_REMOVE_SELF')

    const stillThere = await prisma.admin.findUnique({ where: { id: superAdminId } })
    expect(stillThere?.removedAt).toBeNull()
    expect(stillThere?.isActive).toBe(true)
  })

  it('refuses to demote the only Super Admin', async () => {
    const res = await request(app).patch(`${api}/admins/${superAdminId}`)
      .set(auth(superToken)).send({ role: 'HR_ADMIN' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('LAST_SUPER_ADMIN')

    // The account is untouched — the guard refused before writing anything.
    const unchanged = await prisma.admin.findUnique({ where: { id: superAdminId } })
    expect(unchanged?.role).toBe('SUPER_ADMIN')
  })

  it('allows demotion once a second Super Admin exists', async () => {
    const second = await createAdmin(superToken, {
      name: 'Second Super', email: 'super2@test.local', password: PASSWORD, role: 'SUPER_ADMIN',
    })
    expect(second.status).toBe(201)

    const res = await request(app).patch(`${api}/admins/${second.body.id}`)
      .set(auth(superToken)).send({ role: 'HR_ADMIN' })
    expect(res.status).toBe(200)
    expect(res.body.role).toBe('HR_ADMIN')

    // ...and the original is protected again, now that it is once more the only one.
    const blocked = await request(app).patch(`${api}/admins/${superAdminId}`)
      .set(auth(superToken)).send({ role: 'HR_ADMIN' })
    expect(blocked.body.code).toBe('LAST_SUPER_ADMIN')
  })

  it('does not count a removed Super Admin as available', async () => {
    const spare = await createAdmin(superToken, {
      name: 'Spare Super', email: 'super3@test.local', password: PASSWORD, role: 'SUPER_ADMIN',
    })
    await request(app).delete(`${api}/admins/${spare.body.id}`).set(auth(superToken)).expect(204)

    // With the spare removed, the original is the only ACTIVE Super Admin again.
    const res = await request(app).patch(`${api}/admins/${superAdminId}`)
      .set(auth(superToken)).send({ role: 'HR_ADMIN' })
    expect(res.body.code).toBe('LAST_SUPER_ADMIN')
  })
})

describe('Session revocation on change (D42)', () => {
  it('signs out an admin whose role changes', async () => {
    const created = await createAdmin(superToken, {
      name: 'Mover', email: 'mover@test.local', password: PASSWORD,
      role: 'DEPARTMENT_ADMIN', departmentId: deptId,
    })
    const token = await login('mover@test.local')
    expect((await request(app).get(`${api}/auth/me`).set(auth(token))).status).toBe(200)

    await request(app).patch(`${api}/admins/${created.body.id}`)
      .set(auth(superToken)).send({ role: 'HR_ADMIN', departmentId: null }).expect(200)

    const live = await prisma.refreshToken.count({
      where: { adminId: created.body.id, revokedAt: null },
    })
    expect(live).toBe(0)
  })

  it('signs out an admin whose password is reset, without logging the password', async () => {
    const created = await createAdmin(superToken, {
      name: 'Reset', email: 'reset@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    await login('reset@test.local')

    await request(app).patch(`${api}/admins/${created.body.id}`)
      .set(auth(superToken)).send({ password: 'BrandNew@123' }).expect(200)

    const live = await prisma.refreshToken.count({
      where: { adminId: created.body.id, revokedAt: null },
    })
    expect(live).toBe(0)

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'admin.update', entityId: created.body.id },
      orderBy: { createdAt: 'desc' },
    })
    expect(JSON.stringify(audit)).not.toContain('BrandNew@123')
    expect(audit?.afterData).toMatchObject({ passwordChanged: true, sessionsRevoked: true })
  })

  it('does not revoke sessions for a cosmetic change such as a rename', async () => {
    const created = await createAdmin(superToken, {
      name: 'Namer', email: 'namer@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    await login('namer@test.local')
    await request(app).patch(`${api}/admins/${created.body.id}`)
      .set(auth(superToken)).send({ name: 'Renamed' }).expect(200)

    const live = await prisma.refreshToken.count({
      where: { adminId: created.body.id, revokedAt: null },
    })
    expect(live).toBe(1)
  })
})

describe('Removal (PRD §95)', () => {
  it('revokes access but preserves the audit history', async () => {
    const created = await createAdmin(superToken, {
      name: 'Leaver', email: 'leaver@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    const token = await login('leaver@test.local')

    // Produce an auditable action as this admin before removing them.
    await request(app).post(`${api}/departments`).set(auth(token)).send({ name: 'Whatever' })

    await request(app).delete(`${api}/admins/${created.body.id}`).set(auth(superToken)).expect(204)

    // Login is refused and the live session is dead.
    const relogin = await request(app).post(`${api}/auth/admin/login`)
      .send({ email: 'leaver@test.local', password: PASSWORD })
    expect(relogin.status).toBe(401)
    expect(relogin.body.code).toBe('ADMIN_INACTIVE')
    expect((await request(app).get(`${api}/auth/me`).set(auth(token))).status).toBe(401)

    // Their login audit entry survives, with the actor name snapshotted.
    const audit = await prisma.auditLog.findFirst({
      where: { actorAdminId: created.body.id, action: 'auth.admin_login' },
    })
    expect(audit).not.toBeNull()
    expect(audit?.actorNameSnapshot).toBe('Leaver')
  })

  it('hides removed admins from the default list but can include them', async () => {
    const defaultList = await request(app).get(`${api}/admins`).set(auth(superToken))
    expect(defaultList.body.data.some((a: { email: string }) => a.email === 'leaver@test.local')).toBe(false)

    const withRemoved = await request(app).get(`${api}/admins?includeRemoved=true`).set(auth(superToken))
    expect(withRemoved.body.data.some((a: { email: string }) => a.email === 'leaver@test.local')).toBe(true)
  })

  it('frees the email so the address can be reused (OQ-12)', async () => {
    const created = await createAdmin(superToken, {
      name: 'Departing', email: 'reusable@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    // While active, the address is taken.
    const clash = await createAdmin(superToken, {
      name: 'Other', email: 'reusable@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    expect(clash.status).toBe(409)

    await request(app).delete(`${api}/admins/${created.body.id}`).set(auth(superToken)).expect(204)

    // Once removed, it can be issued again — removal is soft, so a global
    // constraint would occupy the address forever.
    const reissued = await createAdmin(superToken, {
      name: 'Replacement', email: 'reusable@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    expect(reissued.status).toBe(201)
    expect(reissued.body.id).not.toBe(created.body.id)

    // And the new account can log in, rather than the removed one shadowing it.
    const token = await login('reusable@test.local')
    expect(token).toBeDefined()
  })

  it('treats ?includeRemoved=false as excluding removed admins', async () => {
    const created = await createAdmin(superToken, {
      name: 'Gone', email: 'gone@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    await request(app).delete(`${api}/admins/${created.body.id}`).set(auth(superToken)).expect(204)

    const explicit = await request(app).get(`${api}/admins?includeRemoved=false`).set(auth(superToken))
    expect(explicit.body.data.some((a: { email: string }) => a.email === 'gone@test.local')).toBe(false)

    const included = await request(app).get(`${api}/admins?includeRemoved=true`).set(auth(superToken))
    expect(included.body.data.some((a: { email: string }) => a.email === 'gone@test.local')).toBe(true)
  })

  it('is not repeatable', async () => {
    const created = await createAdmin(superToken, {
      name: 'Twice', email: 'twice@test.local', password: PASSWORD, role: 'HR_ADMIN',
    })
    await request(app).delete(`${api}/admins/${created.body.id}`).set(auth(superToken)).expect(204)
    const again = await request(app).delete(`${api}/admins/${created.body.id}`).set(auth(superToken))
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ALREADY_REMOVED')
  })
})
