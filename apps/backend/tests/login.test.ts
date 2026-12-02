/**
 * The website's single sign-in, and the limits on failed attempts.
 *
 * Decided 2026-10-10 and 2026-10-12. One login page serves admins and
 * employees on one domain, so the things worth pinning are the ones a shared
 * door makes possible: learning what kind of account an email has, reaching an
 * admin account through the employee one, and guessing passwords without end.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { assertSignInAllowed } from '../src/auth/throttle.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const OTHER_PASSWORD = 'Different@456'

const emails = {
  employee: 'only.employee@test.local',
  admin: 'only.admin@test.local',
  both: 'both@test.local',
  bothDifferent: 'both.different@test.local',
  adminAndHeld: 'admin.and.held@test.local',
  terminated: 'gone@test.local',
}

/** Each test signs in from its own address unless it says otherwise. */
let addressCounter = 0
let address = ''

const signIn = (
  body: Record<string, unknown>,
  { path = '/auth/login', from = address }: { path?: string; from?: string } = {},
) => request(app).post(`${api}${path}`).set('X-Forwarded-For', from).send(body)

const wrong = (email: string, options?: { path?: string; from?: string }) =>
  signIn({ email, password: 'not-the-password' }, options)

beforeAll(async () => {
  await resetDatabase()
  const hash = await bcrypt.hash(PASSWORD, 10)
  const otherHash = await bcrypt.hash(OTHER_PASSWORD, 10)
  const department = await prisma.department.create({ data: { name: 'Login' } })

  const employee = async (email: string, status: 'ACTIVE' | 'INACTIVE' | 'TERMINATED' = 'ACTIVE', passwordHash = hash) =>
    prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(), firstName: 'Test', lastName: 'User', email,
        passwordHash, status, joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: department.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })
  const admin = (email: string, passwordHash = hash) =>
    prisma.admin.create({ data: { name: 'Admin', email, passwordHash, role: 'HR_ADMIN' } })

  await employee(emails.employee)
  await admin(emails.admin)
  await employee(emails.both)
  await admin(emails.both)
  await employee(emails.bothDifferent)
  await admin(emails.bothDifferent, otherHash)
  await employee(emails.adminAndHeld, 'INACTIVE')
  await admin(emails.adminAndHeld)
  await employee(emails.terminated, 'TERMINATED')
})

