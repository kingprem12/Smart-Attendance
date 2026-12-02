import { NavLink, Outlet } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui'

const TABS = [
  { to: '/payroll/runs', label: 'Payroll runs' },
  { to: '/payroll', label: 'Payslips', end: true },
  { to: '/payroll/salaries', label: 'Salaries' },
  { to: '/payroll/structures', label: 'Structures' },
  { to: '/payroll/components', label: 'Components' },
  { to: '/payroll/accounts', label: 'Accounts' },
]

/**
 * Payroll (DENDO, 2026-10-15).
 *
 * Kept behind one tab group rather than spread across the panel, because the
 * whole area is Super Admin and HR only — a Department Admin never sees this
 * link, and the server refuses every endpoint behind it regardless.
 */
export const PayrollLayout = () => (
  <div>
    <PageHeader
      title="Payroll"
      description="A monthly run works everybody's pay out from their salary structure and the records; HR corrects what the records got wrong, a Super Admin approves it, and the payslips and the accounting entry follow. Once issued, a payslip cannot be changed."
    />
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b print:hidden">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            cn(
              '-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition-colors',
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
