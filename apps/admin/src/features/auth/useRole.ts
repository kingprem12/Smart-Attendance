import { useMeQuery } from './authApi'
import type { AdminRole } from '@/app/types'

/**
 * Role checks for the UI.
 *
 * These decide what to SHOW. They are not access control — the backend enforces
 * that on every request (PRD §25). Their purpose is to avoid presenting an
 * action that would only be refused.
 */
export const useRole = () => {
  const { data: me } = useMeQuery()
  const role: AdminRole | undefined = me?.role

  return {
    me,
    role,
    isSuperAdmin: role === 'SUPER_ADMIN',
    /** Super Admin and HR Admin: organisation-wide, and the only approvers (D30). */
    isOrgWide: role === 'SUPER_ADMIN' || role === 'HR_ADMIN',
    /** Department Admin is read-only across employees, requests, and attendance. */
    isReadOnly: role === 'DEPARTMENT_ADMIN',
  }
}
