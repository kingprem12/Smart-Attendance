/**
 * The payroll run (DENDO, 2026-10-22).
 *
 * The rules pinned hardest are the ones that would cost money if they broke:
 * two runs for one month, an approval by somebody who should not, a figure
 * that moved after approval, and an override with no reason behind it.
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
let employeeId = ''
let internId = ''
let basicSalaryId = ''
let basicStipendId = ''
let hraId = ''
let tdsId = ''

const MONTH = '2026-09'

/** A run opened fresh for a month nobody else is using. */
const openRun = async (month = MONTH, body: Record<string, unknown> = {}) =>
  request(app).post(`${api}/payroll/runs`).set(auth(hrToken)).send({
    month, payDate: `${month}-30`, workingDays: 26, ...body,
  })

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Development' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      {
        name: 'DA', email: 'da@test.local', passwordHash,
        role: 'DEPARTMENT_ADMIN', departmentId: dept.id,
      },
    ],
  })

  const mk = async (email: string, type: 'EMPLOYEE' | 'INTERN', name: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: name, lastName: 'K', email, passwordHash, type,
        designation: type === 'INTERN' ? 'Intern' : 'Engineer',
        joiningDate: new Date('2026-01-01'),
        departmentHistory: {
          create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') },
        },
      },
    })).id

  employeeId = await mk('asha@test.local', 'EMPLOYEE', 'Asha')
  internId = await mk('ravi@test.local', 'INTERN', 'Ravi')

  // Monday–Saturday, so the register has a working week to resolve against.
  await prisma.workWeekRule.createMany({
    data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      dayOfWeek, isWorkingDay: dayOfWeek !== 0, effectiveFrom: new Date('2026-01-01'),
    })),
  })

  const components = await prisma.$transaction([
    prisma.payComponent.create({
      data: { name: 'Basic Salary', type: 'EARNING', calculation: 'PERCENT_OF_GROSS',
        defaultValue: 100, appliesTo: 'EMPLOYEE', displayOrder: 1 },
    }),
    prisma.payComponent.create({
      data: { name: 'Basic Stipend', type: 'EARNING', calculation: 'PERCENT_OF_GROSS',
        defaultValue: 100, appliesTo: 'INTERN', displayOrder: 1 },
    }),
    prisma.payComponent.create({
      data: { name: 'House Rent Allowance', type: 'EARNING', defaultValue: 0, displayOrder: 2 },
    }),
    prisma.payComponent.create({
      data: { name: 'TDS', type: 'DEDUCTION', defaultValue: 0, displayOrder: 9 },
    }),
  ])
  ;[basicSalaryId, basicStipendId, hraId, tdsId] = components.map((c) => c.id)

  const login = async (kind: 'admin' | 'employee', email: string) =>
    (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
      .body.accessToken as string
  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  deptToken = await login('admin', 'da@test.local')
  empToken = await login('employee', 'asha@test.local')

  // A full-timer on 26,000 with a salary; an intern on 10,000 with a stipend.
  // Different breakdowns, which is the point of structures.
  const fte = await request(app).post(`${api}/payroll/structures`).set(auth(hrToken)).send({
    name: 'DENDO Full-time', appliesTo: 'EMPLOYEE',
    lines: [
      { componentId: basicSalaryId, calculation: 'PERCENT_OF_GROSS', value: 100 },
      { componentId: tdsId, value: 1000 },
    ],
  })
  const intern = await request(app).post(`${api}/payroll/structures`).set(auth(hrToken)).send({
    name: 'DENDO Intern', appliesTo: 'INTERN',
    lines: [{ componentId: basicStipendId, calculation: 'PERCENT_OF_GROSS', value: 100 }],
  })

  await request(app).put(`${api}/payroll/salaries/${employeeId}`).set(auth(hrToken))
    .send({ monthlyGross: 26000, effectiveFrom: '2026-01-01', structureId: fte.body.id })
  await request(app).put(`${api}/payroll/salaries/${internId}`).set(auth(hrToken))
    .send({ monthlyGross: 10000, effectiveFrom: '2026-01-01', structureId: intern.body.id })
})

afterAll(async () => { await prisma.$disconnect() })

/** Leaves no live run behind, so each block starts from a clean month. */
const cancelAll = async () => {
  const runs = await prisma.payrollRun.findMany({ where: { status: { not: 'CANCELLED' } } })
  for (const run of runs) {
    await prisma.payrollRun.update({
      where: { id: run.id },
      data: { status: 'CANCELLED', cancelReason: 'test teardown' },
    })
  }
}

