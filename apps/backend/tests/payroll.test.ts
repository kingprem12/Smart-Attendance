/**
 * Payroll (DENDO, 2026-10-15).
 *
 * The things worth pinning are the ones that would be quiet if wrong: a
 * Department Admin reading salaries, an employee seeing a draft, a published
 * payslip changing after the fact, and totals that do not add up.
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

  const mk = async (email: string, designation: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Ragavi', lastName: 'Ravikumar', email, passwordHash,
        designation, joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  employeeId = await mk('emp@test.local', 'Technical Intern (App/Web Development)')
  otherEmployeeId = await mk('other@test.local', 'Engineer')

  // A Monday–Saturday week, so "working days" means something here. Without
  // any rule every day of the month resolves as working, which made the
  // suggestion suite assert 31 out of 31 (found 2026-10-20).
  await prisma.workWeekRule.createMany({
    data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      dayOfWeek,
      isWorkingDay: dayOfWeek !== 0,
      effectiveFrom: new Date('2026-01-01'),
    })),
  })

  hrToken = await login('admin', 'hr@test.local')
  superToken = await login('admin', 'super@test.local')
  deptToken = await login('admin', 'da@test.local')
  empToken = await login('employee', 'emp@test.local')
  otherEmpToken = await login('employee', 'other@test.local')
})

afterAll(async () => { await prisma.$disconnect() })

afterEach(async () => {
  await prisma.payslip.deleteMany({})
  await prisma.employeeSalary.deleteMany({})
  await prisma.payComponent.deleteMany({})
})

const component = (body: Record<string, unknown>, token = hrToken) =>
  request(app).post(`${api}/payroll/components`).set(auth(token)).send(body)

const setSalary = (id: string, monthlyGross: number, effectiveFrom = '2026-01-01') =>
  request(app).put(`${api}/payroll/salaries/${id}`).set(auth(hrToken))
    .send({ monthlyGross, effectiveFrom })

const generate = (body: Record<string, unknown>, token = hrToken) =>
  request(app).post(`${api}/payroll/payslips`).set(auth(token)).send(body)

/** Raj's design: a 13,000 stipend, Basic at 50% of gross, the rest at zero. */
const seedLibrary = async () => {
  const basic = await component({
    name: 'Basic Stipend', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', defaultValue: 50,
    displayOrder: 1,
  })
  const housing = await component({
    name: 'Housing Allowance', type: 'EARNING', defaultValue: 0, displayOrder: 2,
  })
  const tds = await component({ name: 'TDS', type: 'DEDUCTION', defaultValue: 0, displayOrder: 3 })
  return { basic: basic.body.id, housing: housing.body.id, tds: tds.body.id }
}

describe('Pay components — HR builds the library', () => {
  it('creates, renames and removes a component', async () => {
    const created = await component({ name: 'Travel', type: 'EARNING', defaultValue: 1500 })
    expect(created.status).toBe(201)
    expect(created.body.defaultValue).toBe(1500)

    const renamed = await request(app).patch(`${api}/payroll/components/${created.body.id}`)
      .set(auth(hrToken)).send({ name: 'Travel Allowance' })
    expect(renamed.body.name).toBe('Travel Allowance')

    const removed = await request(app).delete(`${api}/payroll/components/${created.body.id}`)
      .set(auth(hrToken))
    expect(removed.status).toBe(200)
    const list = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    expect(list.body).toHaveLength(0)
  })

  it('refuses two components with the same name', async () => {
    await component({ name: 'HRA', type: 'EARNING' }).expect(201)
    const again = await component({ name: 'HRA', type: 'EARNING' })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('COMPONENT_NAME_TAKEN')
  })

  // Over 100% would quietly pay more than the gross it is a share of.
  it('refuses a percentage above 100', async () => {
    const res = await component({
      name: 'Silly', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', defaultValue: 150,
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('PERCENT_OUT_OF_RANGE')
  })

  it('refuses a negative amount', async () => {
    const res = await component({ name: 'Negative', type: 'DEDUCTION', defaultValue: -100 })
    expect(res.status).toBe(422)
  })
})

/**
 * A full-timer has a salary and no stipend; an intern has the reverse
 * (DENDO, 2026-10-21).
 *
 * Carried by the component rather than matched on its name, which would break
 * the moment somebody renamed one.
 */
describe('Who a component is offered to', () => {
  const add = (body: Record<string, unknown>) =>
    request(app).post(`${api}/payroll/components`).set(auth(hrToken)).send(body)

  beforeEach(async () => {
    await add({ name: 'Basic Salary', type: 'EARNING', appliesTo: 'EMPLOYEE' }).expect(201)
    await add({ name: 'Basic Stipend', type: 'EARNING', appliesTo: 'INTERN' }).expect(201)
    await add({ name: 'Housing Allowance', type: 'EARNING' }).expect(201)
  })

  it('defaults to everyone, so an ordinary allowance needs no thought', async () => {
    const res = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    const housing = res.body.find((c: { name: string }) => c.name === 'Housing Allowance')
    expect(housing.appliesTo).toBe('ALL')
  })

  it('offers a full-time employee the salary and not the stipend', async () => {
    const res = await request(app)
      .get(`${api}/payroll/components?forEmployeeType=EMPLOYEE`).set(auth(hrToken))
    const names = res.body.map((c: { name: string }) => c.name)
    expect(names).toContain('Basic Salary')
    expect(names).toContain('Housing Allowance')
    expect(names).not.toContain('Basic Stipend')
  })

  it('offers an intern the stipend and not the salary', async () => {
    const res = await request(app)
      .get(`${api}/payroll/components?forEmployeeType=INTERN`).set(auth(hrToken))
    const names = res.body.map((c: { name: string }) => c.name)
    expect(names).toContain('Basic Stipend')
    expect(names).toContain('Housing Allowance')
    expect(names).not.toContain('Basic Salary')
  })

  it('lists everything when nobody is named', async () => {
    const res = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    const names = res.body.map((c: { name: string }) => c.name)
    expect(names).toEqual(expect.arrayContaining(['Basic Salary', 'Basic Stipend']))
  })

  it('can be changed afterwards', async () => {
    const list = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    const stipend = list.body.find((c: { name: string }) => c.name === 'Basic Stipend')

    await request(app).patch(`${api}/payroll/components/${stipend.id}`).set(auth(hrToken))
      .send({ appliesTo: 'ALL' }).expect(200)

    const res = await request(app)
      .get(`${api}/payroll/components?forEmployeeType=EMPLOYEE`).set(auth(hrToken))
    expect(res.body.map((c: { name: string }) => c.name)).toContain('Basic Stipend')
  })

  it('refuses an audience that is not one of the three', async () => {
    const res = await add({ name: 'Odd', type: 'EARNING', appliesTo: 'CONTRACTOR' })
    expect(res.status).toBe(422)
  })
})

describe('Salary is kept with history', () => {
  it('records each revision rather than overwriting', async () => {
    await setSalary(employeeId, 13000, '2026-01-01').expect(200)
    await setSalary(employeeId, 15000, '2026-07-01').expect(200)

    const history = await request(app).get(`${api}/payroll/salaries/${employeeId}`).set(auth(hrToken))
    expect(history.body).toHaveLength(2)
    expect(history.body[0].monthlyGross).toBe(15000)
  })

  it('revises in place when the same start date is sent again', async () => {
    await setSalary(employeeId, 13000, '2026-01-01').expect(200)
    await setSalary(employeeId, 14000, '2026-01-01').expect(200)

    const history = await request(app).get(`${api}/payroll/salaries/${employeeId}`).set(auth(hrToken))
    expect(history.body).toHaveLength(1)
    expect(history.body[0].monthlyGross).toBe(14000)
  })

  // A payslip for July must use July's salary, not today's.
  it('uses the salary in force in the month being paid', async () => {
    await setSalary(employeeId, 13000, '2026-01-01').expect(200)
    await setSalary(employeeId, 20000, '2026-09-01').expect(200)
    const ids = await seedLibrary()

    const july = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-05', componentIds: [ids.basic],
    })
    expect(july.body.monthlyGross).toBe(13000)
    expect(july.body.lines[0].amount).toBe(6500)
  })
})

