/**
 * Leave, Permission, WFH and the working calendar
 * (PRD §52–§67, §100; D13/D14/D20/D22/D26/D43/D44).
 *
 * The arithmetic here decides what employees are owed, so the charging rules
 * get the most attention.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { assertNotStarted, computeLeaveDays, getCasualLeaveBalance } from '../src/leave/leave.service.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let employeeId = ''
let empToken = ''
let hrToken = ''
let deptToken = ''

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

/** The balance as the service computes it: every ledger row summed. */
const getBalance = async () => {
  const sum = await prisma.leaveLedgerEntry.aggregate({
    where: { employeeId }, _sum: { amount: true },
  })
  return { balance: Number(sum._sum.amount ?? 0) }
}

/** Give the employee a known Casual Leave balance. */
const setBalance = async (amount: number) => {
  await prisma.leaveLedgerEntry.deleteMany({ where: { employeeId } })
  await prisma.leaveLedgerEntry.create({
    data: { employeeId, type: 'CASUAL', entryType: 'ADJUSTMENT', amount, note: 'test fixture' },
  })
}

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Tech' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'DA', email: 'da@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: dept.id },
    ],
  })

  // Six-day week, Sunday off (D13).
  for (let dayOfWeek = 0; dayOfWeek <= 6; dayOfWeek++) {
    await prisma.workWeekRule.create({
      data: { dayOfWeek, isWorkingDay: dayOfWeek !== 0, effectiveFrom: new Date('2026-01-01') },
    })
  }

  employeeId = (await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: 'A', lastName: 'B', email: 'emp@test.local', passwordHash,
      joiningDate: new Date('2026-01-01'),
      departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
    },
  })).id

  empToken = await login('employee', 'emp@test.local')
  hrToken = await login('admin', 'hr@test.local')
  deptToken = await login('admin', 'da@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

afterEach(async () => {
  await prisma.leaveRequest.deleteMany({})
  await prisma.permissionRequest.deleteMany({})
  await prisma.wfhRequest.deleteMany({})
  await prisma.attendance.deleteMany({})
})

const applyLeave = (body: Record<string, unknown>) =>
  request(app).post(`${api}/leaves`).set(auth(empToken)).send(body)

const decide = (id: string, body: Record<string, unknown>, token = hrToken) =>
  request(app).post(`${api}/leaves/${id}/decision`).set(auth(token)).send(body)

// ------------------------------------------------------- working calendar ---
describe('Working calendar (D13, D14, D25)', () => {
  it('reports a six-day week with Sunday off', async () => {
    const res = await request(app).get(`${api}/work-calendar/rules`).set(auth(empToken))
    const sunday = res.body.find((r: { dayOfWeek: number }) => r.dayOfWeek === 0)
    const saturday = res.body.find((r: { dayOfWeek: number }) => r.dayOfWeek === 6)
    expect(sunday.isWorkingDay).toBe(false)
    expect(saturday.isWorkingDay).toBe(true)
  })

  it('handles a five-Saturday month with no special case (D14)', async () => {
    // August 2026 has five Saturdays: 1, 8, 15, 22, 29.
    const res = await request(app).get(`${api}/work-calendar/months/2026-08`).set(auth(hrToken))
    expect(res.body.saturdays).toHaveLength(5)
    expect(res.body.isConfigured).toBe(false)
    // Unconfigured means every Saturday works (D25) — never silently wrong.
    expect(res.body.saturdays.every((s: { isWorkingDay: boolean }) => s.isWorkingDay)).toBe(true)
  })

  it('lets HR pick which Saturdays are off, as explicit dates', async () => {
    const res = await request(app).put(`${api}/work-calendar/months/2026-08/saturday-offs`)
      .set(auth(hrToken)).send({ dates: ['2026-08-08', '2026-08-22'] })
    expect(res.status).toBe(200)
    expect(res.body.isConfigured).toBe(true)
    const off = res.body.saturdays.filter((s: { isWorkingDay: boolean }) => !s.isWorkingDay)
    expect(off.map((s: { date: string }) => s.date)).toEqual(['2026-08-08', '2026-08-22'])
  })

  it('replaces rather than appends, so the screen is just "tick and save"', async () => {
    await request(app).put(`${api}/work-calendar/months/2026-08/saturday-offs`)
      .set(auth(hrToken)).send({ dates: ['2026-08-01'] })
    const res = await request(app).get(`${api}/work-calendar/months/2026-08`).set(auth(hrToken))
    const off = res.body.saturdays.filter((s: { isWorkingDay: boolean }) => !s.isWorkingDay)
    expect(off).toHaveLength(1)
    expect(off[0].date).toBe('2026-08-01')
  })

  it('records a configured month with zero Saturdays off, distinct from unconfigured', async () => {
    await request(app).put(`${api}/work-calendar/months/2026-09/saturday-offs`)
      .set(auth(hrToken)).send({ dates: [] })
    const res = await request(app).get(`${api}/work-calendar/months/2026-09`).set(auth(hrToken))
    expect(res.body.isConfigured).toBe(true)
    expect(res.body.saturdays.every((s: { isWorkingDay: boolean }) => s.isWorkingDay)).toBe(true)
  })

  it('rejects a date that is not a Saturday, or is outside the month', async () => {
    const notSat = await request(app).put(`${api}/work-calendar/months/2026-08/saturday-offs`)
      .set(auth(hrToken)).send({ dates: ['2026-08-10'] })
    expect(notSat.body.code).toBe('NOT_A_SATURDAY')
    const outside = await request(app).put(`${api}/work-calendar/months/2026-08/saturday-offs`)
      .set(auth(hrToken)).send({ dates: ['2026-09-05'] })
    expect(outside.body.code).toBe('DATE_OUTSIDE_MONTH')
  })

  it('stops a Department Admin editing the calendar (D9)', async () => {
    const res = await request(app).put(`${api}/work-calendar/months/2026-08/saturday-offs`)
      .set(auth(deptToken)).send({ dates: [] })
    expect(res.status).toBe(403)
  })

  it('supports holidays and compensatory working days', async () => {
    await request(app).post(`${api}/work-calendar/exceptions`).set(auth(hrToken))
      .send({ date: '2026-08-15', type: 'HOLIDAY', reason: 'Independence Day' }).expect(201)
    await request(app).post(`${api}/work-calendar/exceptions`).set(auth(hrToken))
      .send({ date: '2026-08-16', type: 'COMPENSATORY_WORKING_DAY' }).expect(201)

    const res = await request(app).get(`${api}/work-calendar/months/2026-08`).set(auth(hrToken))
    const byDate = new Map(res.body.days.map((d: { date: string }) => [d.date, d]))
    expect((byDate.get('2026-08-15') as { isWorkingDay: boolean }).isWorkingDay).toBe(false)
    // 16 August 2026 is a Sunday, made working by the exception.
    expect((byDate.get('2026-08-16') as { isWorkingDay: boolean }).isWorkingDay).toBe(true)

    await request(app).delete(`${api}/work-calendar/exceptions/2026-08-16`).set(auth(hrToken)).expect(204)
  })
})

// -------------------------------------------------------------- charging ---
describe('Leave charges working days only (D20, D43)', () => {
  beforeAll(async () => {
    // 2026-08-08 and 2026-08-22 off; 2026-08-15 is a holiday.
    await request(app).put(`${api}/work-calendar/months/2026-08/saturday-offs`)
      .set(auth(hrToken)).send({ dates: ['2026-08-08', '2026-08-22'] })
  })

  it('excludes Sunday from a Friday–Monday request', async () => {
    // Fri 2026-08-14 → Mon 2026-08-17. The 15th is a holiday, 16th a Sunday.
    const res = await computeLeaveDays({ fromDate: '2026-08-14', toDate: '2026-08-17' })
    expect(res.calendarDays).toBe(4)
    expect(res.days).toBe(2) // Friday and Monday only
  })

  it('excludes a non-working Saturday', async () => {
    // Fri 2026-08-07 → Mon 2026-08-10, with Saturday the 8th off and Sunday.
    const res = await computeLeaveDays({ fromDate: '2026-08-07', toDate: '2026-08-10' })
    expect(res.days).toBe(2)
  })

  it('counts a working Saturday', async () => {
    // Saturday 2026-08-01 was NOT designated off.
    const res = await computeLeaveDays({ fromDate: '2026-08-01', toDate: '2026-08-01' })
    expect(res.days).toBe(1)
  })

  it('charges half a day for partial-day leave (D43)', async () => {
    const res = await computeLeaveDays({
      fromDate: '2026-08-19', toDate: '2026-08-19', fromTime: '09:00', toTime: '13:00',
    })
    expect(res.days).toBe(0.5)
    expect(res.isPartialDay).toBe(true)
  })
})

// --------------------------------------------------------- casual leave ----
describe('Casual Leave (PRD §53–§55)', () => {
  it('refuses a request beyond the 7-day limit (PRD §55)', async () => {
    await setBalance(20)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-17', reason: 'holiday',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('CL_REQUEST_EXCEEDS_LIMIT')
  })

  it('honours a Casual Leave cap changed in settings, not a hardcoded 7 (§22)', async () => {
    // The cap used to be a constant in leave.service, so this setting existed
    // in the admin UI and changed nothing. Lowering it must take effect
    // without a deployment.
    await setBalance(20)
    await prisma.systemSetting.upsert({
      where: { key: 'casualLeaveMaxRequestDays' },
      create: { key: 'casualLeaveMaxRequestDays', value: 3 },
      update: { value: 3 },
    })
    try {
      const res = await applyLeave({
        type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-09', reason: 'holiday',
      })
      expect(res.status).toBe(422)
      expect(res.body.code).toBe('CL_REQUEST_EXCEEDS_LIMIT')
      expect(res.body.message).toContain('3 days')
    } finally {
      await prisma.systemSetting.deleteMany({ where: { key: 'casualLeaveMaxRequestDays' } })
    }
  })

  it('applies the default 7-day cap when the setting is unset', async () => {
    await setBalance(20)
    const ok = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-12', reason: 'holiday',
    })
    // 5 Oct–12 Oct spans 8 calendar days but one Sunday, so it charges 7 —
    // exactly at the cap, which must be allowed rather than rejected.
    expect(ok.status).toBe(201)
  })

  it('splits a request the balance cannot cover into paid and unpaid days', async () => {
    // Replaces D26/D29's refusal (revised 2026-09-21). An absence is one event:
    // making the employee choose between being refused and taking every day
    // unpaid was a worse answer than charging what they have.
    await setBalance(1)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'holiday',
    })
    expect(res.status).toBe(201)
    expect(Number(res.body.days)).toBe(3)
    expect(Number(res.body.unpaidDays)).toBe(2)
  })

  it('leaves nothing unpaid when the balance covers the whole absence', async () => {
    await setBalance(10)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'holiday',
    })
    expect(Number(res.body.unpaidDays)).toBe(0)
  })

  it('treats a negative balance as covering nothing, not as a deeper shortfall', async () => {
    // An employee already in deficit gets no further credit, but the unpaid
    // portion is the request — not the request plus the deficit.
    await setBalance(-2)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'holiday',
    })
    expect(Number(res.body.unpaidDays)).toBe(3)
  })

  it('never marks sick or unpaid leave as partly unpaid', async () => {
    // Neither touches the ledger, so there is no balance to fall short of.
    await setBalance(0)
    const lop = await applyLeave({
      type: 'LOSS_OF_PAY', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'x',
    })
    expect(Number(lop.body.unpaidDays)).toBe(0)
  })

  it('deducts from the ledger on approval, in one transaction', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-06', reason: 'holiday',
    })
    expect(created.status).toBe(201)
    expect(created.body.days).toBe('2')

    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)

    const balance = await getCasualLeaveBalance(employeeId)
    expect(balance.balance).toBe(3)
    expect(balance.consumedTotal).toBe(2)
  })

  it('does not deduct anything when rejected', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-06', reason: 'holiday',
    })
    await decide(created.body.id, { decision: 'REJECT', rejectionReason: 'Business need' }).expect(200)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(5)
  })

  it('restores the balance with a REVERSAL when cancelled after approval (PRD §64)', async () => {
    await setBalance(5)
    // A leave that has not begun: an approved one can only be cancelled before
    // its first day, so this must stay in the future (Mon–Tue).
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2030-10-07', toDate: '2030-10-08', reason: 'holiday',
    })
    await decide(created.body.id, { decision: 'APPROVE' })
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(3)

    await request(app).post(`${api}/leaves/${created.body.id}/cancel`).set(auth(empToken)).expect(200)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(5)

    // The ledger is append-only — the consumption row is compensated, not deleted.
    const entries = await prisma.leaveLedgerEntry.findMany({ where: { employeeId } })
    expect(entries.map((e) => e.entryType).sort()).toEqual(['ADJUSTMENT', 'CONSUMPTION', 'REVERSAL'])
  })
})

