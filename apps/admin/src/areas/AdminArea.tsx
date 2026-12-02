import { useRoutes } from 'react-router-dom'
import { AppLayout } from '@/layouts/AppLayout'
import { DashboardPage } from '@/pages/DashboardPage'
import { EmployeesPage } from '@/pages/EmployeesPage'
import { EmployeeDetailPage } from '@/pages/EmployeeDetailPage'
import { DepartmentsPage } from '@/pages/DepartmentsPage'
import { AttendanceLayout } from '@/pages/AttendancePage'
import { AttendanceRegisterPage } from '@/pages/AttendanceRegisterPage'
import { AttendanceFlagsPage } from '@/pages/AttendanceFlagsPage'
import { AttendanceRequestsPage } from '@/pages/AttendanceRequestsPage'
import { WorkCalendarPage } from '@/pages/WorkCalendarPage'
import { ApprovalsPage } from '@/pages/ApprovalsPage'
import { ShiftsPage } from '@/pages/ShiftsPage'
import { QueriesPage } from '@/pages/QueriesPage'
import { QueryDetailPage } from '@/pages/QueryDetailPage'
import { PerformancePage } from '@/pages/PerformancePage'
import { TaskDetailPage } from '@/pages/TaskDetailPage'
import { OfficeLocationsPage } from '@/pages/OfficeLocationsPage'
import { NotificationsPage } from '@/pages/NotificationsPage'
import { AdminsPage } from '@/pages/AdminsPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { AuditLogPage } from '@/pages/AuditLogPage'
import { ReportsLayout } from '@/pages/ReportsPage'
import { PayrollLayout } from '@/pages/PayrollPage'
import { PayslipsPage } from '@/pages/PayslipsPage'
import { PayrollSalariesPage } from '@/pages/PayrollSalariesPage'
import { PayComponentsPage } from '@/pages/PayComponentsPage'
import { SalaryStructuresPage } from '@/pages/SalaryStructuresPage'
import { PayrollAccountsPage } from '@/pages/PayrollAccountsPage'
import { PayrollRunsPage } from '@/pages/PayrollRunsPage'
import { PayrollRunDetailPage } from '@/pages/PayrollRunDetailPage'
import { ReimbursementLayout } from '@/pages/ReimbursementPage'
import { ClaimsPage } from '@/pages/ClaimsPage'
import { ExpenseCategoriesPage } from '@/pages/ExpenseCategoriesPage'
import { AssetsPage } from '@/pages/AssetsPage'
import { ReportIndividualPage } from '@/pages/ReportIndividualPage'
import { ReportMonthlyPage } from '@/pages/ReportMonthlyPage'
import { PageHeader } from '@/components/ui'

/**
 * Every admin screen, as one unit (2026-10-12).
 *
 * The website now serves employees from the same address, and this file is
 * the boundary between the two: it is loaded only after an admin has signed
 * in, so the admin screens are not in what an employee's browser downloads.
 * Keep admin pages imported HERE and nowhere in `src/employee` — a test reads
 * the sources and fails if that line is crossed.
 *
 * That is tidiness and a smaller download, not access control. The server
 * refuses an employee's token on every admin endpoint regardless (PRD §25).
 */

/** Placeholder for screens not yet built, so navigation is never a dead end. */
const ComingSoon = ({ title }: { title: string }) => (
  <div>
    <PageHeader title={title} description="This screen is not built yet." />
    <p className="text-sm text-muted-foreground">
      The API behind it is complete — see docs/openapi.yaml.
    </p>
  </div>
)

const routes = [
  {
    element: <AppLayout />,
    children: [
      { path: '/', element: <DashboardPage /> },
      { path: '/employees', element: <EmployeesPage /> },
      { path: '/employees/:employeeId', element: <EmployeeDetailPage /> },
      { path: '/departments', element: <DepartmentsPage /> },
      {
        path: '/attendance',
        element: <AttendanceLayout />,
        children: [
          { index: true, element: <AttendanceRegisterPage /> },
          { path: 'flags', element: <AttendanceFlagsPage /> },
          { path: 'requests', element: <AttendanceRequestsPage /> },
        ],
      },
      { path: '/approvals', element: <ApprovalsPage /> },
      { path: '/shifts', element: <ShiftsPage /> },
      { path: '/calendar', element: <WorkCalendarPage /> },
      { path: '/performance', element: <PerformancePage /> },
      { path: '/performance/:taskId', element: <TaskDetailPage /> },
      {
        path: '/reports',
        element: <ReportsLayout />,
        children: [
          { index: true, element: <ReportIndividualPage /> },
          { path: 'monthly', element: <ReportMonthlyPage /> },
        ],
      },
      {
        path: '/payroll',
        element: <PayrollLayout />,
        children: [
          { index: true, element: <PayslipsPage /> },
          { path: 'runs', element: <PayrollRunsPage /> },
          { path: 'salaries', element: <PayrollSalariesPage /> },
          { path: 'structures', element: <SalaryStructuresPage /> },
          { path: 'components', element: <PayComponentsPage /> },
          { path: 'accounts', element: <PayrollAccountsPage /> },
        ],
      },
      // Outside the tab group: a run is a page of its own, with its own back
      // link, rather than a tab that would highlight nothing.
      { path: '/payroll/runs/:runId', element: <PayrollRunDetailPage /> },
      {
        path: '/reimbursement',
        element: <ReimbursementLayout />,
        children: [
          { index: true, element: <ClaimsPage /> },
          { path: 'categories', element: <ExpenseCategoriesPage /> },
        ],
      },
      { path: '/assets', element: <AssetsPage /> },
      { path: '/queries', element: <QueriesPage /> },
      { path: '/queries/:queryId', element: <QueryDetailPage /> },
      { path: '/office-location', element: <OfficeLocationsPage /> },
      { path: '/notifications', element: <NotificationsPage /> },
      { path: '/admins', element: <AdminsPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '/audit', element: <AuditLogPage /> },
      { path: '*', element: <ComingSoon title="Not found" /> },
    ],
  },
]

const AdminArea = () => useRoutes(routes)

export default AdminArea
