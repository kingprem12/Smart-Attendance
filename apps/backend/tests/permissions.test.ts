/**
 * Executable form of the authorization matrix (docs/TECHNICAL_DESIGN.md §6).
 *
 * This exists because the matrix was wrong once: an earlier draft granted
 * Department Admin approval rights that PRD §24 never gives them. A table in a
 * document cannot fail; these assertions can.
 *
 * Scope today is the POLICY layer — the primitives every module builds on.
 * Each feature module adds endpoint-level rows to its own test file as it
 * lands, so the matrix ends up enforced at both levels.
 */
import type { NextFunction, Request, Response } from 'express'
import type { AdminRole } from '@prisma/client'
import { AppError } from '../src/common/errors.js'
import { uuidParam } from '../src/common/params.js'
import type { AuthSubject } from '../src/middleware/authenticate.js'
import {
  REQUEST_APPROVER_ROLES,
  ORG_WIDE_ROLES,
  assertDepartmentAccess,
  departmentScopeWhere,
  isOrgWide,
  requireAdmin,
  requireEmployee,
} from '../src/middleware/authorize.js'

const DEPT_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const DEPT_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'

const admin = (role: AdminRole, departmentId: string | null = null): AuthSubject => ({
  id: 'admin-id',
  type: 'ADMIN',
  role,
  departmentId,
})
const employee: AuthSubject = { id: 'employee-id', type: 'EMPLOYEE' }

/** Runs a middleware and reports the AppError it passed to next(), if any. */
const run = (
  middleware: (req: Request, res: Response, next: NextFunction) => void,
  subject?: AuthSubject,
) => {
  let captured: unknown
  const req = { subject } as Request
  middleware(req, {} as Response, ((error?: unknown) => {
    captured = error
  }) as NextFunction)
  return captured instanceof AppError ? captured : null
}

describe('requireAdmin', () => {
  it.each<[AdminRole]>([['SUPER_ADMIN'], ['HR_ADMIN'], ['DEPARTMENT_ADMIN']])(
    'admits %s when no specific role is required',
    (role) => {
      expect(run(requireAdmin(), admin(role))).toBeNull()
    },
  )

  it('rejects an employee holding a valid employee token', () => {
    const error = run(requireAdmin(), employee)
    expect(error?.status).toBe(403)
    expect(error?.code).toBe('ADMIN_ONLY')
  })

  it('rejects an unauthenticated caller', () => {
    expect(run(requireAdmin(), undefined)?.status).toBe(401)
  })

  it('rejects an admin whose role is not in the allowed set', () => {
    const error = run(requireAdmin('SUPER_ADMIN'), admin('HR_ADMIN'))
    expect(error?.code).toBe('INSUFFICIENT_ROLE')
  })

  it('restricts Super-Admin-only actions to Super Admin (PRD §93, §33)', () => {
    // Admin accounts, office location, global settings, permanent deletion.
    expect(run(requireAdmin('SUPER_ADMIN'), admin('SUPER_ADMIN'))).toBeNull()
    expect(run(requireAdmin('SUPER_ADMIN'), admin('HR_ADMIN'))?.status).toBe(403)
    expect(run(requireAdmin('SUPER_ADMIN'), admin('DEPARTMENT_ADMIN', DEPT_A))?.status).toBe(403)
  })
})

describe('requireEmployee', () => {
  it('admits an employee', () => {
    expect(run(requireEmployee, employee)).toBeNull()
  })

  it('rejects an admin, so admin tokens cannot reach employee-only actions', () => {
    // e.g. submitting leave, punching attendance, raising a query.
    const error = run(requireEmployee, admin('SUPER_ADMIN'))
    expect(error?.code).toBe('EMPLOYEE_ONLY')
  })
})

