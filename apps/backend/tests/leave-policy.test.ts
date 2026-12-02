/**
 * DENDO's leave policy (DENDO, 2026-10-20; PRD §53a).
 *
 * A full-time employee gets 1 Casual and 1 Sick a month, capped at 12 each.
 * An intern gets 1 into a single pool they spend as either. Everything resets
 * to zero on 1 April, and anything beyond the balance is unpaid rather than
 * refused.
 *
 * The cases worth pinning are the ones that would quietly give somebody leave
 * they have not earned, or charge them for leave they did not take.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { runMonthlyLeaveAccrual } from '../src/scheduler/jobs.js'
import { bucketFor, leaveYearStart, poolLabel } from '../src/leave/policy.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let hrToken = ''
let employeeId = ''
let internId = ''
/**
 * Signed in once, in beforeAll.
 *
 * Signing in per test burns through the per-account attempt limit (5 in 15
 * minutes, counted before the password is checked), and the sixth is refused
 * — which surfaces much later as a confusing 401 or 403 on an unrelated
 * request. The limiter is doing its job; the test was the problem.
 */
let ashaToken = ''
let priyaToken = ''

const mk = async (email: string, type: 'EMPLOYEE' | 'INTERN') =>
  (await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: type === 'INTERN' ? 'Priya' : 'Asha', lastName: 'Menon', email,
      passwordHash: await bcrypt.hash(PASSWORD, 10), type,
      joiningDate: new Date('2026-01-01'),
    },
  })).id

beforeAll(async () => {
  await resetDatabase()
  await prisma.admin.create({
    data: {
      name: 'HR', email: 'hr@test.local', role: 'HR_ADMIN',
      passwordHash: await bcrypt.hash(PASSWORD, 10),
    },
  })
  hrToken = (await request(app).post(`${api}/auth/admin/login`)
    .send({ email: 'hr@test.local', password: PASSWORD })).body.accessToken
  employeeId = await mk('asha@test.local', 'EMPLOYEE')
  internId = await mk('priya@test.local', 'INTERN')

  const signIn = async (email: string) =>
    (await request(app).post(`${api}/auth/employee/login`).send({ email, password: PASSWORD }))
      .body.accessToken as string
  ashaToken = await signIn('asha@test.local')
  priyaToken = await signIn('priya@test.local')
})

afterAll(async () => { await prisma.$disconnect() })

afterEach(async () => {
  // Requests too: they hold dates, and a leftover one makes the next case
  // collide with LEAVE_OVERLAP rather than testing what it meant to.
  await prisma.attendance.deleteMany({})
  await prisma.leaveLedgerEntry.deleteMany({})
  await prisma.leaveRequest.deleteMany({})
  await prisma.systemSetting.deleteMany({})
})

const balanceOf = async (id: string, type: 'CASUAL' | 'SICK' = 'CASUAL') => {
  const rows = await prisma.leaveLedgerEntry.findMany({ where: { employeeId: id, type } })
  return Number(rows.reduce((t, r) => t + Number(r.amount), 0).toFixed(2))
}

describe('The leave year', () => {
  // January to March belong to the year that began the previous April, which
  // is the part everyone gets wrong writing this inline.
  it.each([
    ['2026-04-01', '2026-04-01'],
    ['2026-12-15', '2026-04-01'],
    ['2027-01-05', '2026-04-01'],
    ['2027-03-31', '2026-04-01'],
    ['2027-04-01', '2027-04-01'],
  ])('a date in %s belongs to the year starting %s', (on, expected) => {
    expect(leaveYearStart(new Date(`${on}T00:00:00Z`)).toISOString().slice(0, 10)).toBe(expected)
  })
})

