import { z } from 'zod'
import { booleanQuery, paginationSchema } from '../common/pagination.js'

export const listQueriesSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'IN_REVIEW', 'RESOLVED', 'CLOSED']).optional(),
  isConfidential: booleanQuery.optional(),
})

export const createQuerySchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(4000),
  isConfidential: z.boolean().default(false),
})

export const messageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
})

export const statusSchema = z.object({
  status: z.enum(['IN_REVIEW', 'RESOLVED', 'CLOSED']),
})

export const reopenSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
})

export const reopenDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  rejectionReason: z.string().trim().max(1000).optional(),
})
