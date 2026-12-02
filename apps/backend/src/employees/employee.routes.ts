import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './employee.schemas.js'
import * as service from './employee.service.js'
import * as bankSchemas from './bank.schemas.js'
import * as bank from './bank.service.js'
import { employeeAssets } from '../assets/asset.service.js'

export const employeeRouter = Router()

employeeRouter.use(authenticate, requireAdmin())

// Read: all admin roles, but Department Admin is scoped in the query itself.
employeeRouter.get('/', validate(schemas.listEmployeesSchema, 'query'), async (req, res) => {
  res.json(await service.listEmployees(req.subject!, req.query as never))
})

employeeRouter.get('/:employeeId', async (req, res) => {
  res.json(await service.getEmployee(req.subject!, uuidParam(req, 'employeeId')))
})

employeeRouter.get('/:employeeId/department-history', async (req, res) => {
  res.json(await service.departmentHistory(req.subject!, uuidParam(req, 'employeeId')))
})

// Write: HR Admin and Super Admin only. Department Admin is read-only on
// employee records (PRD §24, D30).
const canManage = requireAdmin(...ORG_WIDE_ROLES)

employeeRouter.post('/', canManage, validate(schemas.createEmployeeSchema), async (req, res) => {
  res.status(201).json(await service.createEmployee(req.subject!, req.body))
})

employeeRouter.patch('/:employeeId', canManage, validate(schemas.updateEmployeeSchema), async (req, res) => {
  res.json(await service.updateEmployee(req.subject!, uuidParam(req, 'employeeId'), req.body))
})

employeeRouter.patch(
  '/:employeeId/credentials',
  canManage,
  validate(schemas.credentialsSchema),
  async (req, res) => {
    await service.updateCredentials(req.subject!, uuidParam(req, 'employeeId'), req.body)
    res.status(204).send()
  },
)

// Same authority as terminating: both decide whether someone can work, and a
// hold is the reversible one of the pair.
// Bank details are read and amended by HR / Super Admin only. A Department
// Admin can see their department's people but not where their salary goes —
// the same line PRIVATE file visibility already draws (PRD §23 vs §24).
/**
 * What this person is holding — the leaving checklist (PRD §117c).
 *
 * Beside their bank detail rather than under /assets: it is a fact about the
 * person, and it is where HR stands on the day somebody leaves. The asset
 * service decides who may read it — HR and Super Admin, a Department Admin for
 * their own team, and the employee for themselves.
 */
employeeRouter.get('/:employeeId/assets', async (req, res) => {
  res.json(
    await employeeAssets(req.subject!, uuidParam(req, 'employeeId'), {
      includeReturned: req.query.includeReturned === 'true',
    }),
  )
})

employeeRouter.get('/:employeeId/bank-detail', canManage, async (req, res) => {
  res.json(await bank.getBankDetailForAdmin(uuidParam(req, 'employeeId')))
})

employeeRouter.patch(
  '/:employeeId/bank-detail',
  canManage,
  validate(bankSchemas.bankDetailUpdateSchema),
  async (req, res) => {
    const { confirmAccountNumber: _confirm, ...input } = req.body
    res.json(
      await bank.updateBankDetailForEmployee(req.subject!, uuidParam(req, 'employeeId'), input),
    )
  },
)

employeeRouter.post(
  '/:employeeId/hold',
  canManage,
  validate(schemas.holdEmployeeSchema),
  async (req, res) => {
    res.json(await service.holdEmployee(req.subject!, uuidParam(req, 'employeeId'), req.body))
  },
)

employeeRouter.post('/:employeeId/resume', canManage, async (req, res) => {
  res.json(await service.resumeEmployee(req.subject!, uuidParam(req, 'employeeId')))
})

employeeRouter.post(
  '/:employeeId/terminate',
  canManage,
  validate(schemas.terminateSchema),
  async (req, res) => {
    res.json(await service.terminateEmployee(req.subject!, uuidParam(req, 'employeeId'), req.body.reason))
  },
)

employeeRouter.post(
  '/:employeeId/department',
  canManage,
  validate(schemas.transferSchema),
  async (req, res) => {
    res.json(await service.transferDepartment(req.subject!, uuidParam(req, 'employeeId'), req.body))
  },
)

// Permanent deletion is Super Admin only (PRD §11).
employeeRouter.delete(
  '/:employeeId',
  requireAdmin('SUPER_ADMIN'),
  validate(schemas.deleteEmployeeSchema),
  async (req, res) => {
    await service.deleteEmployee(req.subject!, uuidParam(req, 'employeeId'), req.body.confirmEmployeeCode)
    res.status(204).send()
  },
)
