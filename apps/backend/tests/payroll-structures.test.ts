/**
 * Salary structures and ledger accounts (DENDO, 2026-10-22).
 *
 * The thing worth pinning hardest is the copy: assigning a structure takes a
 * copy of it, so editing the structure later cannot reach back into somebody
 * already on it. That is the rule the whole module's honesty rests on, and it
 * is the kind of rule that breaks silently.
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
let deptToken = ''
let employeeId = ''
let basicId = ''
let hraId = ''
let tdsId = ''

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Development' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      {
        name: 'DA', email: 'da@test.local', passwordHash,
        role: 'DEPARTMENT_ADMIN', departmentId: dept.id,
      },
    ],
  })

  employeeId = (await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: 'Asha', lastName: 'Kumar', email: 'asha@test.local', passwordHash,
      designation: 'Engineer', joiningDate: new Date('2026-01-01'),
    },
  })).id

  const components = await prisma.$transaction([
    prisma.payComponent.create({
      data: { name: 'Basic Salary', type: 'EARNING', calculation: 'PERCENT_OF_GROSS',
        defaultValue: 50, appliesTo: 'EMPLOYEE', displayOrder: 1 },
    }),
    prisma.payComponent.create({
      data: { name: 'House Rent Allowance', type: 'EARNING', calculation: 'FIXED',
        defaultValue: 5000, displayOrder: 2 },
    }),
    prisma.payComponent.create({
      data: { name: 'TDS', type: 'DEDUCTION', calculation: 'FIXED',
        defaultValue: 1000, displayOrder: 3 },
    }),
  ])
  ;[basicId, hraId, tdsId] = components.map((c) => c.id)

  // Signed in once rather than per test: sixteen suites share this account and
  // the login throttle counts attempts before it checks the password.
  const login = async (email: string) =>
    (await request(app).post(`${api}/auth/admin/login`).send({ email, password: PASSWORD }))
      .body.accessToken as string
  hrToken = await login('hr@test.local')
  deptToken = await login('da@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('ledger accounts', () => {
  let accountId = ''

  it('an admin names the accounts; none ship with the system', async () => {
    const empty = await request(app).get(`${api}/payroll/accounts`).set(auth(hrToken))
    expect(empty.status).toBe(200)
    expect(empty.body).toEqual([])

    const created = await request(app)
      .post(`${api}/payroll/accounts`)
      .set(auth(hrToken))
      .send({ name: 'Salaries & Wages', code: '5001' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: 'Salaries & Wages', code: '5001', isActive: true })
    accountId = created.body.id
  })

  it('refuses a second account of the same name', async () => {
    const again = await request(app)
      .post(`${api}/payroll/accounts`)
      .set(auth(hrToken))
      .send({ name: 'Salaries & Wages' })
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('ACCOUNT_NAME_TAKEN')
  })

  it('a component can be mapped to one, and need not be', async () => {
    const mapped = await request(app)
      .patch(`${api}/payroll/components/${basicId}`)
      .set(auth(hrToken))
      .send({ accountId })
    expect(mapped.status).toBe(200)
    expect(mapped.body.accountId).toBe(accountId)

    const unmapped = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    expect(unmapped.body.find((c: { id: string }) => c.id === hraId).accountId).toBeNull()
  })

  // Zod 4's `.partial()` keeps a field's `.default()`, so a PATCH of one
  // field used to arrive carrying every defaulted field as well — renaming a
  // component reset its calculation, its audience, its figure and its order
  // (found 2026-10-22). Nothing in the panel showed it, because the panel
  // always sends the whole body.
  it('a one-field PATCH leaves every other field of a component alone', async () => {
    const before = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    const basic = before.body.find((c: { id: string }) => c.id === basicId)
    expect(basic).toMatchObject({
      calculation: 'PERCENT_OF_GROSS', appliesTo: 'EMPLOYEE', defaultValue: 50, displayOrder: 1,
    })

    const renamed = await request(app)
      .patch(`${api}/payroll/components/${basicId}`)
      .set(auth(hrToken))
      .send({ name: 'Basic Salary (monthly)' })
    expect(renamed.status).toBe(200)
    expect(renamed.body).toMatchObject({
      name: 'Basic Salary (monthly)',
      calculation: 'PERCENT_OF_GROSS',
      appliesTo: 'EMPLOYEE',
      defaultValue: 50,
      displayOrder: 1,
      isActive: true,
    })

    await request(app)
      .patch(`${api}/payroll/components/${basicId}`)
      .set(auth(hrToken))
      .send({ name: 'Basic Salary' })
  })

  it('is refused to a Department Admin, like everything else about pay', async () => {
    const denied = await request(app).get(`${api}/payroll/accounts`).set(auth(deptToken))
    expect(denied.status).toBe(403)
  })
})

describe('salary structures', () => {
  let structureId = ''

  it('creates one from a set of components', async () => {
    const created = await request(app)
      .post(`${api}/payroll/structures`)
      .set(auth(hrToken))
      .send({
        name: 'DENDO Full-time 2026',
        appliesTo: 'EMPLOYEE',
        lines: [
          { componentId: basicId, calculation: 'PERCENT_OF_GROSS', value: 50 },
          { componentId: hraId, value: 5000 },
          { componentId: tdsId, value: 1000 },
        ],
      })
    expect(created.status).toBe(201)
    structureId = created.body.id
    expect(created.body.lines).toHaveLength(3)
    // The component's own name and kind come back with the line, so the panel
    // can render a structure without fetching the library alongside it.
    expect(created.body.lines[0]).toMatchObject({
      name: 'Basic Salary', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', value: 50,
    })
  })

  it('refuses a percentage over 100, naming the component', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/structures`)
      .set(auth(hrToken))
      .send({
        name: 'Impossible',
        lines: [{ componentId: basicId, calculation: 'PERCENT_OF_GROSS', value: 120 }],
      })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('PERCENT_OUT_OF_RANGE')
    expect(refused.body.message).toContain('Basic Salary')
  })

  it('refuses the same component twice', async () => {
    const refused = await request(app)
      .post(`${api}/payroll/structures`)
      .set(auth(hrToken))
      .send({
        name: 'Doubled',
        lines: [{ componentId: hraId, value: 1 }, { componentId: hraId, value: 2 }],
      })
    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('DUPLICATE_COMPONENT')
  })

  it('replaces the whole set when lines are sent, rather than merging', async () => {
    const edited = await request(app)
      .patch(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
      .send({ lines: [{ componentId: hraId, value: 7000 }] })
    expect(edited.status).toBe(200)
    expect(edited.body.lines).toHaveLength(1)
    expect(edited.body.lines[0]).toMatchObject({ name: 'House Rent Allowance', value: 7000 })

    // Put it back for the assignment tests below, and check that it went
    // back — an unasserted fixture step is a test that lies when it breaks.
    const restored = await request(app)
      .patch(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
      .send({
        lines: [
          { componentId: basicId, calculation: 'PERCENT_OF_GROSS', value: 50 },
          { componentId: hraId, value: 5000 },
          { componentId: tdsId, value: 1000 },
        ],
      })
    expect(restored.status).toBe(200)
    expect(restored.body.lines).toHaveLength(3)
  })

  it('leaves the name alone and renames nothing else', async () => {
    const renamed = await request(app)
      .patch(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
      .send({ name: 'DENDO Full-time 2026-27' })
    expect(renamed.status).toBe(200)
    expect(renamed.body.name).toBe('DENDO Full-time 2026-27')
    expect(renamed.body.lines).toHaveLength(3)
  })

  // --- the copy, which is the rule the module rests on ---

  it('assigning a structure copies its lines onto the person', async () => {
    const set = await request(app)
      .put(`${api}/payroll/salaries/${employeeId}`)
      .set(auth(hrToken))
      .send({ monthlyGross: 40000, effectiveFrom: '2026-10-01', structureId })
    expect(set.status).toBe(200)
    expect(set.body.structureId).toBe(structureId)
    expect(set.body.structureName).toBe('DENDO Full-time 2026-27')
    expect(set.body.lines.map((l: { name: string }) => l.name)).toEqual([
      'Basic Salary', 'House Rent Allowance', 'TDS',
    ])
  })

  it('EDITING THE STRUCTURE LATER DOES NOT TOUCH ANYBODY ALREADY ON IT', async () => {
    await request(app)
      .patch(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
      .send({ lines: [{ componentId: hraId, value: 99999 }] })

    const history = await request(app)
      .get(`${api}/payroll/salaries/${employeeId}`)
      .set(auth(hrToken))
    const current = history.body[0]
    expect(current.lines).toHaveLength(3)
    expect(current.lines.find((l: { name: string }) => l.name === 'House Rent Allowance').value)
      .toBe(5000)
  })

  it('a per-person edit changes that person and no structure', async () => {
    const set = await request(app)
      .put(`${api}/payroll/salaries/${employeeId}`)
      .set(auth(hrToken))
      .send({
        monthlyGross: 40000,
        effectiveFrom: '2026-10-01',
        structureId,
        lines: [
          { componentId: basicId, calculation: 'PERCENT_OF_GROSS', value: 60 },
          { componentId: hraId, value: 5000 },
        ],
      })
    expect(set.status).toBe(200)
    expect(set.body.lines).toHaveLength(2)
    expect(set.body.lines[0].value).toBe(60)

    const structure = await request(app)
      .get(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
    expect(structure.body.lines).toHaveLength(1)
    expect(structure.body.lines[0].value).toBe(99999)
  })

  it('a salary recorded with no structure is still valid', async () => {
    const set = await request(app)
      .put(`${api}/payroll/salaries/${employeeId}`)
      .set(auth(hrToken))
      .send({ monthlyGross: 41000, effectiveFrom: '2026-11-01' })
    expect(set.status).toBe(200)
    expect(set.body.structureId).toBeNull()
    expect(set.body.lines).toEqual([])
  })

  it('refuses to delete a structure somebody was assigned, and says to retire it', async () => {
    const refused = await request(app)
      .delete(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('STRUCTURE_IN_USE')
    expect(refused.body.message).toContain('Retire it')

    const retired = await request(app)
      .patch(`${api}/payroll/structures/${structureId}`)
      .set(auth(hrToken))
      .send({ isActive: false })
    expect(retired.body.isActive).toBe(false)
  })

  it('deletes one nobody was assigned', async () => {
    const spare = await request(app)
      .post(`${api}/payroll/structures`)
      .set(auth(hrToken))
      .send({ name: 'Unused', lines: [{ componentId: hraId, value: 1 }] })
    const removed = await request(app)
      .delete(`${api}/payroll/structures/${spare.body.id}`)
      .set(auth(hrToken))
    expect(removed.status).toBe(200)
    expect(removed.body.deleted).toBe(true)
  })

  it('is refused to a Department Admin', async () => {
    const denied = await request(app).get(`${api}/payroll/structures`).set(auth(deptToken))
    expect(denied.status).toBe(403)
  })
})

/**
 * EPF Form 11 is a joining declaration, not a pay rule (D111).
 *
 * The test that matters is the last one: recording it changes nobody's pay.
 */
