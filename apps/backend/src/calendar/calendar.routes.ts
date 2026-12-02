import { Router } from 'express'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import { notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'

/**
 * Company calendar events (PRD §89, §90).
 *
 * INFORMATIONAL ONLY. Whether a date is a working day is decided by
 * /work-calendar, never here (D19) — two sources for that question would
 * eventually disagree, and attendance and leave both depend on the answer.
 *
 * Department Admin is read-only (D9).
 */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')

const bodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    type: z.enum(['COMPANY_EVENT', 'ANNOUNCEMENT']),
    startDate: isoDate,
    endDate: isoDate,
    description: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.endDate >= v.startDate, {
    message: 'endDate must not precede startDate.',
    path: ['endDate'],
  })

const view = (e: {
  id: string; title: string; type: string; startDate: Date; endDate: Date; description: string | null
}) => ({
  id: e.id,
  title: e.title,
  type: e.type,
  startDate: dateOnlyString(e.startDate),
  endDate: dateOnlyString(e.endDate),
  description: e.description,
})

export const calendarRouter = Router()
calendarRouter.use(authenticate)

// Readable by every authenticated subject, including employees (PRD §89).
calendarRouter.get(
  '/events',
  validate(
    z.object({
      from: isoDate.optional(),
      to: isoDate.optional(),
      type: z.enum(['COMPANY_EVENT', 'ANNOUNCEMENT']).optional(),
    }),
    'query',
  ),
  async (req, res) => {
    const q = req.query as unknown as { from?: string; to?: string; type?: string }
    const where: Prisma.CalendarEventWhereInput = {
      ...(q.type ? { type: q.type as never } : {}),
      // Overlap, not containment: an event spanning the window still applies.
      ...(q.to ? { startDate: { lte: toDateOnly(q.to) } } : {}),
      ...(q.from ? { endDate: { gte: toDateOnly(q.from) } } : {}),
    }
    const events = await prisma.calendarEvent.findMany({ where, orderBy: { startDate: 'asc' } })
    res.json(events.map(view))
  },
)

const canManage = requireAdmin(...ORG_WIDE_ROLES)

calendarRouter.post('/events', canManage, validate(bodySchema), async (req, res) => {
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.calendarEvent.create({
      data: {
        title: req.body.title,
        type: req.body.type,
        startDate: toDateOnly(req.body.startDate),
        endDate: toDateOnly(req.body.endDate),
        description: req.body.description ?? null,
        createdByAdminId: req.subject!.id,
      },
    })
    await recordAudit(
      req.subject!,
      { action: 'calendar_event.create', entityType: 'CalendarEvent', entityId: row.id, afterData: view(row) },
      tx,
    )
    return row
  })
  res.status(201).json(view(created))
})

calendarRouter.patch('/events/:eventId', canManage, validate(bodySchema), async (req, res) => {
  const eventId = uuidParam(req, 'eventId')
  const before = await prisma.calendarEvent.findUnique({ where: { id: eventId } })
  if (!before) throw notFound('CALENDAR_EVENT_NOT_FOUND', 'Calendar event not found.')

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.calendarEvent.update({
      where: { id: eventId },
      data: {
        title: req.body.title,
        type: req.body.type,
        startDate: toDateOnly(req.body.startDate),
        endDate: toDateOnly(req.body.endDate),
        description: req.body.description ?? null,
      },
    })
    await recordAudit(
      req.subject!,
      {
        action: 'calendar_event.update',
        entityType: 'CalendarEvent',
        entityId: eventId,
        beforeData: view(before),
        afterData: view(row),
      },
      tx,
    )
    return row
  })
  res.json(view(updated))
})

calendarRouter.delete('/events/:eventId', canManage, async (req, res) => {
  const eventId = uuidParam(req, 'eventId')
  const before = await prisma.calendarEvent.findUnique({ where: { id: eventId } })
  if (!before) throw notFound('CALENDAR_EVENT_NOT_FOUND', 'Calendar event not found.')

  await prisma.$transaction(async (tx) => {
    await tx.calendarEvent.delete({ where: { id: eventId } })
    await recordAudit(
      req.subject!,
      { action: 'calendar_event.delete', entityType: 'CalendarEvent', entityId: eventId, beforeData: view(before) },
      tx,
    )
  })
  res.status(204).send()
})
