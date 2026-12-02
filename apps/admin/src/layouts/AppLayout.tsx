import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Building2, CalendarDays, ClipboardList, FileClock, FileText, Home, LogOut,
  Bell, ListChecks, MapPin, Menu, MessageSquare, Settings, Shield, Timer, Users, UserCog, Wallet, X,
  Receipt, Laptop,
} from 'lucide-react'
import { useLogoutMutation, useMeQuery } from '@/features/auth/authApi'
import { tokens } from '@/app/tokens'
import type { AdminRole } from '@/app/types'
import { cn } from '@/lib/utils'
import { Button, Spinner } from '@/components/ui'
import { BrandLogo } from '@/components/BrandLogo'

interface NavItem {
  to: string
  label: string
  icon: typeof Home
  /** Omitted means every admin role sees it. */
  roles?: AdminRole[]
}

/**
 * Navigation mirrors the authorization matrix (TECHNICAL_DESIGN §6).
 *
 * Hiding a link is convenience, NOT security — the backend rejects the request
 * regardless (PRD §25). The point is not showing an admin a screen that would
 * only refuse them.
 */
const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: Home },
  { to: '/employees', label: 'Employees', icon: Users },
  { to: '/departments', label: 'Departments', icon: Building2 },
  { to: '/attendance', label: 'Attendance', icon: Timer },
  { to: '/approvals', label: 'Approvals', icon: ClipboardList, roles: ['SUPER_ADMIN', 'HR_ADMIN'] },
  { to: '/shifts', label: 'Shifts', icon: FileClock },
  { to: '/calendar', label: 'Work calendar', icon: CalendarDays },
  // Department Admin's one write capability is reviewing performance, so this
  // is visible to every admin role.
  { to: '/performance', label: 'Performance', icon: ListChecks },
  // Every admin role may read reports; the backend scopes a Department Admin's
  // rows to their own department, so no role list is needed here.
  { to: '/reports', label: 'Reports', icon: FileText },
  // Pay is organisation-wide sensitive: a Department Admin sees no part of
  // payroll, not even their own team's, and the server refuses every endpoint
  // behind this link for them.
  { to: '/payroll', label: 'Payroll', icon: Wallet, roles: ['SUPER_ADMIN', 'HR_ADMIN'] },
  // Same line as payroll: a claim says what somebody spent and what DENDO
  // owes them, so a Department Admin sees none of it.
  { to: '/reimbursement', label: 'Reimbursement', icon: Receipt, roles: ['SUPER_ADMIN', 'HR_ADMIN'] },
  // Every admin role: HR and Super Admin manage the register, and a
  // Department Admin reads what their own team holds (PRD §117c).
  { to: '/assets', label: 'Assets', icon: Laptop },
  { to: '/queries', label: 'Queries', icon: MessageSquare },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  // Moving the geofence is Super Admin only (PRD §33) — no other role may
  // change where attendance is measured from.
  { to: '/office-location', label: 'Office location', icon: MapPin, roles: ['SUPER_ADMIN', 'HR_ADMIN'] },
  { to: '/admins', label: 'Admin accounts', icon: UserCog, roles: ['SUPER_ADMIN'] },
  { to: '/settings', label: 'Settings', icon: Settings, roles: ['SUPER_ADMIN', 'HR_ADMIN'] },
  { to: '/audit', label: 'Audit log', icon: Shield, roles: ['SUPER_ADMIN'] },
]

const ROLE_LABEL: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  HR_ADMIN: 'HR Admin',
  DEPARTMENT_ADMIN: 'Department Admin',
}

const initials = (name: string | undefined) =>
  (name ?? '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || '?'

export const AppLayout = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { data: me, isLoading } = useMeQuery()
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

  const visible = NAV.filter((item) => !item.roles || (me && item.roles.includes(me.role)))
  const current = visible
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
          {/* Whatever DENDO has uploaded in Settings, or the bundled mark
              until they do — the same component the employee website and the
              payslip use, so one upload changes all three. */}
          <BrandLogo className="size-9 shrink-0 rounded-lg" updateFavicon />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold tracking-[-0.01em]">Dendo People</p>
            <p className="text-2xs uppercase tracking-wider text-muted-foreground">Admin Panel</p>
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

        <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {visible.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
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
              {initials(me?.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium leading-tight">{me?.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {me ? ROLE_LABEL[me.role] : null}
                {me?.department ? ` · ${me.department.name}` : ''}
              </p>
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
          <div className="mx-auto max-w-[88rem]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