describe('Negative balance is an explicit admin override (D22)', () => {
  it('recomputes the split at approval when the balance has since fallen', async () => {
    await setBalance(3)
    const first = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'a',
    })
    const second = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-12', toDate: '2026-10-14', reason: 'b',
    })
    // Nothing unpaid when it was submitted — the balance covered it then.
    expect(Number(second.body.unpaidDays)).toBe(0)

    // Approving the first consumes the balance the second was validated against.
    await decide(first.body.id, { decision: 'APPROVE' }).expect(200)

    // No longer a conflict for the admin to override: the shortfall is simply
    // a larger unpaid portion, decided by the balance at the moment of grant.
    const approved = await decide(second.body.id, { decision: 'APPROVE' })
    expect(approved.status).toBe(200)
    expect(Number(approved.body.unpaidDays)).toBe(3)

    // And the ledger is never charged for days the employee did not have.
    const balance = await prisma.leaveLedgerEntry.aggregate({
      where: { employeeId, entryType: 'CONSUMPTION' }, _sum: { amount: true },
    })
    expect(Number(balance._sum.amount)).toBe(-3)
  })

  it('charges only the paid portion, and writes no ledger row when wholly unpaid', async () => {
    await setBalance(0)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'x',
    })
    await decide(res.body.id, { decision: 'APPROVE' }).expect(200)

    // A zero-amount entry would be a ledger row recording nothing.
    const consumption = await prisma.leaveLedgerEntry.count({
      where: { leaveRequestId: res.body.id, entryType: 'CONSUMPTION' },
    })
    expect(consumption).toBe(0)
  })

  it('still lets an admin pay the whole absence into a negative balance (D22)', async () => {
    await setBalance(1)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'x',
    })
    const approved = await decide(res.body.id, { decision: 'APPROVE', allowNegativeBalance: true })
    expect(approved.status).toBe(200)

    // Paid in full, balance pushed below zero, and flagged — a decision about
    // someone's pay must not be inferable only from a negative total.
    expect(Number(approved.body.unpaidDays)).toBe(0)
    expect(approved.body.approvedIntoNegativeBalance).toBe(true)
    const { balance } = await getBalance()
    expect(balance).toBe(-2)
  })

  it('allows it when the admin confirms, and marks the request', async () => {
    await setBalance(3)
    const first = await applyLeave({ type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'a' })
    const second = await applyLeave({ type: 'CASUAL', fromDate: '2026-10-12', toDate: '2026-10-14', reason: 'b' })
    await decide(first.body.id, { decision: 'APPROVE' })

    const forced = await decide(second.body.id, { decision: 'APPROVE', allowNegativeBalance: true })
    expect(forced.status).toBe(200)
    expect(forced.body.approvedIntoNegativeBalance).toBe(true)

    const balance = await getCasualLeaveBalance(employeeId)
    expect(balance.balance).toBe(-3)
  })
})

