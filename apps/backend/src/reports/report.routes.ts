import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import * as schemas from './report.schemas.js'
import * as service from './report.service.js'

/**
 * There is no report *data* endpoint. Reports are composed in the panel from
 * `/employees`, `/attendance`, `/leaves` and friends, each of which already
 * scopes a Department Admin to their own department — so the scoping is
 * inherited rather than written a second time (docs/modules/reports.md).
 *
 * This route exists only to satisfy PRD §117: "Report generation and downloads
 * shall be recorded in the audit log." A report exposes an employee's whole
 * record, so who pulled it, for whom, and for which period is worth keeping.
 */
export const reportRouter = Router()
reportRouter.use(authenticate)

reportRouter.post(
  '/access',
  requireAdmin(),
  validate(schemas.recordReportAccessSchema),
  async (req, res) => {
    await service.recordReportAccess(req.subject!, req.body, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    })
    res.status(204).send()
  },
)
