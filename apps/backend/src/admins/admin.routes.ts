import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './admin.schemas.js'
import * as service from './admin.service.js'

export const adminRouter = Router()

// Admin account management is Super Admin only, without exception (PRD §93).
// The gate sits on the router so a future route cannot forget it.
adminRouter.use(authenticate, requireAdmin('SUPER_ADMIN'))

adminRouter.get('/', validate(schemas.listAdminsSchema, 'query'), async (req, res) => {
  res.json(await service.listAdmins(req.query as never))
})

adminRouter.post('/', validate(schemas.createAdminSchema), async (req, res) => {
  res.status(201).json(await service.createAdmin(req.subject!, req.body))
})

adminRouter.patch('/:adminId', validate(schemas.updateAdminSchema), async (req, res) => {
  res.json(await service.updateAdmin(req.subject!, uuidParam(req, 'adminId'), req.body))
})

adminRouter.delete('/:adminId', async (req, res) => {
  await service.removeAdmin(req.subject!, uuidParam(req, 'adminId'))
  res.status(204).send()
})
