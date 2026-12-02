/**
 * Push delivery (PRD §86, §88).
 *
 * The stored Notification row is the record of truth and the app reads its
 * history from the API, so a push is a prompt to look — never the only copy.
 * The rules with consequences are that a failed push must not fail the action
 * that produced it, and that dead tokens must be cleared: keeping them means
 * every future send retries a device that no longer exists.
 */
import { jest } from '@jest/globals'

const sendEachForMulticast = jest.fn<(...args: never[]) => Promise<unknown>>()

jest.unstable_mockModule('firebase-admin/app', () => ({
  cert: jest.fn(() => ({})),
  getApps: jest.fn(() => []),
  initializeApp: jest.fn(() => ({ name: 'test' })),
}))
jest.unstable_mockModule('firebase-admin/messaging', () => ({
  getMessaging: jest.fn(() => ({ sendEachForMulticast })),
}))

// The dispatcher's own logging is behaviour worth asserting: a push that fails
// silently is the failure mode this module is most prone to, since nothing
// upstream inspects what it returns.
const log = {
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
}
jest.unstable_mockModule('../src/common/logger.js', () => ({ logger: log }))

const CREDENTIALS = JSON.stringify({
  type: 'service_account', project_id: 'hrms-dendo',
  private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n',
  client_email: 'test@hrms-dendo.iam.gserviceaccount.com',
})

/**
 * Set before the dispatcher is imported, because the environment is validated
 * once at module load — deliberately, since a credential does not change while
 * the process runs. Setting it in `beforeEach` reads as though it works and
 * silently leaves the dispatcher unconfigured.
 */
process.env.FCM_SERVICE_ACCOUNT_JSON = CREDENTIALS

const { prisma, resetDatabase, nextEmployeeCode } = await import('./helpers/db.js')
const { dispatchPush } = await import('../src/notifications/dispatcher.js')

let employeeId = ''

const notification = { type: 'LEAVE_APPROVED' as never, title: 'Leave approved', body: '2 days' }

beforeAll(async () => {
  await resetDatabase()
  const department = await prisma.department.create({ data: { name: 'Tech' } })
  const employee = await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: 'Asha', lastName: 'Nair', email: 'asha@test.local',
      passwordHash: 'x', joiningDate: new Date('2026-01-01'),
      departmentHistory: { create: { departmentId: department.id, effectiveFrom: new Date('2026-01-01') } },
    },
  })
  employeeId = employee.id
})

afterAll(async () => { await prisma.$disconnect() })

beforeEach(async () => {
  jest.clearAllMocks()
  await prisma.deviceToken.deleteMany({})
})

const addToken = (token: string) =>
  prisma.deviceToken.create({ data: { employeeId, token, platform: 'IOS' } })

it('sends to every registered device', async () => {
  await addToken('token-a')
  await addToken('token-b')
  sendEachForMulticast.mockResolvedValue({ successCount: 2, responses: [{}, {}] } as never)

  const result = await dispatchPush(employeeId, notification)

  expect(result).toEqual({ delivered: 2, skipped: false })
  const [call] = sendEachForMulticast.mock.calls as unknown as [{ tokens: string[] }][]
  expect(call[0].tokens).toEqual(['token-a', 'token-b'])
})

// FCM rejects non-string data values outright, which would drop the whole send.
it('stringifies the payload, which FCM requires', async () => {
  await addToken('token-a')
  sendEachForMulticast.mockResolvedValue({ successCount: 1, responses: [{}] } as never)

  await dispatchPush(employeeId, { ...notification, payload: { entity: 'leave', days: 2 } })

  const [call] = sendEachForMulticast.mock.calls as unknown as [{ data: Record<string, string> }][]
  expect(call[0].data).toEqual({ type: 'LEAVE_APPROVED', entity: 'leave', days: '2' })
})

it('does nothing when the employee has no device', async () => {
  const result = await dispatchPush(employeeId, notification)
  expect(result).toEqual({ delivered: 0, skipped: false })
  expect(sendEachForMulticast).not.toHaveBeenCalled()
})

