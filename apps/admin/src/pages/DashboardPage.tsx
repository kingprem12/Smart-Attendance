import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle, AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, ClipboardList,
  FileText, Info, ListChecks, MessageSquare, Timer, UserPlus, Users,
} from 'lucide-react'
import { useAdminDashboardQuery, useAttendanceTrendQuery } from '@/features/dashboard/dashboardApi'
import { useRole } from '@/features/auth/useRole'
import { formatDate } from '@/lib/utils'
import type { AdminDashboard } from '@/app/types'
import { BarRows, MonthlyAttendanceChart, SERIES } from '@/components/charts'
import {
  Badge, Card, CardContent, CardDescription, CardHeader, CardTitle,
  ErrorState, PageHeader, Spinner,
} from '@/components/ui'

const Stat = ({ label, value, hint }: { label: string; value: number; hint?: string }) => (
  <Card>
    <CardHeader>
      <CardDescription>{label}</CardDescription>
      <CardTitle className="text-3xl">{value}</CardTitle>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </CardHeader>
  </Card>
)

/** Current month, and the eleven before it, for the chart's month picker. */
const recentMonths = () => {
  const now = new Date()
  return Array.from({ length: 12 }, (_, offset) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1))
    return {
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      label: new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d),
    }
  })
}

const ALERT_STYLE = {
  CRITICAL: { icon: AlertCircle, wrap: 'border-red-200 bg-red-50', title: 'text-red-900', body: 'text-red-800', mark: 'text-red-600' },
  WARNING: { icon: AlertTriangle, wrap: 'border-amber-200 bg-amber-50', title: 'text-amber-900', body: 'text-amber-800', mark: 'text-amber-600' },
  INFO: { icon: Info, wrap: 'border-slate-200 bg-slate-50', title: 'text-slate-900', body: 'text-slate-700', mark: 'text-slate-500' },
} as const

const ACTIVITY_ICON = {
  LEAVE: CalendarDays,
  PERMISSION: Timer,
  WFH: Users,
  ATTENDANCE: ClipboardList,
  QUERY: MessageSquare,
  PERFORMANCE: ListChecks,
} as const

/** Minutes/hours/days ago — a timestamp is the wrong unit for a live feed. */
const relativeTime = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return days < 30 ? `${days}d ago` : formatDate(iso)
}

// ---------------------------------------------------------- quick actions ---

interface QuickAction {
  to: string
  label: string
  icon: typeof Users
  /** Omitted means every admin role. Mirrors the nav's authorization matrix. */
  orgWideOnly?: boolean
}

const QUICK_ACTIONS: QuickAction[] = [
  { to: '/employees', label: 'Add employee', icon: UserPlus, orgWideOnly: true },
  { to: '/approvals', label: 'Review approvals', icon: ClipboardList, orgWideOnly: true },
  { to: '/attendance/flags', label: 'Attendance flags', icon: AlertTriangle, orgWideOnly: true },
  { to: '/reports', label: 'Generate report', icon: FileText },
  { to: '/calendar', label: 'Work calendar', icon: CalendarDays },
  { to: '/queries', label: 'Employee queries', icon: MessageSquare },
]

