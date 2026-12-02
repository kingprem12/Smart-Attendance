import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import {
  createDepartmentSchema,
  listDepartmentSchema,
  updateDepartmentSchema,
} from './department.schemas.js'
import * as service from './department.service.js'

export const departmentRouter = Router()

departmentRouter.use(authenticate)

// Readable by any authenticated subject; the department list is not sensitive
// and both clients need it for pickers.
departmentRouter.get('/', validate(listDepartmentSchema, 'query'), async (req, res) => {
  res.json(await service.listDepartments(req.query.status as never))
})

// Departments are Super Admin territory (PRD §17, §19).
departmentRouter.post(
  '/',
  requireAdmin('SUPER_ADMIN'),
  validate(createDepartmentSchema),
  async (req, res) => {
    res.status(201).json(await service.createDepartment(req.subject!, req.body.name))
  },
)

departmentRouter.patch(
  '/:departmentId',
  requireAdmin('SUPER_ADMIN'),
  validate(updateDepartmentSchema),
  async (req, res) => {
    res.json(await service.updateDepartment(req.subject!, uuidParam(req, 'departmentId'), req.body))
  },
)
