import { configureStore } from '@reduxjs/toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/app/api'
import { authApi } from '@/features/auth/authApi'
import { tokens } from '@/app/tokens'

const makeStore = () =>
  configureStore({
    reducer: { [api.reducerPath]: api.reducer },
    middleware: (getDefault) => getDefault().concat(api.middleware),
  })

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const cachedEndpoints = (store: ReturnType<typeof makeStore>) =>
  Object.keys(store.getState()[api.reducerPath].queries)

beforeEach(() => {
  tokens.clear()
  vi.restoreAllMocks()
})

/**
 * The RTK Query cache is keyed by endpoint and argument, not by user. Without
 * an explicit reset, a Department Admin signing in on a machine an HR Admin
 * just used sees the previous user's organisation-wide figures until each
 * query refetches. The server scopes the data correctly; the cache does not.
 *
 * This shipped once and was caught only by driving the UI, so it is pinned
 * here.
 */
describe('cache scoping across sessions', () => {
  it('drops the previous session from the cache on login', async () => {
    const store = makeStore()

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { id: 'hr-1', name: 'HR Admin', email: 'hr@dendo.local', role: 'HR_ADMIN' }),
    )
    await store.dispatch(authApi.endpoints.me.initiate())
    expect(cachedEndpoints(store)).not.toHaveLength(0)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { accessToken: 'a', refreshToken: 'r', subjectType: 'ADMIN' }),
    )
    await store.dispatch(
      authApi.endpoints.login.initiate({ email: 'dept@dendo.local', password: 'secret' }),
    )

    expect(cachedEndpoints(store)).toHaveLength(0)
  })

  it('drops the cache on logout', async () => {
    const store = makeStore()

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { id: 'hr-1', name: 'HR Admin', email: 'hr@dendo.local', role: 'HR_ADMIN' }),
    )
    await store.dispatch(authApi.endpoints.me.initiate())

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, {}))
    await store.dispatch(authApi.endpoints.logout.initiate())

    expect(cachedEndpoints(store)).toHaveLength(0)
  })

  // The admin is leaving whether or not the server accepted the revocation,
  // so their data must not stay on screen either way.
  it('drops the cache even when the logout request fails', async () => {
    const store = makeStore()

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { id: 'hr-1', name: 'HR Admin', email: 'hr@dendo.local', role: 'HR_ADMIN' }),
    )
    await store.dispatch(authApi.endpoints.me.initiate())

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(500, { message: 'Server error' }),
    )
    await store.dispatch(authApi.endpoints.logout.initiate())

    expect(cachedEndpoints(store)).toHaveLength(0)
  })

  it('stores the tokens a successful login returns', async () => {
    const store = makeStore()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { accessToken: 'access-1', refreshToken: 'refresh-1', subjectType: 'ADMIN' }),
    )

    await store.dispatch(
      authApi.endpoints.login.initiate({ email: 'hr@dendo.local', password: 'secret' }),
    )

    expect(tokens.access).toBe('access-1')
    expect(tokens.refresh).toBe('refresh-1')
  })

  it('stores nothing when the credentials are rejected', async () => {
    const store = makeStore()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(401, { message: 'Invalid credentials' }),
    )

    await store.dispatch(
      authApi.endpoints.login.initiate({ email: 'hr@dendo.local', password: 'wrong' }),
    )

    expect(tokens.access).toBeNull()
  })
})

// One login page for admins and employees (2026-10-12).
describe('the single sign-in', () => {
  it('calls the shared endpoint and remembers which kind of account opened', async () => {
    const store = makeStore()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { accessToken: 'a', refreshToken: 'r', subjectType: 'EMPLOYEE' }),
    )
    await store.dispatch(
      authApi.endpoints.login.initiate({ email: 'asha@dendo.local', password: 'secret' }),
    )

    const request = fetchSpy.mock.calls[0]![0] as Request
    expect(new URL(request.url).pathname).toBe('/api/v1/auth/login')
    expect(tokens.access).toBe('a')
    expect(tokens.subject).toBe('EMPLOYEE')
  })

  // Nobody is signed in until they have chosen, so nothing may be stored.
  it('stores nothing while the person still has to choose an account', async () => {
    const store = makeStore()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(200, { accountChoice: ['ADMIN', 'EMPLOYEE'] }),
    )
    await store.dispatch(
      authApi.endpoints.login.initiate({ email: 'both@dendo.local', password: 'secret' }),
    )

    expect(tokens.access).toBeNull()
    expect(tokens.refresh).toBeNull()
  })
})
