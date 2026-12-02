import { z } from 'zod'
import { paginationSchema } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

/**
 * An amount in rupees, to two decimal places.
 *
 * No upper limit on what may be claimed (DENDO, 2026-10-16): HR's approval is
 * the gate, and a number in code refusing a genuine large expense would only
 * mean the claim never gets recorded. `max` here is the column's width, not a
 * policy.
 */
const money = z
  .number()
  .positive('A claim must be for more than zero.')
  .max(99_999_999.99)
  .refine((v) => Math.round(v * 100) === Number((v * 100).toFixed(0)), {
    message: 'Amounts can have at most two decimal places.',
  })

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(60),
  isActive: z.boolean().default(true),
  displayOrder: z.number().int().min(0).max(999).default(0),
})

/**
 * Built without the defaults, not with `.partial()` on the create schema.
 *
 * Zod 4's `.partial()` makes a field optional but keeps its `.default()`, so
 * a PATCH carrying one field arrived with every defaulted field set too —
 * quietly resetting values the caller never mentioned (found 2026-10-22,
 * while the same bug was found in payroll).
 */
export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    isActive: z.boolean(),
    displayOrder: z.number().int().min(0).max(999),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })

/**
 * Submitting a claim: the category, what it was spent on, how much, when, and
 * the bill.
 */
export const createClaimSchema = z.object({
  categoryId: z.string().uuid(),
  description: z.string().trim().min(1).max(500),
  amount: money,
  spentOn: isoDate,
  receiptFileId: z.string().uuid().optional(),
})

export const decideClaimSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    rejectionReason: z.string().trim().min(1).max(500).optional(),
  })
  .refine((v) => v.decision === 'APPROVE' || !!v.rejectionReason, {
    message: 'A reason is required when rejecting a claim.',
    path: ['rejectionReason'],
  })

/** Recording that the money went out. */
export const payClaimSchema = z.object({
  paymentMode: z.string().trim().min(1).max(60).optional(),
  paymentNote: z.string().trim().min(1).max(200).optional(),
})

export const listClaimsSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAID']).optional(),
  employeeId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
})