describe('Generating a payslip', () => {
  it('builds the breakdown from the components HR chose', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()

    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01',
      componentIds: [ids.basic, ids.housing, ids.tds],
    })
    expect(res.status).toBe(201)
    expect(res.body.status).toBe('DRAFT')
    // Basic is half of gross; the rest are zero until HR fills them in.
    expect(res.body.lines.map((l: { name: string; amount: number }) => [l.name, l.amount]))
      .toEqual([['Basic Stipend', 6500], ['Housing Allowance', 0], ['TDS', 0]])
    expect(res.body.totalEarnings).toBe(6500)
    expect(res.body.totalDeductions).toBe(0)
    expect(res.body.netPay).toBe(6500)
  })

  /**
   * The breakdown can carry its own figures (Raj, 2026-10-20).
   *
   * Before this, changing what a line started at meant editing the library
   * default — which applies to everybody — in order to change one person's
   * month.
   */
  it('uses the figure HR set for this payslip, not the library default', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()

    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01',
      components: [
        // Basic is 50% in the library; this payslip uses 60%.
        { componentId: ids.basic, calculation: 'PERCENT_OF_GROSS', value: 60 },
        // TDS is a fixed 0 in the library; this payslip charges 1,200.
        { componentId: ids.tds, calculation: 'FIXED', value: 1200 },
      ],
    })

    expect(res.status).toBe(201)
    expect(res.body.lines.map((l: { name: string; amount: number }) => [l.name, l.amount]))
      .toEqual([['Basic Stipend', 7800], ['TDS', 1200]])
    expect(res.body.netPay).toBe(6600)
  })

  it('leaves the library untouched when a payslip overrides a figure', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()

    await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01',
      components: [{ componentId: ids.basic, calculation: 'FIXED', value: 9999 }],
    }).expect(201)

    const library = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    const basic = library.body.find((c: { id: string }) => c.id === ids.basic)
    expect(basic.calculation).toBe('PERCENT_OF_GROSS')
    expect(basic.defaultValue).toBe(50)
  })

  it('falls back to the component’s own figure when none is given', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()

    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01',
      components: [{ componentId: ids.basic }],
    })
    expect(res.body.lines[0].amount).toBe(6500)
  })

  it('refuses a line set above 100% of gross', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()

    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01',
      components: [{ componentId: ids.basic, calculation: 'PERCENT_OF_GROSS', value: 150 }],
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('PERCENT_OUT_OF_RANGE')
  })

  it('still accepts the plain list of components', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()

    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })
    expect(res.status).toBe(201)
    expect(res.body.lines[0].amount).toBe(6500)
  })

  it('snapshots who it is for, so later changes cannot rewrite it', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })

    expect(res.body.employeeName).toBe('Ragavi Ravikumar')
    expect(res.body.department).toBe('Development')
    expect(res.body.designation).toBe('Technical Intern (App/Web Development)')
  })

  it('refuses a second payslip for the same person and month', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const body = { employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic] }
    await generate(body).expect(201)

    const again = await generate(body)
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('PAYSLIP_EXISTS')
  })

  it('refuses when no salary is on record', async () => {
    const ids = await seedLibrary()
    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NO_SALARY_SET')
  })

  // DENDO credits salary on a different date each month, so it is never
  // guessed (2026-10-15).
  it('requires a pay date', async () => {
    await setSalary(employeeId, 13000).expect(200)
    await seedLibrary()
    const res = await generate({ employeeId, month: '2026-07' })
    expect(res.status).toBe(422)
  })
})

