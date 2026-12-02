import { Router } from 'express'
import { z } from 'zod'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { pathParam, uuidParam } from '../common/params.js'
import * as service from './work-calendar.service.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
const month = z.string().regex(/^\d{4}-\d{2}$/, 'Expected YYYY-MM')

export const workCalendarRouter = Router()
workCalendarRouter.use(authenticate)

// Readable by everyone — the employee app shows working days too.
workCalendarRouter.get('/rules', async (_req, res) => {
  res.json(await service.getWorkWeekRules())
})

// Changing the baseline week is Super Admin territory: it re-bases every
// working-day calculation from that date on.
workCalendarRouter.put(
  '/rules',
  requireAdmin('SUPER_ADMIN'),
  validate(
    z.object({
      effectiveFrom: isoDate,
      days: z
        .array(z.object({ dayOfWeek: z.number().int().min(0).max(6), isWorkingDay: z.boolean() }))
        .length(7),
    }),
  ),
  async (req, res) => {
    res.json(await service.replaceWorkWeek(req.subject!, req.body))
  },
)

workCalendarRouter.get('/months/:month', async (req, res) => {
  res.json(await service.getMonthCalendar(month.parse(pathParam(req, 'month'))))
})

// Saturday offs and holidays are HR/Super Admin work (PRD §23).
const canManage = requireAdmin(...ORG_WIDE_ROLES)

workCalendarRouter.put(
  '/months/:month/saturday-offs',
  canManage,
  validate(z.object({ dates: z.array(isoDate), reason: z.string().trim().max(200).optional() })),
  async (req, res) => {
    res.json(
      await service.setSaturdayOffs(
        req.subject!,
        month.parse(pathParam(req, 'month')),
        req.body.dates,
        req.body.reason,
      ),
    )
  },
)

workCalendarRouter.post(
  '/exceptions',
  canManage,
  validate(
    z.object({
      date: isoDate,
      type: z.enum(['SATURDAY_OFF', 'HOLIDAY', 'COMPENSATORY_WORKING_DAY']),
      reason: z.string().trim().max(200).optional(),
    }),
  ),
  async (req, res) => {
    res.status(201).json(await service.createException(req.subject!, req.body))
  },
)

workCalendarRouter.delete('/exceptions/:date', canManage, async (req, res) => {
  await service.deleteException(req.subject!, isoDate.parse(pathParam(req, 'date')))
  res.status(204).send()
})

// --------------------------------------------- per-employee days off (CO) ---

/**
 * Comp-off: a day off for named individuals while everybody else works it.
 *
 * Granting is HR/Super Admin work, like the rest of the calendar (PRD §23) —
 * a Department Admin is read-only on leave and attendance (D30), and a day off
 * is both. Reading is open to any authenticated subject, scoped in the service:
 * an employee sees only their own, a Department Admin only their department.
 */
workCalendarRouter.get(
  '/employee-days-off',
  validate(
    z.object({ from: isoDate, to: isoDate, employeeId: z.string().uuid().optional() }),
    'query',
  ),
  async (req, res) => {
    res.json(await service.listEmployeeDaysOff(req.subject!, req.query as never))
  },
)

workCalendarRouter.post(
  '/employee-days-off',
  canManage,
  validate(
    z.object({
      // Bulk because that is how it is used: one date, the people it applies
      // to. Capped so a mis-click cannot write a row per employee in the
      // company.
      employeeIds: z.array(z.string().uuid()).min(1).max(200),
      date: isoDate,
      reason: z.string().trim().max(200).optional(),
    }),
  ),
  async (req, res) => {
    res.status(201).json(await service.grantEmployeeDaysOff(req.subject!, req.body))
  },
)

workCalendarRouter.delete('/employee-days-off/:dayOffId', canManage, async (req, res) => {
  res.json(await service.revokeEmployeeDayOff(req.subject!, uuidParam(req, 'dayOffId')))
})