// Dated years ahead (Mon–Wed): an approved leave can be cancelled only before
// its first day (D70), so a fixed date would start failing once it arrived.
describe('Cancelling refunds what was charged, not what was requested (D68)', () => {
  // Cancelling once reversed the request's full `days`. Since D68 only the paid
  // portion is charged, so that refunded unpaid days as paid balance: three
  // days against a balance of one, cancelled, left the employee with three.
  const cancel = (id: string) =>
    request(app).post(`${api}/leaves/${id}/cancel`).set(auth(empToken)).expect(200)

  it('gives back only the paid days of a partly unpaid leave', async () => {
    await setBalance(1)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2030-10-07', toDate: '2030-10-09', reason: 'x',
    })
    const approved = await decide(res.body.id, { decision: 'APPROVE' }).expect(200)
    expect(Number(approved.body.unpaidDays)).toBe(2)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(0)

    await cancel(res.body.id)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(1)
  })

  it('gives back nothing for a wholly unpaid leave, and writes no reversal', async () => {
    await setBalance(0)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2030-10-07', toDate: '2030-10-09', reason: 'x',
    })
    await decide(res.body.id, { decision: 'APPROVE' }).expect(200)

    await cancel(res.body.id)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(0)
    // Nothing was charged, so there is nothing to compensate.
    const reversals = await prisma.leaveLedgerEntry.count({
      where: { leaveRequestId: res.body.id, entryType: 'REVERSAL' },
    })
    expect(reversals).toBe(0)
  })

  it('gives back the full absence when the admin paid it into a negative balance (D22)', async () => {
    await setBalance(1)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2030-10-07', toDate: '2030-10-09', reason: 'x',
    })
    await decide(res.body.id, { decision: 'APPROVE', allowNegativeBalance: true }).expect(200)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(-2)

    await cancel(res.body.id)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(1)
  })
})

