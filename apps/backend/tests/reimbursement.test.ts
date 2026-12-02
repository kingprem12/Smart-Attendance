/**
 * Reimbursement (DENDO, 2026-10-16).
 *
 * The cases that matter are the ones that would be quiet if wrong: a bill not
 * actually required above the threshold, a claim cancellable after it was
 * approved, somebody else's bill attached to a claim, a Department Admin
 * reading what the company owes, and a claim marked paid without ever being
 * approved.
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
let empToken = ''
let otherEmpToken = ''
let employeeId = ''
let otherEmployeeId = ''
let travelId = ''

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Development' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'DA', email: 'da@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: dept.id },
    ],
  })

  const mk = async (email: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Ragavi', lastName: 'Ravikumar', email, passwordHash,
        designation: 'Technical Intern', joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  employeeId = await mk('emp@test.local')
  otherEmployeeId = await mk('other@test.local')

  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  deptToken = await login('admin', 'da@test.local')
  empToken = await login('employee', 'emp@test.local')
  otherEmpToken = await login('employee', 'other@test.local')
})

afterAll(async () => { await prisma.$disconnect() })

beforeEach(async () => {
  await prisma.reimbursementClaim.deleteMany({})
  await prisma.expenseCategory.deleteMany({})
  await prisma.fileObject.deleteMany({})
  await prisma.systemSetting.deleteMany({ where: { key: 'reimbursementReceiptRequiredAbove' } })
  travelId = (
    await request(app).post(`${api}/reimbursement/categories`).set(auth(hrToken))
      .send({ name: 'Travel', displayOrder: 1 })
  ).body.id
})

/** A bill already uploaded, as the upload endpoint would have left it. */
const uploadedReceipt = async (ownerId = employeeId, key = 'reimbursement_receipt/x.pdf') =>
  (await prisma.fileObject.create({
    data: {
      storageKey: `${key}-${Math.random()}`,
      originalName: 'bill.pdf', mimeType: 'application/pdf', sizeBytes: 1024,
      visibility: 'PRIVATE', uploadedByType: 'EMPLOYEE', uploadedById: ownerId,
    },
  })).id

const claim = (body: Record<string, unknown>, token = empToken) =>
  request(app).post(`${api}/reimbursement/claims`).set(auth(token)).send(body)

const smallClaim = (token = empToken) =>
  claim(
    { categoryId: travelId, description: 'Auto to the client office', amount: 80, spentOn: '2026-10-10' },
    token,
  )

describe('Expense categories — HR owns the list', () => {
  it('creates, renames and removes one', async () => {
    const created = await request(app).post(`${api}/reimbursement/categories`).set(auth(hrToken))
      .send({ name: 'Equipment' })
    expect(created.status).toBe(201)

    const renamed = await request(app).patch(`${api}/reimbursement/categories/${created.body.id}`)
      .set(auth(hrToken)).send({ name: 'Equipment & Tools' })
    expect(renamed.body.name).toBe('Equipment & Tools')

    await request(app).delete(`${api}/reimbursement/categories/${created.body.id}`)
      .set(auth(hrToken)).expect(200)
  })

  it('refuses a duplicate name', async () => {
    const again = await request(app).post(`${api}/reimbursement/categories`).set(auth(hrToken))
      .send({ name: 'Travel' })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('CATEGORY_NAME_TAKEN')
  })

  // The employee picks from this, so a retired category must not be offered —
  // but HR still needs to see it to bring it back.
  it('hides a retired category from the employee and keeps it for HR', async () => {
    await request(app).patch(`${api}/reimbursement/categories/${travelId}`).set(auth(hrToken))
      .send({ isActive: false }).expect(200)

    const forEmployee = await request(app).get(`${api}/reimbursement/categories`).set(auth(empToken))
    expect(forEmployee.body).toHaveLength(0)

    const forHr = await request(app).get(`${api}/reimbursement/categories`).set(auth(hrToken))
    expect(forHr.body).toHaveLength(1)
  })

  it('refuses a claim filed under a retired category', async () => {
    await request(app).patch(`${api}/reimbursement/categories/${travelId}`).set(auth(hrToken))
      .send({ isActive: false }).expect(200)

    const res = await smallClaim()
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('CATEGORY_RETIRED')
  })

  // Deleting it mid-review would leave HR deciding against something that no
  // longer exists.
  it('refuses to delete a category with a claim still awaiting a decision', async () => {
    await smallClaim().expect(201)
    const res = await request(app).delete(`${api}/reimbursement/categories/${travelId}`)
      .set(auth(hrToken))
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('CATEGORY_HAS_OPEN_CLAIMS')
  })

  it('allows the delete once the claim is decided, and the claim keeps the name', async () => {
    const filed = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    await request(app).delete(`${api}/reimbursement/categories/${travelId}`)
      .set(auth(hrToken)).expect(200)

    const after = await request(app).get(`${api}/reimbursement/claims/${filed.body.id}`)
      .set(auth(hrToken))
    expect(after.body.category).toBe('Travel')
    expect(after.body.categoryId).toBeNull()
  })

  it('refuses an employee creating a category', async () => {
    const res = await request(app).post(`${api}/reimbursement/categories`).set(auth(empToken))
      .send({ name: 'Mine' })
    expect(res.status).toBe(403)
  })
})

