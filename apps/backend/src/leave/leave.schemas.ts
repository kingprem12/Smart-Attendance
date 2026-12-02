import { z } from 'zod'
import { paginationSchema } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Expected HH:MM')

export const listLeaveSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
  type: z.enum(['CASUAL', 'SICK', 'LOSS_OF_PAY']).optional(),
  employeeId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
})

/**
 * Permission and WFH lists.
 *
 * `status` has to be declared here or it never arrives: `validate` replaces
 * the query with the PARSED value, so an undeclared key is stripped. Both
 * routes used bare pagination, so the Admin Panel's status filter sent
 * `?status=APPROVED` and the server quietly returned everything — the filter
 * looked broken for permission and work from home while working for leave,
 * whose schema declares it (found 2026-10-15).
 *
 * Deliberately only `status`: the services behind these two support nothing
 * else, and declaring a filter they ignore would recreate the same silence.
 */
export const listRequestSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
})

export const createLeaveSchema = z
  .object({
    type: z.enum(['CASUAL', 'SICK', 'LOSS_OF_PAY']),
    fromDate: isoDate,
    fromTime: time.optional(),
    toDate: isoDate,
    toTime: time.optional(),
    reason: z.string().trim().min(1).max(1000),
    medicalCertificateFileId: z.string().uuid().optional(),
  })
  .refine((v) => v.toDate >= v.fromDate, {
    message: 'toDate must not precede fromDate.',
    path: ['toDate'],
  })
  .refine((v) => (v.fromTime === undefined) === (v.toTime === undefined), {
    message: 'Provide both fromTime and toTime, or neither.',
    path: ['toTime'],
  })
  .refine((v) => !v.fromTime || v.fromDate === v.toDate, {
    // A partial day is half of ONE day (D43); a timed range spanning several
    // days has no defined meaning in the PRD.
    message: 'Partial-day leave must start and end on the same date.',
    path: ['fromTime'],
  })

export const decisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  rejectionReason: z.string().trim().max(1000).optional(),
  /** Confirms an approval that pushes the Casual Leave balance below zero (D22). */
  allowNegativeBalance: z.boolean().default(false),
})

export const createPermissionSchema = z
  .object({
    date: isoDate,
    startTime: time,
    endTime: time,
    reason: z.string().trim().min(1).max(1000),
  })
  .refine((v) => v.endTime > v.startTime, {
    message: 'endTime must be after startTime.',
    path: ['endTime'],
  })

export const createWfhSchema = z
  .object({
    fromDate: isoDate,
    toDate: isoDate,
    // Optional (PRD §62).
    reason: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.toDate >= v.fromDate, {
    message: 'toDate must not precede fromDate.',
    path: ['toDate'],
  })

/**
 * An admin setting an employee's Casual Leave balance.
 *
 * The target is the balance wanted, not the change applied — the difference is
 * derived server-side against the live balance. Negative targets are allowed
 * because a balance may legitimately be negative (D22), and a reason is
 * mandatory: an unexplained balance change is the thing the ledger exists to
 * make impossible.
 */
export const adjustBalanceSchema = z.object({
  targetBalance: z.number().min(-365).max(365).multipleOf(0.5),
  reason: z.string().trim().min(1).max(500),
  /** Which pool. Omitted means casual, which is what every caller meant
   * before sick leave had a balance (DENDO, 2026-10-20). */
  type: z.enum(['CASUAL', 'SICK']).optional(),
})
