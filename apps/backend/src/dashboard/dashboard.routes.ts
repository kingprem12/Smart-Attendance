import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import * as schemas from './dashboard.schemas.js'
import * as service from './dashboard.service.js'

export const dashboardRouter = Router()
dashboardRouter.use(authenticate)

// Admin dashboard (PRD §91) — role-relevant, department-scoped where applicable.
dashboardRouter.get('/', requireAdmin(), async (req, res) => {
  res.json(await service.getAdminDashboard(req.subject!))
})

/**
 * Per-day attendance for the dashboard chart.
 *
 * Separate from `/dashboard` because the month is switchable: folding it in
 * would refetch headcount, approvals, alerts, and activity every time an admin
 * steps back a month, for data that has not changed.
 */
dashboardRouter.get(
  '/attendance-trend',
  requireAdmin(),
  validate(schemas.attendanceTrendSchema, 'query'),
  async (req, res) => {
    res.json(await service.getAttendanceTrend(req.subject!, req.query as never))
  },
)

// Employee dashboard (PRD §92) — one call for the whole home screen.
dashboardRouter.get('/me', requireEmployee, async (req, res) => {
  res.json(await service.getEmployeeDashboard(req.subject!.id))
})
