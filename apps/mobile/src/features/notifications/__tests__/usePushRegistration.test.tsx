import React, { type ReactNode } from 'react'
import { AppState } from 'react-native'
import { Provider } from 'react-redux'
import { renderHook, waitFor, act } from '@testing-library/react-native'
import { getToken } from '@react-native-firebase/messaging'
import { usePushRegistration } from '@/features/notifications/usePushRegistration'

const mockRegister = jest.fn()

jest.mock('@/features/notifications/notificationApi', () => ({
  ...jest.requireActual('@/features/notifications/notificationApi'),
  useRegisterDeviceTokenMutation: () => [mockRegister, {}],
}))

const getTokenMock = getToken as unknown as jest.Mock

const wrapper = ({ children }: { children: ReactNode }) => {
  const { store } = require('@/app/store')
  return <Provider store={store}>{children}</Provider>
}

/** Drives the AppState listener the hook registered. */
const foreground = async () => {
  const handler = (AppState.addEventListener as unknown as jest.Mock).mock.calls
    .filter(([event]) => event === 'change').at(-1)?.[1] as (s: string) => void
  await act(async () => { handler('active') })
}

beforeEach(() => {
  mockRegister.mockReset().mockReturnValue({ unwrap: () => Promise.resolve() })
  getTokenMock.mockReset().mockResolvedValue('test-token')
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() } as never)
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('usePushRegistration', () => {
  it('registers the device once signed in', async () => {
    renderHook(() => usePushRegistration(true), { wrapper })
    await waitFor(() => expect(mockRegister).toHaveBeenCalledWith({
      token: 'test-token', platform: expect.any(String),
    }))
  })

  it('does not register anyone on the login screen', async () => {
    renderHook(() => usePushRegistration(false), { wrapper })
    await act(async () => {})
    expect(mockRegister).not.toHaveBeenCalled()
  })

  /**
   * The case this exists for: a fresh install has no token until FCM obtains
   * one from Google, and that can fail — after a reinstall it was seen retrying
   * for minutes. `currentPushToken` returns null rather than throwing, so a
   * single attempt at sign-in would leave the employee registered nowhere and
   * silently receiving nothing.
   */
  it('tries again when the app returns to the foreground after FCM had no token', async () => {
    getTokenMock.mockResolvedValueOnce('')
    renderHook(() => usePushRegistration(true), { wrapper })
    await act(async () => {})
    expect(mockRegister).not.toHaveBeenCalled()

    getTokenMock.mockResolvedValue('token-arrived-late')
    await foreground()
    await waitFor(() => expect(mockRegister).toHaveBeenCalledWith({
      token: 'token-arrived-late', platform: expect.any(String),
    }))
  })

  it('stops listening when the employee signs out', async () => {
    const remove = jest.fn()
    jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove } as never)
    const { unmount } = renderHook(() => usePushRegistration(true), { wrapper })
    await act(async () => {})
    unmount()
    expect(remove).toHaveBeenCalled()
  })
})
