import { z } from 'zod'

/**
 * The attendance trend is its own endpoint rather than part of `/dashboard`
 * (PRD §91) because the month is switchable: folding it into the dashboard
 * would refetch headcount, approvals, alerts, and activity every time an admin
 * steps back a month.
 */
export const attendanceTrendSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM').optional(),
})
