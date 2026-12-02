/**
 * Closes both connection pools when a test file finishes.
 *
 * Each test file gets its own module registry, so each one builds TWO Prisma
 * clients: the helper's, which most files disconnect themselves, and the
 * APP's, which nothing ever disconnected. Every file therefore leaked a pool
 * for the whole run, and across twenty-six files that ran past Postgres's
 * `max_connections` — surfacing as "sorry, too many clients already" in
 * whichever file happened to be running when the limit was reached. It looked
 * like a flake for weeks because the victim changed every run (2026-10-22).
 *
 * Registered through `setupFilesAfterEnv`, which is the only hook that runs
 * after the test framework exists and so can call `afterAll`.
 */
import { prisma as appPrisma } from '../src/database/prisma.js'
import { prisma as helperPrisma } from './helpers/db.js'

afterAll(async () => {
  await Promise.allSettled([
    appPrisma.$disconnect(),
    helperPrisma.$disconnect(),
    /**
     * A THIRD client: the scheduler's advisory-lock connection, created the
     * first time a file calls a job directly (scheduler, leave-policy and
     * employees all do). `closeJobLocks` says in its own comment that it is
     * for shutdown "and test teardown", and nothing was calling it — so every
     * such file leaked a connection for the rest of the run (2026-10-26).
     *
     * Imported HERE rather than at the top, and this is not style. This file
     * runs through `setupFilesAfterEnv`, so its imports are evaluated before
     * the test file is. `scheduler/lock.js` imports `config/env.js`, which
     * validates and CACHES the environment the moment it loads — so a static
     * import froze the environment before `push.test.ts` could set
     * `FCM_SERVICE_ACCOUNT_JSON`, and every test in that file failed with
     * push disabled. It passed locally only because the credential is also in
     * `.env`; CI has no `.env`, so CI is where it showed.
     */
    import('../src/scheduler/lock.js').then(({ closeJobLocks }) => closeJobLocks()),
  ])
})
