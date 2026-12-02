import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './asset.schemas.js'
import * as service from './asset.service.js'

export const assetRouter = Router()

assetRouter.use(authenticate)

/**
 * Assets (PRD §117c).
 *
 * Registering, assigning and taking back is HR and Super Admin. A Department
 * Admin reads what their own team holds and nothing else — scoped in the
 * service, because the same routes serve both.
 */
const canManage = requireAdmin(...ORG_WIDE_ROLES)

// --- the employee's own, and the confirmation that matters.

assetRouter.get('/me', requireEmployee, async (req, res) => {
  res.json(
    await service.employeeAssets(req.subject!, req.subject!.id, {
      includeReturned: req.query.includeReturned === 'true',
    }),
  )
})

assetRouter.post('/assignments/:assignmentId/acknowledge', requireEmployee, async (req, res) => {
  res.json(await service.acknowledgeAssignment(req.subject!.id, uuidParam(req, 'assignmentId')))
})

// --- the register.

assetRouter.get('/', validate(schemas.listAssetsSchema, 'query'), async (req, res) => {
  res.json(await service.listAssets(req.subject!, req.query as never))
})

assetRouter.post('/', canManage, validate(schemas.createAssetSchema), async (req, res) => {
  res.status(201).json(await service.createAsset(req.subject!, req.body))
})

/*
 * The leaving checklist lives at GET /employees/:employeeId/assets, beside
 * that person's bank detail, rather than here: /assets/employees/:id and
 * /assets/:id/assign are the same shape, and a path that can be read two ways
 * is one somebody eventually reads the wrong way.
 */

assetRouter.get('/:assetId', async (req, res) => {
  res.json(await service.getAsset(req.subject!, uuidParam(req, 'assetId')))
})

assetRouter.patch(
  '/:assetId',
  canManage,
  validate(schemas.updateAssetSchema),
  async (req, res) => {
    res.json(await service.updateAsset(req.subject!, uuidParam(req, 'assetId'), req.body))
  },
)

assetRouter.delete('/:assetId', canManage, async (req, res) => {
  res.json(await service.deleteAsset(req.subject!, uuidParam(req, 'assetId')))
})

assetRouter.post(
  '/:assetId/assign',
  canManage,
  validate(schemas.assignAssetSchema),
  async (req, res) => {
    res.json(await service.assignAsset(req.subject!, uuidParam(req, 'assetId'), req.body))
  },
)

assetRouter.post(
  '/:assetId/return',
  canManage,
  validate(schemas.returnAssetSchema),
  async (req, res) => {
    res.json(await service.returnAsset(req.subject!, uuidParam(req, 'assetId'), req.body))
  },
)

assetRouter.post(
  '/:assetId/retire',
  canManage,
  validate(schemas.retireAssetSchema),
  async (req, res) => {
    res.json(await service.retireAsset(req.subject!, uuidParam(req, 'assetId'), req.body))
  },
)
