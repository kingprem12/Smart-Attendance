import { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { paginationSchema, paginate, skipTake } from '../common/pagination.js'

/**
 * Audit trail, read-only (PRD §96, §130).
 *
 * There is deliberately no create, update, or delete route here. Records are
 * written by `recordAudit` inside the transaction that made the change, and the
 * application database role should hold INSERT/SELECT on this table alone —
 * see docs/DATABASE.md §3.
 *
 * One access is recorded without a state change: report generation, via
 * `POST /reports/access` (PRD §117). Reports are a read, and reading an
 * employee's whole record is the thing worth recording.
 */
export const auditRouter = Router()

// Super Admin only (PRD §130).
auditRouter.use(authenticate, requireAdmin('SUPER_ADMIN'))

const filterSchema = paginationSchema.extend({
  actorAdminId: z.string().uuid().optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(60).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
})

auditRouter.get('/', validate(filterSchema, 'query'), async (req, res) => {
  const query = req.query as unknown as z.infer<typeof filterSchema>
  const where: Prisma.AuditLogWhereInput = {
    ...(query.actorAdminId ? { actorAdminId: query.actorAdminId } : {}),
    // Prefix match: "leave." finds every leave action without listing them.
    ...(query.action ? { action: { startsWith: query.action } } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.entityId ? { entityId: query.entityId } : {}),
    ...(query.from || query.to
      ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
      : {}),
  }

  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where, orderBy: { createdAt: 'desc' }, ...skipTake(query.page, query.pageSize),
    }),
    prisma.auditLog.count({ where }),
  ])
  res.json(paginate(rows, total, query.page, query.pageSize))
})
