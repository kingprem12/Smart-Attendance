import cron from 'node-cron'
import { env } from '../config/env.js'
import { logger } from '../common/logger.js'
import { ORG_TIMEZONE } from '../common/time.js'
import { JOB_KEYS, withJobLock } from './lock.js'
import {
  runAttendanceFinalisation,
  runMonthlyLeaveAccrual,
  runCertificatePurge,
  runForgottenCheckoutReminder,
} from './jobs.js'

/**
 * Job schedule (D16): node-cron in-process, each run guarded by a Postgres
 * advisory lock so multiple instances cannot run the same job at once.
 *
 * Every expression is evaluated in the organisation timezone (D15) — a
 * "start of month" job must fire at midnight in Kolkata, not wherever the
 * server happens to run.
 */
const schedule = (name: string, expression: string, jobKey: number, run: () => Promise<unknown>) =>
  cron.schedule(
    expression,
    () => {
      void withJobLock(jobKey, async () => {
        const startedAt = Date.now()
        try {
          const result = await run()
          logger.info({ job: name, ms: Date.now() - startedAt, result }, 'Job finished')
        } catch (error) {
          // A failing job must never take the API process down with it.
          logger.error({ job: name, err: error }, 'Job failed')
        }
      })
    },
    { timezone: ORG_TIMEZONE },
  )

export const startScheduler = () => {
  if (env.NODE_ENV === 'test') return []

  const tasks = [
    // 00:05 on the 1st — the monthly leave credit, and the April reset (PRD §53a).
    schedule('casualLeaveAccrual', '5 0 1 * *', JOB_KEYS.casualLeaveAccrual, runMonthlyLeaveAccrual),

    // Every 15 minutes — reminders for shifts that ended over an hour ago
    // (PRD §39, §87). Frequent because the window is an hour, not a day.
    schedule('forgottenCheckout', '*/15 * * * *', JOB_KEYS.forgottenCheckout, runForgottenCheckoutReminder),

    // 01:00 daily — marks yesterday's unexplained working days ABSENT.
    schedule('attendanceFinalisation', '0 1 * * *', JOB_KEYS.attendanceFinalisation, runAttendanceFinalisation),

    // 02:00 daily — certificate retention purge (D28).
    schedule('certificatePurge', '0 2 * * *', JOB_KEYS.certificatePurge, runCertificatePurge),
  ]

  logger.info({ jobs: tasks.length, timezone: ORG_TIMEZONE }, 'Scheduler started')
  return tasks
}