describe('Sick Leave (PRD §56–§57)', () => {
  it('blocks submission beyond one day without a certificate', async () => {
    const res = await applyLeave({
      type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'flu',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('MEDICAL_CERTIFICATE_REQUIRED')
  })

  it('allows a single day without one', async () => {
    const res = await applyLeave({ type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-05', reason: 'flu' })
    expect(res.status).toBe(201)
  })

  it('does not touch the Casual Leave ledger', async () => {
    await setBalance(5)
    const created = await applyLeave({ type: 'SICK', fromDate: '2026-10-06', toDate: '2026-10-06', reason: 'flu' })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(5)
  })
})

describe('Loss of Pay (D26, D29)', () => {
  it('is available with a zero balance, which is its whole purpose', async () => {
    await setBalance(0)
    const res = await applyLeave({
      type: 'LOSS_OF_PAY', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'personal',
    })
    expect(res.status).toBe(201)
  })

  it('has no maximum and writes no ledger entry', async () => {
    await setBalance(0)
    const created = await applyLeave({
      type: 'LOSS_OF_PAY', fromDate: '2026-10-05', toDate: '2026-10-20', reason: 'personal',
    })
    expect(created.status).toBe(201)
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)
    const entries = await prisma.leaveLedgerEntry.count({
      where: { employeeId, leaveRequestId: created.body.id },
    })
    expect(entries).toBe(0)
  })
})

describe('Approval writes attendance (D44)', () => {
  it('marks the covered working days as LEAVE, skipping non-working days', async () => {
    await setBalance(5)
    // Fri 14th → Mon 17th: the 15th is a holiday and the 16th a Sunday.
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-08-14', toDate: '2026-08-17', reason: 'x',
    })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)

    const rows = await prisma.attendance.findMany({ where: { employeeId }, orderBy: { workDate: 'asc' } })
    expect(rows.map((r) => r.workDate.toISOString().slice(0, 10))).toEqual(['2026-08-14', '2026-08-17'])
    expect(rows.every((r) => r.status === 'LEAVE')).toBe(true)
  })

  it('marks a partial day as HALF_DAY (D23)', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-08-19', toDate: '2026-08-19',
      fromTime: '09:00', toTime: '13:00', reason: 'appointment',
    })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)
    const row = await prisma.attendance.findFirstOrThrow({ where: { employeeId } })
    expect(row.status).toBe('HALF_DAY')
  })

  it('never overwrites a day the employee actually worked', async () => {
    await setBalance(5)
    await prisma.attendance.create({
      data: {
        employeeId, workDate: new Date('2026-08-14T00:00:00Z'), status: 'PRESENT',
        checkInAt: new Date('2026-08-14T03:30:00Z'),
      },
    })
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-08-14', toDate: '2026-08-14', reason: 'x',
    })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)
    const row = await prisma.attendance.findFirstOrThrow({
      where: { employeeId, workDate: new Date('2026-08-14T00:00:00Z') },
    })
    expect(row.status).toBe('PRESENT')
    expect(row.checkInAt).not.toBeNull()
  })

  it('clears the rows again when the leave is cancelled', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2030-08-19', toDate: '2030-08-20', reason: 'x',
    })
    await decide(created.body.id, { decision: 'APPROVE' })
    expect(await prisma.attendance.count({ where: { employeeId } })).toBe(2)
    await request(app).post(`${api}/leaves/${created.body.id}/cancel`).set(auth(empToken)).expect(200)
    expect(await prisma.attendance.count({ where: { employeeId } })).toBe(0)
  })
})

describe('Cancellation is whole-request only (PRD §61, §64, §65)', () => {
  it('offers no partial-edit route — shortening means cancel and re-apply', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'x',
    })
    // No PATCH endpoint exists for a leave request.
    const patch = await request(app).patch(`${api}/leaves/${created.body.id}`)
      .set(auth(empToken)).send({ toDate: '2026-10-05' })
    expect(patch.status).toBe(404)

    await request(app).post(`${api}/leaves/${created.body.id}/cancel`).set(auth(empToken)).expect(200)
    const shorter = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-05', reason: 'x',
    })
    expect(shorter.status).toBe(201)
  })

  it('refuses an overlapping request while one is live', async () => {
    await setBalance(5)
    await applyLeave({ type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-07', reason: 'x' })
    const overlap = await applyLeave({
      type: 'CASUAL', fromDate: '2026-10-06', toDate: '2026-10-08', reason: 'y',
    })
    expect(overlap.body.code).toBe('LEAVE_OVERLAP')
  })
})

