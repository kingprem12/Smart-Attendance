import { z } from 'zod'
import { booleanQuery } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
const minuteOfDay = z.number().int().min(0).max(1439)

export const listShiftsSchema = z.object({
  isActive: booleanQuery.optional(),
})

export const shiftBodySchema = z.object({
  name: z.string().trim().min(1).max(60),
  startMinute: minuteOfDay,
  endMinute: minuteOfDay,
  breakType: z.enum(['LUNCH', 'DINNER']),
  breakDurationMinutes: z.number().int().min(0).max(480),
  // PRD §34 sets 10 minutes today, but it is configurable per shift rather
  // than a constant in code.
  graceMinutes: z.number().int().min(0).max(240).default(10),
  isActive: z.boolean().default(true),
})

/**
 * Built without the defaults, not with `.partial()` on the create schema.
 *
 * Zod 4's `.partial()` makes a field optional but keeps its `.default()`, so
 * a PATCH carrying one field arrived with every defaulted field set too —
 * quietly resetting values the caller never mentioned (found 2026-10-22,
 * while the same bug was found in payroll).
 */
export const updateShiftSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    startMinute: minuteOfDay,
    endMinute: minuteOfDay,
    breakType: z.enum(['LUNCH', 'DINNER']),
    breakDurationMinutes: z.number().int().min(0).max(480),
    graceMinutes: z.number().int().min(0).max(240),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one field to update.',
  })

export const listAssignmentsSchema = z.object({
  employeeId: z.string().uuid().optional(),
  shiftId: z.string().uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
})

/**
 * Bulk by design (PRD §48): an admin selects several employees and gives them
 * the same shift for a date range. Rotation (PRD §50) is expressed as
 * successive assignments, so there is no separate rotation object.
 */
export const createAssignmentSchema = z
  .object({
    employeeIds: z.array(z.string().uuid()).min(1).max(200),
    shiftId: z.string().uuid(),
    effectiveFrom: isoDate,
    effectiveTo: isoDate.nullable().optional(),
    /**
     * Close whatever the employee is on rather than refusing the overlap.
     *
     * Rotation used to mean ending the old assignment by hand and then
     * assigning the new one a day later, because both ends of a range are
     * inclusive and ending on the same day the new shift starts still
     * overlaps. That arithmetic is the admin's to get wrong, and it makes
     * "move this employee to nights today" impossible: the old assignment
     * cannot stop before end of today, so the new one cannot start until
     * tomorrow.
     */
    supersede: z.boolean().optional(),
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: 'effectiveTo must not precede effectiveFrom.',
    path: ['effectiveTo'],
  })

/**
 * Ending an assignment is the only edit allowed (PRD §49: historical
 * assignments must not be overwritten). The shift and start date are fixed once
 * created — a different shift is a new assignment starting after this one ends,
 * which is also how rotation is expressed (PRD §50).
 */
export const endAssignmentSchema = z.object({
  effectiveTo: isoDate,
})