describe('Which pool an absence spends', () => {
  it('charges a full-time employee the pool matching the request', () => {
    expect(bucketFor('EMPLOYEE', 'CASUAL')).toBe('CASUAL')
    expect(bucketFor('EMPLOYEE', 'SICK')).toBe('SICK')
  })

  // An intern has one pool and spends it as either.
  it('charges an intern their single pool whichever they asked for', () => {
    expect(bucketFor('INTERN', 'CASUAL')).toBe('CASUAL')
    expect(bucketFor('INTERN', 'SICK')).toBe('CASUAL')
  })

  it('charges nothing for loss of pay, which is unpaid by definition', () => {
    expect(bucketFor('EMPLOYEE', 'LOSS_OF_PAY')).toBeNull()
    expect(bucketFor('INTERN', 'LOSS_OF_PAY')).toBeNull()
  })

  it('calls an intern’s pool "Leave", not "Casual Leave"', () => {
    expect(poolLabel('INTERN', 'CASUAL')).toBe('Leave')
    expect(poolLabel('EMPLOYEE', 'CASUAL')).toBe('Casual Leave')
    expect(poolLabel('EMPLOYEE', 'SICK')).toBe('Sick Leave')
  })
})

describe('The monthly credit', () => {
  it('gives a full-time employee one of each', async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
    expect(await balanceOf(employeeId, 'SICK')).toBe(1)
  })

  it('gives an intern one, into a single pool', async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    expect(await balanceOf(internId, 'CASUAL')).toBe(1)
    expect(await balanceOf(internId, 'SICK')).toBe(0)
  })

  it('credits nothing twice for the same month', async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    await runMonthlyLeaveAccrual(new Date('2026-05-01T06:00:00Z'))
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
  })

  it('builds up month by month', async () => {
    for (const month of ['2026-05', '2026-06', '2026-07']) {
      await runMonthlyLeaveAccrual(new Date(`${month}-01T00:05:00Z`))
    }
    expect(await balanceOf(employeeId, 'SICK')).toBe(3)
    expect(await balanceOf(internId, 'CASUAL')).toBe(3)
  })

  // The cap is on what has been credited, so leave taken does not earn
  // somebody a further month's worth.
  it('stops at twelve in a leave year', async () => {
    for (let month = 3; month < 15; month++) {
      const on = new Date(Date.UTC(2026, month, 1, 0, 5))
      await runMonthlyLeaveAccrual(on)
    }
    const credited = await prisma.leaveLedgerEntry.aggregate({
      where: { employeeId, type: 'CASUAL', entryType: 'ACCRUAL' },
      _sum: { amount: true },
    })
    expect(Number(credited._sum.amount)).toBe(12)
  })

  it('does not credit somebody who has left', async () => {
    await prisma.employee.update({
      where: { id: internId }, data: { status: 'TERMINATED', terminatedAt: new Date() },
    })
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    expect(await balanceOf(internId, 'CASUAL')).toBe(0)

    await prisma.employee.update({
      where: { id: internId }, data: { status: 'ACTIVE', terminatedAt: null },
    })
  })

  it('can be switched off for sick leave alone, without a deployment', async () => {
    await request(app).patch(`${api}/settings`).set(auth(hrToken))
      .send({ sickLeaveMonthlyAccrual: 0 }).expect(403) // HR cannot; Super Admin only

    await prisma.systemSetting.create({ data: { key: 'sickLeaveMonthlyAccrual', value: 0 } })
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))

    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
    expect(await balanceOf(employeeId, 'SICK')).toBe(0)
  })
})

describe('The April reset', () => {
  it('zeroes every pool and credits the new year’s first day', async () => {
    for (const month of ['2026-05', '2026-06', '2026-07']) {
      await runMonthlyLeaveAccrual(new Date(`${month}-01T00:05:00Z`))
    }
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(3)

    await runMonthlyLeaveAccrual(new Date('2027-04-01T00:05:00Z'))

    // Three wiped, then one credited for April.
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
    expect(await balanceOf(employeeId, 'SICK')).toBe(1)
    expect(await balanceOf(internId, 'CASUAL')).toBe(1)
  })

  // The ledger is append-only: an employee looking back should see what they
  // had and that the year reset it, not a gap where last year used to be.
  it('writes the reset as an entry rather than deleting history', async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    await runMonthlyLeaveAccrual(new Date('2027-04-01T00:05:00Z'))

    const rows = await prisma.leaveLedgerEntry.findMany({
      where: { employeeId, type: 'CASUAL' }, orderBy: { createdAt: 'asc' },
    })
    expect(rows).toHaveLength(3) // May accrual, April reset, April accrual
    const reset = rows.find((r) => r.entryType === 'ADJUSTMENT')!
    expect(Number(reset.amount)).toBe(-1)
    expect(reset.note).toContain('April reset')
  })

  it('resets only once, however many times April runs', async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    await runMonthlyLeaveAccrual(new Date('2027-04-01T00:05:00Z'))
    await runMonthlyLeaveAccrual(new Date('2027-04-01T09:00:00Z'))

    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
  })

  it('writes nothing for a pool already at zero', async () => {
    await runMonthlyLeaveAccrual(new Date('2027-04-01T00:05:00Z'))
    const adjustments = await prisma.leaveLedgerEntry.count({
      where: { entryType: 'ADJUSTMENT' },
    })
    expect(adjustments).toBe(0)
  })

  it('does not reset in any other month', async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
    await runMonthlyLeaveAccrual(new Date('2026-06-01T00:05:00Z'))
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(2)
  })
})