describe('opening a run', () => {
  afterAll(cancelAll)

  it('builds a line for everybody active, from their own structure', async () => {
    const created = await openRun()
    expect(created.status).toBe(201)
    expect(created.body.reference).toBe('PR-2026-09-001')
    expect(created.body.status).toBe('DRAFT')
    expect(created.body.month).toBe('2026-09')
    expect(created.body.frequency).toBe('MONTHLY')
    expect(created.body.lines).toHaveLength(2)

    const asha = created.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha'))
    const ravi = created.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Ravi'))

    // A full-timer has a salary and no stipend; an intern the reverse.
    expect(asha.components.map((c: { name: string }) => c.name))
      .toEqual(['Basic Salary', 'TDS'])
    expect(ravi.components.map((c: { name: string }) => c.name)).toEqual(['Basic Stipend'])
    expect(asha.employeeType).toBe('EMPLOYEE')
    expect(ravi.employeeType).toBe('INTERN')
  })

  it('works the money out: gross, deductions and net', async () => {
    const run = await request(app).get(`${api}/payroll/runs`).set(auth(hrToken))
    const detail = await request(app)
      .get(`${api}/payroll/runs/${run.body[0].id}`).set(auth(hrToken))
    const asha = detail.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha'))

    expect(asha.monthlyGross).toBe(26000)
    expect(asha.grossEarnings).toBe(26000)
    expect(asha.otherDeductions).toBe(1000)
    expect(asha.lopAmount).toBe(0)
    expect(asha.netPay).toBe(25000)
    expect(detail.body.totalNet).toBe(25000 + 10000)
  })

  it('carries the month’s working days onto every line', async () => {
    const run = (await request(app).get(`${api}/payroll/runs`).set(auth(hrToken))).body[0]
    expect(run.workingDays).toBe(26)
    const detail = await request(app).get(`${api}/payroll/runs/${run.id}`).set(auth(hrToken))
    for (const line of detail.body.lines) expect(line.workingDays).toBe(26)
  })

  // Being paid twice for one month is the expensive failure in a payroll
  // module, so it is refused at the run, not at the payslip.
  it('REFUSES A SECOND LIVE RUN FOR THE SAME MONTH', async () => {
    const again = await openRun()
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('RUN_EXISTS')
    expect(again.body.message).toContain('PR-2026-09-001')
  })

  // The existence check and the insert are two statements, so an impatient
  // double-click could slip between them. A partial unique index in the
  // database closes it; being paid twice for one month is the expensive
  // failure here (2026-10-22).
  it('REFUSES A SECOND RUN EVEN WHEN BOTH REQUESTS ARRIVE AT ONCE', async () => {
    await cancelAll()
    const [first, second] = await Promise.all([openRun('2026-03'), openRun('2026-03')])

    const statuses = [first.status, second.status].sort()
    expect(statuses).toEqual([201, 409])

    const live = await prisma.payrollRun.count({
      where: { month: new Date('2026-03-01T00:00:00.000Z'), status: { not: 'CANCELLED' } },
    })
    expect(live).toBe(1)
  })

  it('allows a run for a different month', async () => {
    const other = await openRun('2026-08')
    expect(other.status).toBe(201)
    expect(other.body.reference).toBe('PR-2026-08-001')
  })

  it('refuses working days of zero, rather than dividing by it later', async () => {
    const bad = await openRun('2026-07', { workingDays: 0 })
    expect(bad.status).toBe(422)
  })

  it('is refused to a Department Admin and to an employee', async () => {
    expect((await request(app).get(`${api}/payroll/runs`).set(auth(deptToken))).status).toBe(403)
    expect((await request(app).get(`${api}/payroll/runs`).set(auth(empToken))).status).toBe(403)
  })
})

describe('a cancelled run frees the month', () => {
  afterAll(cancelAll)

  it('cancels with a reason and lets another run open', async () => {
    const first = await openRun()
    const cancelled = await request(app)
      .post(`${api}/payroll/runs/${first.body.id}/cancel`)
      .set(auth(hrToken))
      .send({ reason: 'Working days were wrong' })
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.status).toBe('CANCELLED')
    expect(cancelled.body.cancelReason).toBe('Working days were wrong')

    const second = await openRun()
    expect(second.status).toBe(201)
    // The cancelled run's number is NOT reused: two runs must never share a
    // reference, because that reference is printed on payslips. Asserted as
    // "advances past it" rather than a fixed number, since how many runs the
    // month has already seen depends on what ran before.
    expect(second.body.reference).not.toBe(first.body.reference)
    expect(second.body.reference).toMatch(/^PR-2026-09-\d{3}$/)
    const numberOf = (reference: string) => Number(reference.slice(-3))
    expect(numberOf(second.body.reference)).toBeGreaterThan(numberOf(first.body.reference))
  })

  it('refuses a cancellation with no reason', async () => {
    const run = (await request(app).get(`${api}/payroll/runs`).set(auth(hrToken))).body[0]
    const refused = await request(app)
      .post(`${api}/payroll/runs/${run.id}/cancel`).set(auth(hrToken)).send({})
    expect(refused.status).toBe(422)
  })
})

