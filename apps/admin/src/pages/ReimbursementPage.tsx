import { NavLink, Outlet } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui'

const TABS = [
  { to: '/reimbursement', label: 'Claims', end: true },
  { to: '/reimbursement/categories', label: 'Categories' },
]

/**
 * Reimbursement (DENDO, 2026-10-16).
 *
 * Behind one link, like payroll, and for the same reason: a claim says what
 * somebody spent and what the company owes them, so a Department Admin never
 * sees this and the server refuses every endpoint behind it for them.
 */
export const ReimbursementLayout = () => (
  <div>
    <PageHeader
      title="Reimbursement"
      description="Employees claim back what they spent for the company. Approving says DENDO owes it; marking it paid says the money has gone."
    />
    <nav className="mb-6 flex gap-1 border-b print:hidden">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors',
              isActive
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
    <Outlet />
  </div>
)
