import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireEmployee } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { selfUpdateSchema } from '../employees/employee.schemas.js'
import { bankDetailSchema } from '../employees/bank.schemas.js'
import * as service from '../employees/employee.service.js'
import * as bank from '../employees/bank.service.js'

export const meRouter = Router()

meRouter.use(authenticate, requireEmployee)

meRouter.get('/profile', async (req, res) => {
  res.json(await service.getOwnProfile(req.subject!.id))
})

/**
 * Employee self-service. The schema is `.strict()`, so an admin-controlled
 * field in the body is refused outright rather than dropped (PRD §14, §25).
 */
meRouter.patch('/profile', validate(selfUpdateSchema), async (req, res) => {
  res.json(await service.updateOwnProfile(req.subject!.id, req.body))
})

/**
 * Bank details, for salary or stipend.
 *
 * Readable by the employee with the account number masked — they know their
 * own account, and showing it in full only puts it on screen over someone's
 * shoulder every time the page opens.
 */
meRouter.get('/bank-detail', async (req, res) => {
  res.json(await bank.getOwnBankDetail(req.subject!.id))
})

/**
 * The one submission an employee makes. Amending it afterwards is an HR
 * action: an account number is where payroll fraud aims, and a salary sent to
 * the wrong account is hard to recall (decided 2026-09-21).
 */
meRouter.post('/bank-detail', validate(bankDetailSchema), async (req, res) => {
  const { confirmAccountNumber: _confirm, ...input } = req.body
  res.status(201).json(await bank.submitOwnBankDetail(req.subject!.id, input))
})