describe('Editing and issuing', () => {
  const draftFor = async (month = '2026-07') => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const res = await generate({
      employeeId, month, payDate: '2026-08-01',
      componentIds: [ids.basic, ids.housing, ids.tds],
    })
    return res.body.id as string
  }

  it('lets HR set the final figure on every line, and recomputes the totals', async () => {
    const id = await draftFor()
    const res = await request(app).patch(`${api}/payroll/payslips/${id}`).set(auth(hrToken))
      .send({
        lines: [
          { name: 'Basic Stipend', type: 'EARNING', amount: 13000 },
          { name: 'TDS', type: 'DEDUCTION', amount: 1000 },
        ],
      })
    expect(res.status).toBe(200)
    expect(res.body.totalEarnings).toBe(13000)
    expect(res.body.totalDeductions).toBe(1000)
    expect(res.body.netPay).toBe(12000)
    // Replaced wholesale: the line HR dropped is gone, not merged back.
    expect(res.body.lines).toHaveLength(2)
  })

  it('publishes, and then refuses every further change', async () => {
    const id = await draftFor()
    const published = await request(app).post(`${api}/payroll/payslips/${id}/publish`)
      .set(auth(hrToken))
    expect(published.status).toBe(200)
    expect(published.body.status).toBe('PUBLISHED')

    const edit = await request(app).patch(`${api}/payroll/payslips/${id}`).set(auth(hrToken))
      .send({ paymentMode: 'Cash' })
    expect(edit.status).toBe(409)
    expect(edit.body.code).toBe('PAYSLIP_PUBLISHED')

    const remove = await request(app).delete(`${api}/payroll/payslips/${id}`).set(auth(hrToken))
    expect(remove.status).toBe(409)

    const again = await request(app).post(`${api}/payroll/payslips/${id}/publish`).set(auth(hrToken))
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ALREADY_PUBLISHED')
  })

  it('lets a draft be discarded', async () => {
    const id = await draftFor()
    await request(app).delete(`${api}/payroll/payslips/${id}`).set(auth(hrToken)).expect(200)
    expect(await prisma.payslip.count()).toBe(0)
  })

  it('records generation and publication in the audit trail', async () => {
    const id = await draftFor()
    await request(app).post(`${api}/payroll/payslips/${id}/publish`).set(auth(hrToken)).expect(200)

    const actions = (await prisma.auditLog.findMany({
      where: { entityType: 'Payslip' }, select: { action: true },
    })).map((a) => a.action)
    expect(actions).toContain('payroll.payslip.generate')
    expect(actions).toContain('payroll.payslip.publish')
  })
})