/**
 * A token is reported unregistered once the app is uninstalled or the token is
 * replaced. Keeping it means every future send retries a device that is gone.
 */
it('removes a token FCM reports as unregistered', async () => {
  await addToken('live-token')
  await addToken('dead-token')
  sendEachForMulticast.mockResolvedValue({
    successCount: 1,
    responses: [
      {},
      { error: { code: 'messaging/registration-token-not-registered' } },
    ],
  } as never)

  await dispatchPush(employeeId, notification)

  const remaining = await prisma.deviceToken.findMany({ select: { token: true } })
  expect(remaining.map((t) => t.token)).toEqual(['live-token'])
})

it('keeps a token that failed for a transient reason', async () => {
  await addToken('live-token')
  sendEachForMulticast.mockResolvedValue({
    successCount: 0,
    responses: [{ error: { code: 'messaging/server-unavailable' } }],
  } as never)

  await dispatchPush(employeeId, notification)

  expect(await prisma.deviceToken.count()).toBe(1)
})

/**
 * The leave approval that triggered the push has already happened. Throwing
 * here would roll it back over a notification.
 */
it('reports a failed send rather than throwing', async () => {
  await addToken('token-a')
  sendEachForMulticast.mockRejectedValue(new Error('FCM unreachable') as never)

  await expect(dispatchPush(employeeId, notification)).resolves.toEqual({
    delivered: 0, skipped: false,
  })
})

// --------------------------------------------------------------- logging ---
/**
 * These exist because verifying a credential rotation was impossible from the
 * logs. `sendEachForMulticast` reports per-token failures in its result rather
 * than by throwing, so a wholly rejected send looked identical to a delivered
 * one: nothing logged either way, and the return value is discarded by every
 * caller.
 */
const logged = (fn: typeof log.info, message: string) =>
  fn.mock.calls.find((call) => call[1] === message)?.[0] as Record<string, unknown> | undefined

it('logs how many devices a push reached', async () => {
  await addToken('token-a')
  await addToken('token-b')
  sendEachForMulticast.mockResolvedValue({
    successCount: 2, failureCount: 0, responses: [{ success: true }, { success: true }],
  } as never)

  await dispatchPush(employeeId, notification)

  expect(logged(log.info, 'Push dispatched')).toMatchObject({
    delivered: 2, failed: 0, devices: 2,
  })
})

it('warns, with the error code, when a send is rejected for a live token', async () => {
  // A revoked credential looks exactly like this — and used to log nothing.
  await addToken('live-token')
  sendEachForMulticast.mockResolvedValue({
    successCount: 0,
    failureCount: 1,
    responses: [{ error: { code: 'messaging/third-party-auth-error' } }],
  } as never)

  await dispatchPush(employeeId, notification)

  expect(logged(log.warn, 'Push rejected for some devices')).toMatchObject({
    failed: 1, of: 1, codes: ['messaging/third-party-auth-error'],
  })
  expect(logged(log.info, 'Push dispatched')).toMatchObject({ delivered: 0, failed: 1 })
})

it('does not warn when the only failures are dead tokens', async () => {
  // Those are already reported as removals; warning again would train people
  // to ignore the warning that matters.
  await addToken('dead-token')
  sendEachForMulticast.mockResolvedValue({
    successCount: 0,
    failureCount: 1,
    responses: [{ error: { code: 'messaging/registration-token-not-registered' } }],
  } as never)

  await dispatchPush(employeeId, notification)

  expect(logged(log.warn, 'Push rejected for some devices')).toBeUndefined()
  expect(logged(log.info, 'Removed stale device tokens')).toMatchObject({ removed: 1 })
})

it('never logs a device token', async () => {
  // A token identifies a person's handset; the log is not the place for it.
  await addToken('secret-token-value')
  sendEachForMulticast.mockResolvedValue({
    successCount: 0, failureCount: 1,
    responses: [{ error: { code: 'messaging/internal-error' } }],
  } as never)

  await dispatchPush(employeeId, notification)

  const everything = JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls])
  expect(everything).not.toContain('secret-token-value')
})
