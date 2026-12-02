import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './shift.schemas.js'
import * as service from './shift.service.js'

export const shiftRouter = Router()
export const shiftAssignmentRouter = Router()

shiftRouter.use(authenticate)
shiftAssignmentRouter.use(authenticate)

// Readable by any authenticated subject — the employee app shows an employee
// their own shift, and admin pickers need the list.
shiftRouter.get('/', validate(schemas.listShiftsSchema, 'query'), async (req, res) => {
  res.json(await service.listShifts(req.query.isActive as unknown as boolean | undefined))
})

// Shift configuration is HR/Super Admin work (PRD §23). Department Admin is
// read-only (D30).
const canManage = requireAdmin(...ORG_WIDE_ROLES)

shiftRouter.post('/', canManage, validate(schemas.shiftBodySchema), async (req, res) => {
  res.status(201).json(await service.createShift(req.subject!, req.body))
})

shiftRouter.patch('/:shiftId', canManage, validate(schemas.updateShiftSchema), async (req, res) => {
  res.json(await service.updateShift(req.subject!, uuidParam(req, 'shiftId'), req.body))
})

// Only a deactivated shift can be deleted, and the row is kept so the roster
// history that references it survives (PRD §49).
shiftRouter.delete('/:shiftId', canManage, async (req, res) => {
  res.json(await service.deleteShift(req.subject!, uuidParam(req, 'shiftId')))
})

shiftAssignmentRouter.get(
  '/',
  requireAdmin(),
  validate(schemas.listAssignmentsSchema, 'query'),
  async (req, res) => {
    res.json(await service.listAssignments(req.query as never))
  },
)

shiftAssignmentRouter.post(
  '/',
  canManage,
  validate(schemas.createAssignmentSchema),
  async (req, res) => {
    res.status(201).json(await service.createAssignments(req.subject!, req.body))
  },
)

// Ending and deleting are the same HR/Super Admin operation as assigning, so
// they carry the same guard. Editing the shift or start date is deliberately
// absent: PRD §49 forbids overwriting historical assignments.
shiftAssignmentRouter.patch(
  '/:assignmentId',
  canManage,
  validate(schemas.endAssignmentSchema),
  async (req, res) => {
    res.json(
      await service.endAssignment(req.subject!, uuidParam(req, 'assignmentId'), req.body),
    )
  },
)

shiftAssignmentRouter.delete('/:assignmentId', canManage, async (req, res) => {
  res.json(await service.deleteAssignment(req.subject!, uuidParam(req, 'assignmentId')))
})