describe('Who can see pay', () => {
  const publishedFor = async (id: string) => {
    await setSalary(id, 13000).expect(200)
    const ids = await seedLibrary()
    const draft = await generate({
      employeeId: id, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })
    await request(app).post(`${api}/payroll/payslips/${draft.body.id}/publish`)
      .set(auth(hrToken)).expect(200)
    return draft.body.id as string
  }

  // Pay is organisation-wide sensitive: being in charge of people does not
  // entitle you to their salaries.
  it.each([
    ['GET', '/payroll/components'],
    ['GET', '/payroll/salaries/:id'],
    ['POST', '/payroll/payslips'],
    // The two below are the endpoints an employee also reaches, so the route
    // cannot gate them by role and the service has to. A live check on
    // 2026-10-15 found the list one returning everybody's pay to a Department
    // Admin; the cases above had all passed.
    ['GET', '/payroll/payslips'],
  ])('refuses a Department Admin on %s %s', async (method, path) => {
    const url = `${api}${path.replace(':id', employeeId)}`
    const res = method === 'GET'
      ? await request(app).get(url).set(auth(deptToken))
      : await request(app).post(url).set(auth(deptToken)).send({})
    expect(res.status).toBe(403)
  })

  it('refuses a Department Admin one of their own team’s payslips', async () => {
    // The employee is in Development, which this Department Admin runs.
    const id = await publishedFor(employeeId)
    const res = await request(app).get(`${api}/payroll/payslips/${id}`).set(auth(deptToken))
    expect(res.status).toBe(403)
  })

  it('shows an employee their own issued payslip', async () => {
    const id = await publishedFor(employeeId)
    const res = await request(app).get(`${api}/payroll/payslips/${id}`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.netPay).toBe(6500)
  })

  it('hides a draft from the employee until it is issued', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const draft = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })

    // 404, not 403 — a draft they cannot see should not announce itself.
    const direct = await request(app).get(`${api}/payroll/payslips/${draft.body.id}`)
      .set(auth(empToken))
    expect(direct.status).toBe(404)

    const list = await request(app).get(`${api}/payroll/payslips`).set(auth(empToken))
    expect(list.body.data).toHaveLength(0)
  })

  it('refuses one employee another’s payslip', async () => {
    const id = await publishedFor(employeeId)
    const res = await request(app).get(`${api}/payroll/payslips/${id}`).set(auth(otherEmpToken))
    expect(res.status).toBe(404)
  })

  it('never lets an employee list somebody else by asking', async () => {
    await publishedFor(employeeId)
    const res = await request(app)
      .get(`${api}/payroll/payslips?employeeId=${employeeId}`).set(auth(otherEmpToken))
    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(0)
  })

  it('lets a Super Admin do everything HR can', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const res = await generate(
      { employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic] },
      superToken,
    )
    expect(res.status).toBe(201)
  })
})

describe('The letterhead', () => {
  afterEach(async () => {
    await prisma.systemSetting.deleteMany({ where: { key: { startsWith: 'payslip' } } })
  })

  it('copies the company name onto the payslip', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })
    expect(res.body.companyName).toBe('DENDO')
    // Blank until HR fills them in, and left off the page while they are.
    expect(res.body.companyAddress).toBeNull()
    expect(res.body.footerNote).toBeNull()
  })

  // A registered address moves. The payslips already issued keep the address
  // that was on them when they were issued.
  it('does not rewrite a payslip when the address later changes', async () => {
    await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ payslipCompanyAddress: 'Tiruppur, Tamil Nadu' }).expect(200)

    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const before = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })
    expect(before.body.companyAddress).toBe('Tiruppur, Tamil Nadu')

    await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ payslipCompanyAddress: 'Coimbatore, Tamil Nadu' }).expect(200)

    const after = await request(app).get(`${api}/payroll/payslips/${before.body.id}`)
      .set(auth(hrToken))
    expect(after.body.companyAddress).toBe('Tiruppur, Tamil Nadu')
  })
})

describe('The bank account on a payslip', () => {
  // Masked to the last four until 2026-10-23, when DENDO decided the full
  // number is what the document is expected to carry — a masked one is no use
  // to somebody checking a payment against a bank statement (D124).
  it('IS PRINTED IN FULL, NOT MASKED', async () => {
    await prisma.bankDetail.create({
      data: {
        employeeId, accountHolderName: 'Ragavi Ravikumar', bankName: 'Union Bank',
        branchName: 'Main', accountNumber: '289810100004207', ifscCode: 'UBIN0567890',
        accountType: 'SAVINGS',
      },
    })
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })

    expect(res.body.bankAccount).toBe('289810100004207')
    expect(res.body.bankAccount).not.toContain('•')
    expect(res.body.bankName).toBe('Union Bank')
    await prisma.bankDetail.deleteMany({})
  })

  it('leaves it blank when no account is on record', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const res = await generate({
      employeeId, month: '2026-07', payDate: '2026-08-01', componentIds: [ids.basic],
    })
    expect(res.body.bankAccount).toBeNull()
  })
})