describe('Approval rights (D30 — PRD §23 vs §24)', () => {
  it('permits only Super Admin and HR Admin to approve requests', () => {
    expect(REQUEST_APPROVER_ROLES).toEqual(['SUPER_ADMIN', 'HR_ADMIN'])
  })

  it('EXCLUDES Department Admin from approving leave, permission, WFH, and attendance corrections', () => {
    // The regression this whole file exists for. PRD §24 grants Department
    // Admin exactly four capabilities and approval is not among them.
    expect(REQUEST_APPROVER_ROLES).not.toContain('DEPARTMENT_ADMIN')
  })

  it('gates an approval route to the approver roles', () => {
    const guard = requireAdmin(...REQUEST_APPROVER_ROLES)
    expect(run(guard, admin('SUPER_ADMIN'))).toBeNull()
    expect(run(guard, admin('HR_ADMIN'))).toBeNull()
    expect(run(guard, admin('DEPARTMENT_ADMIN', DEPT_A))?.code).toBe('INSUFFICIENT_ROLE')
  })
})

describe('Organisation-wide read access', () => {
  it('treats Super Admin and HR Admin as organisation-wide', () => {
    expect(ORG_WIDE_ROLES).toEqual(['SUPER_ADMIN', 'HR_ADMIN'])
    expect(isOrgWide(admin('SUPER_ADMIN'))).toBe(true)
    expect(isOrgWide(admin('HR_ADMIN'))).toBe(true)
  })

  it('does not treat Department Admin or an employee as organisation-wide', () => {
    expect(isOrgWide(admin('DEPARTMENT_ADMIN', DEPT_A))).toBe(false)
    expect(isOrgWide(employee)).toBe(false)
  })
})

describe('departmentScopeWhere (PRD §107 — scope applied in the query, not after)', () => {
  it('applies no constraint for organisation-wide roles', () => {
    expect(departmentScopeWhere(admin('SUPER_ADMIN'))).toEqual({})
    expect(departmentScopeWhere(admin('HR_ADMIN'))).toEqual({})
  })

  it('constrains a Department Admin to their own department', () => {
    expect(departmentScopeWhere(admin('DEPARTMENT_ADMIN', DEPT_A))).toEqual({ departmentId: DEPT_A })
  })

  it('fails closed when a Department Admin somehow has no department', () => {
    // The database CHECK constraint prevents this, but the code must not widen
    // access if that constraint is ever relaxed.
    expect(() => departmentScopeWhere(admin('DEPARTMENT_ADMIN', null))).toThrow(AppError)
    try {
      departmentScopeWhere(admin('DEPARTMENT_ADMIN', null))
    } catch (error) {
      expect((error as AppError).code).toBe('NO_DEPARTMENT_SCOPE')
    }
  })

  it('refuses to build an admin scope for an employee subject', () => {
    expect(() => departmentScopeWhere(employee)).toThrow(AppError)
  })
})

describe('Malformed identifiers are a client error, not a server fault', () => {
  it('rejects a non-UUID path parameter before it reaches the database', () => {
    const req = { params: { id: 'not-a-uuid' } } as unknown as Request
    expect(() => uuidParam(req, 'id')).toThrow(AppError)
    try {
      uuidParam(req, 'id')
    } catch (error) {
      // Previously this reached Prisma and surfaced as a 500, reporting a bad
      // request as a server fault and logging a driver message.
      expect((error as AppError).status).toBe(422)
      expect((error as AppError).code).toBe('INVALID_PATH_PARAMETER')
    }
  })

  it('accepts a well-formed UUID', () => {
    const req = { params: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } } as unknown as Request
    expect(uuidParam(req, 'id')).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
  })
})

describe('assertDepartmentAccess', () => {
  it('lets organisation-wide roles reach any department', () => {
    expect(() => assertDepartmentAccess(admin('HR_ADMIN'), DEPT_B)).not.toThrow()
  })

  it('lets a Department Admin reach their own department', () => {
    expect(() => assertDepartmentAccess(admin('DEPARTMENT_ADMIN', DEPT_A), DEPT_A)).not.toThrow()
  })

  it('blocks a Department Admin from another department (PRD §24)', () => {
    try {
      assertDepartmentAccess(admin('DEPARTMENT_ADMIN', DEPT_A), DEPT_B)
      throw new Error('should have thrown')
    } catch (error) {
      expect((error as AppError).code).toBe('OUTSIDE_DEPARTMENT_SCOPE')
    }
  })

  it('blocks a Department Admin on a record with no department at all', () => {
    expect(() => assertDepartmentAccess(admin('DEPARTMENT_ADMIN', DEPT_A), null)).toThrow(AppError)
  })
})
