import React, { type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { onMessage } from '@react-native-firebase/messaging'
import { ForegroundNotificationBanner } from '@/features/notifications/ForegroundNotificationBanner'

const onMessageMock = onMessage as unknown as jest.Mock

const renderBanner = () => {
  const { store } = require('@/app/store')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return render(<ForegroundNotificationBanner />, { wrapper })
}

/** Delivers a push through whatever handler the banner registered with FCM. */
const push = async (title: string, body: string) => {
  const registered = onMessageMock.mock.calls.at(-1)?.[1] as (m: unknown) => Promise<void>
  await act(async () => {
    await registered({ notification: { title, body }, data: {} })
  })
}

beforeEach(() => {
  jest.useFakeTimers()
  onMessageMock.mockClear()
  onMessageMock.mockImplementation(() => () => {})
})

afterEach(() => {
  jest.useRealTimers()
})

/**
 * A push arriving while the app is open produces no tray notification on
 * either platform, so without this banner an approval landing mid-session was
 * invisible until the employee happened to open the Notifications screen.
 */
describe('ForegroundNotificationBanner', () => {
  it('shows nothing until a push arrives', () => {
    renderBanner()
    expect(screen.queryByText('Leave approved')).toBeNull()
  })

  it('shows the title and body of an incoming push', async () => {
    renderBanner()
    await push('Leave approved', 'Your leave was approved.')
    expect(screen.getByText('Leave approved')).toBeTruthy()
    expect(screen.getByText('Your leave was approved.')).toBeTruthy()
  })

  it('hides itself after a few seconds', async () => {
    renderBanner()
    await push('Leave approved', 'Your leave was approved.')

    await act(async () => {
      jest.advanceTimersByTime(5000)
    })
    expect(screen.queryByText('Leave approved')).toBeNull()
  })

  it('can be dismissed by tapping it', async () => {
    renderBanner()
    await push('Leave approved', 'Your leave was approved.')

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Dismiss notification'))
      jest.advanceTimersByTime(500)
    })
    expect(screen.queryByText('Leave approved')).toBeNull()
  })

  // The newest push is the one worth reading, and the Notifications screen
  // holds both regardless — so a second replaces the first rather than queueing.
  it('replaces a visible banner with a newer push', async () => {
    renderBanner()
    await push('First', 'one')
    await push('Second', 'two')
    expect(screen.queryByText('First')).toBeNull()
    expect(screen.getByText('Second')).toBeTruthy()
  })

  it('stops listening when unmounted, so a later push cannot set state', () => {
    const unsubscribe = jest.fn()
    onMessageMock.mockImplementation(() => unsubscribe)
    const { unmount } = renderBanner()
    unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })
})