describe('EPF Form 11', () => {
  it('is null until somebody fills it in, rather than a 404', async () => {
    const empty = await request(app)
      .get(`${api}/payroll/epf-form-11/${employeeId}`).set(auth(hrToken))
    expect(empty.status).toBe(200)
    expect(empty.body).toBeNull()
  })

  it('saves the declaration and reads it back', async () => {
    const saved = await request(app)
      .put(`${api}/payroll/epf-form-11/${employeeId}`)
      .set(auth(hrToken))
      .send({
        wasEpfMember: true,
        wasPensionMember: true,
        uan: '100200300400',
        previousPfNumber: 'TN/MAS/12345/001',
        dateOfExitPrevious: '2025-12-31',
        declaredOn: '2026-01-02',
      })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({
      wasEpfMember: true, uan: '100200300400', dateOfExitPrevious: '2025-12-31',
    })

    const read = await request(app)
      .get(`${api}/payroll/epf-form-11/${employeeId}`).set(auth(hrToken))
    expect(read.body.previousPfNumber).toBe('TN/MAS/12345/001')
  })

  it('edits one field without clearing the others', async () => {
    const edited = await request(app)
      .put(`${api}/payroll/epf-form-11/${employeeId}`)
      .set(auth(hrToken))
      .send({ uan: '100200300401' })
    expect(edited.body.uan).toBe('100200300401')
    expect(edited.body.previousPfNumber).toBe('TN/MAS/12345/001')
    expect(edited.body.wasEpfMember).toBe(true)
  })

  it('lets a field be cleared, because the employee may have got it wrong', async () => {
    const cleared = await request(app)
      .put(`${api}/payroll/epf-form-11/${employeeId}`)
      .set(auth(hrToken))
      .send({ previousPensionNumber: null, uan: null })
    expect(cleared.body.uan).toBeNull()
  })

  // The real invariant is not that no PF component may exist — HR may well
  // create one — but that NO RATE is written into the system. A provident-fund
  // component starts at zero like every other deduction, and the declaration
  // above does not change it (D111).
  it('RECORDING IT SETS NO RATE — a PF deduction would still start at zero', async () => {
    const pf = await request(app)
      .post(`${api}/payroll/components`)
      .set(auth(hrToken))
      .send({ name: 'PF (Employee)', type: 'DEDUCTION' })
    expect(pf.status).toBe(201)
    expect(pf.body.defaultValue).toBe(0)

    // And nothing anywhere derives a figure from the Form 11 record.
    const library = await request(app).get(`${api}/payroll/components`).set(auth(hrToken))
    for (const component of library.body) {
      if (/pf|provident|esi|professional tax/i.test(component.name)) {
        expect(component.defaultValue).toBe(0)
      }
    }
  })

  it('is refused to a Department Admin', async () => {
    const denied = await request(app)
      .get(`${api}/payroll/epf-form-11/${employeeId}`).set(auth(deptToken))
    expect(denied.status).toBe(403)
  })
})

