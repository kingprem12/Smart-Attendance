import type { NextFunction, Request, Response } from 'express'
import type { AdminRole } from '@prisma/client'
import { forbidden, unauthorized } from '../common/errors.js'
import type { AuthSubject } from './authenticate.js'

/**
 * Authorization is enforced here and in query construction — never by hiding a
 * control in the UI (PRD §25) and never by filtering rows after loading them.
 */

/** Restricts a route to admins, optionally to specific roles. */
export const requireAdmin =
  (...roles: AdminRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const subject = req.subject
    if (!subject) return next(unauthorized())
    if (subject.type !== 'ADMIN') {
      return next(forbidden('ADMIN_ONLY', 'This action requires an administrator account.'))
    }
    if (roles.length > 0 && !roles.includes(subject.role as AdminRole)) {
      return next(forbidden('INSUFFICIENT_ROLE', 'Your role does not permit this action.'))
    }
    next()
  }

/** Restricts a route to employees (and interns, who are employees here). */
export const requireEmployee = (req: Request, _res: Response, next: NextFunction) => {
  const subject = req.subject
  if (!subject) return next(unauthorized())
  if (subject.type !== 'EMPLOYEE') {
    return next(forbidden('EMPLOYEE_ONLY', 'This action is available to employees only.'))
  }
  next()
}

/**
 * Roles permitted to APPROVE requests — leave, permission, WFH, attendance
 * corrections.
 *
 * Department Admin is deliberately absent (D30). PRD §24 grants them exactly
 * four capabilities, and approval is not among them; leave, permission, and WFH
 * administration belong to HR Admin under §23.
 */
export const REQUEST_APPROVER_ROLES: AdminRole[] = ['SUPER_ADMIN', 'HR_ADMIN']

/** Roles with organisation-wide read access, unconstrained by department. */
export const ORG_WIDE_ROLES: AdminRole[] = ['SUPER_ADMIN', 'HR_ADMIN']

export const isOrgWide = (subject: AuthSubject) =>
  subject.type === 'ADMIN' && ORG_WIDE_ROLES.includes(subject.role as AdminRole)

/**
 * Department scope as a QUERY FRAGMENT rather than a post-fetch check.
 *
 * Returning a `where` clause means an out-of-scope row is never loaded in the
 * first place, so there is no window in which it exists in memory and could be
 * logged, counted, or returned by mistake (PRD §107).
 *
 * - Org-wide admins: no constraint.
 * - Department Admin: constrained to their department.
 * - Employees: callers must scope to the employee themselves; this helper is
 *   for admin-facing queries.
 */
export const departmentScopeWhere = (subject: AuthSubject): { departmentId?: string } => {
  if (isOrgWide(subject)) return {}
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    // A DEPARTMENT_ADMIN without a department cannot exist — the database
    // CHECK constraint forbids it — but failing closed here means a future
    // schema change cannot silently widen access.
    if (!subject.departmentId) {
      throw forbidden('NO_DEPARTMENT_SCOPE', 'This administrator has no department assigned.')
    }
    return { departmentId: subject.departmentId }
  }
  throw forbidden()
}

/** Throws unless the subject may act on the given department. */
export const assertDepartmentAccess = (subject: AuthSubject, departmentId: string | null) => {
  if (isOrgWide(subject)) return
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    if (departmentId && subject.departmentId === departmentId) return
    throw forbidden('OUTSIDE_DEPARTMENT_SCOPE', 'This record belongs to another department.')
  }
  throw forbidden()
}