/**
 * The month worked, the leave summary and year-to-date (DENDO, 2026-10-20).
 *
 * Raj's rule for all three: HR types them, and may fill them from the records
 * instead. The system suggests; it never decides.
 */
describe('The attendance and leave blocks', () => {
  const withBlocks = async (extra: Record<string, unknown>) => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    return generate({
      employeeId, month: '2026-07', payDate: '2026-08-01',
      componentIds: [ids.basic],
      ...extra,
    })
  }

  it('prints nothing when HR leaves the blocks off', async () => {
    const res = await withBlocks({})
    expect(res.status).toBe(201)
    expect(res.body.attendance).toBeNull()
    expect(res.body.leaveLines).toEqual([])
    expect(res.body.grossYearToDate).toBeNull()
  })

  it('records the month exactly as HR typed it', async () => {
    const res = await withBlocks({
      attendance: {
        workingDays: 22, absentDays: 1, paymentDays: 21, unmarkedDays: 0, lossOfPayDays: 1,
      },
    })
    expect(res.body.attendance).toEqual({
      workingDays: 22, absentDays: 1, paymentDays: 21, unmarkedDays: 0, lossOfPayDays: 1,
    })
  })

  it('records the leave summary as its own lines', async () => {
    const res = await withBlocks({
      leaveLines: [
        { label: 'Casual Leave', allocated: 7, used: 2, balance: 5 },
        { label: 'Sick Leave', allocated: 7, used: 0, balance: 7 },
      ],
    })
    expect(res.body.leaveLines.map((l: { label: string; balance: number }) => [l.label, l.balance]))
      .toEqual([['Casual Leave', 5], ['Sick Leave', 7]])
  })

  it('records year-to-date on the gross and on each line', async () => {
    const res = await withBlocks({
      grossYearToDate: 26000,
      lineYearToDate: [{ name: 'Basic Stipend', amount: 13000 }],
    })
    expect(res.body.grossYearToDate).toBe(26000)
    expect(res.body.lines[0].yearToDate).toBe(13000)
  })

  it('lets HR change all of it while the payslip is a draft', async () => {
    const draft = await withBlocks({
      attendance: { workingDays: 22, paymentDays: 22 },
      leaveLines: [{ label: 'Casual Leave', allocated: 7, used: 0, balance: 7 }],
    })

    const res = await request(app).patch(`${api}/payroll/payslips/${draft.body.id}`)
      .set(auth(hrToken)).send({
        attendance: { workingDays: 20, absentDays: 2, paymentDays: 18, lossOfPayDays: 2 },
        leaveLines: [{ label: 'Casual Leave', allocated: 7, used: 2, balance: 5 }],
        grossYearToDate: 39000,
      })

    expect(res.status).toBe(200)
    expect(res.body.attendance.paymentDays).toBe(18)
    expect(res.body.leaveLines[0].used).toBe(2)
    expect(res.body.grossYearToDate).toBe(39000)
  })

  // Replaced wholesale, like the earnings lines: HR sends the table they want
  // printed, not a patch to the one already there.
  it('replaces the leave summary rather than merging into it', async () => {
    const draft = await withBlocks({
      leaveLines: [
        { label: 'Casual Leave', allocated: 7, used: 0, balance: 7 },
        { label: 'Sick Leave', allocated: 7, used: 0, balance: 7 },
      ],
    })
    const res = await request(app).patch(`${api}/payroll/payslips/${draft.body.id}`)
      .set(auth(hrToken)).send({
        leaveLines: [{ label: 'Leave', allocated: 5, used: 1, balance: 4 }],
      })
    expect(res.body.leaveLines).toHaveLength(1)
    expect(res.body.leaveLines[0].label).toBe('Leave')
  })

  it('refuses a negative number of days', async () => {
    const res = await withBlocks({ attendance: { workingDays: -1 } })
    expect(res.status).toBe(422)
  })

  it('keeps the blocks once the payslip is issued', async () => {
    const draft = await withBlocks({
      attendance: { workingDays: 22, paymentDays: 22 },
      leaveLines: [{ label: 'Casual Leave', allocated: 7, used: 0, balance: 7 }],
    })
    await request(app).post(`${api}/payroll/payslips/${draft.body.id}/publish`)
      .set(auth(hrToken)).expect(200)

    const issued = await request(app).get(`${api}/payroll/payslips/${draft.body.id}`)
      .set(auth(hrToken))
    expect(issued.body.attendance.workingDays).toBe(22)
    expect(issued.body.leaveLines).toHaveLength(1)
  })
})