const QuickActions = ({ isOrgWide }: { isOrgWide: boolean }) => (
  <Card>
    <CardHeader className="pb-3">
      <CardTitle className="text-base">Quick actions</CardTitle>
      <CardDescription>Jump straight to the common tasks</CardDescription>
    </CardHeader>
    <CardContent className="grid grid-cols-2 gap-2">
      {/* Hiding an action an admin cannot perform is convenience, not security
          — the backend refuses it regardless (PRD §25). */}
      {QUICK_ACTIONS.filter((action) => !action.orgWideOnly || isOrgWide).map(
        ({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm transition-colors hover:bg-accent"
          >
            <Icon className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">{label}</span>
          </Link>
        ),
      )}
    </CardContent>
  </Card>
)

// ------------------------------------------------------------------ page ---

const AttendanceChartCard = () => {
  const months = recentMonths()
  const [month, setMonth] = useState(months[0]!.value)
  const { data, isLoading, isFetching, isError, refetch } = useAttendanceTrendQuery({ month })

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Monthly attendance</CardTitle>
            <CardDescription>
              {data
                ? `${data.workingDays} working days · ${data.activeEmployees} active employees · ${data.attendanceRate}% attendance`
                : 'Daily attendance across the month'}
            </CardDescription>
          </div>
          <select
            aria-label="Chart month"
            className="h-8 rounded-md border border-input bg-background px-2 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex justify-center py-16">
            <Spinner className="h-5 w-5" />
          </div>
        ) : isError || !data ? (
          <ErrorState message="Could not load the attendance chart." onRetry={refetch} />
        ) : (
          <div className={isFetching ? 'opacity-60 transition-opacity' : undefined}>
            <MonthlyAttendanceChart
              days={data.days}
              totals={{
                present: data.totals.present,
                wfh: data.totals.wfh,
                leave: data.totals.leave,
                absent: data.totals.absent,
              }}
            />
            {/* The rate is against working days × CURRENT headcount, so it is
                approximate for a month with joiners or leavers. Said plainly
                rather than left as an unexplained percentage. */}
            <p className="mt-3 text-xs text-muted-foreground">
              Shaded columns are non-working days. Attendance rate is measured against working days ×
              current headcount, so it is approximate for a month in which people joined or left.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

const AlertsCard = ({ alerts }: { alerts: AdminDashboard['alerts'] }) => (
  <Card>
    <CardHeader className="pb-3">
      <div className="flex items-center justify-between">
        <CardTitle className="text-base">Attendance alerts</CardTitle>
        {alerts.length > 0 ? <Badge variant="secondary">{alerts.length}</Badge> : null}
      </div>
      <CardDescription>Conditions that need a look today</CardDescription>
    </CardHeader>
    <CardContent className="space-y-2">
      {/* Only non-zero conditions come back from the API — a list padded with
          "0 flags" trains people to skim past it. */}
      {alerts.length === 0 ? (
        <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          Nothing needs attention right now.
        </div>
      ) : (
        alerts.map((alert) => {
          const style = ALERT_STYLE[alert.severity]
          const Icon = style.icon
          return (
            <Link
              key={alert.code}
              to={alert.href}
              className={`flex items-start gap-3 rounded-lg border p-3 transition-opacity hover:opacity-90 ${style.wrap}`}
            >
              {/* Icon plus a written severity, never colour alone. */}
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.mark}`} />
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${style.title}`}>
                  {alert.title}
                  <span className="ml-2 font-semibold">{alert.count}</span>
                </p>
                <p className={`text-xs ${style.body}`}>{alert.message}</p>
                {!alert.actionable ? (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Handled by HR — shown for visibility
                  </p>
                ) : null}
              </div>
            </Link>
          )
        })
      )}
    </CardContent>
  </Card>
)

