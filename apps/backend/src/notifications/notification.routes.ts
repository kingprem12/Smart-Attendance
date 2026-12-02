import { Router } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/authenticate.js'
import { requireEmployee } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { booleanQuery, paginationSchema } from '../common/pagination.js'
import * as service from './notification.service.js'

export const notificationRouter = Router()
notificationRouter.use(authenticate)

// Available to employees AND admins (PRD §86).
notificationRouter.get(
  '/',
  validate(paginationSchema.extend({ unreadOnly: booleanQuery.default(false) }), 'query'),
  async (req, res) => {
    res.json(await service.listNotifications(req.subject!, req.query as never))
  },
)

notificationRouter.post(
  '/read',
  validate(
    z
      .object({ ids: z.array(z.string().uuid()).optional(), all: z.boolean().default(false) })
      .refine((v) => v.all || (v.ids && v.ids.length > 0), {
        message: 'Provide ids or all:true.',
      }),
  ),
  async (req, res) => {
    await service.markRead(req.subject!, req.body)
    res.status(204).send()
  },
)

// Push tokens are mobile-only; admins work in the browser (D32).
notificationRouter.post(
  '/device-tokens',
  requireEmployee,
  validate(z.object({ token: z.string().min(1).max(4096), platform: z.enum(['ANDROID', 'IOS']) })),
  async (req, res) => {
    await service.registerDeviceToken(req.subject!.id, req.body)
    res.status(204).send()
  },
)
