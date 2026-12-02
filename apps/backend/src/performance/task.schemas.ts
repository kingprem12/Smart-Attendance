import { z } from 'zod'
import { paginationSchema } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
const status = z.enum(['TODO', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED'])

export const listTasksSchema = paginationSchema.extend({
  employeeId: z.string().uuid().optional(),
  status: status.optional(),
  departmentId: z.string().uuid().optional(),
})

export const createTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(4000).optional(),
    startDate: isoDate.optional(),
    dueDate: isoDate.optional(),
  })
  .refine((v) => !v.startDate || !v.dueDate || v.dueDate >= v.startDate, {
    message: 'dueDate must not precede startDate.',
    path: ['dueDate'],
  })

export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(4000).optional(),
    status: status.optional(),
    dueDate: isoDate.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })

export const subtaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
})

export const updateSubtaskSchema = z.object({ status })

export const timeEntrySchema = z.object({
  workDate: isoDate,
  // A day has 1440 minutes; anything beyond that is a typo, not a long day.
  minutes: z.number().int().min(1).max(1440),
  note: z.string().trim().max(500).optional(),
})

export const reviewSchema = z.object({
  feedback: z.string().trim().min(1).max(4000),
})