describe('Spending the pools', () => {
  const apply = (token: string, body: Record<string, unknown>) =>
    request(app).post(`${api}/leaves`).set(auth(token)).send({
      fromDate: '2026-06-10', toDate: '2026-06-10', reason: 'Personal', ...body,
    })

  beforeEach(async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
  })

  it('charges sick leave to the sick pool for a full-time employee', async () => {
    const token = ashaToken
    const filed = await apply(token, { type: 'SICK' })
    expect(filed.status).toBe(201)

    await request(app).post(`${api}/leaves/${filed.body.id}/decision`).set(auth(hrToken))
      .send({ decision: 'APPROVE' }).expect(200)

    expect(await balanceOf(employeeId, 'SICK')).toBe(0)
    // The casual pool is untouched — they are separate allowances.
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
  })

  // The whole point of the intern's single pool.
  it('charges an intern’s sick leave to their one pool', async () => {
    const token = priyaToken
    const filed = await apply(token, { type: 'SICK' })
    await request(app).post(`${api}/leaves/${filed.body.id}/decision`).set(auth(hrToken))
      .send({ decision: 'APPROVE' }).expect(200)

    expect(await balanceOf(internId, 'CASUAL')).toBe(0)
    expect(await balanceOf(internId, 'SICK')).toBe(0)
  })

  // Sick leave used to be charged to nothing, because it had no balance; now
  // the excess is unpaid, exactly as casual leave already was.
  it('makes sick leave beyond the balance unpaid rather than refusing it', async () => {
    const token = ashaToken
    // Two more months, so the two-day absence has one day of balance behind it.
    const filed = await apply(token, {
      type: 'SICK', fromDate: '2026-06-10', toDate: '2026-06-10',
    })
    expect(filed.status).toBe(201)
    expect(Number(filed.body.unpaidDays)).toBe(0)

    await request(app).post(`${api}/leaves/${filed.body.id}/decision`).set(auth(hrToken))
      .send({ decision: 'APPROVE' }).expect(200)
    expect(await balanceOf(employeeId, 'SICK')).toBe(0)

    // The next sick day has nothing left behind it: unpaid, not refused.
    const second = await apply(token, {
      type: 'SICK', fromDate: '2026-06-11', toDate: '2026-06-11',
    })
    expect(second.status).toBe(201)
    expect(Number(second.body.unpaidDays)).toBe(1)

    await request(app).post(`${api}/leaves/${second.body.id}/decision`).set(auth(hrToken))
      .send({ decision: 'APPROVE' }).expect(200)
    // Nothing charged, because there was nothing to charge.
    expect(await balanceOf(employeeId, 'SICK')).toBe(0)
  })

  it('refunds to the pool it came from when a leave is cancelled', async () => {
    const token = priyaToken
    // A future date: an approved leave can only be cancelled before its first
    // day (D70), so a past one would be refused for the right reason and tell
    // us nothing about refunds.
    const filed = await apply(token, { type: 'SICK', fromDate: '2027-02-10', toDate: '2027-02-10' })
    await request(app).post(`${api}/leaves/${filed.body.id}/decision`).set(auth(hrToken))
      .send({ decision: 'APPROVE' }).expect(200)
    expect(await balanceOf(internId, 'CASUAL')).toBe(0)

    await request(app).post(`${api}/leaves/${filed.body.id}/cancel`).set(auth(token)).expect(200)

    // Back into the single pool, not into a sick pool the intern has not got.
    expect(await balanceOf(internId, 'CASUAL')).toBe(1)
    expect(await balanceOf(internId, 'SICK')).toBe(0)
  })
})