describe('HR correcting a line', () => {
  let runId = ''
  let ashaLineId = ''

  beforeAll(async () => {
    await cancelAll()
    const run = await openRun()
    runId = run.body.id
    ashaLineId = run.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha')).id
  })
  afterAll(cancelAll)

  it('REFUSES A CHANGE WITH NO REASON', async () => {
    const refused = await request(app)
      .patch(`${api}/payroll/run-lines/${ashaLineId}`)
      .set(auth(hrToken))
      .send({ lopDays: 2 })
    expect(refused.status).toBe(422)
  })

  it('applies the change, recalculates, and records the before and after', async () => {
    const changed = await request(app)
      .patch(`${api}/payroll/run-lines/${ashaLineId}`)
      .set(auth(hrToken))
      .send({ lopDays: 2, reason: 'Two days unapproved absence, agreed with her lead' })
    expect(changed.status).toBe(200)

    const asha = changed.body.lines.find((l: { id: string }) => l.id === ashaLineId)
    // 26000 / 26 = 1000 a day; two days unpaid.
    expect(asha.lopDays).toBe(2)
    expect(asha.lopAmount).toBe(2000)
    expect(asha.payableDays).toBe(24)
    expect(asha.netPay).toBe(23000)

    expect(asha.overrides[0]).toMatchObject({
      field: 'lopDays',
      previousValue: '0',
      newValue: '2',
      reason: 'Two days unapproved absence, agreed with her lead',
    })
    expect(asha.overrides[0].at).toBeTruthy()
    expect(asha.overrides[0].changedByAdminId).toBeTruthy()
  })

  it('marks which figures were typed, so they read differently from the records', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const asha = detail.body.lines.find((l: { id: string }) => l.id === ashaLineId)
    expect(asha.overriddenFields).toContain('lopDays')
    expect(asha.overriddenFields).not.toContain('absentDays')
  })

  it('re-adds the run’s totals after a line changes', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    expect(detail.body.totalNet).toBe(23000 + 10000)
    expect(detail.body.totalLop).toBe(2000)
  })

  it('lets HR type a component’s amount for this month only', async () => {
    const changed = await request(app)
      .patch(`${api}/payroll/run-lines/${ashaLineId}`)
      .set(auth(hrToken))
      .send({
        components: [{ name: 'TDS', amount: 1500 }],
        reason: 'Revised TDS for the quarter',
      })
    expect(changed.status).toBe(200)
    const asha = changed.body.lines.find((l: { id: string }) => l.id === ashaLineId)
    const tds = asha.components.find((c: { name: string }) => c.name === 'TDS')
    expect(tds.amount).toBe(1500)
    expect(tds.isOverridden).toBe(true)
    expect(asha.netPay).toBe(26000 - 2000 - 1500)

    // The library default is untouched: this was one month's figure.
    const library = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    expect(library.body.find((c: { id: string }) => c.id === tdsId).defaultValue).toBe(0)
  })

  it('refuses a component that is not on that person’s payslip', async () => {
    const refused = await request(app)
      .patch(`${api}/payroll/run-lines/${ashaLineId}`)
      .set(auth(hrToken))
      .send({ components: [{ name: 'Basic Stipend', amount: 5000 }], reason: 'wrong line' })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('COMPONENT_NOT_ON_LINE')
  })

  it('says so when nothing actually differs', async () => {
    const refused = await request(app)
      .patch(`${api}/payroll/run-lines/${ashaLineId}`)
      .set(auth(hrToken))
      .send({ lopDays: 2, reason: 'no change at all' })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('NOTHING_CHANGED')
  })

  // The reason a recalculation exists is that attendance was corrected after
  // the run opened. It must not also undo HR's judgement on top of it.
  it('A RECALCULATION KEEPS WHAT HR TYPED AND REFRESHES THE REST', async () => {
    const recalculated = await request(app)
      .post(`${api}/payroll/runs/${runId}/recalculate`).set(auth(hrToken))
    expect(recalculated.status).toBe(200)
    const asha = recalculated.body.lines.find((l: { id: string }) => l.id === ashaLineId)
    expect(asha.lopDays).toBe(2)
    expect(asha.components.find((c: { name: string }) => c.name === 'TDS').amount).toBe(1500)
  })

  it('excludes somebody from the run with a reason, and drops them from the totals', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const raviLineId = detail.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Ravi')).id

    const excluded = await request(app)
      .patch(`${api}/payroll/run-lines/${raviLineId}`)
      .set(auth(hrToken))
      .send({ isExcluded: true, excludeReason: 'Paid separately', reason: 'Paid separately' })
    expect(excluded.status).toBe(200)
    const ravi = excluded.body.lines.find((l: { id: string }) => l.id === raviLineId)
    expect(ravi.isExcluded).toBe(true)
    expect(excluded.body.totalNet).toBe(22500)
  })
})

