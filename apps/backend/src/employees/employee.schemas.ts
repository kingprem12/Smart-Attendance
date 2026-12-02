import { z } from 'zod'
import { paginationSchema } from '../common/pagination.js'

const email = z.string().email().transform((v) => v.toLowerCase().trim())
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

/** Minimum 8 characters, no complexity rules (D35). */
const password = z.string().min(8)

/**
 * Putting someone on hold. Both fields optional: "back after exams" is often
 * all anyone knows, and demanding a date they cannot give would push people to
 * invent one.
 */
export const holdEmployeeSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  expectedReturnOn: isoDate.optional(),
})

export const listEmployeesSchema = paginationSchema
  .extend({
    search: z.string().trim().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE', 'TERMINATED']).optional(),
    departmentId: z.string().uuid().optional(),
    type: z.enum(['EMPLOYEE', 'INTERN']).optional(),
    /**
     * Joining-date window, inclusive at both ends.
     *
     * Either end may be given alone — "everyone who joined since April" is as
     * ordinary a question as a closed range, so an open-ended one is not an
     * error. `joiningDate` is indexed, so this filters rather than scans.
     */
    joinedFrom: isoDate.optional(),
    joinedTo: isoDate.optional(),
  })
  .refine((v) => !v.joinedFrom || !v.joinedTo || v.joinedTo >= v.joinedFrom, {
    // Rejected rather than silently swapped: a reversed range means the caller
    // believes something about the dates that is not true, and returning an
    // empty list would read as "nobody joined then".
    message: 'joinedTo must not be before joinedFrom.',
    path: ['joinedTo'],
  })

export const createEmployeeSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email,
  password,
  type: z.enum(['EMPLOYEE', 'INTERN']).default('EMPLOYEE'),
  designation: z.string().trim().max(120).optional(),
  joiningDate: isoDate,
  departmentId: z.string().uuid(),
  mobileNumber: z.string().trim().max(20).optional(),
})

/** Admin-controlled fields only (PRD §14). */
export const updateEmployeeSchema = z
  .object({
    firstName: z.string().trim().min(1).max(80).optional(),
    lastName: z.string().trim().min(1).max(80).optional(),
    designation: z.string().trim().max(120).optional(),
    joiningDate: isoDate.optional(),
    type: z.enum(['EMPLOYEE', 'INTERN']).optional(),
    mobileNumber: z.string().trim().max(20).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })

export const credentialsSchema = z
  .object({ email: email.optional(), password: password.optional() })
  .refine((v) => v.email !== undefined || v.password !== undefined, {
    message: 'Provide an email or a password.',
  })

export const terminateSchema = z.object({
  reason: z.string().trim().max(500).optional(),
})

export const transferSchema = z.object({
  departmentId: z.string().uuid(),
  effectiveFrom: isoDate,
  /**
   * Optional, because a transfer is usually also a role change but not always
   * (added 2026-10-15). Left out, the designation stands; sent, it replaces
   * the current one. Null clears it, for a move into a role that has no title
   * yet.
   */
  designation: z.string().trim().max(120).nullable().optional(),
})

export const deleteEmployeeSchema = z.object({
  confirmEmployeeCode: z.string().trim().min(1),
})

/**
 * The COMPLETE set of employee-editable fields (PRD §13).
 *
 * `.strict()` is the point of this schema: an admin-controlled field arriving
 * in the body is a hard error, not something quietly dropped, so a malicious
 * client gets an explicit refusal (PRD §14, §25).
 */
/**
 * The eight ABO/Rh types. Mirrored by employee_blood_group_chk in the database,
 * so a client that skips this still cannot store "o+ve" in the field somebody
 * reads in an emergency.
 */
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

export const selfUpdateSchema = z
  .object({
    mobileNumber: z.string().trim().max(20).optional(),
    // Employee-maintained for the same reason as the emergency contact: HR does
    // not collect it at onboarding. Nullable so it can be cleared.
    bloodGroup: z.enum(BLOOD_GROUPS).nullable().optional(),
    // PRD §13 lists the profile picture as employee-editable. The id comes from
    // POST /files with purpose=PROFILE_IMAGE.
    profileImageId: z.string().uuid().nullable().optional(),
    emergencyName: z.string().trim().max(120).optional(),
    emergencyRelation: z.string().trim().max(60).optional(),
    emergencyMobile: z.string().trim().max(20).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })
