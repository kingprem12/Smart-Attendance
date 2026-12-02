import * as Keychain from 'react-native-keychain'
import { tokenStore } from '@/app/tokens'

const getMock = Keychain.getGenericPassword as jest.Mock
const setMock = Keychain.setGenericPassword as jest.Mock
const resetMock = Keychain.resetGenericPassword as jest.Mock

const TOKENS = { accessToken: 'access-1', refreshToken: 'refresh-1' }

beforeEach(async () => {
  jest.clearAllMocks()
  getMock.mockResolvedValue(false)
  await tokenStore.clear()
  jest.clearAllMocks()
})

it('returns null when nothing is stored', async () => {
  getMock.mockResolvedValue(false)
  await expect(tokenStore.load()).resolves.toBeNull()
})

it('reads tokens back from the Keychain', async () => {
  getMock.mockResolvedValue({ password: JSON.stringify(TOKENS) })
  await expect(tokenStore.load()).resolves.toEqual(TOKENS)
})

// Credentials must not land in AsyncStorage, which is plain text on disk.
it('writes to the Keychain under the app service', async () => {
  await tokenStore.save(TOKENS)
  expect(setMock).toHaveBeenCalledWith(
    'dendo',
    JSON.stringify(TOKENS),
    expect.objectContaining({ service: 'com.dendo.people.tokens' }),
  )
})

it('serves later reads from memory instead of hitting the Keychain again', async () => {
  getMock.mockResolvedValue({ password: JSON.stringify(TOKENS) })
  await tokenStore.load()
  await tokenStore.load()
  expect(getMock).toHaveBeenCalledTimes(1)
})

it('exposes the cached tokens synchronously for request headers', async () => {
  await tokenStore.save(TOKENS)
  expect(tokenStore.get()).toEqual(TOKENS)
})

// A signed-out device must not keep a usable refresh token in memory: the next
// employee to sign in on a shared handset would inherit the previous session.
it('drops the in-memory copy on sign out, not just the stored one', async () => {
  await tokenStore.save(TOKENS)
  await tokenStore.clear()
  expect(tokenStore.get()).toBeNull()
  expect(resetMock).toHaveBeenCalledWith(
    expect.objectContaining({ service: 'com.dendo.people.tokens' }),
  )
})

it('treats corrupt stored data as signed out rather than throwing', async () => {
  getMock.mockResolvedValue({ password: 'not json' })
  await expect(tokenStore.load()).resolves.toBeNull()
})

/**
 * Sign-out must end the local session even when the server refuses the
 * revocation — offline, or a token the server already retired. Rethrowing
 * instead would surface a red error overlay on top of a sign-out that worked.
 */
it('clears the session when the logout request fails', async () => {
  const { store } = require('@/app/store')
  const { authApi } = require('@/features/auth/authApi')

  await tokenStore.save(TOKENS)
  globalThis.fetch = jest.fn(async () => ({
    ok: false,
    status: 500,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify({ message: 'Server error' }),
    json: async () => ({ message: 'Server error' }),
    clone() { return this },
  })) as unknown as typeof fetch

  await store.dispatch(authApi.endpoints.logout.initiate())

  expect(tokenStore.get()).toBeNull()
})

describe('signed-in subscription', () => {
  it('tells subscribers when tokens are cleared and when they are saved', async () => {
    const heard: boolean[] = []
    const unsubscribe = tokenStore.subscribe((signedIn) => heard.push(signedIn))

    await tokenStore.save({ accessToken: 'a', refreshToken: 'r' })
    await tokenStore.clear()
    unsubscribe()

    expect(heard).toEqual([true, false])
  })

  it('stops delivering after unsubscribe', async () => {
    // The navigator unsubscribes on unmount; a listener that outlived it would
    // set state on a component that no longer exists.
    const heard: boolean[] = []
    tokenStore.subscribe((signedIn) => heard.push(signedIn))()

    await tokenStore.clear()

    expect(heard).toEqual([])
  })

  it('supports more than one subscriber', async () => {
    const first: boolean[] = []
    const second: boolean[] = []
    const un1 = tokenStore.subscribe((v) => first.push(v))
    const un2 = tokenStore.subscribe((v) => second.push(v))

    await tokenStore.clear()
    un1()
    un2()

    expect(first).toEqual([false])
    expect(second).toEqual([false])
  })
})