describe('changing the month’s working days', () => {
  let runId = ''

  beforeAll(async () => {
    await cancelAll()
    const run = await openRun()
    runId = run.body.id
  })
  afterAll(cancelAll)

  it('applies to everybody and re-prices every day of LOP', async () => {
    const line = (await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken)))
      .body.lines.find((l: { employeeName: string }) => l.employeeName.startsWith('Asha'))
    await request(app)
      .patch(`${api}/payroll/run-lines/${line.id}`)
      .set(auth(hrToken))
      .send({ lopDays: 1, reason: 'One unpaid day' })

    const changed = await request(app)
      .patch(`${api}/payroll/runs/${runId}`).set(auth(hrToken)).send({ workingDays: 20 })
    expect(changed.status).toBe(200)
    expect(changed.body.workingDays).toBe(20)

    const asha = changed.body.lines.find((l: { id: string }) => l.id === line.id)
    // The divisor moved from 26 to 20, so a day now costs 1300, not 1000.
    expect(asha.workingDays).toBe(20)
    expect(asha.lopAmount).toBe(1300)
  })

  it('leaves a person whose working days HR had set by hand', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const ravi = detail.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Ravi'))

    // A mid-month joiner: HR sets their own working days, with a reason.
    await request(app)
      .patch(`${api}/payroll/run-lines/${ravi.id}`)
      .set(auth(hrToken))
      .send({ workingDays: 12, reason: 'Joined on the 15th' })

    const changed = await request(app)
      .patch(`${api}/payroll/runs/${runId}`).set(auth(hrToken)).send({ workingDays: 25 })
    const after = changed.body.lines.find((l: { id: string }) => l.id === ravi.id)
    expect(after.workingDays).toBe(12)

    const asha = changed.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha'))
    expect(asha.workingDays).toBe(25)
  })
})

describe('review, approval and payment', () => {
  let runId = ''

  beforeAll(async () => {
    await cancelAll()
    const run = await openRun()
    runId = run.body.id
  })
  afterAll(cancelAll)

  it('refuses approval straight out of draft', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/approve`).set(auth(superToken))
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('NOT_REVIEWED')
  })

  it('HR reviews it', async () => {
    const reviewed = await request(app)
      .post(`${api}/payroll/runs/${runId}/review`).set(auth(hrToken))
    expect(reviewed.status).toBe(200)
    expect(reviewed.body.status).toBe('REVIEWED')
    expect(reviewed.body.reviewedAt).toBeTruthy()
  })

  // Separation of duties: the person who entered the figures is not the
  // person who signs them off (DENDO, 2026-10-22).
  it('REFUSES APPROVAL BY HR — ONLY A SUPER ADMIN MAY APPROVE', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/approve`).set(auth(hrToken))
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe('SUPER_ADMIN_ONLY')
  })

  it('an edit to a reviewed run sends it back to draft, flagged', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const line = detail.body.lines[0]
    const changed = await request(app)
      .patch(`${api}/payroll/run-lines/${line.id}`)
      .set(auth(hrToken))
      .send({ lopDays: 1, reason: 'Found an unpaid day after review' })
    expect(changed.body.status).toBe('DRAFT')
    expect(changed.body.needsReapproval).toBe(true)

    // Reviewed again, the flag clears.
    const reviewed = await request(app)
      .post(`${api}/payroll/runs/${runId}/review`).set(auth(hrToken))
    expect(reviewed.body.needsReapproval).toBe(false)
  })

  it('a Super Admin approves it', async () => {
    const approved = await request(app)
      .post(`${api}/payroll/runs/${runId}/approve`).set(auth(superToken))
    expect(approved.status).toBe(200)
    expect(approved.body.status).toBe('APPROVED')
    expect(approved.body.approvedAt).toBeTruthy()
    expect(approved.body.approvedByAdminId).toBeTruthy()
  })

  it('APPROVING DOES NOT MARK IT PAID', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    expect(detail.body.status).toBe('APPROVED')
    expect(detail.body.paidAt).toBeNull()
  })

  it('NO FIGURE MAY CHANGE ONCE APPROVED', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const line = detail.body.lines[0]

    const refusedLine = await request(app)
      .patch(`${api}/payroll/run-lines/${line.id}`)
      .set(auth(hrToken))
      .send({ lopDays: 5, reason: 'trying it on' })
    expect(refusedLine.status).toBe(409)
    expect(refusedLine.body.code).toBe('RUN_NOT_EDITABLE')

    const refusedDays = await request(app)
      .patch(`${api}/payroll/runs/${runId}`).set(auth(hrToken)).send({ workingDays: 10 })
    expect(refusedDays.status).toBe(409)

    const refusedRecalc = await request(app)
      .post(`${api}/payroll/runs/${runId}/recalculate`).set(auth(hrToken))
    expect(refusedRecalc.status).toBe(409)

    // And the figures really are where they were.
    const after = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    expect(after.body.lines[0].lopDays).toBe(line.lopDays)
    expect(after.body.totalNet).toBe(detail.body.totalNet)
  })

  it('refuses to mark it paid before the payslips exist', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/mark-paid`).set(auth(superToken))
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('PAYSLIPS_NOT_ISSUED')
  })

  it('only a Super Admin may cancel an approved run', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/cancel`).set(auth(hrToken))
      .send({ reason: 'not mine to cancel' })
    expect(refused.status).toBe(403)
  })
})

