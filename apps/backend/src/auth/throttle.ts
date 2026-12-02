import { prisma } from '../database/prisma.js'
import { tooManyRequests } from '../common/errors.js'
import { logger } from '../common/logger.js'
import { SETTING_DEFAULTS } from '../settings/settings.service.js'

/**
 * Limits on failed sign-in attempts (decided 2026-10-12).
 *
 * Without them the login endpoints could be asked to check passwords without
 * end. Two counters, because they stop different things:
 *
 *  - per ADDRESS: one machine working through many accounts
 *  - per ACCOUNT: many machines working on one account
 *
 * Only failures count. Every employee at the office arrives from the same
 * public address, so counting successful sign-ins would lock the building out
 * every morning.
 *
 * The limits are settings, not constants (TECHNICAL_DESIGN §5.7).
 */

const KEYS = [
  'loginMaxFailuresPerAddress', 'loginAddressWindowMinutes',
  'loginMaxFailuresPerAccount', 'loginAccountLockMinutes',
] as const

const readPolicy = async () => {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: [...KEYS] } } })
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  const read = (key: (typeof KEYS)[number]) => (stored[key] as number | undefined) ?? SETTING_DEFAULTS[key]
  return {
    address: { max: read('loginMaxFailuresPerAddress'), minutes: read('loginAddressWindowMinutes') },
    account: { max: read('loginMaxFailuresPerAccount'), minutes: read('loginAccountLockMinutes') },
  }
}

const addressKey = (ipAddress: string | undefined) => `ip:${ipAddress ?? 'unknown'}`
const accountKey = (email: string) => `acct:${email}`

/**
 * Refuses the attempt outright while either counter is locked.
 *
 * Checked BEFORE the password, and the answer is the same whether or not the
 * password would have been right — otherwise a locked account would still
 * confirm a correct guess.
 *
 * And checked AGAIN after a password matches, before anything is issued. A
 * burst of parallel guesses all pass the first check before any of them has
 * failed; the second is what stops the guesses behind the limit from being
 * answered, right or wrong.
 */