beforeEach(async () => {
  addressCounter += 1
  address = `198.51.100.${addressCounter}`
  await prisma.loginThrottle.deleteMany()
  await prisma.systemSetting.deleteMany({ where: { key: { startsWith: 'login' } } })
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('One sign-in, the account decides', () => {
  it('signs an employee in as an employee', async () => {
    const res = await signIn({ email: emails.employee, password: PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body.subjectType).toBe('EMPLOYEE')
    expect(res.body.accessToken).toBeDefined()
  })

  it('signs an admin in as an admin, and audits it', async () => {
    const res = await signIn({ email: emails.admin, password: PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body.subjectType).toBe('ADMIN')
    const audited = await prisma.auditLog.count({ where: { action: 'auth.admin_login' } })
    expect(audited).toBeGreaterThan(0)
  })

  it('asks which account to open when the credentials match one of each, issuing nothing yet', async () => {
    const before = await prisma.refreshToken.count()
    const res = await signIn({ email: emails.both, password: PASSWORD })

    expect(res.status).toBe(200)
    expect(res.body.accountChoice).toEqual(['ADMIN', 'EMPLOYEE'])
    expect(res.body.accessToken).toBeUndefined()
    expect(res.body.refreshToken).toBeUndefined()
    // No session exists until the person has chosen.
    expect(await prisma.refreshToken.count()).toBe(before)
  })

  it.each(['ADMIN', 'EMPLOYEE'] as const)('opens the %s account when that is the one chosen', async (as) => {
    const res = await signIn({ email: emails.both, password: PASSWORD, as })
    expect(res.status).toBe(200)
    expect(res.body.subjectType).toBe(as)

    const me = await request(app).get(`${api}/auth/me`).set('Authorization', `Bearer ${res.body.accessToken}`)
    expect(me.status).toBe(200)
    // An admin has a role; an employee has an employee code.
    expect(Boolean(me.body.role)).toBe(as === 'ADMIN')
    expect(Boolean(me.body.employeeCode)).toBe(as === 'EMPLOYEE')
  })

  it('does not ask when the two accounts have different passwords — the password picks', async () => {
    const asEmployee = await signIn({ email: emails.bothDifferent, password: PASSWORD })
    expect(asEmployee.body.subjectType).toBe('EMPLOYEE')
    const asAdmin = await signIn({ email: emails.bothDifferent, password: OTHER_PASSWORD })
    expect(asAdmin.body.subjectType).toBe('ADMIN')
  })

  it('opens the admin account without asking when the employee one is on hold', async () => {
    const res = await signIn({ email: emails.adminAndHeld, password: PASSWORD })
    expect(res.body.subjectType).toBe('ADMIN')
    expect(res.body.accountChoice).toBeUndefined()
  })
})

describe('What the shared door must not allow', () => {
  // The one that matters most: `as` chooses between accounts the password
  // already opened. It must never be a way to ask for one it did not.
  it('cannot turn an employee into an admin by asking for ADMIN', async () => {
    const res = await signIn({ email: emails.employee, password: PASSWORD, as: 'ADMIN' })
    expect(res.status).toBe(200)
    expect(res.body.subjectType).toBe('EMPLOYEE')

    const adminOnly = await request(app).get(`${api}/employees`)
      .set('Authorization', `Bearer ${res.body.accessToken}`)
    expect(adminOnly.status).toBe(403)
  })

  it('cannot reach the admin account of a shared email with only the employee password', async () => {
    const res = await signIn({ email: emails.bothDifferent, password: PASSWORD, as: 'ADMIN' })
    expect(res.body.subjectType).toBe('EMPLOYEE')
  })

  it('answers identically for an unknown email, a wrong employee password and a wrong admin password', async () => {
    const answers = await Promise.all([
      wrong('nobody@test.local'), wrong(emails.employee), wrong(emails.admin), wrong(emails.both),
    ])
    for (const res of answers) {
      expect(res.status).toBe(401)
      expect(res.body).toEqual(answers[0]!.body)
    }
    expect(answers[0]!.body.code).toBe('INVALID_CREDENTIALS')
  })

  it('says an account is closed only to someone who knows its password', async () => {
    const right = await signIn({ email: emails.terminated, password: PASSWORD })
    expect(right.status).toBe(401)
    expect(right.body.code).toBe('ACCOUNT_INACTIVE')

    const guess = await wrong(emails.terminated)
    expect(guess.body.code).toBe('INVALID_CREDENTIALS')
  })

  it('rejects an account kind that does not exist', async () => {
    const res = await signIn({ email: emails.employee, password: PASSWORD, as: 'SUPER_ADMIN' })
    expect(res.status).toBe(422)
  })
})

describe('Limits on failed attempts', () => {
  const times = async (n: number, attempt: () => Promise<unknown>) => {
    for (let i = 0; i < n; i++) await attempt()
  }

  it('locks an account after 5 wrong passwords, even for the right one', async () => {
    await times(4, () => wrong(emails.employee))
    // The fifth failure is still answered as a failure; the lock shows next.
    expect((await wrong(emails.employee)).status).toBe(401)

    const res = await signIn({ email: emails.employee, password: PASSWORD })
    expect(res.status).toBe(429)
    expect(res.body.code).toBe('TOO_MANY_ATTEMPTS')
    expect(res.body.message).toMatch(/Try again in \d+ minutes?/)
    expect(res.body.accessToken).toBeUndefined()
  })

  it('follows the account, not the address: a new address does not get round it', async () => {
    await times(5, () => wrong(emails.employee))
    const res = await signIn({ email: emails.employee, password: PASSWORD }, { from: '203.0.113.200' })
    expect(res.status).toBe(429)
  })

  it('leaves other people at the same address able to sign in', async () => {
    await times(5, () => wrong(emails.employee))
    const res = await signIn({ email: emails.admin, password: PASSWORD })
    expect(res.status).toBe(200)
  })

  // If only real accounts locked, which emails lock would say which are real.
  it('locks an email nobody has in exactly the same way', async () => {
    await times(5, () => wrong('nobody@test.local'))
    const res = await wrong('nobody@test.local')
    expect(res.status).toBe(429)
    expect(res.body.code).toBe('TOO_MANY_ATTEMPTS')
  })

  it('forgets earlier mistakes once the right password is given', async () => {
    await times(4, () => wrong(emails.employee))
    expect((await signIn({ email: emails.employee, password: PASSWORD })).status).toBe(200)
    await times(4, () => wrong(emails.employee))
    // Eight wrong in total, but never five in a row.
    expect((await signIn({ email: emails.employee, password: PASSWORD })).status).toBe(200)
  })

  it('locks an address after 10 failures spread across accounts', async () => {
    // Two each on five emails: no single account reaches its own limit.
    for (const email of ['a@x.local', 'b@x.local', 'c@x.local', 'd@x.local', 'e@x.local']) {
      await times(2, () => wrong(email))
    }
    const blocked = await signIn({ email: emails.admin, password: PASSWORD })
    expect(blocked.status).toBe(429)

    // The lock is on that address; the same account from elsewhere is fine.
    const elsewhere = await signIn({ email: emails.admin, password: PASSWORD }, { from: '203.0.113.201' })
    expect(elsewhere.status).toBe(200)
  })

  // The whole office shares one public address. Counting successes would lock
  // the building out on an ordinary morning.
  it('does not count successful sign-ins against the address', async () => {
    await times(15, () => signIn({ email: emails.employee, password: PASSWORD }))
    expect((await signIn({ email: emails.admin, password: PASSWORD })).status).toBe(200)
  })

  it('lets the lock lapse on its own', async () => {
    await times(5, () => wrong(emails.employee))
    await expect(assertSignInAllowed(emails.employee, address)).rejects.toMatchObject({ status: 429 })

    const later = new Date(Date.now() + 16 * 60_000)
    await expect(assertSignInAllowed(emails.employee, address, later)).resolves.toBeUndefined()
  })

  it.each(['/auth/employee/login', '/auth/admin/login'])(
    'applies to %s as well, so the older routes are not a way round',
    async (path) => {
      const email = path.includes('admin') ? emails.admin : emails.employee
      await times(5, () => wrong(email, { path }))
      const res = await signIn({ email, password: PASSWORD }, { path })
      expect(res.status).toBe(429)
    },
  )

  it('shares one count between the routes', async () => {
    await times(3, () => wrong(emails.employee, { path: '/auth/employee/login' }))
    await times(2, () => wrong(emails.employee))
    expect((await signIn({ email: emails.employee, password: PASSWORD })).status).toBe(429)
  })
})

describe('The limits are settings', () => {
  let superToken = ''
  beforeAll(async () => {
    const hash = await bcrypt.hash(PASSWORD, 10)
    await prisma.admin.create({
      data: { name: 'Super', email: 'super.login@test.local', passwordHash: hash, role: 'SUPER_ADMIN' },
    })
    superToken = (await signIn({ email: 'super.login@test.local', password: PASSWORD }, { from: '203.0.113.250' }))
      .body.accessToken
  })
  const patch = (body: Record<string, unknown>) =>
    request(app).patch(`${api}/settings`).set('Authorization', `Bearer ${superToken}`).send(body)

  it('follows a changed account limit', async () => {
    expect((await patch({ loginMaxFailuresPerAccount: 3 })).status).toBe(200)
    for (let i = 0; i < 3; i++) await wrong(emails.employee)
    expect((await signIn({ email: emails.employee, password: PASSWORD })).status).toBe(429)
  })

  // One failure per address would bar the whole office after a single typo.
  it('refuses limits low enough to lock the office out', async () => {
    expect((await patch({ loginMaxFailuresPerAddress: 1 })).status).toBe(422)
    expect((await patch({ loginMaxFailuresPerAccount: 1 })).status).toBe(422)
  })
})

// Counting was read-then-write at first. Parallel guesses all read "0 so far"
// and each wrote "1", so a burst of any size counted as a single failure.
describe('A burst of parallel guesses', () => {
  it('is counted in full, not as one', async () => {
    await Promise.all(Array.from({ length: 8 }, () => wrong(emails.employee)))
    const row = await prisma.loginThrottle.findUnique({ where: { key: `acct:${emails.employee}` } })
    // Five lock it; the rest arrive at a locked row and leave it alone.
    expect(row?.failures).toBeGreaterThanOrEqual(5)
    expect(row?.lockedUntil).not.toBeNull()
  })

  // The count moves before the password check, so a burst cannot each get a
  // guess: the attempts behind the one that reaches the limit are refused with
  // no bcrypt. (A correct password mixed into the burst is a non-threat — it
  // means someone already has the password — so it is deliberately allowed to
  // clear the lock and is not what this guards.)
  it('refuses the guesses behind the limit without checking their passwords', async () => {
    const started = Date.now()
    const results = await Promise.all(
      Array.from({ length: 40 }, () => wrong(emails.employee)),
    )
    const locked = results.filter((r) => r.status === 429).length
    const answered = results.filter((r) => r.status === 401).length

    // Exactly the per-account limit got as far as a password check; the rest
    // were turned away. Before the fix all 40 were answered. The count and the
    // decision happen in one statement under the row lock, so this is not
    // timing-dependent — an earlier version read the lock from an MVCC
    // snapshot and leaked 6 to 12 through under load.
    expect(answered).toBeLessThanOrEqual(5)
    expect(locked).toBeGreaterThanOrEqual(35)

    const row = await prisma.loginThrottle.findUnique({ where: { key: `acct:${emails.employee}` } })
    expect(row?.lockedUntil).not.toBeNull()
    // 40 bcrypt compares would dominate the run; refusing 35 of them up front
    // is the point, so the burst also returns quickly.
    expect(Date.now() - started).toBeLessThan(10_000)
  })
})
