import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './reimbursement.schemas.js'
import * as service from './reimbursement.service.js'

export const reimbursementRouter = Router()

reimbursementRouter.use(authenticate)

/**
 * Reimbursement (PRD §117b).
 *
 * Deciding and paying is Super Admin and HR only — a Department Admin
 * approves nothing (PRD §25), and a claim is money the company owes. Reading
 * is scoped in the service, because the same routes serve an employee their
 * own claims.
 */
const canDecide = requireAdmin(...ORG_WIDE_ROLES)

// --- categories: everyone reads (the employee needs the picker), HR maintains.

reimbursementRouter.get('/categories', async (req, res) => {
  res.json(await service.listCategories(req.subject!))
})

reimbursementRouter.post(
  '/categories',
  canDecide,
  validate(schemas.categorySchema),
  async (req, res) => {
    res.status(201).json(await service.createCategory(req.subject!, req.body))
  },
)

reimbursementRouter.patch(
  '/categories/:categoryId',
  canDecide,
  validate(schemas.updateCategorySchema),
  async (req, res) => {
    res.json(await service.updateCategory(req.subject!, uuidParam(req, 'categoryId'), req.body))
  },
)

reimbursementRouter.delete('/categories/:categoryId', canDecide, async (req, res) => {
  res.json(await service.deleteCategory(req.subject!, uuidParam(req, 'categoryId')))
})

// --- claims.

reimbursementRouter.get(
  '/claims',
  validate(schemas.listClaimsSchema, 'query'),
  async (req, res) => {
    res.json(await service.listClaims(req.subject!, req.query as never))
  },
)

reimbursementRouter.get('/claims/totals', async (req, res) => {
  res.json(
    await service.claimTotals(req.subject!, {
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
    }),
  )
})

reimbursementRouter.post(
  '/claims',
  requireEmployee,
  validate(schemas.createClaimSchema),
  async (req, res) => {
    res.status(201).json(await service.createClaim(req.subject!.id, req.body))
  },
)

reimbursementRouter.get('/claims/:claimId', async (req, res) => {
  res.json(await service.getClaim(req.subject!, uuidParam(req, 'claimId')))
})

reimbursementRouter.patch(
  '/claims/:claimId/decision',
  canDecide,
  validate(schemas.decideClaimSchema),
  async (req, res) => {
    res.json(await service.decideClaim(req.subject!, uuidParam(req, 'claimId'), req.body))
  },
)

reimbursementRouter.post(
  '/claims/:claimId/pay',
  canDecide,
  validate(schemas.payClaimSchema),
  async (req, res) => {
    res.json(await service.payClaim(req.subject!, uuidParam(req, 'claimId'), req.body))
  },
)

reimbursementRouter.post('/claims/:claimId/cancel', requireEmployee, async (req, res) => {
  res.json(await service.cancelClaim(req.subject!.id, uuidParam(req, 'claimId')))
})