export const DashboardPage = () => {
  const { data, isLoading, isError, refetch } = useAdminDashboardQuery()
  const { isOrgWide } = useRole()

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="h-6 w-6" />
      </div>
    )
  }
  if (isError || !data) {
    return <ErrorState message="Could not load the dashboard." onRetry={refetch} />
  }

  const { pendingApprovals: pending, leaveSummary, performanceSummary } = data

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description={`${formatDate(data.date)} · ${
          data.scope === 'DEPARTMENT' ? 'Your department' : 'Organisation-wide'
        }`}
      />

      {/* Surfaced, not silent: an unconfigured month treats every Saturday as
          working, which quietly changes how leave is charged. */}
      {data.warnings.map((warning) => (
        <div
          key={warning.month}
          className="mb-6 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="text-sm font-medium text-amber-900">Working calendar not configured</p>
            <p className="text-sm text-amber-800">{warning.message}</p>
          </div>
        </div>
      ))}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Active employees" value={data.headcount.active} hint={`${data.headcount.interns} intern(s)`} />
        <Stat label="Present today" value={data.attendanceToday.present} />
        <Stat label="Absent today" value={data.attendanceToday.absent} />
        <Stat label="On leave or WFH" value={data.attendanceToday.onLeaveOrWfh} />
      </section>

      {/* items-start here too: "Needs attention" carries two lines against
          the four beside it, and matching their heights left 83px of nothing
          under it. A ragged bottom edge is the smaller fault. */}
      <section className="mt-6 grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Pending approvals</CardTitle>
              {/* A Department Admin sees these numbers but cannot act on them,
                  so the card says so rather than implying a to-do list. */}
              {pending.actionableByYou ? null : <Badge variant="secondary">View only</Badge>}
            </div>
            <CardDescription>
              {pending.actionableByYou
                ? 'Awaiting your decision'
                : 'Handled by HR — shown for visibility'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {[
              ['Leave', pending.leave],
              ['Permission', pending.permission],
              ['Work from home', pending.wfh],
              ['Attendance corrections', pending.attendanceCorrections],
            ].map(([label, count]) => (
              <div key={label as string} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{label}</span>
                <span className="font-medium">{count}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Needs attention</CardTitle>
            <CardDescription>Open items across the organisation</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Unresolved attendance flags</span>
              <span className="font-medium">{data.unresolvedAttendanceFlags}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Open employee queries</span>
              <span className="font-medium">{data.openQueries}</span>
            </div>
          </CardContent>
        </Card>
      </section>

      {/* items-start: the chart is several hundred px taller than the alerts
          card beside it, and a stretched alerts card is mostly empty. The stat
          row above is deliberately left stretched — those read as a set. */}
      <section className="mt-6 grid items-start gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <AttendanceChartCard />
        </div>
        <AlertsCard alerts={data.alerts} />
      </section>

      <section className="mt-6 grid items-start gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Leave summary</CardTitle>
            <CardDescription>Approved days this month</CardDescription>
          </CardHeader>
          <CardContent>
            <BarRows
              emptyMessage="No leave approved this month."
              rows={[
                { label: 'Casual', value: leaveSummary.daysThisMonth.casual, color: SERIES.present.color },
                { label: 'Sick', value: leaveSummary.daysThisMonth.sick, color: SERIES.wfh.color },
                { label: 'Loss of pay', value: leaveSummary.daysThisMonth.lossOfPay, color: SERIES.leave.color },
              ]}
            />
            <div className="mt-4 space-y-1.5 border-t pt-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">On leave today</span>
                <span className="font-medium">{leaveSummary.onLeaveToday}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Pending requests</span>
                <span className="font-medium">{leaveSummary.pendingRequests}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Upcoming approved</span>
                <span className="font-medium">{leaveSummary.upcomingApprovedLeaves}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Casual leave balance</span>
                {/* A negative total is a deliberate management decision (D22),
                    not corruption — shown as-is, marked rather than hidden. */}
                <span
                  className={`font-medium ${leaveSummary.totalCasualBalance < 0 ? 'text-destructive' : ''}`}
                >
                  {leaveSummary.totalCasualBalance}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Performance summary</CardTitle>
            <CardDescription>
              {performanceSummary.totalTasks} task(s) · {performanceSummary.completionRate}% complete
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BarRows
              emptyMessage="No tasks recorded yet."
              rows={[
                { label: 'Completed', value: performanceSummary.completed, color: SERIES.present.color },
                { label: 'In progress', value: performanceSummary.inProgress, color: SERIES.wfh.color },
                { label: 'To do', value: performanceSummary.todo, color: SERIES.leave.color },
                { label: 'Blocked', value: performanceSummary.blocked, color: SERIES.absent.color },
              ]}
            />
            <div className="mt-4 space-y-1.5 border-t pt-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Completed this month</span>
                <span className="font-medium">{performanceSummary.completedThisMonth}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Hours logged this month</span>
                <span className="font-medium">{performanceSummary.hoursLoggedThisMonth}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Awaiting review</span>
                <span className="font-medium">{performanceSummary.awaitingReview}</span>
              </div>
            </div>
            <Link
              to="/performance"
              className="mt-3 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Open performance <ArrowRight className="h-3 w-3" />
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Upcoming events</CardTitle>
            <CardDescription>Next 30 days</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.upcomingEvents.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nothing scheduled in the next 30 days.
              </p>
            ) : (
              data.upcomingEvents.map((event) => (
                <div key={event.id} className="flex items-start gap-3">
                  <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{event.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(event.date)}
                      {event.endDate !== event.date ? ` – ${formatDate(event.endDate)}` : ''}
                      {event.isWorkingDay === false ? ' · non-working' : ''}
                    </p>
                  </div>
                </div>
              ))
            )}
            <Link
              to="/calendar"
              className="flex items-center gap-1 pt-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Open work calendar <ArrowRight className="h-3 w-3" />
            </Link>
          </CardContent>
        </Card>
      </section>

      <section className="mt-6 grid items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Recent activity</CardTitle>
            {/* Built from the domain records this admin can already open, not
                from the audit log — that is Super Admin only (PRD §96). */}
            <CardDescription>Latest requests, queries, and reviews you can see</CardDescription>
          </CardHeader>
          <CardContent>
            {data.recentActivity.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No activity yet.</p>
            ) : (
              <ul className="space-y-3">
                {data.recentActivity.map((item) => {
                  const Icon = ACTIVITY_ICON[item.kind]
                  return (
                    <li key={item.id}>
                      <Link to={item.href} className="flex items-start gap-3 hover:opacity-80">
                        <span className="mt-0.5 rounded-md bg-muted p-1.5">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{item.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {item.detail}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {relativeTime(item.at)}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <QuickActions isOrgWide={isOrgWide} />
      </section>
    </div>
  )
}