describe('What the balance endpoint says', () => {
  beforeEach(async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
  })

  it('gives a full-time employee two pools', async () => {
    const res = await request(app).get(`${api}/leaves/balance?employeeId=${employeeId}`)
      .set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.pools.map((p: { label: string }) => p.label))
      .toEqual(['Casual Leave', 'Sick Leave'])
  })

  it('gives an intern one, called Leave', async () => {
    const res = await request(app).get(`${api}/leaves/balance?employeeId=${internId}`)
      .set(auth(hrToken))
    expect(res.body.pools).toHaveLength(1)
    expect(res.body.pools[0].label).toBe('Leave')
  })

  // The clients that read the casual figure straight off the response must
  // keep working.
  it('still answers with the casual balance at the top level', async () => {
    const res = await request(app).get(`${api}/leaves/balance?employeeId=${employeeId}`)
      .set(auth(hrToken))
    expect(res.body.balance).toBe(1)
    expect(res.body.accruedTotal).toBe(1)
  })
})

/**
 * Correcting a balance from the employee's profile (DENDO, 2026-10-20).
 *
 * HR sets the number they want; the ledger records the difference as an
 * adjustment, so history stays intact and the correction sits next to what it
 * corrected.
 */
describe('Editing a balance', () => {
  beforeEach(async () => {
    await runMonthlyLeaveAccrual(new Date('2026-05-01T00:05:00Z'))
  })

  const adjust = (id: string, body: Record<string, unknown>) =>
    request(app).patch(`${api}/leaves/balance/${id}`).set(auth(hrToken)).send(body)

  it('sets the casual balance, recording the difference', async () => {
    const res = await adjust(employeeId, { targetBalance: 5, reason: 'Carried over from last job' })
    expect(res.status).toBe(200)
    expect(res.body.balance).toBe(5)

    const adjustment = await prisma.leaveLedgerEntry.findFirstOrThrow({
      where: { employeeId, type: 'CASUAL', entryType: 'ADJUSTMENT' },
    })
    // Was 1, asked for 5, so the ledger records +4 — never an overwrite.
    expect(Number(adjustment.amount)).toBe(4)
  })

  it('sets the sick balance when asked for that pool', async () => {
    const res = await adjust(employeeId, { targetBalance: 9, reason: 'Correction', type: 'SICK' })
    expect(res.status).toBe(200)
    expect(res.body.type).toBe('SICK')
    expect(await balanceOf(employeeId, 'SICK')).toBe(9)
    // The casual pool is untouched.
    expect(await balanceOf(employeeId, 'CASUAL')).toBe(1)
  })

  // An intern has one pool; adjusting a sick pool they do not have would make
  // a balance nothing can ever spend.
  it('refuses a sick adjustment for an intern', async () => {
    const res = await adjust(internId, { targetBalance: 3, reason: 'No', type: 'SICK' })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NO_SUCH_POOL')
  })

  it('adjusts an intern’s single pool', async () => {
    const res = await adjust(internId, { targetBalance: 4, reason: 'Agreed at joining' })
    expect(res.status).toBe(200)
    expect(await balanceOf(internId, 'CASUAL')).toBe(4)
  })

  it('refuses an adjustment that changes nothing', async () => {
    const res = await adjust(employeeId, { targetBalance: 1, reason: 'Same' })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NO_BALANCE_CHANGE')
  })

  it('audits which pool moved, and by how much', async () => {
    await adjust(employeeId, { targetBalance: 6, reason: 'Correction', type: 'SICK' }).expect(200)
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'leave.balance.adjust' }, orderBy: { createdAt: 'desc' },
    })
    expect(audit.afterData).toMatchObject({ pool: 'SICK', balance: 6, delta: 5 })
  })
})