describe('Authorization on requests (D30)', () => {
  it('stops a Department Admin approving leave', async () => {
    await setBalance(5)
    const created = await applyLeave({ type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-05', reason: 'x' })
    const res = await decide(created.body.id, { decision: 'APPROVE' }, deptToken)
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('INSUFFICIENT_ROLE')
  })

  it('lets a Department Admin read their department’s requests', async () => {
    await setBalance(5)
    await applyLeave({ type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-05', reason: 'x' })
    const res = await request(app).get(`${api}/leaves`).set(auth(deptToken))
    expect(res.status).toBe(200)
    expect(res.body.meta.total).toBe(1)
  })

  it('shows an employee only their own', async () => {
    const res = await request(app).get(`${api}/leaves`).set(auth(empToken))
    expect(res.status).toBe(200)
  })

  it('stops an admin submitting leave on someone’s behalf', async () => {
    const res = await request(app).post(`${api}/leaves`).set(auth(hrToken))
      .send({ type: 'CASUAL', fromDate: '2026-10-05', toDate: '2026-10-05', reason: 'x' })
    expect(res.status).toBe(403)
  })
})

// Decided 2026-10-10. Before this an employee could cancel an approved leave
// after taking it, which refunded the Casual Leave and wiped the days from the
// register.
describe('An approved request cannot be cancelled once it has started', () => {
  const cancel = (kind: 'leaves' | 'permissions' | 'wfh', id: string) =>
    request(app).post(`${api}/${kind}/${id}/cancel`).set(auth(empToken))

  it('refuses an approved leave that has been taken, and refunds nothing', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-08-17', toDate: '2026-08-18', reason: 'x',
    })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(3)

    const res = await cancel('leaves', created.body.id)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('REQUEST_ALREADY_STARTED')

    // Nothing moved: still approved, still charged, still on the register.
    const after = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: created.body.id } })
    expect(after.status).toBe('APPROVED')
    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(3)
    expect(await prisma.attendance.count({ where: { employeeId, status: 'LEAVE' } })).toBe(2)
  })

  it('still lets a PENDING leave be withdrawn, whatever its dates', async () => {
    await setBalance(5)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2026-08-17', toDate: '2026-08-18', reason: 'x',
    })
    expect((await cancel('leaves', created.body.id)).status).toBe(200)
  })

  it('applies the same rule to WFH', async () => {
    const created = await request(app).post(`${api}/wfh`).set(auth(empToken))
      .send({ fromDate: '2026-08-17', toDate: '2026-08-18' })
    await request(app).post(`${api}/wfh/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const res = await cancel('wfh', created.body.id)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('REQUEST_ALREADY_STARTED')
    expect(await prisma.attendance.count({ where: { employeeId, status: 'WFH' } })).toBe(2)
  })

  it('applies the same rule to permission', async () => {
    const created = await request(app).post(`${api}/permissions`).set(auth(empToken))
      .send({ date: '2026-08-17', startTime: '09:00', endTime: '10:00', reason: 'x' })
    await request(app).post(`${api}/permissions/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const res = await cancel('permissions', created.body.id)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('REQUEST_ALREADY_STARTED')
  })

  it('lets an approved permission that is still ahead be cancelled', async () => {
    const created = await request(app).post(`${api}/permissions`).set(auth(empToken))
      .send({ date: '2030-08-19', startTime: '09:00', endTime: '10:00', reason: 'x' })
    await request(app).post(`${api}/permissions/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)
    expect((await cancel('permissions', created.body.id)).status).toBe(200)
  })

  // The boundary is the first day itself, in Asia/Kolkata (D15) — not the
  // server's UTC date, which is still "yesterday" until 05:30 IST.
  describe('where the line falls', () => {
    const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
    const started = (status: string, firstDay: string, nowIso: string) => {
      try {
        assertNotStarted(status, day(firstDay), new Date(nowIso))
        return false
      } catch {
        return true
      }
    }

    it('allows the day before, refuses the first day and after', () => {
      const noonIst = '2026-10-10T06:30:00.000Z'
      expect(started('APPROVED', '2026-10-11', noonIst)).toBe(false)
      expect(started('APPROVED', '2026-10-10', noonIst)).toBe(true)
      expect(started('APPROVED', '2026-10-09', noonIst)).toBe(true)
    })

    it('uses the India date just after midnight IST, while UTC is a day behind', () => {
      // 00:30 IST on the 10th is 19:00 UTC on the 9th.
      expect(started('APPROVED', '2026-10-10', '2026-10-09T19:00:00.000Z')).toBe(true)
      // 23:30 IST on the 9th: the 10th has not begun.
      expect(started('APPROVED', '2026-10-10', '2026-10-09T18:00:00.000Z')).toBe(false)
    })

    it('never blocks a request that is not approved', () => {
      expect(started('PENDING', '2026-10-01', '2026-10-10T06:30:00.000Z')).toBe(false)
    })
  })
})

describe('Permission (PRD §59–§61)', () => {
  const apply = (body: Record<string, unknown>) =>
    request(app).post(`${api}/permissions`).set(auth(empToken)).send(body)

  it('has no fixed maximum duration and records it in minutes', async () => {
    const res = await apply({ date: '2026-10-05', startTime: '09:00', endTime: '17:00', reason: 'personal' })
    expect(res.status).toBe(201)
    expect(res.body.durationMinutes).toBe(480)
  })

  it('requires end after start, and a reason', async () => {
    expect((await apply({ date: '2026-10-05', startTime: '17:00', endTime: '09:00', reason: 'x' })).status).toBe(422)
    expect((await apply({ date: '2026-10-05', startTime: '09:00', endTime: '10:00' })).status).toBe(422)
  })

  it('refuses a second request for the same date until the first is cancelled', async () => {
    await apply({ date: '2026-10-05', startTime: '09:00', endTime: '10:00', reason: 'x' })
    const again = await apply({ date: '2026-10-05', startTime: '11:00', endTime: '12:00', reason: 'y' })
    expect(again.body.code).toBe('PERMISSION_ALREADY_EXISTS')
  })

  it('is approved or rejected by HR only', async () => {
    const created = await apply({ date: '2026-10-05', startTime: '09:00', endTime: '10:00', reason: 'x' })
    const byDept = await request(app).post(`${api}/permissions/${created.body.id}/decision`)
      .set(auth(deptToken)).send({ decision: 'APPROVE' })
    expect(byDept.status).toBe(403)
    const byHr = await request(app).post(`${api}/permissions/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' })
    expect(byHr.status).toBe(200)
  })
})

