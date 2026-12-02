import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, requireEmployee, REQUEST_APPROVER_ROLES, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { uuidParam } from '../common/params.js'
import { unprocessable } from '../common/errors.js'
import * as schemas from './leave.schemas.js'
import * as leave from './leave.service.js'
import * as requests from './request.service.js'
import { assertEmployeeInScope } from '../employees/employee.service.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const leaveRouter = Router()
export const permissionRouter = Router()
export const wfhRouter = Router()

for (const router of [leaveRouter, permissionRouter, wfhRouter]) router.use(authenticate)

// Approval is HR/Super Admin only — Department Admin is read-only on requests
// (PRD §23 vs §24, D30).
const canApprove = requireAdmin(...REQUEST_APPROVER_ROLES)

// ------------------------------------------------------------------ leave --

leaveRouter.get('/balance', async (req, res) => {
  const subject = req.subject!
  // An employee always reads their own, and may not ask about anybody else.
  if (subject.type === 'EMPLOYEE') {
    // Every pool, so an intern sees one figure and an employee sees two
    // (DENDO, 2026-10-20). `balance` stays at the top level for the clients
    // that read the casual figure directly.
    res.json({
      ...(await leave.getCasualLeaveBalance(subject.id)),
      ...(await leave.getLeaveBalances(subject.id)),
    })
    return
  }
  // An admin must name the employee. Falling back to their own id used to
  // answer with a zero balance for an id no ledger has — a meaningless figure
  // that reads as "this person has no leave left" (found 2026-10-12).
  const employeeId = req.query.employeeId
  if (typeof employeeId !== 'string' || !employeeId) {
    throw unprocessable('EMPLOYEE_ID_REQUIRED', 'Name the employee whose balance you want.')
  }
  // Validate the shape before it reaches Prisma — a non-UUID surfaced as a 500
  // with a driver message, a client mistake reported as a server fault.
  if (!UUID_RE.test(employeeId)) {
    throw unprocessable('INVALID_PATH_PARAMETER', 'employeeId must be a UUID.')
  }
  // And confirm the caller may see this employee. Without it a Department
  // Admin could read a balance outside their department, though the employee
  // record and the leave list are both correctly scoped (security review,
  // 2026-10-14). 404, like every other out-of-scope read, so existence is not
  // confirmed.
  await assertEmployeeInScope(subject, employeeId)
  res.json({
    ...(await leave.getCasualLeaveBalance(employeeId)),
    ...(await leave.getLeaveBalances(employeeId)),
  })
})

// Setting a balance is HR/Super Admin only: Department Admin is read-only on
// leave (PRD §24), and a scoped admin editing balances would be an org-wide
// power reachable from a departmental account.
leaveRouter.patch(
  '/balance/:employeeId',
  requireAdmin(...ORG_WIDE_ROLES),
  validate(schemas.adjustBalanceSchema),
  async (req, res) => {
    const employeeId = uuidParam(req, 'employeeId')
    res.json(await leave.adjustLeaveBalance(req.subject!, employeeId, req.body))
  },
)

leaveRouter.get('/', validate(schemas.listLeaveSchema, 'query'), async (req, res) => {
  res.json(await leave.listLeaveRequests(req.subject!, req.query as never))
})

leaveRouter.post('/', requireEmployee, validate(schemas.createLeaveSchema), async (req, res) => {
  res.status(201).json(await leave.createLeaveRequest(req.subject!.id, req.body))
})

leaveRouter.post(
  '/:requestId/decision',
  canApprove,
  validate(schemas.decisionSchema),
  async (req, res) => {
    res.json(await leave.decideLeaveRequest(req.subject!, uuidParam(req, 'requestId'), req.body))
  },
)

leaveRouter.post('/:requestId/cancel', requireEmployee, async (req, res) => {
  res.json(await leave.cancelLeaveRequest(req.subject!.id, uuidParam(req, 'requestId')))
})

// ------------------------------------------------------------- permission --

permissionRouter.get('/', validate(schemas.listRequestSchema, 'query'), async (req, res) => {
  res.json(await requests.listPermissions(req.subject!, req.query as never))
})

permissionRouter.post(
  '/',
  requireEmployee,
  validate(schemas.createPermissionSchema),
  async (req, res) => {
    res.status(201).json(await requests.createPermission(req.subject!.id, req.body))
  },
)

permissionRouter.post(
  '/:requestId/decision',
  canApprove,
  validate(schemas.decisionSchema),
  async (req, res) => {
    res.json(await requests.decidePermission(req.subject!, uuidParam(req, 'requestId'), req.body))
  },
)

permissionRouter.post('/:requestId/cancel', requireEmployee, async (req, res) => {
  res.json(await requests.cancelPermission(req.subject!.id, uuidParam(req, 'requestId')))
})

// -------------------------------------------------------------------- WFH --

wfhRouter.get('/', validate(schemas.listRequestSchema, 'query'), async (req, res) => {
  res.json(await requests.listWfh(req.subject!, req.query as never))
})

wfhRouter.post('/', requireEmployee, validate(schemas.createWfhSchema), async (req, res) => {
  res.status(201).json(await requests.createWfh(req.subject!.id, req.body))
})

wfhRouter.post(
  '/:requestId/decision',
  canApprove,
  validate(schemas.decisionSchema),
  async (req, res) => {
    res.json(await requests.decideWfh(req.subject!, uuidParam(req, 'requestId'), req.body))
  },
)

wfhRouter.post('/:requestId/cancel', requireEmployee, async (req, res) => {
  res.json(await requests.cancelWfh(req.subject!.id, uuidParam(req, 'requestId')))
})
