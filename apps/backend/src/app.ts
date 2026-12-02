import { readFileSync } from 'node:fs'
import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import { pinoHttp } from 'pino-http'
import { logger } from './common/logger.js'
import { env } from './config/env.js'
import { authRouter } from './auth/auth.routes.js'
import { adminRouter } from './admins/admin.routes.js'
import { officeRouter } from './office-locations/office.routes.js'
import { shiftRouter, shiftAssignmentRouter } from './shifts/shift.routes.js'
import { attendanceRouter, attendanceRequestRouter } from './attendance/attendance.routes.js'
import { leaveRouter, permissionRouter, wfhRouter } from './leave/leave.routes.js'
import { workCalendarRouter } from './work-calendar/work-calendar.routes.js'
import { fileRouter } from './files/file.routes.js'
import { taskRouter } from './performance/task.routes.js'
import { notificationRouter } from './notifications/notification.routes.js'
import { queryRouter } from './queries/query.routes.js'
import { auditRouter } from './audit/audit.routes.js'
import { reportRouter } from './reports/report.routes.js'
import { dashboardRouter } from './dashboard/dashboard.routes.js'
import { calendarRouter } from './calendar/calendar.routes.js'
import { settingsRouter } from './settings/settings.routes.js'
import { payrollRouter } from './payroll/payroll.routes.js'
import { reimbursementRouter } from './reimbursement/reimbursement.routes.js'
import { brandingRouter } from './branding/branding.routes.js'
import { assetRouter } from './assets/asset.routes.js'
import { departmentRouter } from './departments/department.routes.js'
import { employeeRouter } from './employees/employee.routes.js'
import { meRouter } from './me/me.routes.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'

export const createApp = () => {
  const app = express()

  // `trust proxy` matters for req.ip behind Nginx (TECH_STACK §66) — without
  // it every audited IP would be the proxy's.
  app.set('trust proxy', 1)

  app.use(helmet())
  app.use(
    cors({
      // An empty allowlist means same-origin only, which is the safe default
      // for production. Development sets CORS_ORIGINS explicitly.
      origin: env.corsOrigins.length > 0 ? env.corsOrigins : false,
      credentials: true,
    }),
  )
  // Request logging (TECH_STACK §51). Uses the same logger, so the redaction of
  // authorization headers and passwords applies here too.
  app.use(
    pinoHttp({
      logger,
      // Health checks would otherwise dominate the log at one line per probe.
      autoLogging: { ignore: (req: { url?: string }) => req.url === '/api/v1/health' },
      customLogLevel: (_req: unknown, res: { statusCode: number }, err: unknown) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  )

  app.use(express.json({ limit: '1mb' }))

  // Serve the API contract (TECH_STACK §53). Read per request rather than at
  // startup so an edit shows up without restarting in development; the file is
  // small and this is not a hot path.
  app.get('/api/v1/openapi.yaml', (_req, res) => {
    try {
      res.type('text/yaml').send(readFileSync(new URL('../../../docs/openapi.yaml', import.meta.url), 'utf8'))
    } catch {
      res.status(404).json({ success: false, message: 'Spec not found.', code: 'SPEC_NOT_FOUND' })
    }
  })

  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  app.use('/api/v1/auth', authRouter)
  app.use('/api/v1/me', meRouter)
  app.use('/api/v1/departments', departmentRouter)
  app.use('/api/v1/employees', employeeRouter)
  app.use('/api/v1/admins', adminRouter)
  app.use('/api/v1/shifts', shiftRouter)
  app.use('/api/v1/shift-assignments', shiftAssignmentRouter)
  app.use('/api/v1/office-locations', officeRouter)
  app.use('/api/v1/attendance-requests', attendanceRequestRouter)
  app.use('/api/v1/attendance', attendanceRouter)
  app.use('/api/v1/work-calendar', workCalendarRouter)
  app.use('/api/v1/leaves', leaveRouter)
  app.use('/api/v1/permissions', permissionRouter)
  app.use('/api/v1/wfh', wfhRouter)
  app.use('/api/v1/files', fileRouter)
  app.use('/api/v1/tasks', taskRouter)
  app.use('/api/v1/notifications', notificationRouter)
  app.use('/api/v1/queries', queryRouter)
  app.use('/api/v1/dashboard', dashboardRouter)
  app.use('/api/v1/audit-logs', auditRouter)
  app.use('/api/v1/reports', reportRouter)
  app.use('/api/v1/calendar', calendarRouter)
  app.use('/api/v1/settings', settingsRouter)
  app.use('/api/v1/payroll', payrollRouter)
  app.use('/api/v1/reimbursement', reimbursementRouter)
  // Reading is public on purpose: the sign-in page needs the logo (PRD §22a).
  app.use('/api/v1/branding', brandingRouter)
  app.use('/api/v1/assets', assetRouter)

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
