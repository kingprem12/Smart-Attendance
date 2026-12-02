import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './query.schemas.js'
import * as service from './query.service.js'

export const queryRouter = Router()
queryRouter.use(authenticate)

// Registered BEFORE the /:queryId routes: Express matches in order, so a
// literal segment must be declared before the parameter that would swallow it.
queryRouter.post(
  '/reopen-requests/:requestId/decision',
  requireAdmin(),
  validate(schemas.reopenDecisionSchema),
  async (req, res) => {
    res.json(await service.decideReopen(req.subject!, uuidParam(req, 'requestId'), req.body))
  },
)

queryRouter.get('/', validate(schemas.listQueriesSchema, 'query'), async (req, res) => {
  res.json(await service.listQueries(req.subject!, req.query as never))
})

queryRouter.post('/', requireEmployee, validate(schemas.createQuerySchema), async (req, res) => {
  res.status(201).json(await service.createQuery(req.subject!.id, req.body))
})

queryRouter.get('/:queryId', async (req, res) => {
  res.json(await service.getQuery(req.subject!, uuidParam(req, 'queryId')))
})

queryRouter.post('/:queryId/messages', validate(schemas.messageSchema), async (req, res) => {
  res.status(201).json(await service.addMessage(req.subject!, uuidParam(req, 'queryId'), req.body.body))
})

queryRouter.patch(
  '/:queryId/status',
  requireAdmin(),
  validate(schemas.statusSchema),
  async (req, res) => {
    res.json(await service.updateStatus(req.subject!, uuidParam(req, 'queryId'), req.body.status))
  },
)

queryRouter.post(
  '/:queryId/reopen-requests',
  requireEmployee,
  validate(schemas.reopenSchema),
  async (req, res) => {
    res.status(201).json(
      await service.requestReopen(req.subject!.id, uuidParam(req, 'queryId'), req.body.reason),
    )
  },
)
