import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui'

const TABS = [
  { to: '/attendance', label: 'Register', end: true },
  { to: '/attendance/flags', label: 'Flags' },
  { to: '/attendance/requests', label: 'Corrections' },
]

export const AttendanceLayout = () => (
  <div>
    <PageHeader
      title="Attendance"
      description="Punches are recorded against the shift's work date, so an overnight shift stays one record."
    />
    <nav className="mb-6 flex gap-1 border-b">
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

/** Today, and 30 days back, as the default window. */
export const useDateRange = () => {
  const today = new Date().toISOString().slice(0, 10)
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)
  return useState({ from: monthAgo, to: today })
}