describe('Filing a claim', () => {
  it('records the category, what it was spent on, the amount and the date', async () => {
    const res = await smallClaim()
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({
      category: 'Travel',
      description: 'Auto to the client office',
      amount: 80,
      spentOn: '2026-10-10',
      status: 'PENDING',
    })
  })

  // DENDO's rule: above 100, a bill is mandatory (2026-10-15).
  it('requires a bill above the threshold and not at or below it', async () => {
    const below = await claim({
      categoryId: travelId, description: 'Tea for the team', amount: 100, spentOn: '2026-10-10',
    })
    expect(below.status).toBe(201)

    const above = await claim({
      categoryId: travelId, description: 'Train fare', amount: 100.01, spentOn: '2026-10-10',
    })
    expect(above.status).toBe(422)
    expect(above.body.code).toBe('RECEIPT_REQUIRED')
  })

  it('accepts a large claim once the bill is attached — there is no maximum', async () => {
    const receiptFileId = await uploadedReceipt()
    const res = await claim({
      categoryId: travelId, description: 'Laptop for the new intern',
      amount: 68_000, spentOn: '2026-10-09', receiptFileId,
    })
    expect(res.status).toBe(201)
    expect(res.body.amount).toBe(68_000)
    expect(res.body.receiptName).toBe('bill.pdf')
  })

  it('follows the threshold when HR moves it', async () => {
    await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ reimbursementReceiptRequiredAbove: 0 }).expect(200)

    const res = await claim({
      categoryId: travelId, description: 'One rupee', amount: 1, spentOn: '2026-10-10',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('RECEIPT_REQUIRED')
  })

  it('refuses another employee’s bill', async () => {
    const theirs = await uploadedReceipt(otherEmployeeId)
    const res = await claim({
      categoryId: travelId, description: 'Not mine', amount: 500, spentOn: '2026-10-10',
      receiptFileId: theirs,
    })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('RECEIPT_NOT_YOURS')
  })

  it('refuses a bill already attached to another claim', async () => {
    const receiptFileId = await uploadedReceipt()
    await claim({
      categoryId: travelId, description: 'First', amount: 500, spentOn: '2026-10-10', receiptFileId,
    }).expect(201)

    const again = await claim({
      categoryId: travelId, description: 'Second', amount: 600, spentOn: '2026-10-10', receiptFileId,
    })
    expect(again.status).toBe(422)
    expect(again.body.code).toBe('RECEIPT_ALREADY_USED')
  })

  it('refuses a file that was not uploaded as a bill', async () => {
    const certificate = await uploadedReceipt(employeeId, 'medical_certificate/c.pdf')
    const res = await claim({
      categoryId: travelId, description: 'Wrong file', amount: 500, spentOn: '2026-10-10',
      receiptFileId: certificate,
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NOT_A_RECEIPT')
  })

  it('refuses a date in the future', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    const res = await claim({
      categoryId: travelId, description: 'Next week’s trip', amount: 50, spentOn: tomorrow,
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('SPENT_ON_IN_FUTURE')
  })

  it('refuses zero and negative amounts', async () => {
    for (const amount of [0, -100]) {
      const res = await claim({
        categoryId: travelId, description: 'Nothing', amount, spentOn: '2026-10-10',
      })
      expect(res.status).toBe(422)
    }
  })

  it('refuses an admin filing a claim', async () => {
    const res = await smallClaim(hrToken)
    expect(res.status).toBe(403)
  })
})

describe('Deciding and paying', () => {
  it('approves, then records the payment as a separate step', async () => {
    const filed = await smallClaim()
    const approved = await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' })
    expect(approved.body.status).toBe('APPROVED')
    expect(approved.body.paidAt).toBeNull()

    const paid = await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/pay`)
      .set(auth(hrToken)).send({ paymentMode: 'UPI', paymentNote: 'Oct batch' })
    expect(paid.body.status).toBe('PAID')
    expect(paid.body.paymentMode).toBe('UPI')
    expect(paid.body.paidAt).not.toBeNull()
  })

  // Paying something nobody approved would put money out with no decision on
  // record.
  it('refuses to mark an undecided claim paid', async () => {
    const filed = await smallClaim()
    const res = await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/pay`)
      .set(auth(hrToken)).send({})
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('CLAIM_NOT_APPROVED')
  })

  it('refuses to pay a rejected claim, and to pay twice', async () => {
    const rejected = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${rejected.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT', rejectionReason: 'No bill' }).expect(200)
    expect(
      (await request(app).post(`${api}/reimbursement/claims/${rejected.body.id}/pay`)
        .set(auth(hrToken)).send({})).status,
    ).toBe(409)

    const paid = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${paid.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    await request(app).post(`${api}/reimbursement/claims/${paid.body.id}/pay`)
      .set(auth(hrToken)).send({}).expect(200)
    const again = await request(app).post(`${api}/reimbursement/claims/${paid.body.id}/pay`)
      .set(auth(hrToken)).send({})
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ALREADY_PAID')
  })

  it('requires a reason when rejecting', async () => {
    const filed = await smallClaim()
    const res = await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT' })
    expect(res.status).toBe(422)
  })

  it('tells the employee the outcome', async () => {
    const filed = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const notes = await prisma.notification.findMany({ where: { employeeId } })
    expect(notes.map((n) => n.type)).toContain('REIMBURSEMENT_DECISION')
  })

  it('refuses a second decision', async () => {
    const filed = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    const again = await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT', rejectionReason: 'Changed my mind' })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('CLAIM_ALREADY_DECIDED')
  })

  it('records the decision and the payment in the audit trail', async () => {
    const filed = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/pay`)
      .set(auth(hrToken)).send({}).expect(200)

    const actions = (await prisma.auditLog.findMany({
      where: { entityType: 'ReimbursementClaim' }, select: { action: true },
    })).map((a) => a.action)
    expect(actions).toContain('reimbursement.claim.create')
    expect(actions).toContain('reimbursement.claim.approve')
    expect(actions).toContain('reimbursement.claim.pay')
  })
})

describe('Withdrawing a claim', () => {
  it('lets the employee withdraw one still awaiting a decision', async () => {
    const filed = await smallClaim()
    const res = await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/cancel`)
      .set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('CANCELLED')
  })

  // The same rule as leave: a decision cannot be cancelled out from under HR.
  it('refuses once it has been decided', async () => {
    const filed = await smallClaim()
    await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const res = await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/cancel`)
      .set(auth(empToken))
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('CLAIM_ALREADY_DECIDED')
  })

  it('refuses one employee withdrawing another’s', async () => {
    const filed = await smallClaim()
    const res = await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/cancel`)
      .set(auth(otherEmpToken))
    expect(res.status).toBe(404)
  })
})

describe('Who can see claims', () => {
  // A claim says what somebody spent and what the company owes them — the same
  // line payroll draws.
  it.each([
    ['GET', '/reimbursement/claims'],
    ['GET', '/reimbursement/claims/totals'],
  ])('refuses a Department Admin on %s %s', async (_method, path) => {
    const res = await request(app).get(`${api}${path}`).set(auth(deptToken))
    expect(res.status).toBe(403)
  })

  it('refuses a Department Admin deciding or paying', async () => {
    const filed = await smallClaim()
    expect(
      (await request(app).patch(`${api}/reimbursement/claims/${filed.body.id}/decision`)
        .set(auth(deptToken)).send({ decision: 'APPROVE' })).status,
    ).toBe(403)
    expect(
      (await request(app).post(`${api}/reimbursement/claims/${filed.body.id}/pay`)
        .set(auth(deptToken)).send({})).status,
    ).toBe(403)
  })

  it('refuses a Department Admin reading one of their own team’s claims', async () => {
    const filed = await smallClaim()
    const res = await request(app).get(`${api}/reimbursement/claims/${filed.body.id}`)
      .set(auth(deptToken))
    expect(res.status).toBe(403)
  })

  it('shows an employee only their own', async () => {
    await smallClaim().expect(201)
    await smallClaim(otherEmpToken).expect(201)

    const mine = await request(app).get(`${api}/reimbursement/claims`).set(auth(empToken))
    expect(mine.body.data).toHaveLength(1)
    expect(mine.body.data[0].employeeId).toBe(employeeId)
  })

  it('never lets an employee ask about somebody else', async () => {
    await smallClaim(otherEmpToken).expect(201)
    const res = await request(app)
      .get(`${api}/reimbursement/claims?employeeId=${otherEmployeeId}`).set(auth(empToken))
    expect(res.body.data).toHaveLength(0)
  })

  it('gives HR everybody’s, filterable by person and status', async () => {
    await smallClaim().expect(201)
    const theirs = await smallClaim(otherEmpToken)
    await request(app).patch(`${api}/reimbursement/claims/${theirs.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const all = await request(app).get(`${api}/reimbursement/claims`).set(auth(hrToken))
    expect(all.body.meta.total).toBe(2)
    expect(all.body.pendingCount).toBe(1)

    const byPerson = await request(app)
      .get(`${api}/reimbursement/claims?employeeId=${otherEmployeeId}`).set(auth(hrToken))
    expect(byPerson.body.data).toHaveLength(1)

    const pending = await request(app)
      .get(`${api}/reimbursement/claims?status=PENDING`).set(auth(hrToken))
    expect(pending.body.data).toHaveLength(1)
  })

  it('refuses one employee another’s claim with a 404, not a 403', async () => {
    const filed = await smallClaim()
    const res = await request(app).get(`${api}/reimbursement/claims/${filed.body.id}`)
      .set(auth(otherEmpToken))
    expect(res.status).toBe(404)
  })
})

describe('Totals', () => {
  it('adds up what is waiting, approved and paid', async () => {
    const a = await claim({
      categoryId: travelId, description: 'Auto', amount: 80, spentOn: '2026-10-10',
    })
    const b = await claim({
      categoryId: travelId, description: 'Bus', amount: 20, spentOn: '2026-10-11',
    })
    const c = await claim({
      categoryId: travelId, description: 'Train', amount: 50, spentOn: '2026-10-12',
    })
    await request(app).patch(`${api}/reimbursement/claims/${b.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    await request(app).patch(`${api}/reimbursement/claims/${c.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    await request(app).post(`${api}/reimbursement/claims/${c.body.id}/pay`)
      .set(auth(hrToken)).send({}).expect(200)

    const totals = await request(app).get(`${api}/reimbursement/claims/totals`).set(auth(hrToken))
    expect(totals.body.pending).toEqual({ count: 1, amount: 80 })
    expect(totals.body.approved).toEqual({ count: 1, amount: 20 })
    expect(totals.body.paid).toEqual({ count: 1, amount: 50 })
    expect(a.body.id).toBeTruthy()
  })

  it('gives an employee only their own totals', async () => {
    await smallClaim().expect(201)
    await smallClaim(otherEmpToken).expect(201)

    const mine = await request(app).get(`${api}/reimbursement/claims/totals`).set(auth(empToken))
    expect(mine.body.pending).toEqual({ count: 1, amount: 80 })
  })
})
