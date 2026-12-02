import { z } from 'zod'
import { booleanQuery, paginationSchema } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

/**
 * Coordinates are optional in the request shape (decided 2026-10-10): with the
 * geofence switched off the office-network check decides a punch, so the
 * clients ask for no location at all. Whether they are REQUIRED is the
 * service's call, because it depends on a setting — with the geofence on, a
 * punch without them is refused there as LOCATION_REQUIRED.
 */
export const geoPunchSchema = z
  .object({
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    // Recorded for HR context. It does NOT widen the geofence — a device
    // claiming poor accuracy must not thereby be allowed to check in from
    // further away.
    accuracyMeters: z.number().int().min(0).max(100000).optional(),
  })
  // Half a position is a client bug, not a position.
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    message: 'Send latitude and longitude together, or neither.',
    path: ['latitude'],
  })

export const listOwnAttendanceSchema = paginationSchema.extend({
  from: isoDate.optional(),
  to: isoDate.optional(),
})

export const listAttendanceSchema = listOwnAttendanceSchema.extend({
  employeeId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  status: z
    .enum(['PRESENT', 'ABSENT', 'LEAVE', 'WFH', 'HOLIDAY', 'WEEKLY_OFF', 'HALF_DAY', 'INCOMPLETE'])
    .optional(),
  flagType: z.string().optional(),
})

export const listFlagsSchema = paginationSchema.extend({
  type: z.string().optional(),
  resolved: booleanQuery.default(false),
})

export const createAttendanceRequestSchema = z
  .object({
    workDate: isoDate,
    type: z.enum(['MANUAL_ATTENDANCE', 'CORRECTION']),
    requestedCheckInAt: z.string().datetime().optional(),
    requestedCheckOutAt: z.string().datetime().optional(),
    requestedBreakOutAt: z.string().datetime().optional(),
    requestedBreakInAt: z.string().datetime().optional(),
    // Mandatory (PRD §41).
    reason: z.string().trim().min(1).max(1000),
  })
  .refine(
    (v) => v.requestedCheckInAt || v.requestedCheckOutAt || v.requestedBreakOutAt || v.requestedBreakInAt,
    { message: 'Provide at least one requested time.' },
  )

export const resolveFlagSchema = z.object({
  note: z.string().trim().max(500).optional(),
})

/**
 * Clearing the queue in one action rather than one row at a time.
 *
 * Either specific rows the admin ticked, or everything currently unresolved
 * that matches `type` — never both, because "these five, and also all of them"
 * has no sensible meaning and silently resolving more than was ticked is the
 * kind of mistake that cannot be undone.
 *
 * Capped rather than unbounded: `all` on a queue nobody has touched for months
 * would otherwise be a single click that writes thousands of rows and as many
 * audit entries. The response says how many are left so the caller can repeat.
 */
export const bulkResolveFlagsSchema = z
  .object({
    flagIds: z.array(z.string().uuid()).min(1).max(500).optional(),
    all: z.literal(true).optional(),
    type: z.string().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((v) => Boolean(v.flagIds) !== Boolean(v.all), {
    message: 'Provide either flagIds or all, not both.',
    path: ['flagIds'],
  })

/**
 * Deciding many correction requests in one action.
 *
 * Unlike clearing a flag, approving writes or amends an attendance record and
 * notifies the employee, so this is a heavier operation than it looks — hence
 * the same either/or rule as the flag queue, and a smaller cap.
 */
/**
 * Listing correction requests, optionally by status.
 *
 * The route validated with the bare paginationSchema, and `validate` replaces
 * the query with the parsed value — so `status` was stripped before it reached
 * the service, whose filter for it had never been reachable.
 */
export const listAttendanceRequestsSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
})

export const bulkAttendanceDecisionSchema = z
  .object({
    requestIds: z.array(z.string().uuid()).min(1).max(200).optional(),
    all: z.literal(true).optional(),
    decision: z.enum(['APPROVE', 'REJECT']),
    rejectionReason: z.string().trim().max(1000).optional(),
  })
  .refine((v) => Boolean(v.requestIds) !== Boolean(v.all), {
    message: 'Provide either requestIds or all, not both.',
    path: ['requestIds'],
  })

export const attendanceDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  rejectionReason: z.string().trim().max(1000).optional(),
})
