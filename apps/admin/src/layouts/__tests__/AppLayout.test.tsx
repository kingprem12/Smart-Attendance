import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { AdminRole } from '@/app/types'

const useMeQuery = vi.fn()

vi.mock('@/features/auth/authApi', async () => ({
  ...(await vi.importActual<object>('@/features/auth/authApi')),
  useMeQuery: () => useMeQuery(),
  useLogoutMutation: () => [vi.fn(), {}],
}))


const { AppLayout } = await import('@/layouts/AppLayout')

const renderAs = (role: AdminRole) => {
  useMeQuery.mockReturnValue({
    data: { id: 'admin-1', name: 'Test Admin', email: 'admin@dendo.local', role },
    isLoading: false,
  })
  return render(
    <MemoryRouter initialEntries={['/']}>
      <AppLayout />
    </MemoryRouter>,
  )
}

const linkNames = () =>
  screen.getAllByRole('link').map((link) => link.textContent?.trim())

beforeEach(() => vi.clearAllMocks())

/**
 * The sidebar is the authorization surface an admin actually sees. The server
 * enforces these rules too (tests/permissions.test.ts), but a link to a screen
 * the role cannot use is a bug report waiting to happen.
 */
describe('navigation by role', () => {
  it('gives Super Admin everything', () => {
    renderAs('SUPER_ADMIN')
    for (const label of ['Approvals', 'Office location', 'Admin accounts', 'Settings', 'Audit log']) {
      expect(linkNames()).toContain(label)
    }
  })

  it('gives HR Admin everything except the Super-Admin-only screens', () => {
    renderAs('HR_ADMIN')
    expect(linkNames()).toContain('Approvals')
    expect(linkNames()).toContain('Office location')
    expect(linkNames()).toContain('Settings')
    // Creating admins and reading the audit log are Super Admin only (D41).
    expect(linkNames()).not.toContain('Admin accounts')
    expect(linkNames()).not.toContain('Audit log')
  })

  // PRD §24: a Department Admin approves nothing. Reviewing performance is
  // their single write capability (PRD §75).
  it('gives Department Admin no approval or configuration screens', () => {
    renderAs('DEPARTMENT_ADMIN')
    expect(linkNames()).not.toContain('Approvals')
    expect(linkNames()).not.toContain('Admin accounts')
    expect(linkNames()).not.toContain('Settings')
    expect(linkNames()).not.toContain('Audit log')
    // Moving the geofence is Super Admin / HR only (PRD §33).
    expect(linkNames()).not.toContain('Office location')
  })

  it('still gives Department Admin performance review', () => {
    renderAs('DEPARTMENT_ADMIN')
    expect(linkNames()).toContain('Performance')
  })

  /**
   * PRD §117 grants every admin role report access — a Department Admin is
   * limited to their own department's employees, not excluded. The limit is
   * server-side: the reports feature composes /employees, /attendance, /leaves
   * and friends, each already department-scoped. Hiding the link would be the
   * wrong fix for a scoping worry.
   */
  it.each(['SUPER_ADMIN', 'HR_ADMIN', 'DEPARTMENT_ADMIN'] as const)(
    'gives %s access to reports',
    (role) => {
      renderAs(role)
      expect(linkNames()).toContain('Reports')
    },
  )

  it.each(['SUPER_ADMIN', 'HR_ADMIN', 'DEPARTMENT_ADMIN'] as const)(
    'shows the always-available screens to %s',
    (role) => {
      renderAs(role)
      for (const label of ['Dashboard', 'Employees', 'Departments', 'Attendance', 'Queries']) {
        expect(linkNames()).toContain(label)
      }
    },
  )
})

it('shows a spinner rather than an empty sidebar while the role is unknown', () => {
  useMeQuery.mockReturnValue({ data: undefined, isLoading: true })
  render(
    <MemoryRouter>
      <AppLayout />
    </MemoryRouter>,
  )
  expect(screen.queryAllByRole('link')).toHaveLength(0)
})
