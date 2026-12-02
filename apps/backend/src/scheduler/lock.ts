import { PrismaClient } from '@prisma/client'
import { env } from '../config/env.js'
import { logger } from '../common/logger.js'

/**
 * Guards a scheduled job against concurrent runs (D16).
 *
 * TWO mechanisms, because neither alone is sufficient:
 *
 * 1. An in-process set, for overlap inside ONE instance. node-cron will fire
 *    again on schedule even if the previous run is still going, so a job that
 *    takes longer than its interval would otherwise overlap itself.
 *
 * 2. A Postgres advisory lock, for overlap ACROSS instances. Once the API runs
 *    on more than one node, every node's cron fires the same job.
 *
 * The advisory lock cannot cover case 1: advisory locks are held by the
 * *session*, and are re-entrant within it — the same connection re-acquires a
 * lock it already holds and returns true. The in-process set closes that hole.
 *
 * `pg_try_advisory_lock` returns immediately rather than queuing: if another
 * instance holds it, this run is skipped, which is what a periodic job wants.
 */
const running = new Set<number>()

/**
 * A dedicated, single-connection client for the lock statements.
 *
 * Advisory locks belong to the SESSION that took them, so `pg_try_advisory_lock`
 * and `pg_advisory_unlock` must run on the same connection. The application's
 * shared Prisma client pools connections and hands out whichever is free, so
 * the release could land on a different session than the acquire. Postgres then
 * has nothing to release there — `pg_advisory_unlock` returns false and logs a
 * warning — while the real lock stays held on the acquiring session until that
 * connection is recycled. The job is then skipped on every instance, every run,
 * until the process restarts: a job that crashes once stops running entirely.
 *
 * Capping this client at one connection makes the pairing structural rather
 * than a property of pool timing. The job body still runs against the shared
 * client, so nothing is serialised behind this connection except the two
 * lock statements themselves.
 */
const lockClientUrl = () => {
  const url = new URL(env.DATABASE_URL)
  url.searchParams.set('connection_limit', '1')
  return url.toString()
}

let lockClient: PrismaClient | undefined
const locks = () => (lockClient ??= new PrismaClient({ datasourceUrl: lockClientUrl() }))

const release = async (jobKey: number) => {
  // Releasing must never replace the job's own failure: a job that threw has to
  // surface *its* error to the caller, not an error from the cleanup after it.
  try {
    const rows = await locks().$queryRaw<{ released: boolean }[]>`
      SELECT pg_advisory_unlock(${jobKey}::bigint) AS released`
    if (!rows[0]?.released) {
      logger.error({ jobKey }, 'Advisory lock was not held at release; this job may stay blocked')
    }
  } catch (error) {
    logger.error({ err: error, jobKey }, 'Failed to release advisory lock')
  }
}

export const withJobLock = async <T>(jobKey: number, run: () => Promise<T>): Promise<T | null> => {
  if (running.has(jobKey)) {
    logger.debug({ jobKey }, 'Job skipped: already running in this process')
    return null
  }

  const rows = await locks().$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_lock(${jobKey}::bigint) AS locked`
  if (!rows[0]?.locked) {
    logger.debug({ jobKey }, 'Job skipped: lock held by another instance')
    return null
  }

  running.add(jobKey)
  try {
    return await run()
  } finally {
    running.delete(jobKey)
    await release(jobKey)
  }
}

/** Closes the lock connection. For graceful shutdown and test teardown. */
export const closeJobLocks = async () => {
  await lockClient?.$disconnect()
  lockClient = undefined
}

/** Stable keys so the same job always contends for the same lock. */
export const JOB_KEYS = {
  casualLeaveAccrual: 1001,
  forgottenCheckout: 1002,
  attendanceFinalisation: 1003,
  certificatePurge: 1004,
} as const