describe('what stops a run being approved', () => {
  afterAll(cancelAll)

  it('names the people whose lines cannot be paid', async () => {
    await cancelAll()
    // Somebody active with no salary recorded at all.
    const passwordHash = await bcrypt.hash(PASSWORD, 10)
    await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Unpaid', lastName: 'Person', email: 'unpaid@test.local',
        passwordHash, designation: 'New', joiningDate: new Date('2026-01-01'),
      },
    })

    const run = await openRun('2026-06')
    const problem = run.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Unpaid'))
    expect(problem.validationCodes).toContain('NO_SALARY')
    expect(problem.validationCodes).toContain('NO_BREAKDOWN')
    expect(run.body.blockingCount).toBe(1)

    await request(app).post(`${api}/payroll/runs/${run.body.id}/review`).set(auth(hrToken))
    const refused = await request(app)
      .post(`${api}/payroll/runs/${run.body.id}/approve`).set(auth(superToken))
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('RUN_HAS_PROBLEMS')
    expect(refused.body.message).toContain('Unpaid Person')

    // Excluded with a reason, the run can be approved.
    await request(app)
      .patch(`${api}/payroll/run-lines/${problem.id}`)
      .set(auth(hrToken))
      .send({ isExcluded: true, excludeReason: 'No salary agreed yet', reason: 'No salary yet' })
    await request(app).post(`${api}/payroll/runs/${run.body.id}/review`).set(auth(hrToken))
    const approved = await request(app)
      .post(`${api}/payroll/runs/${run.body.id}/approve`).set(auth(superToken))
    expect(approved.status).toBe(200)
  })
})