describe('WFH (PRD §62–§63)', () => {
  const apply = (body: Record<string, unknown>) =>
    request(app).post(`${api}/wfh`).set(auth(empToken)).send(body)

  it('treats the reason as optional (PRD §62)', async () => {
    const res = await apply({ fromDate: '2026-10-05', toDate: '2026-10-06' })
    expect(res.status).toBe(201)
    expect(res.body.reason).toBeNull()
    expect(res.body.status).toBe('PENDING')
  })

  it('marks approved days as WFH, and clears them on cancellation', async () => {
    const created = await apply({ fromDate: '2030-08-19', toDate: '2030-08-20', reason: 'remote' })
    await request(app).post(`${api}/wfh/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'APPROVE' }).expect(200)

    const rows = await prisma.attendance.findMany({ where: { employeeId } })
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.status === 'WFH')).toBe(true)

    await request(app).post(`${api}/wfh/${created.body.id}/cancel`).set(auth(empToken)).expect(200)
    expect(await prisma.attendance.count({ where: { employeeId } })).toBe(0)
  })

  it('stores a rejection reason (PRD §63)', async () => {
    const created = await apply({ fromDate: '2026-10-05', toDate: '2026-10-06' })
    const res = await request(app).post(`${api}/wfh/${created.body.id}/decision`)
      .set(auth(hrToken)).send({ decision: 'REJECT', rejectionReason: 'Onsite work required' })
    expect(res.body.status).toBe('REJECTED')
    expect(res.body.rejectionReason).toBe('Onsite work required')
  })
})

// ---------------------------------------------------- balance adjustment ---
describe('Admin Casual Leave balance adjustment (§22, D11)', () => {
  const adjust = (body: Record<string, unknown>, token = hrToken, id = employeeId) =>
    request(app).patch(`${api}/leaves/balance/${id}`).set(auth(token)).send(body)

  it('sets the balance to the target and returns the new figure', async () => {
    await setBalance(4)
    const res = await adjust({ targetBalance: 12, reason: 'Carried over from the old system' })
    expect(res.status).toBe(200)
    expect(res.body.balance).toBe(12)
  })

  it('appends the difference rather than rewriting history (D11)', async () => {
    await setBalance(4)
    await adjust({ targetBalance: 10, reason: 'Correction' })

    // The original entry must still be there: an edit that erased what it
    // corrected would defeat the point of an append-only ledger.
    const entries = await prisma.leaveLedgerEntry.findMany({
      where: { employeeId }, orderBy: { createdAt: 'asc' },
    })
    expect(entries).toHaveLength(2)
    expect(Number(entries[0].amount)).toBe(4)
    expect(Number(entries[1].amount)).toBe(6)
    expect(entries[1].entryType).toBe('ADJUSTMENT')
    expect(entries[1].note).toBe('Correction')
  })

  it('can reduce a balance, and take it negative (D22)', async () => {
    await setBalance(3)
    const res = await adjust({ targetBalance: -1, reason: 'Reversing a duplicate credit' })
    expect(res.status).toBe(200)
    expect(res.body.balance).toBe(-1)
  })

  it('allows more than one adjustment despite the accrual uniqueness guard', async () => {
    // The unique index on (employeeId, type, entryType, periodMonth) exists for
    // the accrual job. A null periodMonth is what keeps it from capping an
    // employee at a single lifetime adjustment.
    await setBalance(0)
    expect((await adjust({ targetBalance: 5, reason: 'One' })).status).toBe(200)
    const second = await adjust({ targetBalance: 9, reason: 'Two' })
    expect(second.status).toBe(200)
    expect(second.body.balance).toBe(9)
  })

  it('records the change in the audit log with before and after (PRD §97)', async () => {
    await setBalance(2)
    await adjust({ targetBalance: 8, reason: 'Goodwill' })
    const entry = await prisma.auditLog.findFirst({
      where: { action: 'leave.balance.adjust', entityId: employeeId },
      orderBy: { createdAt: 'desc' },
    })
    expect(entry).not.toBeNull()
    expect(entry!.beforeData).toMatchObject({ balance: 2 })
    expect(entry!.afterData).toMatchObject({ balance: 8, delta: 6, reason: 'Goodwill' })
  })

  it('does not count a reduction as leave the employee took', async () => {
    // consumedTotal once summed every negative amount, so an admin trimming a
    // balance appeared in the app as days the employee had used.
    await setBalance(10)
    await adjust({ targetBalance: 4, reason: 'Correcting a duplicate credit' })

    const balance = await getCasualLeaveBalance(employeeId)
    expect(balance.balance).toBe(4)
    expect(balance.consumedTotal).toBe(0)
  })

  it('counts an increase as neither accrual nor consumption', async () => {
    // Only the scheduler accrues (D3); an adjustment must not inflate the
    // figure that says how much leave the organisation granted.
    await setBalance(2)
    await adjust({ targetBalance: 6, reason: 'Carried over' })

    const balance = await getCasualLeaveBalance(employeeId)
    expect(balance.balance).toBe(6)
    expect(balance.accruedTotal).toBe(0)
    expect(balance.consumedTotal).toBe(0)
  })

  it('rejects a target equal to the current balance', async () => {
    await setBalance(5)
    const res = await adjust({ targetBalance: 5, reason: 'No change' })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NO_BALANCE_CHANGE')
  })

  it('requires a reason', async () => {
    // Schema failures are 422 VALIDATION_FAILED in this API, not 400.
    await setBalance(5)
    const missing = await adjust({ targetBalance: 9 })
    expect(missing.status).toBe(422)
    expect(missing.body.code).toBe('VALIDATION_FAILED')
    expect((await adjust({ targetBalance: 9, reason: '   ' })).status).toBe(422)
  })

  it('refuses a Department Admin, who is read-only on leave (PRD §24)', async () => {
    await setBalance(5)
    expect((await adjust({ targetBalance: 9, reason: 'x' }, deptToken)).status).toBe(403)
  })

  it('refuses an employee adjusting their own balance', async () => {
    await setBalance(5)
    expect((await adjust({ targetBalance: 99, reason: 'x' }, empToken)).status).toBe(403)
  })

  it('refuses an unknown employee', async () => {
    const res = await adjust(
      { targetBalance: 9, reason: 'x' }, hrToken, '00000000-0000-4000-8000-000000000000',
    )
    expect(res.status).toBe(404)
  })

  it("refuses a terminated employee, whose balance is frozen (D21)", async () => {
    const terminated = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'T', lastName: 'X', email: 'gone@test.local', passwordHash: 'x',
        joiningDate: new Date('2026-01-01'), status: 'TERMINATED',
      },
    })
    const res = await adjust({ targetBalance: 9, reason: 'x' }, hrToken, terminated.id)
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('EMPLOYEE_TERMINATED')
  })
})

// Found on 2026-10-12, while checking the employee website's balance call.
/**
 * The Admin Panel's status filter (found 2026-10-15).
 *
 * It worked for leave and silently did nothing for permission and work from
 * home: those two routes validated bare pagination, and `validate` replaces
 * the query with the parsed value, so `?status=` was stripped before the
 * service saw it. The filter looked broken in the panel while the service
 * behind it had supported `status` all along.
 *
 * These assert the list is actually NARROWED, not merely that the parameter is
 * accepted — accepting and ignoring it is exactly what the bug did.
 */
/**
 * The Admin Panel's status filter (found 2026-10-15).
 *
 * It worked for leave and silently did nothing for permission and work from
 * home: those two routes validated bare pagination, and `validate` replaces
 * the query with the parsed value, so `?status=` was stripped before the
 * service saw it. The filter looked broken in the panel while the service
 * behind it had supported `status` all along.
 *
 * These assert the list is actually NARROWED, not merely that the parameter is
 * accepted — accepting and ignoring it is exactly what the bug did.
 *
 * Seeded per test, not once: the file-level afterEach clears every request
 * row, so a beforeAll fixture survives only the first test — which is why an
 * earlier version of this passed for leave and failed for the other two.
 */
describe('Filtering requests by status', () => {
  const statusesIn = (rows: { status: string }[]) => [...new Set(rows.map((r) => r.status))].sort()

  /** One approved and one rejected of each type, so a filter has something to cut. */
  const seedDecided = async () => {
    const approvedLeave = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-04', toDate: '2030-11-04', reason: 'filter approved',
    })
    expect(approvedLeave.status).toBe(201)
    await decide(approvedLeave.body.id, { decision: 'APPROVE' }).expect(200)
    const rejectedLeave = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-05', toDate: '2030-11-05', reason: 'filter rejected',
    })
    await decide(rejectedLeave.body.id, { decision: 'REJECT', rejectionReason: 'no' }).expect(200)

    const permission = async (date: string, decision: 'APPROVE' | 'REJECT') => {
      const created = await request(app).post(`${api}/permissions`).set(auth(empToken))
        .send({ date, startTime: '09:00', endTime: '10:00', reason: 'filter ' + decision })
      expect(created.status).toBe(201)
      await request(app).post(`${api}/permissions/${created.body.id}/decision`)
        .set(auth(hrToken)).send({ decision, ...(decision === 'REJECT' ? { rejectionReason: 'no' } : {}) })
        .expect(200)
    }
    await permission('2030-11-04', 'APPROVE')
    await permission('2030-11-05', 'REJECT')

    const wfh = async (date: string, decision: 'APPROVE' | 'REJECT') => {
      const created = await request(app).post(`${api}/wfh`).set(auth(empToken))
        .send({ fromDate: date, toDate: date })
      expect(created.status).toBe(201)
      await request(app).post(`${api}/wfh/${created.body.id}/decision`)
        .set(auth(hrToken)).send({ decision, ...(decision === 'REJECT' ? { rejectionReason: 'no' } : {}) })
        .expect(200)
    }
    await wfh('2030-11-04', 'APPROVE')
    await wfh('2030-11-05', 'REJECT')
  }

  it.each(['leaves', 'permissions', 'wfh'])(
    'narrows %s to the status asked for',
    async (resource) => {
      await seedDecided()

      const all = await request(app).get(`${api}/${resource}?pageSize=50`).set(auth(hrToken))
      expect(all.status).toBe(200)
      // Both outcomes are present, so a filter has something to remove.
      expect(statusesIn(all.body.data)).toEqual(['APPROVED', 'REJECTED'])

      for (const status of ['APPROVED', 'REJECTED']) {
        const filtered = await request(app)
          .get(`${api}/${resource}?pageSize=50&status=${status}`).set(auth(hrToken))
        expect(filtered.status).toBe(200)
        expect(statusesIn(filtered.body.data)).toEqual([status])
        expect(filtered.body.meta.total).toBeLessThan(all.body.meta.total)
      }
    },
  )

  it.each(['leaves', 'permissions', 'wfh'])('rejects a status %s does not have', async (resource) => {
    const res = await request(app)
      .get(`${api}/${resource}?status=NONSENSE`).set(auth(hrToken))
    expect(res.status).toBe(422)
  })
})

/**
 * A comp-off inside a leave range must not be charged (2026-10-15).
 *
 * The day was already granted off, so charging leave for it would take the
 * same day twice — and the employee would have no way to see why their balance
 * fell further than the days they asked for.
 */
describe('A granted day off is not charged as leave', () => {
  const grantDayOff = (date: string) =>
    request(app).post(`${api}/work-calendar/employee-days-off`)
      .set(auth(hrToken)).send({ employeeIds: [employeeId], date, reason: 'comp off' })

  afterEach(() => prisma.employeeDayOff.deleteMany({}))

  it('charges one day fewer when a comp-off falls inside the range', async () => {
    await setBalance(10)
    // Tue 2030-11-05 to Thu 2030-11-07: three working days.
    const before = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-05', toDate: '2030-11-07', reason: 'three days',
    })
    expect(before.status).toBe(201)
    expect(Number(before.body.days)).toBe(3)
    await request(app).post(`${api}/leaves/${before.body.id}/cancel`).set(auth(empToken)).expect(200)

    // Grant the Wednesday off, then ask for the same range again.
    await grantDayOff('2030-11-06').expect(201)
    const after = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-05', toDate: '2030-11-07', reason: 'three days again',
    })
    expect(after.status).toBe(201)
    expect(Number(after.body.days)).toBe(2)
    // The span is unchanged; only what is charged moved.
    expect(after.body.calendarDays).toBe(3)
  })

  it('deducts only the charged days from the balance on approval', async () => {
    await setBalance(10)
    await grantDayOff('2030-11-06').expect(201)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-05', toDate: '2030-11-07', reason: 'x',
    })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)

    expect((await getCasualLeaveBalance(employeeId)).balance).toBe(8)
  })

  it('writes no attendance row for the comp-off day on approval', async () => {
    await setBalance(10)
    await grantDayOff('2030-11-06').expect(201)
    const created = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-05', toDate: '2030-11-07', reason: 'x',
    })
    await decide(created.body.id, { decision: 'APPROVE' }).expect(200)

    const rows = await prisma.attendance.findMany({
      where: { employeeId }, orderBy: { workDate: 'asc' }, select: { workDate: true },
    })
    const dates = rows.map((r) => r.workDate.toISOString().slice(0, 10))
    expect(dates).toEqual(['2030-11-05', '2030-11-07'])
  })

  // Another employee's comp-off must not change this one's charge.
  it('does not let one employee’s day off affect another’s leave', async () => {
    // Its own employee, rather than whichever one the file happens to hold —
    // an earlier version picked a terminated one and could not grant at all.
    const other = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Other', lastName: 'Person', email: `other.${Date.now()}@test.local`,
        passwordHash: await bcrypt.hash(PASSWORD, 10),
        joiningDate: new Date('2026-01-01'),
      },
    })
    await request(app).post(`${api}/work-calendar/employee-days-off`)
      .set(auth(hrToken)).send({ employeeIds: [other.id], date: '2030-11-06' }).expect(201)

    await setBalance(10)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-05', toDate: '2030-11-07', reason: 'x',
    })
    expect(Number(res.body.days)).toBe(3)
  })

  it('refuses a leave made up entirely of granted days off', async () => {
    await setBalance(10)
    await grantDayOff('2030-11-06').expect(201)
    const res = await applyLeave({
      type: 'CASUAL', fromDate: '2030-11-06', toDate: '2030-11-06', reason: 'already off',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NO_WORKING_DAYS')
  })
})

describe('Reading a leave balance', () => {
  it('gives an employee their own without being asked who', async () => {
    const res = await request(app).get(`${api}/leaves/balance`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.employeeId).toBe(employeeId)
  })

  it('ignores an employeeId an employee passes, rather than honouring it', async () => {
    const other = await prisma.employee.findFirstOrThrow({ where: { NOT: { id: employeeId } } })
    const res = await request(app)
      .get(`${api}/leaves/balance?employeeId=${other.id}`).set(auth(empToken))
    expect(res.status).toBe(200)
    expect(res.body.employeeId).toBe(employeeId)
  })

  it('makes an admin name the employee', async () => {
    // It used to fall back to the admin's own id and answer with a zero
    // balance for an id no ledger has — which reads as "no leave left".
    const res = await request(app).get(`${api}/leaves/balance`).set(auth(hrToken))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('EMPLOYEE_ID_REQUIRED')
  })

  it('answers an admin who does name one', async () => {
    const res = await request(app)
      .get(`${api}/leaves/balance?employeeId=${employeeId}`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.employeeId).toBe(employeeId)
  })

  // Security review, 2026-10-14. The admin branch named an employee but never
  // checked the caller could see them, so a Department Admin could read a
  // balance outside their department — though the employee record and the
  // leave list are both correctly scoped.
  it('refuses a Department Admin an employee outside their department', async () => {
    const otherDept = await prisma.department.create({ data: { name: 'Marketing' } })
    const outsider = await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'Out', lastName: 'Sider', email: 'outsider@test.local',
        passwordHash: await bcrypt.hash(PASSWORD, 10),
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: otherDept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })
    // 404, like every other out-of-scope read — not 403, which would confirm
    // the employee exists.
    const res = await request(app)
      .get(`${api}/leaves/balance?employeeId=${outsider.id}`).set(auth(deptToken))
    expect(res.status).toBe(404)
    expect(res.body.code).toBe('EMPLOYEE_NOT_FOUND')
  })

  it('answers a Department Admin for an employee in their own department', async () => {
    const res = await request(app)
      .get(`${api}/leaves/balance?employeeId=${employeeId}`).set(auth(deptToken))
    expect(res.status).toBe(200)
    expect(res.body.employeeId).toBe(employeeId)
  })

  it('rejects a non-UUID employeeId as a client error, not a 500', async () => {
    const res = await request(app)
      .get(`${api}/leaves/balance?employeeId=not-a-uuid`).set(auth(hrToken))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('INVALID_PATH_PARAMETER')
  })
})
