import { z } from 'zod'
import { booleanQuery, paginationSchema } from '../common/pagination.js'

const email = z.string().email().transform((v) => v.toLowerCase().trim())
const password = z.string().min(8)
const role = z.enum(['SUPER_ADMIN', 'HR_ADMIN', 'DEPARTMENT_ADMIN'])

/**
 * A Department Admin must have a department and other roles must not — the same
 * rule the database enforces via admin_department_scope_chk. Checked here too so
 * the caller gets a 422 with a field name rather than a constraint violation.
 */
const departmentMatchesRole = (v: { role?: string; departmentId?: string | null }) =>
  v.role === undefined ||
  (v.role === 'DEPARTMENT_ADMIN' ? Boolean(v.departmentId) : !v.departmentId)

const departmentRuleMessage =
  'departmentId is required for DEPARTMENT_ADMIN and must be omitted for other roles.'

export const listAdminsSchema = paginationSchema.extend({
  role: role.optional(),
  includeRemoved: booleanQuery.default(false),
})

export const createAdminSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email,
    password,
    role,
    departmentId: z.string().uuid().optional(),
  })
  .refine(departmentMatchesRole, { message: departmentRuleMessage, path: ['departmentId'] })

export const updateAdminSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    role: role.optional(),
    // Explicit null clears the department when moving away from DEPARTMENT_ADMIN.
    departmentId: z.string().uuid().nullable().optional(),
    password: password.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })
  .refine(departmentMatchesRole, { message: departmentRuleMessage, path: ['departmentId'] })