describe('the journal entry and the payslips', () => {
  let runId = ''
  let salariesAccountId = ''

  beforeAll(async () => {
    await cancelAll()
    // The accountant's own names, mapped onto the components.
    const salaries = await request(app).post(`${api}/payroll/accounts`).set(auth(hrToken))
      .send({ name: 'Salaries & Wages', code: '5001' })
    const taxes = await request(app).post(`${api}/payroll/accounts`).set(auth(hrToken))
      .send({ name: 'TDS Payable', code: '2101' })
    salariesAccountId = salaries.body.id

    await request(app).patch(`${api}/payroll/components/${basicSalaryId}`).set(auth(hrToken))
      .send({ accountId: salaries.body.id })
    await request(app).patch(`${api}/payroll/components/${basicStipendId}`).set(auth(hrToken))
      .send({ accountId: salaries.body.id })
    await request(app).patch(`${api}/payroll/components/${tdsId}`).set(auth(hrToken))
      .send({ accountId: taxes.body.id })

    const run = await openRun('2026-05')
    runId = run.body.id
  })
  afterAll(cancelAll)

  // Made with the run since 2026-10-26, not by a button after approval, so
  // the number is there while HR is still checking the figures.
  it('HAS ITS ENTRY FROM THE MOMENT THE RUN IS OPENED', async () => {
    const entry = await request(app)
      .get(`${api}/payroll/runs/${runId}/journal-entry`).set(auth(hrToken))
    expect(entry.status).toBe(200)
    expect(entry.body.reference).toMatch(/^JE-2026-05-\d{3}$/)
    expect(entry.body.isBalanced).toBe(true)

    const run = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    expect(run.body.status).toBe('DRAFT')
    expect(run.body.journalEntry.reference).toBe(entry.body.reference)
  })

  it('refuses payslips for a run that is not approved', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips`).set(auth(hrToken))
    expect(refused.status).toBe(409)
  })

  it('posts earnings as debits and deductions and net pay as credits', async () => {
    // Exclude the person with no salary, then review and approve.
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const unpaid = detail.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Unpaid'))
    if (unpaid) {
      await request(app).patch(`${api}/payroll/run-lines/${unpaid.id}`).set(auth(hrToken))
        .send({ isExcluded: true, excludeReason: 'No salary', reason: 'No salary' })
    }
    await request(app).post(`${api}/payroll/runs/${runId}/review`).set(auth(hrToken))
    const approved = await request(app)
      .post(`${api}/payroll/runs/${runId}/approve`).set(auth(superToken))
    expect(approved.status).toBe(200)

    const entry = await request(app)
      .get(`${api}/payroll/runs/${runId}/journal-entry`).set(auth(hrToken))
    expect(entry.status).toBe(200)
    expect(entry.body.reference).toBe('JE-2026-05-001')
    expect(entry.body.isBalanced).toBe(true)

    const byAccount = Object.fromEntries(
      entry.body.lines.map((l: { accountName: string; debit: number; credit: number }) =>
        [l.accountName, { debit: l.debit, credit: l.credit }]),
    )
    // Asha 26,000 salary + Ravi 10,000 stipend, both at Salaries & Wages.
    expect(byAccount['Salaries & Wages'].debit).toBe(36000)
    expect(byAccount['TDS Payable'].credit).toBe(1000)
    expect(byAccount['Salaries Payable'].credit).toBe(35000)
    expect(entry.body.totalDebit).toBe(entry.body.totalCredit)
  })

  it('names an unmapped component rather than guessing an account', async () => {
    // House Rent Allowance is in the library but mapped to nothing, so a
    // structure using it would post under a visible placeholder.
    const components = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    expect(components.body.find((c: { id: string }) => c.id === hraId).accountId).toBeNull()
  })

  it('exports the entry as a CSV the accountant can open', async () => {
    const csv = await request(app)
      .get(`${api}/payroll/runs/${runId}/journal-entry.csv`).set(auth(hrToken))
    expect(csv.status).toBe(200)
    expect(csv.headers['content-type']).toContain('text/csv')
    expect(csv.headers['content-disposition']).toContain('JE-2026-05-001.csv')
    expect(csv.text).toContain('"Salaries & Wages"')
    expect(csv.text.split('\n')[0]).toBe('Entry,Date,Account,Code,Debit,Credit,Narration')
  })

  it('GENERATES PAYSLIPS CARRYING BOTH REFERENCES', async () => {
    const generated = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips`).set(auth(hrToken))
    expect(generated.status).toBe(201)
    expect(generated.body.created).toBe(2)

    const payslip = await request(app)
      .get(`${api}/payroll/payslips/${generated.body.payslipIds[0]}`).set(auth(hrToken))
    expect(payslip.body.payrollRunReference).toMatch(/^PR-2026-05-\d{3}$/)
    expect(payslip.body.journalEntryReference).toBe('JE-2026-05-001')
    // A draft: approving the payroll is a decision about money, not about
    // what the employee may read.
    expect(payslip.body.status).toBe('DRAFT')
  })

  it('copies the run’s figures onto the payslip rather than recomputing them', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const asha = detail.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha'))

    const payslip = await request(app)
      .get(`${api}/payroll/payslips/${asha.payslipId}`).set(auth(hrToken))
    expect(payslip.body.totalEarnings).toBe(asha.grossEarnings)
    expect(payslip.body.totalDeductions).toBe(asha.totalDeductions)
    expect(payslip.body.netPay).toBe(asha.netPay)
    expect(payslip.body.attendance.workingDays).toBe(asha.workingDays)
    expect(payslip.body.attendance.paymentDays).toBe(asha.payableDays)
    expect(payslip.body.lines.map((l: { name: string }) => l.name))
      .toEqual(['Basic Salary', 'TDS'])
  })

  it('does not generate a second payslip on a second call', async () => {
    const again = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips`).set(auth(hrToken))
    expect(again.status).toBe(201)
    expect(again.body.created).toBe(0)
    expect(again.body.skipped).toHaveLength(2)
  })

  it('marks the run paid only once the payslips exist, and only by a Super Admin', async () => {
    const refusedByHr = await request(app)
      .post(`${api}/payroll/runs/${runId}/mark-paid`).set(auth(hrToken))
    expect(refusedByHr.status).toBe(403)

    const paid = await request(app)
      .post(`${api}/payroll/runs/${runId}/mark-paid`).set(auth(superToken))
    expect(paid.status).toBe(200)
    expect(paid.body.status).toBe('PAID')
    expect(paid.body.paidAt).toBeTruthy()
  })

  it('refuses to cancel a paid run', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/cancel`).set(auth(superToken))
      .send({ reason: 'too late' })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('RUN_PAID')
  })

  it('a LOP deduction appears as its own line, so the breakdown explains the net', async () => {
    await cancelAll()
    const run = await openRun('2026-04')
    const detail = run.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha'))
    await request(app).patch(`${api}/payroll/run-lines/${detail.id}`).set(auth(hrToken))
      .send({ lopDays: 3, reason: 'Three unpaid days' })

    for (const line of (await request(app).get(`${api}/payroll/runs/${run.body.id}`)
      .set(auth(hrToken))).body.lines) {
      if (line.validationCodes.length) {
        await request(app).patch(`${api}/payroll/run-lines/${line.id}`).set(auth(hrToken))
          .send({ isExcluded: true, excludeReason: 'No salary', reason: 'No salary' })
      }
    }
    await request(app).post(`${api}/payroll/runs/${run.body.id}/review`).set(auth(hrToken))
    await request(app).post(`${api}/payroll/runs/${run.body.id}/approve`).set(auth(superToken))
    await request(app).post(`${api}/payroll/runs/${run.body.id}/payslips`).set(auth(hrToken))

    const after = (await request(app).get(`${api}/payroll/runs/${run.body.id}`)
      .set(auth(hrToken))).body.lines.find((l: { employeeName: string }) =>
        l.employeeName.startsWith('Asha'))
    const payslip = await request(app)
      .get(`${api}/payroll/payslips/${after.payslipId}`).set(auth(hrToken))

    const lop = payslip.body.lines.find((l: { name: string }) => l.name === 'Loss of Pay')
    expect(lop).toBeTruthy()
    expect(lop.type).toBe('DEDUCTION')
    expect(lop.amount).toBe(3000)

    // And the breakdown really explains the net.
    const earnings = payslip.body.lines
      .filter((l: { type: string }) => l.type === 'EARNING')
      .reduce((t: number, l: { amount: number }) => t + l.amount, 0)
    const deductions = payslip.body.lines
      .filter((l: { type: string }) => l.type === 'DEDUCTION')
      .reduce((t: number, l: { amount: number }) => t + l.amount, 0)
    expect(earnings - deductions).toBe(payslip.body.netPay)
  })
})

/**
 * Seeing the payslip from the run (Raj, 2026-10-22).
 *
 * HR asked to be able to open the payslip from the run — for a DRAFT run as
 * well as an approved one — so a month can be checked before anything is
 * issued. The preview must be built by the same code as the real payslip, or
 * HR would be verifying something that is not what goes out; the last test
 * here is the one that pins that.
 */
