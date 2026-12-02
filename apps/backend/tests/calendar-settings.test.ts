/**
 * Company calendar (PRD §89, §90), global settings (§22), and replacing the
 * working-week baseline.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { countWorkingDays } from '../src/work-calendar/work-calendar.service.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let superToken = ''
let hrToken = ''
let deptToken = ''
let empToken = ''

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Tech' } })
  await prisma.admin.createMany({
    data: [
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'DA', email: 'da@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: dept.id },
    ],
  })
  for (let d = 0; d <= 6; d++) {
    await prisma.workWeekRule.create({
      data: { dayOfWeek: d, isWorkingDay: d !== 0, effectiveFrom: new Date('2026-01-01') },
    })
  }
  await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: 'E', lastName: 'X', email: 'emp@test.local', passwordHash,
      joiningDate: new Date('2026-01-01'),
      departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
    },
  })

  superToken = await login('admin', 'super@test.local')
  hrToken = await login('admin', 'hr@test.local')
  deptToken = await login('admin', 'da@test.local')
  empToken = await login('employee', 'emp@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('Company calendar (PRD §89, §90)', () => {
  afterEach(() => prisma.calendarEvent.deleteMany({}))

  const create = (token: string, body: Record<string, unknown> = {}) =>
    request(app).post(`${api}/calendar/events`).set(auth(token)).send({
      title: 'Annual town hall', type: 'COMPANY_EVENT',
      startDate: '2026-09-10', endDate: '2026-09-10', ...body,
    })

  it('is readable by employees (PRD §89)', async () => {
    await create(hrToken)
    const res = await request(app).get(`${api}/calendar/events`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body[0].title).toBe('Annual town hall')
  })

  it('is editable by HR and Super Admin, read-only for Department Admin (D9)', async () => {
    expect((await create(hrToken)).status).toBe(201)
    expect((await create(superToken, { title: 'Another' })).status).toBe(201)
    expect((await create(deptToken, { title: 'Nope' })).status).toBe(403)
    expect((await create(empToken, { title: 'Nope' })).status).toBe(403)

    // ...but a Department Admin can still read it.
    expect((await request(app).get(`${api}/calendar/events`).set(auth(deptToken))).status).toBe(200)
  })

  it('filters by overlapping range, not containment', async () => {
    await create(hrToken, { startDate: '2026-09-01', endDate: '2026-09-30' })
    // A window inside the event must still find it.
    const res = await request(app).get(`${api}/calendar/events?from=2026-09-15&to=2026-09-16`)
      .set(auth(empToken))
    expect(res.body).toHaveLength(1)
  })

  it('does NOT affect whether a day is a working day (D19)', async () => {
    const before = await countWorkingDays(new Date('2026-09-10T00:00:00Z'), new Date('2026-09-10T00:00:00Z'))
    await create(hrToken)
    const after = await countWorkingDays(new Date('2026-09-10T00:00:00Z'), new Date('2026-09-10T00:00:00Z'))
    // Calendar events are informational; working days come from /work-calendar.
    expect(after).toBe(before)
  })

  it('updates and deletes, with an audit trail', async () => {
    const created = await create(hrToken)
    await request(app).patch(`${api}/calendar/events/${created.body.id}`).set(auth(hrToken))
      .send({ title: 'Town hall (moved)', type: 'COMPANY_EVENT', startDate: '2026-09-11', endDate: '2026-09-11' })
      .expect(200)
    await request(app).delete(`${api}/calendar/events/${created.body.id}`).set(auth(hrToken)).expect(204)

    const actions = await prisma.auditLog.findMany({
      where: { entityType: 'CalendarEvent', entityId: created.body.id }, select: { action: true },
    })
    expect(actions.map((a) => a.action).sort()).toEqual([
      'calendar_event.create', 'calendar_event.delete', 'calendar_event.update',
    ])
  })

  it('rejects an end date before the start', async () => {
    const res = await create(hrToken, { startDate: '2026-09-10', endDate: '2026-09-01' })
    expect(res.status).toBe(422)
  })
})

describe('Global settings (PRD §22)', () => {
  afterEach(() => prisma.systemSetting.deleteMany({}))

  it('returns defaults when nothing has been stored', async () => {
    const res = await request(app).get(`${api}/settings`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      organizationTimezone: 'Asia/Kolkata',
      casualLeaveMaxRequestDays: 7,
      medicalCertificateRetentionDays: 365,
    })
  })

  it('is changed by Super Admin only', async () => {
    expect((await request(app).patch(`${api}/settings`).set(auth(hrToken))
      .send({ casualLeaveMaxRequestDays: 10 })).status).toBe(403)
    expect((await request(app).patch(`${api}/settings`).set(auth(deptToken))
      .send({ casualLeaveMaxRequestDays: 10 })).status).toBe(403)

    const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ casualLeaveMaxRequestDays: 10 })
    expect(res.status).toBe(200)
    expect(res.body.casualLeaveMaxRequestDays).toBe(10)
  })

  it('rejects an unknown key, so a typo cannot create a dead setting', async () => {
    const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ casualLeaveMaxRequestDaze: 10 })
    expect(res.status).toBe(422)
  })

  it('rejects out-of-range values', async () => {
    const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ medicalCertificateRetentionDays: 5 })
    expect(res.status).toBe(422)
  })

  it('audits the change with before and after', async () => {
    await request(app).patch(`${api}/settings`).set(auth(superToken))
      .send({ forgotCheckoutReminderDelayMinutes: 90 }).expect(200)
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'settings.update' }, orderBy: { createdAt: 'desc' },
    })
    expect(audit.beforeData).toMatchObject({ forgotCheckoutReminderDelayMinutes: 60 })
    expect(audit.afterData).toMatchObject({ forgotCheckoutReminderDelayMinutes: 90 })
  })

  it('is not readable by an employee', async () => {
    expect((await request(app).get(`${api}/settings`).set(auth(empToken))).status).toBe(403)
  })

  // The letterhead belongs to DENDO, not to the code (2026-10-16). The blank
  // case is the one that matters: a payslip leaves the line off rather than
  // printing an empty one, so an empty string has to be storable.
  describe('the payslip letterhead', () => {
    it('starts as the company name alone, with no invented address', async () => {
      const res = await request(app).get(`${api}/settings`).set(auth(hrToken))
      expect(res.body.payslipCompanyName).toBe('DENDO')
      expect(res.body.payslipCompanyAddress).toBe('')
      expect(res.body.payslipFooterNote).toBe('')
    })

    it('stores an address with its line breaks intact', async () => {
      const address = '123 Example Street\nTiruppur, Tamil Nadu 641601'
      const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ payslipCompanyAddress: address })
      expect(res.status).toBe(200)
      expect(res.body.payslipCompanyAddress).toBe(address)

      const read = await request(app).get(`${api}/settings`).set(auth(hrToken))
      expect(read.body.payslipCompanyAddress).toBe(address)
    })

    it('accepts an empty address, which is how the line is removed', async () => {
      await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ payslipCompanyAddress: 'Old address' }).expect(200)

      const cleared = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ payslipCompanyAddress: '' })
      expect(cleared.status).toBe(200)
      expect(cleared.body.payslipCompanyAddress).toBe('')
    })

    it('refuses an empty company name — a payslip needs one', async () => {
      const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ payslipCompanyName: '   ' })
      expect(res.status).toBe(422)
    })

    it('refuses an address longer than the field allows', async () => {
      const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ payslipCompanyAddress: 'x'.repeat(301) })
      expect(res.status).toBe(422)
    })

    it('is changed by Super Admin only', async () => {
      expect((await request(app).patch(`${api}/settings`).set(auth(hrToken))
        .send({ payslipCompanyAddress: 'Tiruppur' })).status).toBe(403)
    })

    it('stores the reimbursement bill threshold', async () => {
      const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ reimbursementReceiptRequiredAbove: 250 })
      expect(res.body.reimbursementReceiptRequiredAbove).toBe(250)

      // Zero is a real choice: a bill on every claim.
      const zero = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ reimbursementReceiptRequiredAbove: 0 })
      expect(zero.status).toBe(200)
      expect(zero.body.reimbursementReceiptRequiredAbove).toBe(0)
    })

    it('refuses a negative threshold', async () => {
      const res = await request(app).patch(`${api}/settings`).set(auth(superToken))
        .send({ reimbursementReceiptRequiredAbove: -1 })
      expect(res.status).toBe(422)
    })
  })
})

describe('Replacing the working-week baseline', () => {
  afterEach(async () => {
    await prisma.workWeekRule.deleteMany({})
    for (let d = 0; d <= 6; d++) {
      await prisma.workWeekRule.create({
        data: { dayOfWeek: d, isWorkingDay: d !== 0, effectiveFrom: new Date('2026-01-01') },
      })
    }
  })

  const replace = (token: string, body: Record<string, unknown>) =>
    request(app).put(`${api}/work-calendar/rules`).set(auth(token)).send(body)

  const fiveDayWeek = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
    dayOfWeek,
    isWorkingDay: dayOfWeek !== 0 && dayOfWeek !== 6,
  }))

  it('is Super Admin only — it re-bases every working-day calculation', async () => {
    expect((await replace(hrToken, { effectiveFrom: '2027-01-01', days: fiveDayWeek })).status).toBe(403)
    expect((await replace(superToken, { effectiveFrom: '2027-01-01', days: fiveDayWeek })).status).toBe(200)
  })

  it('requires all seven days', async () => {
    const res = await replace(superToken, { effectiveFrom: '2027-01-01', days: fiveDayWeek.slice(0, 5) })
    expect(res.status).toBe(422)
  })

  it('closes the previous ruleset instead of editing it (PRD §98)', async () => {
    await replace(superToken, { effectiveFrom: '2027-01-01', days: fiveDayWeek }).expect(200)

    const old = await prisma.workWeekRule.findMany({ where: { effectiveTo: { not: null } } })
    const current = await prisma.workWeekRule.findMany({ where: { effectiveTo: null } })
    expect(old).toHaveLength(7)
    expect(current).toHaveLength(7)
    // The old rows survive, ended the day before the new ones begin, so a
    // report over 2026 still sees the six-day week.
    expect(old[0]!.effectiveTo?.toISOString().slice(0, 10)).toBe('2026-12-31')
  })

  it('does NOT retroactively change past dates (PRD §98)', async () => {
    await replace(superToken, { effectiveFrom: '2027-01-01', days: fiveDayWeek }).expect(200)

    // Saturday 2026-09-05 predates the change, so the six-day week still
    // applies: it remains a working day. Reading only the CURRENT ruleset
    // would have made it non-working and silently re-priced every past leave
    // request that spanned a Saturday.
    const past = await countWorkingDays(new Date('2026-09-05T00:00:00Z'), new Date('2026-09-05T00:00:00Z'))
    expect(past).toBe(1)

    // Saturday 2027-01-02 falls under the new five-day week.
    const future = await countWorkingDays(new Date('2027-01-02T00:00:00Z'), new Date('2027-01-02T00:00:00Z'))
    expect(future).toBe(0)
  })

  it('handles a range straddling the changeover', async () => {
    await replace(superToken, { effectiveFrom: '2027-01-01', days: fiveDayWeek }).expect(200)
    // Sat 2026-12-26 (working, old week) .. Sat 2027-01-02 (off, new week).
    const days = await countWorkingDays(new Date('2026-12-26T00:00:00Z'), new Date('2027-01-02T00:00:00Z'))
    // 26th Sat(work), 27th Sun(off), 28th–31st Mon–Thu(work), 1st Fri(work), 2nd Sat(off)
    expect(days).toBe(6)
  })
})
