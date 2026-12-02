import { render, screen, waitFor } from '@testing-library/react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { tokens } from '@/app/tokens'

/**
 * One address now serves admins and employees (2026-10-12). These pin where
 * each kind of account is taken, and that an employee's browser never fetches
 * the admin screens.
 *
 * None of this is access control — the server refuses an employee's token on
 * every admin endpoint whatever the browser shows. It is what stops an
 * employee who types an admin address from landing on a page of errors, and
 * keeps the admin code out of what they download.
 */

const adminLoaded = vi.fn()
const employeeLoaded = vi.fn()

vi.mock('@/areas/AdminArea', () => {
  adminLoaded()
  return { default: () => <p>ADMIN PANEL</p> }
})
vi.mock('@/employee/EmployeeArea', () => {
  employeeLoaded()
  return { default: () => <p>EMPLOYEE PAGES</p> }
})
vi.mock('@/pages/LoginPage', () => ({ LoginPage: () => <p>LOGIN PAGE</p> }))

const { routes } = await import('@/app/router')

const open = (path: string) => {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  tokens.clear()
  adminLoaded.mockClear()
  employeeLoaded.mockClear()
})

describe('signed out', () => {
  it.each(['/', '/employees', '/my', '/my/leave'])('sends %s to the login page', async (path) => {
    const router = open(path)
    expect(await screen.findByText('LOGIN PAGE')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })
})

describe('an employee', () => {
  beforeEach(() => tokens.set('access', 'refresh', 'EMPLOYEE'))

  it('opens the employee pages at /my', async () => {
    open('/my')
    expect(await screen.findByText('EMPLOYEE PAGES')).toBeInTheDocument()
  })

  it.each(['/', '/employees', '/settings', '/audit', '/admins'])(
    'is taken home from the admin address %s, without fetching the admin screens',
    async (path) => {
      const router = open(path)
      expect(await screen.findByText('EMPLOYEE PAGES')).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/my')
      expect(screen.queryByText('ADMIN PANEL')).toBeNull()
      // The point of splitting the two: the admin chunk was never requested.
      expect(adminLoaded).not.toHaveBeenCalled()
    },
  )
})

describe('an admin', () => {
  beforeEach(() => tokens.set('access', 'refresh', 'ADMIN'))

  it('opens the admin panel at /', async () => {
    open('/employees')
    expect(await screen.findByText('ADMIN PANEL')).toBeInTheDocument()
  })

  it('is taken to the admin panel from an employee address', async () => {
    const router = open('/my')
    expect(await screen.findByText('ADMIN PANEL')).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(employeeLoaded).not.toHaveBeenCalled()
  })
})

describe('a session from before employees could sign in', () => {
  // Those sessions stored no account kind, and every one of them was an admin.
  it('is treated as an admin, so nobody is signed out by the upgrade', async () => {
    localStorage.setItem('dendo.accessToken', 'access')
    localStorage.setItem('dendo.refreshToken', 'refresh')
    open('/')
    expect(await screen.findByText('ADMIN PANEL')).toBeInTheDocument()
  })
})

describe('the stored account kind', () => {
  it('survives a token refresh, which does not say who is signed in', () => {
    tokens.set('a1', 'r1', 'EMPLOYEE')
    tokens.set('a2', 'r2')
    expect(tokens.subject).toBe('EMPLOYEE')
    expect(tokens.access).toBe('a2')
  })

  it('is cleared on sign-out, so the next person does not inherit it', () => {
    tokens.set('a1', 'r1', 'EMPLOYEE')
    tokens.clear()
    expect(tokens.subject).toBe('ADMIN')
    expect(tokens.access).toBeNull()
  })
})