describe('the payslip for one line of a run', () => {
  let runId = ''
  let ashaLineId = ''

  beforeAll(async () => {
    await cancelAll()
    const run = await openRun('2026-02')
    runId = run.body.id
    ashaLineId = run.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha')).id
  })
  afterAll(cancelAll)

  it('PREVIEWS THE PAYSLIP WHILE THE RUN IS STILL A DRAFT', async () => {
    const res = await request(app)
      .get(`${api}/payroll/run-lines/${ashaLineId}/payslip`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.isPreview).toBe(true)

    const payslip = res.body.payslip
    expect(payslip.employeeName).toMatch(/^Asha/)
    expect(payslip.month).toBe('2026-02')
    expect(payslip.payrollRunReference).toMatch(/^PR-2026-02-/)
    // The run is booked when it is opened, so the number is already there —
    // which is the whole point of previewing to check it (Raj, 2026-10-26).
    expect(payslip.journalEntryReference).toMatch(/^JE-2026-02-\d{3}$/)
    expect(payslip.lines.map((l: { name: string }) => l.name))
      .toEqual(['Basic Salary', 'TDS'])
    expect(payslip.netPay).toBe(25000)
  })

  it('PREVIEWING WRITES NOTHING', async () => {
    const before = await prisma.payslip.count()
    await request(app)
      .get(`${api}/payroll/run-lines/${ashaLineId}/payslip`).set(auth(hrToken))
    expect(await prisma.payslip.count()).toBe(before)

    const line = await prisma.payrollRunLine.findUnique({ where: { id: ashaLineId } })
    expect(line!.payslipId).toBeNull()
  })

  it('follows a correction, so what HR checks is what HR just changed', async () => {
    await request(app)
      .patch(`${api}/payroll/run-lines/${ashaLineId}`)
      .set(auth(hrToken))
      .send({ lopDays: 2, reason: 'Two unpaid days' })

    const res = await request(app)
      .get(`${api}/payroll/run-lines/${ashaLineId}/payslip`).set(auth(hrToken))
    const lop = res.body.payslip.lines.find((l: { name: string }) => l.name === 'Loss of Pay')
    expect(lop.amount).toBe(2000)
    expect(res.body.payslip.netPay).toBe(23000)
    expect(res.body.payslip.attendance.lossOfPayDays).toBe(2)
  })

  // The preview is only worth having if it is the same document.
  it('THE PREVIEW MATCHES THE PAYSLIP THAT IS ACTUALLY GENERATED', async () => {
    const preview = (await request(app)
      .get(`${api}/payroll/run-lines/${ashaLineId}/payslip`).set(auth(hrToken))).body.payslip

    for (const line of (await request(app).get(`${api}/payroll/runs/${runId}`)
      .set(auth(hrToken))).body.lines) {
      if (line.validationCodes.length) {
        await request(app).patch(`${api}/payroll/run-lines/${line.id}`).set(auth(hrToken))
          .send({ isExcluded: true, excludeReason: 'No salary', reason: 'No salary' })
      }
    }
    await request(app).post(`${api}/payroll/runs/${runId}/review`).set(auth(hrToken))
    await request(app).post(`${api}/payroll/runs/${runId}/approve`).set(auth(superToken))
    await request(app).post(`${api}/payroll/runs/${runId}/payslips`).set(auth(hrToken))

    const real = (await request(app)
      .get(`${api}/payroll/run-lines/${ashaLineId}/payslip`).set(auth(hrToken)))

    expect(real.body.isPreview).toBe(false)
    const issued = real.body.payslip
    expect(issued.netPay).toBe(preview.netPay)
    expect(issued.totalEarnings).toBe(preview.totalEarnings)
    expect(issued.totalDeductions).toBe(preview.totalDeductions)
    expect(issued.attendance).toEqual(preview.attendance)
    expect(issued.lines.map((l: { name: string; amount: number }) => [l.name, l.amount]))
      .toEqual(preview.lines.map((l: { name: string; amount: number }) => [l.name, l.amount]))
    expect(issued.journalEntryReference).toMatch(/^JE-2026-02-/)
    expect(issued.journalEntryReference).toBe(preview.journalEntryReference)
  })

  it('is refused to a Department Admin, like the rest of pay', async () => {
    const denied = await request(app)
      .get(`${api}/payroll/run-lines/${ashaLineId}/payslip`).set(auth(deptToken))
    expect(denied.status).toBe(403)
  })
})

/**
 * Issuing every payslip a run produced (Raj, 2026-10-23).
 *
 * Generating and issuing stay two acts — approval is a decision about money,
 * issuing is a decision about what the employee reads. But a run of fifty
 * should not be fifty clicks before anybody can see their payslip.
 */
