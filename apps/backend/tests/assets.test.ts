/**
 * Asset management (DENDO, 2026-10-16; PRD §117c).
 *
 * The cases worth pinning are the ones that would quietly lose track of a
 * laptop: two people holding the same asset, a return that erases who had it,
 * an acknowledgement somebody else can give, retiring something still out
 * there, and a leaver whose outstanding items nobody is shown.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let hrToken = ''
let superToken = ''
let deptToken = ''
let otherDeptToken = ''
let empToken = ''
let otherEmpToken = ''
let employeeId = ''
let otherEmployeeId = ''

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
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'TechDA', email: 'tech@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: tech.id },
      { name: 'SalesDA', email: 'sales@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: sales.id },
    ],
  })

  const mk = async (email: string, departmentId: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Ragavi', lastName: 'Ravikumar', email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  employeeId = await mk('emp@test.local', tech.id)
  otherEmployeeId = await mk('other@test.local', sales.id)

  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  deptToken = await login('admin', 'tech@test.local')
  otherDeptToken = await login('admin', 'sales@test.local')
  empToken = await login('employee', 'emp@test.local')
  otherEmpToken = await login('employee', 'other@test.local')
})

afterAll(async () => { await prisma.$disconnect() })

afterEach(async () => {
  await prisma.assetAssignment.deleteMany({})
  await prisma.asset.deleteMany({})
})

const register = (body: Record<string, unknown> = {}, token = hrToken) =>
  request(app).post(`${api}/assets`).set(auth(token)).send({
    tag: 'DEN-LAP-001', name: 'MacBook Air M2', kind: 'PHYSICAL', ...body,
  })

const assign = (assetId: string, body: Record<string, unknown> = {}, token = hrToken) =>
  request(app).post(`${api}/assets/${assetId}/assign`).set(auth(token))
    .send({ employeeId, assignedOn: '2026-10-01', ...body })

const giveOut = async () => {
  const asset = await register()
  await assign(asset.body.id).expect(200)
  return asset.body.id as string
}

describe('The register', () => {
  it('records an asset with its tag, serial and cost', async () => {
    const res = await register({
      identifier: 'C02XK1XYZ', category: 'Laptop',
      purchaseDate: '2026-02-10', purchaseCost: 94999.5, condition: 'NEW',
      notes: 'Charger included',
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({
      tag: 'DEN-LAP-001', identifier: 'C02XK1XYZ', purchaseCost: 94999.5,
      condition: 'NEW', status: 'AVAILABLE', holder: null,
    })
  })

  // A SIM and a Canva login have no serial; the tag is what identifies them.
  it('records a digital account without a serial', async () => {
    const res = await register({
      tag: 'DEN-ACC-004', name: 'Canva Pro seat', kind: 'DIGITAL',
      identifier: 'design@dendo.store',
    })
    expect(res.status).toBe(201)
    expect(res.body.kind).toBe('DIGITAL')
  })

  it('refuses a tag that is already in use', async () => {
    await register().expect(201)
    const again = await register({ name: 'Another laptop' })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ASSET_TAG_TAKEN')
  })

  // So DEN-001 and den-001 cannot both exist and be mistaken for each other.
  it('treats a tag as the same whatever its case', async () => {
    await register({ tag: 'DEN-LAP-002' }).expect(201)
    const lower = await register({ tag: 'den-lap-002' })
    expect(lower.status).toBe(409)
  })

  it('refuses a negative cost', async () => {
    const res = await register({ purchaseCost: -1 })
    expect(res.status).toBe(422)
  })
})

describe('Handing an asset over', () => {
  it('assigns it, and the register says who holds it', async () => {
    const asset = await register()
    const res = await assign(asset.body.id, { assignNote: 'With charger and sleeve' })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ASSIGNED')
    expect(res.body.holder).toMatchObject({ employeeId, assignedOn: '2026-10-01' })
    // Not confirmed by them yet — that is their act, not HR's.
    expect(res.body.holder.acknowledgedAt).toBeNull()
  })

  // Two open rows would mean nobody knows who actually has it.
  it('refuses to assign one that is already out', async () => {
    const assetId = await giveOut()
    const again = await assign(assetId, { employeeId: otherEmployeeId })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ASSET_ALREADY_ASSIGNED')
  })

  it('refuses to hand one to somebody who has left', async () => {
    const asset = await register()
    await prisma.employee.update({
      where: { id: otherEmployeeId }, data: { status: 'TERMINATED', terminatedAt: new Date() },
    })
    const res = await assign(asset.body.id, { employeeId: otherEmployeeId })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('EMPLOYEE_TERMINATED')

    await prisma.employee.update({
      where: { id: otherEmployeeId }, data: { status: 'ACTIVE', terminatedAt: null },
    })
  })

  it('tells the employee it is theirs to confirm', async () => {
    await giveOut()
    const notes = await prisma.notification.findMany({ where: { employeeId } })
    expect(notes.some((n) => n.title.includes('asset'))).toBe(true)
  })
})

describe('Taking it back', () => {
  it('closes the assignment and keeps who held it', async () => {
    const assetId = await giveOut()
    const res = await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'FAIR', returnNote: 'Scratched lid' })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('AVAILABLE')
    expect(res.body.holder).toBeNull()

    // The history is the point: the row is closed, not deleted.
    const detail = await request(app).get(`${api}/assets/${assetId}`).set(auth(hrToken))
    expect(detail.body.history).toHaveLength(1)
    expect(detail.body.history[0]).toMatchObject({
      employeeId, returnedOn: '2026-10-15', returnCondition: 'FAIR', returnNote: 'Scratched lid',
    })
  })

  // So a damaged laptop reads as damaged without anybody remembering to edit it.
  it('makes the condition it came back in the asset’s own', async () => {
    const assetId = await giveOut()
    await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'DAMAGED' }).expect(200)

    const after = await request(app).get(`${api}/assets/${assetId}`).set(auth(hrToken))
    expect(after.body.condition).toBe('DAMAGED')
  })

  it('refuses a return of something nobody holds', async () => {
    const asset = await register()
    const res = await request(app).post(`${api}/assets/${asset.body.id}/return`)
      .set(auth(hrToken)).send({ returnedOn: '2026-10-15', returnCondition: 'GOOD' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ASSET_NOT_ASSIGNED')
  })

  it('refuses a return dated before it was handed over', async () => {
    const assetId = await giveOut()
    const res = await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-09-01', returnCondition: 'GOOD' })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('RETURNED_BEFORE_ASSIGNED')
  })

  it('can be given out again once it is back', async () => {
    const assetId = await giveOut()
    await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'GOOD' }).expect(200)

    const again = await assign(assetId, { employeeId: otherEmployeeId, assignedOn: '2026-10-16' })
    expect(again.status).toBe(200)

    const detail = await request(app).get(`${api}/assets/${assetId}`).set(auth(hrToken))
    expect(detail.body.history).toHaveLength(2)
  })
})

describe('The employee confirming they received it', () => {
  it('shows them what they hold, and that it is unconfirmed', async () => {
    await giveOut()
    const mine = await request(app).get(`${api}/assets/me`).set(auth(empToken))
    expect(mine.status).toBe(200)
    expect(mine.body.data).toHaveLength(1)
    expect(mine.body.awaitingConfirmation).toBe(1)
  })

  it('records the confirmation', async () => {
    await giveOut()
    const mine = await request(app).get(`${api}/assets/me`).set(auth(empToken))
    const id = mine.body.data[0].assignmentId

    const res = await request(app).post(`${api}/assets/assignments/${id}/acknowledge`)
      .set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.acknowledgedAt).not.toBeNull()

    const after = await request(app).get(`${api}/assets/me`).set(auth(empToken))
    expect(after.body.awaitingConfirmation).toBe(0)
  })

  // The acknowledgement is the record that matters when something is missing,
  // so nobody can give it on somebody else's behalf.
  it('refuses somebody else confirming it', async () => {
    await giveOut()
    const mine = await request(app).get(`${api}/assets/me`).set(auth(empToken))
    const id = mine.body.data[0].assignmentId

    const res = await request(app).post(`${api}/assets/assignments/${id}/acknowledge`)
      .set(auth(otherEmpToken))
    expect(res.status).toBe(404)
  })

  it('refuses an admin confirming on their behalf', async () => {
    await giveOut()
    const mine = await request(app).get(`${api}/assets/me`).set(auth(empToken))
    const id = mine.body.data[0].assignmentId

    const res = await request(app).post(`${api}/assets/assignments/${id}/acknowledge`)
      .set(auth(hrToken))
    expect(res.status).toBe(403)
  })

  it('refuses a second confirmation', async () => {
    await giveOut()
    const mine = await request(app).get(`${api}/assets/me`).set(auth(empToken))
    const id = mine.body.data[0].assignmentId
    await request(app).post(`${api}/assets/assignments/${id}/acknowledge`)
      .set(auth(empToken)).expect(200)

    const again = await request(app).post(`${api}/assets/assignments/${id}/acknowledge`)
      .set(auth(empToken))
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ALREADY_ACKNOWLEDGED')
  })

  it('shows an employee only their own', async () => {
    await giveOut()
    const theirs = await request(app).get(`${api}/assets/me`).set(auth(otherEmpToken))
    expect(theirs.body.data).toHaveLength(0)
  })
})

describe('Retiring and deleting', () => {
  it('retires one that is back on the shelf', async () => {
    const asset = await register()
    const res = await request(app).post(`${api}/assets/${asset.body.id}/retire`)
      .set(auth(hrToken)).send({ retiredReason: 'Beyond economical repair' })
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('RETIRED')
  })

  // Otherwise the register would show nobody responsible for something that is
  // still out there.
  it('refuses to retire one somebody is holding', async () => {
    const assetId = await giveOut()
    const res = await request(app).post(`${api}/assets/${assetId}/retire`)
      .set(auth(hrToken)).send({ retiredReason: 'Old' })
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ASSET_STILL_ASSIGNED')
  })

  it('refuses to assign a retired asset', async () => {
    const asset = await register()
    await request(app).post(`${api}/assets/${asset.body.id}/retire`)
      .set(auth(hrToken)).send({ retiredReason: 'Sold' }).expect(200)

    const res = await assign(asset.body.id)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ASSET_RETIRED')
  })

  it('deletes one nobody has ever held', async () => {
    const asset = await register()
    const res = await request(app).delete(`${api}/assets/${asset.body.id}`).set(auth(hrToken))
    expect(res.status).toBe(200)
  })

  // Deleting it would take the record of who held it with it.
  it('refuses to delete one with history, and says to retire it', async () => {
    const assetId = await giveOut()
    await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'GOOD' }).expect(200)

    const res = await request(app).delete(`${api}/assets/${assetId}`).set(auth(hrToken))
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('ASSET_HAS_HISTORY')
  })
})

describe('The leaving checklist', () => {
  it('lists what one person still holds', async () => {
    await giveOut()
    const res = await request(app).get(`${api}/employees/${employeeId}/assets`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.outstanding).toBe(1)
    expect(res.body.data[0]).toMatchObject({ tag: 'DEN-LAP-001', returnedOn: null })
  })

  it('drops an item once it is back', async () => {
    const assetId = await giveOut()
    await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'GOOD' }).expect(200)

    const res = await request(app).get(`${api}/employees/${employeeId}/assets`).set(auth(hrToken))
    expect(res.body.outstanding).toBe(0)
    expect(res.body.data).toHaveLength(0)
  })

  it('can show everything they have ever held', async () => {
    const assetId = await giveOut()
    await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'GOOD' }).expect(200)

    const res = await request(app)
      .get(`${api}/employees/${employeeId}/assets?includeReturned=true`).set(auth(hrToken))
    expect(res.body.data).toHaveLength(1)
    expect(res.body.outstanding).toBe(0)
  })
})

describe('Who can do what', () => {
  it('refuses a Department Admin registering, assigning or taking back', async () => {
    const asset = await register()
    expect((await register({ tag: 'DEN-LAP-009' }, deptToken)).status).toBe(403)
    expect((await assign(asset.body.id, {}, deptToken)).status).toBe(403)
    expect(
      (await request(app).post(`${api}/assets/${asset.body.id}/retire`)
        .set(auth(deptToken)).send({ retiredReason: 'no' })).status,
    ).toBe(403)
  })

  // Read-only, and only what their own people hold — not the pool of spares.
  it('shows a Department Admin their team’s assets and nothing else', async () => {
    const assetId = await giveOut() // held by the Tech employee
    const spare = await register({ tag: 'DEN-LAP-050', name: 'Spare laptop' })

    const tech = await request(app).get(`${api}/assets`).set(auth(deptToken))
    expect(tech.body.data.map((a: { id: string }) => a.id)).toEqual([assetId])

    const sales = await request(app).get(`${api}/assets`).set(auth(otherDeptToken))
    expect(sales.body.data).toHaveLength(0)

    // The unassigned spare belongs to nobody, so no department sees it.
    expect(tech.body.data.map((a: { id: string }) => a.id)).not.toContain(spare.body.id)
  })

  it('refuses a Department Admin another team’s leaving checklist', async () => {
    const res = await request(app).get(`${api}/employees/${otherEmployeeId}/assets`)
      .set(auth(deptToken))
    expect(res.status).toBe(403)
  })

  it('lets a Department Admin read their own team’s checklist', async () => {
    await giveOut()
    const res = await request(app).get(`${api}/employees/${employeeId}/assets`)
      .set(auth(deptToken))
    expect(res.status).toBe(200)
    expect(res.body.outstanding).toBe(1)
  })

  it('refuses an employee the register', async () => {
    const res = await request(app).get(`${api}/assets`).set(auth(empToken))
    expect(res.status).toBe(403)
  })

  it('refuses an employee another person’s checklist', async () => {
    const res = await request(app).get(`${api}/employees/${otherEmployeeId}/assets`)
      .set(auth(empToken))
    expect(res.status).toBe(403)
  })

  it('lets a Super Admin do everything HR can', async () => {
    const res = await register({ tag: 'DEN-LAP-100' }, superToken)
    expect(res.status).toBe(201)
  })

  it('records registering, assigning and returning in the audit trail', async () => {
    const assetId = await giveOut()
    await request(app).post(`${api}/assets/${assetId}/return`).set(auth(hrToken))
      .send({ returnedOn: '2026-10-15', returnCondition: 'GOOD' }).expect(200)

    const actions = (await prisma.auditLog.findMany({
      where: { entityType: 'Asset' }, select: { action: true },
    })).map((a) => a.action)
    expect(actions).toEqual(expect.arrayContaining(['asset.create', 'asset.assign', 'asset.return']))
  })
})

describe('Finding things', () => {
  it('narrows by status, kind and search', async () => {
    const assetId = await giveOut()
    await register({ tag: 'DEN-ACC-010', name: 'Canva seat', kind: 'DIGITAL' }).expect(201)

    const assigned = await request(app).get(`${api}/assets?status=ASSIGNED`).set(auth(hrToken))
    expect(assigned.body.data.map((a: { id: string }) => a.id)).toEqual([assetId])

    const available = await request(app).get(`${api}/assets?status=AVAILABLE`).set(auth(hrToken))
    expect(available.body.data).toHaveLength(1)

    const digital = await request(app).get(`${api}/assets?kind=DIGITAL`).set(auth(hrToken))
    expect(digital.body.data).toHaveLength(1)

    const search = await request(app).get(`${api}/assets?search=canva`).set(auth(hrToken))
    expect(search.body.data).toHaveLength(1)
  })

  it('narrows to what one person holds', async () => {
    const assetId = await giveOut()
    const res = await request(app).get(`${api}/assets?employeeId=${employeeId}`).set(auth(hrToken))
    expect(res.body.data.map((a: { id: string }) => a.id)).toEqual([assetId])
  })
})
