import { Suspense, lazy, type ReactNode } from 'react'
import { Navigate, createBrowserRouter } from 'react-router-dom'
import { homeFor, tokens, type SubjectType } from './tokens'
import { LoginPage } from '@/pages/LoginPage'
import { Spinner } from '@/components/ui'

/**
 * Two sets of screens behind one address (2026-10-12): the admin panel at `/`
 * and the employee pages at `/my`. Each is its own chunk, fetched only once
 * somebody of that kind has signed in.
 */
const AdminArea = lazy(() => import('@/areas/AdminArea'))
const EmployeeArea = lazy(() => import('@/employee/EmployeeArea'))

/**
 * Route guard.
 *
 * Convenience only. It checks that a token exists and which kind of account
 * the browser says it is — not that either is true. The backend authorises
 * every request from the token itself, so somebody who edits the stored value
 * gets the other screens with every request in them refused.
 *
 * What it is for: an employee who types an admin address is taken to their own
 * home instead of to a page of errors, and the other way round.
 */
export const RequireSubject = ({ is, children }: { is: SubjectType; children: ReactNode }) => {
  if (!tokens.access) return <Navigate to="/login" replace />
  if (tokens.subject !== is) return <Navigate to={homeFor(tokens.subject)} replace />
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      }
    >
      {children}
    </Suspense>
  )
}

export const routes = [
  { path: '/login', element: <LoginPage /> },
  // Listed before the catch-all so `/my` is never read as an admin path.
  { path: '/my/*', element: <RequireSubject is="EMPLOYEE"><EmployeeArea /></RequireSubject> },
  { path: '/*', element: <RequireSubject is="ADMIN"><AdminArea /></RequireSubject> },
]

export const router = createBrowserRouter(routes)
