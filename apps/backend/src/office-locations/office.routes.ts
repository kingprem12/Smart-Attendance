import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import { officeBodySchema, updateOfficeSchema } from './office.schemas.js'
import * as service from './office.service.js'

export const officeRouter = Router()

officeRouter.use(authenticate)

// Readable by admins; the employee app does not need the coordinates, since
// the geofence decision is made server-side (TECH_STACK §56).
officeRouter.get('/', requireAdmin(), async (_req, res) => {
  res.json(await service.listOfficeLocations())
})

// The organisation's attendance location is Super Admin territory (PRD §33) —
// no other role may move the geofence.
const superOnly = requireAdmin('SUPER_ADMIN')

officeRouter.post('/', superOnly, validate(officeBodySchema), async (req, res) => {
  res.status(201).json(await service.createOfficeLocation(req.subject!, req.body))
})

officeRouter.patch('/:locationId', superOnly, validate(updateOfficeSchema), async (req, res) => {
  res.json(await service.updateOfficeLocation(req.subject!, uuidParam(req, 'locationId'), req.body))
})

officeRouter.post('/:locationId/activate', superOnly, async (req, res) => {
  res.json(await service.activateOfficeLocation(req.subject!, uuidParam(req, 'locationId')))
})