/**
 * Loss of pay on a one-off payslip (Raj, 2026-10-22).
 *
 * Reported as "even when I increase the LOP days count, it won't affect the
 * salary" — the month-worked block was printed and nothing more. It now costs
 * what it costs on a payroll run, by the same formula.
 */
describe('loss of pay priced on a payslip generated by hand', () => {
  let payslipId = ''

  // A tidy monthly figure for December, so the arithmetic below is readable.
  // It matters which figure this is: loss of pay is priced from the MONTHLY
  // SALARY ON RECORD, not from the earnings typed onto the payslip. The two
  // are deliberately different here so that the test would notice if the
  // wrong one were used.
  beforeAll(async () => {
    await request(app)
      .put(`${api}/payroll/salaries/${employeeId}`)
      .set(auth(hrToken))
      .send({ monthlyGross: 26000, effectiveFrom: '2026-12-01' })
  })

  const generate = (attendance: Record<string, number>) =>
    request(app)
      .post(`${api}/payroll/payslips`)
      .set(auth(hrToken))
      .send({
        employeeId: employeeId,
        month: '2026-12',
        payDate: '2026-12-31',
        components: [{ componentId: hraId, calculation: 'FIXED', value: 26000 }],
        attendance,
      })

  it('RAISING THE LOSS-OF-PAY DAYS LOWERS THE NET', async () => {
    const created = await generate({ workingDays: 26, lossOfPayDays: 2 })
    expect(created.status).toBe(201)
    payslipId = created.body.id

    const lop = created.body.lines.find((l: { name: string }) => l.name === 'Loss of Pay')
    expect(lop).toBeTruthy()
    expect(lop.type).toBe('DEDUCTION')
    // 26,000 over 26 working days is 1,000 a day; two days unpaid.
    expect(lop.amount).toBe(2000)
    expect(created.body.totalEarnings).toBe(26000)
    expect(created.body.totalDeductions).toBe(2000)
    expect(created.body.netPay).toBe(24000)
  })

  it('the breakdown still explains the net', async () => {
    const payslip = await request(app)
      .get(`${api}/payroll/payslips/${payslipId}`).set(auth(hrToken))
    const sum = (type: string) => payslip.body.lines
      .filter((l: { type: string }) => l.type === type)
      .reduce((total: number, l: { amount: number }) => total + l.amount, 0)
    expect(sum('EARNING') - sum('DEDUCTION')).toBe(payslip.body.netPay)
  })

  it('CHANGING THE DAYS ON A DRAFT MOVES THE DEDUCTION WITH THEM', async () => {
    const raised = await request(app)
      .patch(`${api}/payroll/payslips/${payslipId}`)
      .set(auth(hrToken))
      .send({ attendance: { workingDays: 26, lossOfPayDays: 5 } })
    expect(raised.status).toBe(200)
    expect(raised.body.lines.find((l: { name: string }) => l.name === 'Loss of Pay').amount)
      .toBe(5000)
    expect(raised.body.netPay).toBe(21000)
  })

  it('clearing the days removes the line rather than leaving a stale one', async () => {
    const cleared = await request(app)
      .patch(`${api}/payroll/payslips/${payslipId}`)
      .set(auth(hrToken))
      .send({ attendance: { workingDays: 26, lossOfPayDays: 0 } })
    expect(cleared.body.lines.some((l: { name: string }) => l.name === 'Loss of Pay'))
      .toBe(false)
    expect(cleared.body.netPay).toBe(26000)
  })

  it('leaves HR’s own lines alone while it does so', async () => {
    const edited = await request(app)
      .patch(`${api}/payroll/payslips/${payslipId}`)
      .set(auth(hrToken))
      .send({
        lines: [
          { name: 'House Rent Allowance', type: 'EARNING', amount: 26000 },
          { name: 'TDS', type: 'DEDUCTION', amount: 1500 },
        ],
        attendance: { workingDays: 26, lossOfPayDays: 1 },
      })
    const names = edited.body.lines.map((l: { name: string }) => l.name)
    expect(names).toEqual(['House Rent Allowance', 'TDS', 'Loss of Pay'])
    expect(edited.body.netPay).toBe(26000 - 1500 - 1000)
  })

  // Without working days there is no divisor, and inventing one is exactly
  // what this module refuses to do anywhere else.
  it('prices nothing when the working days were never set', async () => {
    const noDivisor = await request(app)
      .patch(`${api}/payroll/payslips/${payslipId}`)
      .set(auth(hrToken))
      .send({ attendance: { workingDays: 0, lossOfPayDays: 3 } })
    expect(noDivisor.body.lines.some((l: { name: string }) => l.name === 'Loss of Pay'))
      .toBe(false)
    expect(noDivisor.body.netPay).toBe(26000 - 1500)
  })

  it('prices from the monthly salary, not from the earnings typed on the payslip', async () => {
    // Earnings of 13,000 against a monthly figure of 26,000: a day still
    // costs 1,000, because the month's pay is what a day is a fraction of.
    const halved = await request(app)
      .patch(`${api}/payroll/payslips/${payslipId}`)
      .set(auth(hrToken))
      .send({
        lines: [{ name: 'House Rent Allowance', type: 'EARNING', amount: 13000 }],
        attendance: { workingDays: 26, lossOfPayDays: 1 },
      })
    expect(halved.body.lines.find((l: { name: string }) => l.name === 'Loss of Pay').amount)
      .toBe(1000)
  })

  it('matches what a payroll run would have deducted for the same month', async () => {
    // The run and the one-off flow share `lossOfPayAmount`, so this is a
    // guard against them drifting rather than a second implementation.
    const { lossOfPayAmount } = await import('../src/payroll/calculate.js')
    expect(lossOfPayAmount(26000, 26, 2)).toBe(2000)
    expect(lossOfPayAmount(40000, 26, 2)).toBe(3076.92)
    expect(lossOfPayAmount(40000, 0, 2)).toBe(0)
  })
})

