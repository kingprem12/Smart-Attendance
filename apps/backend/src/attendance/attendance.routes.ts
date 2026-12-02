import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee, REQUEST_APPROVER_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import * as schemas from './attendance.schemas.js'
import * as service from './attendance.service.js'

export const attendanceRouter = Router()
export const attendanceRequestRouter = Router()

attendanceRouter.use(authenticate)
attendanceRequestRouter.use(authenticate)

// --- employee punches -------------------------------------------------------
// Punching is employee-only: an admin cannot check somebody in, because an
// attendance time must correspond to the employee's own action (PRD §40).

attendanceRouter.post(
  '/check-in',
  requireEmployee,
  validate(schemas.geoPunchSchema),
  async (req, res) => {
    // req.ip, not a header the client controls: `trust proxy` is set to one
    // hop so Express resolves this from Nginx's X-Forwarded-For and ignores
    // any the caller tried to add in front of it.
    res.status(201).json(await service.checkIn(req.subject!.id, req.body, new Date(), req.ip))
  },
)

attendanceRouter.post(
  '/check-out',
  requireEmployee,
  validate(schemas.geoPunchSchema),
  async (req, res) => {
    res.json(await service.checkOut(req.subject!.id, req.body, new Date(), req.ip))
  },
)

attendanceRouter.post('/break/out', requireEmployee, async (req, res) => {
  res.status(201).json(await service.breakOut(req.subject!.id))
})

attendanceRouter.post('/break/in', requireEmployee, async (req, res) => {
  res.json(await service.breakIn(req.subject!.id))
})

attendanceRouter.get(
  '/me',
  requireEmployee,
  validate(schemas.listOwnAttendanceSchema, 'query'),
  async (req, res) => {
    res.json(await service.listOwnAttendance(req.subject!.id, req.query as never))
  },
)

// --- admin views ------------------------------------------------------------
// Readable by every admin role; Department Admin is scoped inside the query.

attendanceRouter.get(
  '/flags',
  requireAdmin(),
  validate(schemas.listFlagsSchema, 'query'),
  async (req, res) => {
    res.json(await service.listFlags(req.subject!, req.query as never))
  },
)

// Clearing a flag is an attendance decision, so it sits with HR/Super Admin
// (PRD §23 vs §24). Department Admin can see the queue but not clear it.
// Same authority as clearing one: bulk is a convenience over the same decision,
// not a wider one. Scope is applied in the query rather than trusted from the
// ids in the body, so a Department Admin cannot reach another department's
// flags by sending their ids.
attendanceRouter.post(
  '/flags/resolve',
  requireAdmin(...REQUEST_APPROVER_ROLES),
  validate(schemas.bulkResolveFlagsSchema),
  async (req, res) => {
    res.json(await service.resolveFlags(req.subject!, req.body))
  },
)

attendanceRouter.post(
  '/flags/:flagId/resolve',
  requireAdmin(...REQUEST_APPROVER_ROLES),
  validate(schemas.resolveFlagSchema),
  async (req, res) => {
    res.json(await service.resolveFlag(req.subject!, uuidParam(req, 'flagId'), req.body.note))
  },
)

attendanceRouter.get(
  '/',
  requireAdmin(),
  validate(schemas.listAttendanceSchema, 'query'),
  async (req, res) => {
    res.json(await service.listAttendance(req.subject!, req.query as never))
  },
)

// --- correction requests ----------------------------------------------------

attendanceRequestRouter.post(
  '/',
  requireEmployee,
  validate(schemas.createAttendanceRequestSchema),
  async (req, res) => {
    res.status(201).json(await service.createAttendanceRequest(req.subject!.id, req.body))
  },
)

attendanceRequestRouter.get('/', validate(schemas.listAttendanceRequestsSchema, 'query'), async (req, res) => {
  res.json(await service.listAttendanceRequests(req.subject!, req.query as never))
})

// Same authority and the same decision as deciding one, applied to many.
attendanceRequestRouter.post(
  '/decision',
  requireAdmin(...REQUEST_APPROVER_ROLES),
  validate(schemas.bulkAttendanceDecisionSchema),
  async (req, res) => {
    res.json(await service.decideAttendanceRequests(req.subject!, req.body))
  },
)

// Approval is HR/Super Admin only — Department Admin cannot decide requests
// (PRD §23 vs §24, D30).
attendanceRequestRouter.post(
  '/:requestId/decision',
  requireAdmin(...REQUEST_APPROVER_ROLES),
  validate(schemas.attendanceDecisionSchema),
  async (req, res) => {
    res.json(
      await service.decideAttendanceRequest(req.subject!, uuidParam(req, 'requestId'), req.body),
    )
  },
)
