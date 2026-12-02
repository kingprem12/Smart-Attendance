import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, CalendarDays, CalendarRange, Home, ListTodo, LogOut, Menu, MessageSquare, Timer,
  UserRound, Wallet, Receipt, Laptop, X,
} from 'lucide-react'
import { useLogoutMutation } from '@/features/auth/authApi'
import { tokens } from '@/app/tokens'
import { cn } from '@/lib/utils'
import { Button, Spinner } from '@/components/ui'
import { BrandLogo } from '@/components/BrandLogo'
import { useMyAccountQuery } from './employeeApi'

/**
 * Navigation for the employee pages. Each entry is a screen that exists —
 * a link is added here when its page is built, not before.
 */
export const EMPLOYEE_NAV = [
  { to: '/my', label: 'Home', icon: Home },
  { to: '/my/attendance', label: 'Attendance', icon: Timer },
  { to: '/my/leave', label: 'Leave & requests', icon: CalendarDays },
  { to: '/my/tasks', label: 'Tasks', icon: ListTodo },
  { to: '/my/calendar', label: 'Calendar', icon: CalendarRange },
  { to: '/my/payslips', label: 'Payslips', icon: Wallet },
  { to: '/my/reimbursement', label: 'Reimbursement', icon: Receipt },
  { to: '/my/assets', label: 'My assets', icon: Laptop },
  { to: '/my/queries', label: 'Queries', icon: MessageSquare },
  { to: '/my/notifications', label: 'Notifications', icon: Bell },
  { to: '/my/profile', label: 'Profile', icon: UserRound },
]

/** Two letters for the avatar, or a question mark rather than an empty circle. */
const initials = (first?: string, last?: string) =>
  `${first?.[0] ?? ''}${last?.[0] ?? ''}`.toUpperCase() || '?'

/**
 * The employee shell (DENDO, 2026-10-27).
 *
 * A left sidebar rather than a row of tabs. Eleven destinations never fitted
 * across the top — "Notifications" was cut off mid-word on a 15-inch screen,
 * and the row scrolled sideways, which hides navigation behind a gesture
 * nobody looks for. A column has room for all of them and room to grow.
 *
 * It also fixes the alignment: with the nav out of the content area, a page
 * fills the width it is given instead of sitting in a narrow centred strip
 * with the right half of the screen empty.
 *
 * Deliberately the same shape as the Admin Panel's shell, down to the drawer
 * below `lg` — somebody who uses both should not have to learn two layouts.
 */
export const EmployeeLayout = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { data: me, isLoading } = useMyAccountQuery()
  const [logout] = useLogoutMutation()
  const [menuOpen, setMenuOpen] = useState(false)

  const signOut = async () => {
    // Revoke server-side before clearing locally: clearing first would leave a
    // usable refresh token alive on the server.
    try {
      await logout().unwrap()
    } finally {
      tokens.clear()
      navigate('/login', { replace: true })
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    )
  }

  // The longest matching path wins, so /my/leave does not also light up /my.
  const current = EMPLOYEE_NAV
    .filter((item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0]

  return (
    <div className="flex min-h-screen bg-background">
      {menuOpen ? (
        <div
          className="fixed inset-0 z-30 animate-fade-in bg-slate-950/50 backdrop-blur-[2px] lg:hidden print:hidden"
          onClick={() => setMenuOpen(false)}
          aria-hidden
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-border bg-surface transition-transform duration-200 lg:static lg:translate-x-0 print:hidden',
          menuOpen ? 'translate-x-0 animate-slide-in' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
          <BrandLogo className="size-9 shrink-0 rounded-lg" updateFavicon />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold tracking-[-0.01em]">Dendo People</p>
            <p className="text-2xs uppercase tracking-wider text-muted-foreground">My workspace</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3" aria-label="Main">
          {EMPLOYEE_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/my'}
              onClick={() => setMenuOpen(false)}
              className={({ isActive }) =>
                cn(
                  'group relative flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors',
                  isActive
                    ? 'bg-primary-subtle font-medium text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive ? (
                    <span className="absolute inset-y-1.5 -left-3 w-[3px] rounded-r-full bg-primary" />
                  ) : null}
                  <Icon className="h-[1.05rem] w-[1.05rem] shrink-0" />
                  <span className="truncate">{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-border p-3">
          <div className="flex items-center gap-2.5 rounded-lg bg-muted/60 p-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-subtle text-xs font-semibold text-primary">
              {initials(me?.firstName, me?.lastName)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium leading-tight">
                {me ? `${me.firstName} ${me.lastName}` : null}
              </p>
              <p className="truncate text-xs text-muted-foreground">{me?.employeeCode}</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" className="mt-1.5 w-full justify-start" onClick={signOut}>
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Only reachable below lg, where the sidebar is a drawer. */}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur-md lg:hidden print:hidden">
          <Button variant="ghost" size="icon" onClick={() => setMenuOpen(true)} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </Button>
          <p className="truncate text-sm font-medium">{current?.label ?? 'Dendo People'}</p>
        </header>

        <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