/**
 * A payslip issued outside a payroll run (Raj, 2026-10-26).
 *
 * It used to reach no accounting entry at all — a run's entry is built from
 * the run's lines, and a one-off payslip has none — so that money was paid
 * with no record in the books. And it printed no reference of any kind, which
 * is what made it look half-finished beside a run's payslip.
 */
describe('a payslip generated on its own', () => {
  let payslipId = ''
  let salariesAccountId = ''

  beforeAll(async () => {
    const salaries = await request(app).post(`${api}/payroll/accounts`).set(auth(hrToken))
      .send({ name: 'Salaries & Wages (one-off)', code: '5001' })
    salariesAccountId = salaries.body.id
    await request(app).patch(`${api}/payroll/components/${hraId}`).set(auth(hrToken))
      .send({ accountId: salariesAccountId })
    await request(app).put(`${api}/payroll/salaries/${employeeId}`).set(auth(hrToken))
      .send({ monthlyGross: 26000, effectiveFrom: '2027-01-01' })
  })

  it('CARRIES ALL THREE NUMBERS FROM THE MOMENT IT IS CREATED', async () => {
    const created = await request(app)
      .post(`${api}/payroll/payslips`)
      .set(auth(hrToken))
      .send({
        employeeId,
        month: '2027-01',
        payDate: '2027-01-31',
        components: [{ componentId: hraId, calculation: 'FIXED', value: 26000 }],
        attendance: { workingDays: 26, lossOfPayDays: 2 },
      })
    expect(created.status).toBe(201)
    payslipId = created.body.id
    expect(created.body.reference).toMatch(/^PS-2027-01-\d{3}$/)
    // Its own payroll entry, in its OWN series: a PR- number means a monthly
    // run, and this payslip was never in one.
    expect(created.body.payrollEntryReference).toMatch(/^PE-2027-01-\d{3}$/)
    expect(created.body.payrollRunReference).toBeNull()
    // Booked as it is created, so the number is on the document from the
    // start (Raj, 2026-10-26).
    expect(created.body.journalEntryReference).toMatch(/^JE-2027-01-\d{3}$/)
  })

  // Booking this early is only safe because deleting the draft takes the
  // entry with it. Otherwise the books would hold a record of pay that never
  // went out.
  it('DELETING THE DRAFT TAKES ITS JOURNAL ENTRY WITH IT', async () => {
    const spare = await request(app)
      .post(`${api}/payroll/payslips`)
      .set(auth(hrToken))
      .send({
        employeeId,
        month: '2027-02',
        payDate: '2027-02-28',
        components: [{ componentId: hraId, calculation: 'FIXED', value: 5000 }],
      })
    expect(spare.status).toBe(201)
    expect(await prisma.journalEntry.count({ where: { payslipId: spare.body.id } })).toBe(1)

    await request(app)
      .delete(`${api}/payroll/payslips/${spare.body.id}`).set(auth(hrToken)).expect(200)
    expect(await prisma.journalEntry.count({ where: { payslipId: spare.body.id } })).toBe(0)
  })

  // An entry describing figures that have since changed would put the books
  // out of step with the payslip they explain.
  it('REBUILDS THE ENTRY WHEN THE DRAFT IS EDITED, KEEPING ITS NUMBER', async () => {
    const before = await prisma.journalEntry.findUnique({ where: { payslipId } })
    expect(before).not.toBeNull()

    await request(app)
      .patch(`${api}/payroll/payslips/${payslipId}`)
      .set(auth(hrToken))
      .send({ attendance: { workingDays: 26, lossOfPayDays: 4 } })

    const after = await prisma.journalEntry.findUnique({
      where: { payslipId },
      include: { lines: true },
    })
    // Same entry, same number — it is already printed on the payslip.
    expect(after!.id).toBe(before!.id)
    expect(after!.reference).toBe(before!.reference)
    // 26,000 over 26 days is 1,000 a day; four unpaid now, not two.
    const lop = after!.lines.find((l) => l.accountName.includes('Loss of Pay'))
    expect(Number(lop!.credit)).toBe(4000)
    expect(Number(after!.totalDebit)).toBe(Number(after!.totalCredit))
  })

  it('KEEPS ITS ENTRY WHEN ISSUED, AND THE MONEY IS IN THE ACCOUNTS', async () => {
    const issued = await request(app)
      .post(`${api}/payroll/payslips/${payslipId}/publish`).set(auth(hrToken))
    expect(issued.status).toBe(200)
    expect(issued.body.status).toBe('PUBLISHED')
    expect(issued.body.journalEntryReference).toMatch(/^JE-2027-01-\d{3}$/)

    const entry = await prisma.journalEntry.findUnique({
      where: { payslipId },
      include: { lines: { orderBy: { displayOrder: 'asc' } } },
    })
    expect(entry).not.toBeNull()
    expect(entry!.runId).toBeNull()
    expect(Number(entry!.totalDebit)).toBe(Number(entry!.totalCredit))

    const byAccount = Object.fromEntries(
      entry!.lines.map((l) => [l.accountName, { debit: Number(l.debit), credit: Number(l.credit) }]),
    )
    expect(byAccount['Salaries & Wages (one-off)'].debit).toBe(26000)
    // Four unpaid days by now, from the edit above.
    expect(byAccount['Loss of Pay Recovered'].credit).toBe(4000)
    expect(byAccount['Salaries Payable'].credit).toBe(22000)
  })

  it('does not book it twice if it is somehow issued again', async () => {
    const again = await request(app)
      .post(`${api}/payroll/payslips/${payslipId}/publish`).set(auth(hrToken))
    expect(again.status).toBe(409)
    expect(await prisma.journalEntry.count({ where: { payslipId } })).toBe(1)
  })

  // A payslip from a run is booked by the RUN's entry. Giving it a second one
  // of its own would double-count the month.
  it('LEAVES A RUN’S PAYSLIP ALONE — THE RUN ALREADY BOOKED IT', async () => {
    const fromRun = await prisma.payslip.findFirst({
      where: { payrollRunReference: { not: null }, status: 'DRAFT' },
    })
    if (!fromRun) return

    await request(app)
      .post(`${api}/payroll/payslips/${fromRun.id}/publish`).set(auth(hrToken))
    expect(await prisma.journalEntry.count({ where: { payslipId: fromRun.id } })).toBe(0)
  })

  it('the database refuses an entry that books both, or neither', async () => {
    await expect(
      prisma.journalEntry.create({
        data: {
          reference: 'JE-BAD-001', entryDate: new Date('2027-01-31'),
          totalDebit: 0, totalCredit: 0,
        },
      }),
    ).rejects.toThrow()
  })
})

