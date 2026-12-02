import { Navigate, useRoutes } from 'react-router-dom'
import { EmployeeLayout } from './EmployeeLayout'
import { HomePage } from './pages/HomePage'
import { AttendancePage } from './pages/AttendancePage'
import { AttendanceRequestsPage } from './pages/AttendanceRequestsPage'
import { LeavePage } from './pages/LeavePage'
import { TasksPage } from './pages/TasksPage'
import { TaskDetailPage } from './pages/TaskDetailPage'
import { QueriesPage } from './pages/QueriesPage'
import { QueryDetailPage } from './pages/QueryDetailPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { ProfilePage } from './pages/ProfilePage'
import { CalendarPage } from './pages/CalendarPage'
import { PayslipsPage } from './pages/PayslipsPage'
import { ReimbursementPage } from './pages/ReimbursementPage'
import { AssetsPage } from './pages/AssetsPage'

/**
 * Every employee screen, as one unit (2026-10-12), served under `/my`.
 *
 * Nothing in `src/employee` may import an admin page or an admin feature — a
 * test reads these sources and fails if one does. Shared pieces (the UI kit,
 * the API base, sign-out) are fine; admin screens are not.
 */
const routes = [
  {
    element: <EmployeeLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'attendance', element: <AttendancePage /> },
      { path: 'attendance/requests', element: <AttendanceRequestsPage /> },
      { path: 'leave', element: <LeavePage /> },
      { path: 'tasks', element: <TasksPage /> },
      { path: 'tasks/:taskId', element: <TaskDetailPage /> },
      { path: 'queries', element: <QueriesPage /> },
      { path: 'queries/:queryId', element: <QueryDetailPage /> },
      { path: 'payslips', element: <PayslipsPage /> },
      { path: 'reimbursement', element: <ReimbursementPage /> },
      { path: 'assets', element: <AssetsPage /> },
      { path: 'notifications', element: <NotificationsPage /> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'profile', element: <ProfilePage /> },
      // An address that is not a page here goes home rather than to an error.
      { path: '*', element: <Navigate to="/my" replace /> },
    ],
  },
]

const EmployeeArea = () => useRoutes(routes)

export default EmployeeArea
