import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tokens } from '@/app/tokens'

/**
 * One login page for admins and employees (2026-10-12). What the form SENDS
 * and where it then goes are the things to pin — the server decides which
 * account opened, and the page must follow that rather than assume.
 */

const login = vi.fn()

vi.mock('@/features/auth/authApi', async () => ({
  ...(await vi.importActual<object>('@/features/auth/authApi')),
  useLoginMutation: () => [login, { isLoading: false }],
}))


const { LoginPage } = await import('@/pages/LoginPage')

const answers = (value: unknown) => login.mockReturnValueOnce({ unwrap: async () => value })
const refuses = (message: string, code = 'INVALID_CREDENTIALS') =>
  login.mockReturnValueOnce({
    unwrap: async () => { throw { status: 401, data: { success: false, code, message } } },
  })
const session = (subjectType: 'ADMIN' | 'EMPLOYEE') =>
  ({ accessToken: 'a', refreshToken: 'r', expiresIn: 900, subjectType })

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<p>ADMIN HOME</p>} />
        <Route path="/my" element={<p>EMPLOYEE HOME</p>} />
      </Routes>
    </MemoryRouter>,
  )

const fillAndSubmit = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText('Email Address'), 'asha@dendo.local')
  await user.type(screen.getByLabelText('Password'), 'secret-pass')
  await user.click(screen.getByRole('button', { name: 'Login' }))
}

beforeEach(() => {
  vi.clearAllMocks()
  tokens.clear()
})

describe('LoginPage — one door', () => {
  it('sends only the email and password, with no account kind', async () => {
    answers(session('ADMIN'))
    const user = userEvent.setup()
    renderPage()
    await fillAndSubmit(user)

    await waitFor(() => expect(login).toHaveBeenCalledTimes(1))
    expect(login).toHaveBeenCalledWith({ email: 'asha@dendo.local', password: 'secret-pass' })
  })

  it('takes an admin to the admin panel', async () => {
    answers(session('ADMIN'))
    const user = userEvent.setup()
    renderPage()
    await fillAndSubmit(user)
    expect(await screen.findByText('ADMIN HOME')).toBeInTheDocument()
  })

  it('takes an employee to the employee pages', async () => {
    answers(session('EMPLOYEE'))
    const user = userEvent.setup()
    renderPage()
    await fillAndSubmit(user)
    expect(await screen.findByText('EMPLOYEE HOME')).toBeInTheDocument()
  })

  it('shows the server’s reason when sign-in is refused', async () => {
    refuses('Too many failed sign-in attempts. Try again in 14 minutes.', 'TOO_MANY_ATTEMPTS')
    const user = userEvent.setup()
    renderPage()
    await fillAndSubmit(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 14 minutes')
  })
})

describe('LoginPage — someone with both accounts', () => {
  const reachChooser = async (user: ReturnType<typeof userEvent.setup>) => {
    answers({ accountChoice: ['ADMIN', 'EMPLOYEE'] })
    renderPage()
    await fillAndSubmit(user)
    await screen.findByText('You have two accounts. Which do you want to open?')
  }

  it('asks which to open, and goes nowhere until they choose', async () => {
    const user = userEvent.setup()
    await reachChooser(user)
    expect(screen.queryByText('ADMIN HOME')).toBeNull()
    expect(screen.queryByText('EMPLOYEE HOME')).toBeNull()
  })

  it('sends the choice with the same credentials, and opens the employee pages', async () => {
    const user = userEvent.setup()
    await reachChooser(user)
    answers(session('EMPLOYEE'))

    await user.click(screen.getByRole('button', { name: /My employee account/ }))

    await waitFor(() => expect(login).toHaveBeenCalledTimes(2))
    expect(login).toHaveBeenLastCalledWith({
      email: 'asha@dendo.local', password: 'secret-pass', as: 'EMPLOYEE',
    })
    expect(await screen.findByText('EMPLOYEE HOME')).toBeInTheDocument()
  })

  it('opens the admin panel when that is chosen', async () => {
    const user = userEvent.setup()
    await reachChooser(user)
    answers(session('ADMIN'))

    await user.click(screen.getByRole('button', { name: /Admin panel/ }))

    expect(login).toHaveBeenLastCalledWith(expect.objectContaining({ as: 'ADMIN' }))
    expect(await screen.findByText('ADMIN HOME')).toBeInTheDocument()
  })

  // The server has the last word: if it opens a different account from the one
  // asked for, the page goes where the session actually is.
  it('follows the account the server opened, not the button pressed', async () => {
    const user = userEvent.setup()
    await reachChooser(user)
    answers(session('EMPLOYEE'))

    await user.click(screen.getByRole('button', { name: /Admin panel/ }))
    expect(await screen.findByText('EMPLOYEE HOME')).toBeInTheDocument()
  })

  it('returns to the form with the reason if the second step is refused', async () => {
    const user = userEvent.setup()
    await reachChooser(user)
    refuses('Too many failed sign-in attempts. Try again in 15 minutes.', 'TOO_MANY_ATTEMPTS')

    await user.click(screen.getByRole('button', { name: /My employee account/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many failed sign-in attempts')
    expect(screen.getByRole('button', { name: 'Login' })).toBeInTheDocument()
  })

  it('lets them back out and clears the password', async () => {
    const user = userEvent.setup()
    await reachChooser(user)
    await user.click(screen.getByRole('button', { name: 'Sign in as someone else' }))
    expect(screen.getByLabelText('Password')).toHaveValue('')
  })
})

describe('LoginPage — already signed in', () => {
  it('sends an employee straight to their pages', () => {
    tokens.set('a', 'r', 'EMPLOYEE')
    renderPage()
    expect(screen.getByText('EMPLOYEE HOME')).toBeInTheDocument()
  })
})