describe('What the HRMS suggests for a month', () => {
  const suggest = (id = employeeId, month = '2026-07', token = hrToken) =>
    request(app).get(`${api}/payroll/payslips/suggest?employeeId=${id}&month=${month}`)
      .set(auth(token))

  it('reports the month, the pools and what has been issued', async () => {
    const res = await suggest()
    expect(res.status).toBe(200)
    expect(res.body.attendance).toEqual(
      expect.objectContaining({
        workingDays: expect.any(Number),
        absentDays: expect.any(Number),
        paymentDays: expect.any(Number),
        unmarkedDays: expect.any(Number),
        lossOfPayDays: expect.any(Number),
      }),
    )
    expect(Array.isArray(res.body.leave)).toBe(true)
    expect(res.body.yearToDate).toEqual(
      expect.objectContaining({ grossYearToDate: expect.any(Number) }),
    )
  })

  it('counts only working days, not every day of the month', async () => {
    const res = await suggest()
    // July 2026 has 31 days; a five or six day week is fewer.
    expect(res.body.attendance.workingDays).toBeLessThan(31)
    expect(res.body.attendance.workingDays).toBeGreaterThan(0)
  })

  it('offers payment days as working days less the unpaid ones', async () => {
    const { attendance } = (await suggest()).body
    expect(attendance.paymentDays).toBe(attendance.workingDays - attendance.lossOfPayDays)
  })

  // A draft is not a payment, and counting one would make a year-to-date
  // figure that moves when HR edits something unrelated.
  it('counts issued payslips only', async () => {
    await setSalary(employeeId, 13000).expect(200)
    const ids = await seedLibrary()
    const draft = await generate({
      employeeId, month: '2026-05', payDate: '2026-06-01', componentIds: [ids.basic],
    })
    expect((await suggest()).body.yearToDate.payslipsCounted).toBe(0)

    await request(app).post(`${api}/payroll/payslips/${draft.body.id}/publish`)
      .set(auth(hrToken)).expect(200)
    const after = (await suggest()).body.yearToDate
    expect(after.payslipsCounted).toBe(1)
    expect(after.grossYearToDate).toBe(6500)
    expect(after.lines).toEqual([{ name: 'Basic Stipend', amount: 6500 }])
  })

  it('names the leave year it is counting from', async () => {
    const res = await suggest(employeeId, '2026-07')
    expect(res.body.yearToDate.leaveYearStart).toBe('2026-04-01')
    // January belongs to the year that began the previous April.
    const january = await suggest(employeeId, '2027-01')
    expect(january.body.yearToDate.leaveYearStart).toBe('2026-04-01')
  })

  it('refuses a Department Admin', async () => {
    expect((await suggest(employeeId, '2026-07', deptToken)).status).toBe(403)
  })

  it('refuses a malformed month or employee', async () => {
    expect((await request(app).get(`${api}/payroll/payslips/suggest?employeeId=${employeeId}&month=July`)
      .set(auth(hrToken))).status).toBe(422)
    expect((await request(app).get(`${api}/payroll/payslips/suggest?employeeId=nope&month=2026-07`)
      .set(auth(hrToken))).status).toBe(422)
  })
})
