import { z } from 'zod'

export const officeBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  // A radius below ~50m fights ordinary GPS error and would reject employees
  // standing in the office; the upper bound stops a geofence so wide it is
  // meaningless. Both are advisory bounds on a configurable value, not a rule.
  radiusMeters: z.number().int().min(10).max(5000),
})

export const updateOfficeSchema = officeBodySchema.partial().refine(
  (v) => Object.keys(v).length > 0,
  { message: 'Provide at least one field to update.' },
)