export const assertSignInAllowed = async (email: string, ipAddress: string | undefined, now = new Date()) => {
  const rows = await prisma.loginThrottle.findMany({
    where: { key: { in: [addressKey(ipAddress), accountKey(email)] }, lockedUntil: { gt: now } },
    select: { lockedUntil: true },
  })
  if (rows.length === 0) return

  const until = Math.max(...rows.map((row) => row.lockedUntil!.getTime()))
  const minutes = Math.max(1, Math.ceil((until - now.getTime()) / 60_000))
  // One message for both locks. Saying which one tripped would tell a caller
  // whether the address or the account is the thing being watched.
  throw tooManyRequests(
    'TOO_MANY_ATTEMPTS',
    `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
  )
}

/**
 * Adds one failure to a counter and reports whether it is now locked.
 *
 * ONE statement, so the count is atomic. Reading the row and writing it back
 * were two steps at first, and a burst of parallel guesses all read the same
 * "0 so far" and each wrote "1" — a hundred attempts counted as one, which is
 * precisely the traffic a limiter exists for.
 *
 * A failure after the window has passed starts a new run. A locked row is
 * left as it is, so hammering a locked account does not extend the lock.
 */
const bump = async (key: string, limit: { max: number; minutes: number }, now: Date) => {
  const windowStart = new Date(now.getTime() - limit.minutes * 60_000)
  const lockUntil = new Date(now.getTime() + limit.minutes * 60_000)
  const rows = await prisma.$queryRaw<{ lockedUntil: Date | null }[]>`
    INSERT INTO "LoginThrottle" AS t ("key", "failures", "windowStartedAt", "lockedUntil", "updatedAt")
    VALUES (${key}, 1, ${now}, NULL, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = CASE
        WHEN t."lockedUntil" > ${now} THEN t."failures"
        WHEN t."windowStartedAt" <= ${windowStart} THEN 1
        ELSE t."failures" + 1 END,
      "windowStartedAt" = CASE
        WHEN t."lockedUntil" > ${now} THEN t."windowStartedAt"
        WHEN t."windowStartedAt" <= ${windowStart} THEN ${now}
        ELSE t."windowStartedAt" END,
      "lockedUntil" = CASE
        WHEN t."lockedUntil" > ${now} THEN t."lockedUntil"
        WHEN t."windowStartedAt" > ${windowStart} AND t."failures" + 1 >= ${limit.max} THEN ${lockUntil}
        ELSE NULL END,
      "updatedAt" = ${now}
    RETURNING "lockedUntil"`
  const lockedUntil = rows[0]?.lockedUntil ?? null
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime()
}

/**
 * Counts THIS attempt against the account, BEFORE the password is checked, and
 * reports whether the account is now locked.
 *
 * This is the fix for the parallel-burst hole (security review, 2026-10-14).
 * The count used to happen only after a failed bcrypt, so a burst of parallel
 * guesses all passed the up-front lock check before any of them recorded a
 * failure, and every one got its guess. The row-level lock on the INSERT ...
 * ON CONFLICT serialises concurrent calls, so each sees the previous
 * increment: the attempt that reaches the limit sets the lock, and every
 * attempt behind it — concurrent or not — is turned away before bcrypt runs.
 *
 * The account, not the address: see recordAddressFailure for why the address
 * is counted differently.
 */
export const recordAccountAttempt = async (email: string, now = new Date()) => {
  const policy = await readPolicy()
  const key = accountKey(email)
  const windowStart = new Date(now.getTime() - policy.account.minutes * 60_000)
  const lockUntil = new Date(now.getTime() + policy.account.minutes * 60_000)
  // The decision is made INSIDE the ON CONFLICT DO UPDATE, which runs under
  // the row lock and sees the latest committed count — unlike a snapshot read,
  // which concurrent attempts can each find stale. The counter is allowed to
  // climb past the limit so the comparison stays meaningful: the first `max`
  // attempts in the window proceed to the password check, and every attempt
  // beyond that — the rest of a parallel burst, or a later request — is
  // refused here before bcrypt. The attempt that reaches `max` proceeds (so an
  // employee who mistypes up to the limit then gets it right still gets in)
  // and sets the lock; hammering does not extend it, because an existing
  // lockedUntil is kept rather than overwritten.
  const rows = await prisma.$queryRaw<{ refuse: boolean }[]>`
    INSERT INTO "LoginThrottle" AS t ("key", "failures", "windowStartedAt", "lockedUntil", "updatedAt")
    VALUES (${key}, 1, ${now}, NULL, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "failures" = CASE
        WHEN t."windowStartedAt" <= ${windowStart} THEN 1
        ELSE t."failures" + 1 END,
      "windowStartedAt" = CASE
        WHEN t."windowStartedAt" <= ${windowStart} THEN ${now}
        ELSE t."windowStartedAt" END,
      "lockedUntil" = CASE
        WHEN t."windowStartedAt" <= ${windowStart}
          THEN (CASE WHEN 1 >= ${policy.account.max} THEN ${lockUntil} ELSE NULL END)
        WHEN t."failures" + 1 >= ${policy.account.max}
          THEN COALESCE(t."lockedUntil", ${lockUntil})
        ELSE NULL END,
      "updatedAt" = ${now}
    RETURNING ("failures" > ${policy.account.max}) AS "refuse"`
  return rows[0]?.refuse ?? false
}
/**
 * Counts a FAILED attempt against the address only (the account was already
 * counted up front by recordAccountAttempt).
 *
 * Failure only, and never reserved up front like the account, because every
 * employee at the office shares one public address: counting a successful
 * sign-in — or reserving before the password is known — would lock the
 * building out on an ordinary morning. The address limit is deliberately loose
 * and exists for distributed guessing, not for bursts against one account.
 */
export const recordAddressFailure = async (email: string, ipAddress: string | undefined, now = new Date()) => {
  const policy = await readPolicy()
  const addressLocked = await bump(addressKey(ipAddress), policy.address, now)

  if (addressLocked) {
    // The address is logged; the email is not — it may be a real person's, and
    // a lock is not evidence they did anything.
    logger.warn({ ipAddress }, 'Sign-in attempts locked for an address')
  }

  // Rows are only useful for as long as a window lasts. Clearing day-old ones
  // here keeps the table from growing without a scheduled job of its own.
  await prisma.loginThrottle.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - 24 * 3_600_000) } },
  })
}

/**
 * A correct password ends the run of failures on that account.
 *
 * Unconditional: if the account was already locked when this attempt arrived,
 * the gate refused it before the password was ever checked, so reaching here
 * means it was not pre-locked and clearing is right — including when this very
 * attempt was the one that tipped the count to the limit (a legitimate
 * employee who mistypes up to the limit and then gets it right).
 *
 * The address counter is deliberately left alone: one person signing in
 * successfully says nothing about the other attempts from the same address.
 */
export const recordSignInSuccess = async (email: string) => {
  await prisma.loginThrottle.deleteMany({ where: { key: accountKey(email) } })
}
