import { baseQueryWithRefresh } from '@/app/api'
import { tokenStore } from '@/app/tokens'

const TOKENS = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const ROTATED = { accessToken: 'access-2', refreshToken: 'refresh-2' }

const jsonResponse = (status: number, body: unknown = {}) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
    json: async () => body,
    clone() { return this },
  }) as unknown as Response

const runQuery = () =>
  baseQueryWithRefresh(
    '/dashboard/me',
    { signal: new AbortController().signal, abort: jest.fn(), dispatch: jest.fn(),
      getState: jest.fn(), extra: undefined, endpoint: 'dashboard', type: 'query' } as never,
    {},
  )

let fetchMock: jest.Mock

beforeEach(async () => {
  await tokenStore.save(TOKENS)
  fetchMock = jest.fn()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})

afterEach(async () => {
  await tokenStore.clear()
})

it('passes a successful response straight through', async () => {
  fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }))
  const result = await runQuery()
  expect(result.data).toEqual({ ok: true })
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

/**
 * Access tokens last 15 minutes and a phone is often resumed hours later.
 * Without this retry, almost every return to the app would land on login.
 */
it('refreshes once on a 401 and retries the original request', async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse(401, { message: 'Expired' }))
    .mockResolvedValueOnce(jsonResponse(200, ROTATED))
    .mockResolvedValueOnce(jsonResponse(200, { ok: true }))

  const result = await runQuery()

  expect(result.data).toEqual({ ok: true })
  expect(tokenStore.get()).toEqual(ROTATED)
})

it('keeps the employee signed out when the refresh token is rejected', async () => {
  fetchMock
    .mockResolvedValueOnce(jsonResponse(401, { message: 'Expired' }))
    .mockResolvedValueOnce(jsonResponse(401, { message: 'Refresh rejected' }))

  await runQuery()

  expect(tokenStore.get()).toBeNull()
})

/**
 * Clearing the Keychain is not the same as ending the session on screen.
 *
 * This assertion is the one that was missing: the store was emptied, the test
 * above passed, and the app stayed on the tab bar because nothing told the
 * navigator. Every query then returned 401 and the dashboard rendered with no
 * name on it — which is how it was found, on a device.
 */
it('announces the lost session so the navigator can leave the tab bar', async () => {
  const heard: boolean[] = []
  const unsubscribe = tokenStore.subscribe((signedIn) => heard.push(signedIn))

  fetchMock
    .mockResolvedValueOnce(jsonResponse(401, { message: 'Expired' }))
    .mockResolvedValueOnce(jsonResponse(401, { message: 'Refresh rejected' }))

  await runQuery()
  unsubscribe()

  expect(heard).toContain(false)
})

it('does not announce a sign-out when the refresh succeeds', async () => {
  // A successful refresh is invisible to the employee; bouncing them to the
  // login screen mid-session would be worse than the bug being fixed.
  const heard: boolean[] = []
  const unsubscribe = tokenStore.subscribe((signedIn) => heard.push(signedIn))

  fetchMock
    .mockResolvedValueOnce(jsonResponse(401, { message: 'Expired' }))
    .mockResolvedValueOnce(jsonResponse(200, ROTATED))
    .mockResolvedValueOnce(jsonResponse(200, { ok: true }))

  await runQuery()
  unsubscribe()

  expect(heard).not.toContain(false)
})

/**
 * Refresh tokens rotate server-side, so a second concurrent refresh would send
 * a token the server has already retired and be rejected as a replay. Every
 * 401 in flight must share one refresh.
 */
it('shares a single refresh across concurrent 401s', async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).endsWith('/auth/refresh')) return jsonResponse(200, ROTATED)
    return tokenStore.get()?.accessToken === ROTATED.accessToken
      ? jsonResponse(200, { ok: true })
      : jsonResponse(401, { message: 'Expired' })
  })

  await Promise.all([runQuery(), runQuery(), runQuery()])

  const refreshCalls = fetchMock.mock.calls.filter(([url]) =>
    String(url).endsWith('/auth/refresh'),
  )
  expect(refreshCalls).toHaveLength(1)
})

it('does not attempt a refresh when no one is signed in', async () => {
  await tokenStore.clear()
  fetchMock.mockResolvedValue(jsonResponse(401, { message: 'No session' }))

  await runQuery()

  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'))).toHaveLength(0)
})

it('leaves other failures alone rather than treating them as expiry', async () => {
  fetchMock.mockResolvedValue(jsonResponse(403, { message: 'Forbidden' }))

  const result = await runQuery()

  expect(result.error?.status).toBe(403)
  expect(tokenStore.get()).toEqual(TOKENS)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
