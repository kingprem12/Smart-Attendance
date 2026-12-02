import { z } from 'zod'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

/**
 * PRD §117 requires report generation and downloads to be recorded in the
 * audit log. Reports are assembled in the browser from endpoints that already
 * exist, so there is no server-side generation step to hang the record on —
 * the panel reports the access explicitly instead.
 */
export const recordReportAccessSchema = z
  .object({
    reportType: z.enum(['INDIVIDUAL', 'MONTHLY']),
    action: z.enum(['GENERATE', 'DOWNLOAD']),
    // Present for an individual report; absent for a monthly one.
    employeeId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    from: isoDate,
    to: isoDate,
  })
  .refine((v) => v.to >= v.from, {
    message: 'to must not precede from.',
    path: ['to'],
  })
  .refine((v) => v.reportType !== 'INDIVIDUAL' || Boolean(v.employeeId), {
    message: 'employeeId is required for an individual report.',
    path: ['employeeId'],
  })
