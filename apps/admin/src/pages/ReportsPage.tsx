import { NavLink, Outlet } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui'

const TABS = [
  { to: '/reports', label: 'Individual employee', end: true },
  { to: '/reports/monthly', label: 'Monthly attendance' },
]

export const ReportsLayout = () => (
  <div>
    <PageHeader
      title="Reports"
      description="Assembled from the same records the rest of the panel shows, so a report never disagrees with the screen it came from."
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

/** The current month as `YYYY-MM`, in the organisation's timezone. */
export const currentMonth = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', timeZone: 'Asia/Kolkata',
  }).format(new Date())
  return parts.slice(0, 7)
}

/** Minutes as `7h 30m`, matching the attendance register. */
export const formatHours = (minutes: number | null | undefined) => {
  if (minutes === null || minutes === undefined) return '—'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h}h ${String(m).padStart(2, '0')}m`
}
