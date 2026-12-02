import { z } from 'zod'

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(1).max(100),
})

export const updateDepartmentSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .refine((v) => v.name !== undefined || v.status !== undefined, {
    message: 'Provide a name or a status to update.',
  })

export const listDepartmentSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
})
