import { z } from 'zod'
import { paginationSchema } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

const money = z
  .number()
  .min(0, 'A cost cannot be negative.')
  .max(99_999_999.99)
  .refine((v) => Math.round(v * 100) === Number((v * 100).toFixed(0)), {
    message: 'A cost can have at most two decimal places.',
  })

export const createAssetSchema = z.object({
  /** DENDO's own tag. Uppercased on the way in so DEN-001 and den-001 collide. */
  tag: z.string().trim().min(1).max(40).transform((v) => v.toUpperCase()),
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['PHYSICAL', 'DIGITAL']).default('PHYSICAL'),
  /** Serial number for a physical item, login or account name for a digital one. */
  identifier: z.string().trim().min(1).max(120).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  purchaseDate: isoDate.optional(),
  purchaseCost: money.optional(),
  condition: z.enum(['NEW', 'GOOD', 'FAIR', 'DAMAGED']).default('GOOD'),
  notes: z.string().trim().min(1).max(500).optional(),
})

/**
 * Built without the defaults, not with `.partial()` on the create schema.
 *
 * Zod 4's `.partial()` makes a field optional but keeps its `.default()`, so
 * a PATCH carrying one field arrived with every defaulted field set too —
 * quietly resetting values the caller never mentioned (found 2026-10-22,
 * while the same bug was found in payroll).
 */
export const updateAssetSchema = z
  .object({
    tag: z.string().trim().min(1).max(40).transform((v) => v.toUpperCase()),
    name: z.string().trim().min(1).max(120),
    kind: z.enum(['PHYSICAL', 'DIGITAL']),
    identifier: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(60),
    purchaseDate: isoDate,
    purchaseCost: money,
    condition: z.enum(['NEW', 'GOOD', 'FAIR', 'DAMAGED']),
    notes: z.string().trim().min(1).max(500),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })

export const assignAssetSchema = z.object({
  employeeId: z.string().uuid(),
  assignedOn: isoDate,
  assignNote: z.string().trim().min(1).max(300).optional(),
})

export const returnAssetSchema = z.object({
  returnedOn: isoDate,
  /** What came back. The asset's own condition follows this. */
  returnCondition: z.enum(['NEW', 'GOOD', 'FAIR', 'DAMAGED']),
  returnNote: z.string().trim().min(1).max(300).optional(),
})

export const retireAssetSchema = z.object({
  retiredReason: z.string().trim().min(1).max(300),
})

export const listAssetsSchema = paginationSchema.extend({
  kind: z.enum(['PHYSICAL', 'DIGITAL']).optional(),
  /** AVAILABLE and ASSIGNED are derived from whether a row is open. */
  status: z.enum(['AVAILABLE', 'ASSIGNED', 'RETIRED']).optional(),
  employeeId: z.string().uuid().optional(),
  category: z.string().trim().min(1).max(60).optional(),
  search: z.string().trim().min(1).max(100).optional(),
})