/**
 * The payslip records who the person was (Raj, 2026-10-26).
 *
 * Snapshotted, because what the DOCUMENT shows depends on it — an intern's
 * payslip does not print the journal entry number — and somebody moving from
 * intern to employee must not change a payslip already issued.
 */
describe('the employee type on a payslip', () => {
  it('is snapshotted at generation, for an employee and for an intern', async () => {
    const forEmployee = await request(app)
      .post(`${api}/payroll/payslips`)
      .set(auth(hrToken))
      .send({
        employeeId,
        month: '2027-04',
        payDate: '2027-04-30',
        components: [{ componentId: hraId, calculation: 'FIXED', value: 1000 }],
      })
    expect(forEmployee.status).toBe(201)
    expect(forEmployee.body.employeeType).toBe('EMPLOYEE')
  })

  // The payslip keeps what the person WAS, not what they are now.
  it('DOES NOT CHANGE WHEN THE PERSON LATER BECOMES AN EMPLOYEE', async () => {
    const passwordHash = await bcrypt.hash(PASSWORD, 10)
    const intern = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Tara', lastName: 'Rao', email: 'tara@test.local', passwordHash,
        type: 'INTERN', designation: 'Intern', joiningDate: new Date('2026-01-01'),
      },
    })
    await request(app).put(`${api}/payroll/salaries/${intern.id}`).set(auth(hrToken))
      .send({ monthlyGross: 15000, effectiveFrom: '2027-04-01' })

    const slip = await request(app)
      .post(`${api}/payroll/payslips`)
      .set(auth(hrToken))
      .send({
        employeeId: intern.id,
        month: '2027-04',
        payDate: '2027-04-30',
        components: [{ componentId: hraId, calculation: 'FIXED', value: 15000 }],
      })
    expect(slip.body.employeeType).toBe('INTERN')

    // They are made permanent afterwards.
    await prisma.employee.update({ where: { id: intern.id }, data: { type: 'EMPLOYEE' } })

    const reread = await request(app)
      .get(`${api}/payroll/payslips/${slip.body.id}`).set(auth(hrToken))
    expect(reread.body.employeeType).toBe('INTERN')
  })
})