describe('issuing the payslips for a whole run', () => {
  let runId = ''

  beforeAll(async () => {
    await cancelAll()
    const run = await openRun('2026-01')
    runId = run.body.id
    for (const line of run.body.lines) {
      if (line.validationCodes.length) {
        await request(app).patch(`${api}/payroll/run-lines/${line.id}`).set(auth(hrToken))
          .send({ isExcluded: true, excludeReason: 'No salary', reason: 'No salary' })
      }
    }
  })
  afterAll(cancelAll)

  it('is refused while the run is still a draft', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips/issue`).set(auth(hrToken))
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('RUN_NOT_APPROVED')
  })

  it('is refused before any payslip has been generated', async () => {
    await request(app).post(`${api}/payroll/runs/${runId}/review`).set(auth(hrToken))
    await request(app).post(`${api}/payroll/runs/${runId}/approve`).set(auth(superToken))

    const refused = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips/issue`).set(auth(hrToken))
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('NO_PAYSLIPS')
  })

  it('ISSUES EVERY DRAFT IN ONE ACT, AND SAYS WHOSE', async () => {
    const generated = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips`).set(auth(hrToken))
    expect(generated.body.created).toBe(2)

    // Generated, but not yet readable by the employee.
    const beforeIssue = await request(app)
      .get(`${api}/payroll/payslips?month=2026-01`).set(auth(empToken))
    expect(beforeIssue.body.data).toHaveLength(0)

    const issued = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips/issue`).set(auth(hrToken))
    expect(issued.status).toBe(200)
    expect(issued.body.issued).toBe(2)
    expect(issued.body.alreadyIssued).toBe(0)
    expect(issued.body.names).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Asha/), expect.stringMatching(/^Ravi/)]),
    )
  })

  it('AND THE EMPLOYEE CAN NOW SEE THEIRS', async () => {
    const mine = await request(app)
      .get(`${api}/payroll/payslips?month=2026-01`).set(auth(empToken))
    expect(mine.body.data).toHaveLength(1)
    expect(mine.body.data[0].status).toBe('PUBLISHED')
    expect(mine.body.data[0].employeeName).toMatch(/^Asha/)
  })

  // The usual reason for a second call is that the first was interrupted.
  it('is idempotent — a second call issues nothing and says so', async () => {
    const again = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips/issue`).set(auth(hrToken))
    expect(again.status).toBe(200)
    expect(again.body.issued).toBe(0)
    expect(again.body.alreadyIssued).toBe(2)
  })

  it('leaves an excluded person out, because HR excluded them on purpose', async () => {
    const detail = await request(app).get(`${api}/payroll/runs/${runId}`).set(auth(hrToken))
    const excluded = detail.body.lines.filter((l: { isExcluded: boolean }) => l.isExcluded)
    for (const line of excluded) {
      expect(line.payslipId).toBeNull()
    }
  })

  it('is refused to a Department Admin', async () => {
    const denied = await request(app)
      .post(`${api}/payroll/runs/${runId}/payslips/issue`).set(auth(deptToken))
    expect(denied.status).toBe(403)
  })
})

/**
 * The run's entry follows the run (Raj, 2026-10-26).
 *
 * Its own describe because these cancel runs, and a cancellation inside
 * another block pulls the run out from under the tests that follow it — which
 * is exactly what happened when they were written inline.
 */
describe('a run’s journal entry as the run changes', () => {
  afterAll(cancelAll)

  // An entry still describing figures HR has since changed would put the
  // books out of step with the run it explains.
  it('REBUILDS THE ENTRY WHEN A FIGURE CHANGES, KEEPING ITS NUMBER', async () => {
    await cancelAll()
    const run = await openRun('2026-07')
    const rid = run.body.id
    const line = run.body.lines.find((l: { employeeName: string }) =>
      l.employeeName.startsWith('Asha'))

    const before = await request(app)
      .get(`${api}/payroll/runs/${rid}/journal-entry`).set(auth(hrToken))

    await request(app).patch(`${api}/payroll/run-lines/${line.id}`).set(auth(hrToken))
      .send({ lopDays: 3, reason: 'Three unpaid days' })

    const after = await request(app)
      .get(`${api}/payroll/runs/${rid}/journal-entry`).set(auth(hrToken))
    expect(after.body.reference).toBe(before.body.reference)
    expect(after.body.isBalanced).toBe(true)

    const lop = after.body.lines.find((l: { accountName: string }) =>
      l.accountName.includes('Loss of Pay'))
    // 26,000 over 26 days is 1,000 a day; three unpaid.
    expect(lop.credit).toBe(3000)
  })

  // A cancelled run never paid anybody, so its entry has no business in the
  // books — though the run itself is kept, so the month stays honest.
  it('DELETES THE ENTRY WHEN THE RUN IS CANCELLED', async () => {
    const run = await request(app).get(`${api}/payroll/runs?month=2026-07`).set(auth(hrToken))
    const live = run.body.find((r: { status: string }) => r.status !== 'CANCELLED')
    expect(live.journalEntry).not.toBeNull()

    await request(app).post(`${api}/payroll/runs/${live.id}/cancel`).set(auth(hrToken))
      .send({ reason: 'Wrong working days' })

    expect(await prisma.journalEntry.count({ where: { runId: live.id } })).toBe(0)
    // The run itself is still there, cancelled.
    const after = await request(app)
      .get(`${api}/payroll/runs/${live.id}`).set(auth(hrToken))
    expect(after.body.status).toBe('CANCELLED')
  })
})
