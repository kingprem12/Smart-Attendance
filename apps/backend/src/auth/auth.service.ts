import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt, { type SignOptions } from 'jsonwebtoken'
import type { Prisma } from '@prisma/client'
import { env } from '../config/env.js'
import { prisma } from '../database/prisma.js'
import { tooManyRequests, unauthorized } from '../common/errors.js'
import type { SubjectType } from '../middleware/authenticate.js'
import {
  assertSignInAllowed, recordAccountAttempt, recordAddressFailure, recordSignInSuccess,
} from './throttle.js'

/**
 * Refresh tokens are stored as SHA-256 hashes, never in the clear. A database
 * leak must not hand over usable sessions — the same reasoning that makes us
 * bcrypt passwords. SHA-256 rather than bcrypt is appropriate here because the
 * token is 256 bits of entropy we generated, not a guessable human secret.
 */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

const signAccessToken = (sub: string, subjectType: SubjectType) =>
  jwt.sign({ sub, subjectType }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL,
  } as SignOptions)

/** Refresh TTL is expressed like "30d"; convert to an absolute expiry. */
const refreshExpiryDate = () => {
  const match = /^(\d+)([smhd])$/.exec(env.JWT_REFRESH_TTL)
  if (!match) throw new Error(`Unsupported JWT_REFRESH_TTL: ${env.JWT_REFRESH_TTL}`)
  const value = Number(match[1])
  const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as 's' | 'm' | 'h' | 'd']
  return new Date(Date.now() + value * unitMs)
}

const accessTtlSeconds = () => {
  const match = /^(\d+)([smhd])$/.exec(env.JWT_ACCESS_TTL)
  if (!match) return 900
  const value = Number(match[1])
  const unitS = { s: 1, m: 60, h: 3600, d: 86_400 }[match[2] as 's' | 'm' | 'h' | 'd']
  return value * unitS
}

export interface AuthTokens {
  accessToken: string
  refreshToken: string
  expiresIn: number
  subjectType: SubjectType
}

const issueTokens = async (
  subjectId: string,
  subjectType: SubjectType,
  context: { userAgent?: string; ipAddress?: string },
  tx: Prisma.TransactionClient = prisma,
  replacesTokenId?: string,
): Promise<AuthTokens> => {
  const refreshToken = randomBytes(48).toString('base64url')
  const created = await tx.refreshToken.create({
    data: {
      subjectType: subjectType === 'EMPLOYEE' ? 'EMPLOYEE' : 'ADMIN',
      employeeId: subjectType === 'EMPLOYEE' ? subjectId : null,
      adminId: subjectType === 'ADMIN' ? subjectId : null,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshExpiryDate(),
      userAgent: context.userAgent ?? null,
      ipAddress: context.ipAddress ?? null,
    },
  })
  if (replacesTokenId) {
    await tx.refreshToken.update({
      where: { id: replacesTokenId },
      data: { revokedAt: new Date(), replacedById: created.id },
    })
  }
  return {
    accessToken: signAccessToken(subjectId, subjectType),
    refreshToken,
    expiresIn: accessTtlSeconds(),
    subjectType,
  }
}

/**
 * A single generic failure for "no such account" and "wrong password".
 * Distinguishing them would let an unauthenticated caller enumerate valid
 * email addresses.
 */
const invalidCredentials = () =>
  unauthorized('INVALID_CREDENTIALS', 'Email or password is incorrect.')

/**
 * A hash that matches no password, compared against when an email has no
 * account.
 *
 * Without it an unknown email returns at once while a known one spends ~70 ms
 * in bcrypt, and the response TIME says which addresses are real even though
 * the response body does not. Same cost factor as real accounts, or the
 * difference would still show.
 */
const NO_ACCOUNT_HASH = bcrypt.hashSync(randomBytes(24).toString('hex'), 10)

/** True only for a real account whose password matches; always costs one compare. */
const passwordMatches = async (password: string, passwordHash: string | undefined) => {
  const ok = await bcrypt.compare(password, passwordHash ?? NO_ACCOUNT_HASH)
  return ok && passwordHash !== undefined
}

type SignInContext = { userAgent?: string; ipAddress?: string }

/**
 * The throttle gate every sign-in passes before its password is checked.
 *
 * Two steps, both before bcrypt: refuse if either counter is already locked,
 * then count this attempt against the account and refuse if that count has now
 * reached the limit. Counting up front is what bounds a burst of parallel
 * guesses — the row lock serialises them, so the ones past the limit are
 * turned away here rather than each getting a bcrypt (security review,
 * 2026-10-14). The address counter is left to the failure path, so a busy
 * office does not lock itself.
 */
const guardSignIn = async (email: string, ipAddress: string | undefined) => {
  await assertSignInAllowed(email, ipAddress)
  const accountLocked = await recordAccountAttempt(email)
  if (accountLocked) {
    // The same message both locks share, so this reveals nothing the up-front
    // check would not have.
    throw tooManyRequests(
      'TOO_MANY_ATTEMPTS',
      'Too many failed sign-in attempts. Try again later.',
    )
  }
}

// findFirst, not findUnique: email is unique only among non-terminated
// employees (D38). Newest-first means a rehire's current record wins, while a
// terminated-only match still reaches the inactive branch rather than silently
// reading as "no such account".
const findEmployee = (email: string) =>
  prisma.employee.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } })

// Likewise for admins: unique only among non-removed ones (OQ-12). Newest-first
// so a re-created account wins.
const findAdmin = (email: string) =>
  prisma.admin.findFirst({
    where: { email },
    orderBy: [{ removedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
  })

const signInEmployee = async (employee: { id: string }, context: SignInContext) => {
  await prisma.employee.update({ where: { id: employee.id }, data: { lastLoginAt: new Date() } })
  return issueTokens(employee.id, 'EMPLOYEE', context)
}

const signInAdmin = async (admin: { id: string }, context: SignInContext) => {
  await prisma.admin.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } })
  return issueTokens(admin.id, 'ADMIN', context)
}

export const loginEmployee = async (email: string, password: string, context: SignInContext) => {
  await guardSignIn(email, context.ipAddress)
  const employee = await findEmployee(email)
  if (!(await passwordMatches(password, employee?.passwordHash)) || !employee) {
    await recordAddressFailure(email, context.ipAddress)
    throw invalidCredentials()
  }
  // A correct password clears the account attempts counted above.
  await recordSignInSuccess(email)

  // Checked AFTER the password so an attacker cannot use the status response
  // to confirm an address exists (PRD §6.5).
  if (employee.status !== 'ACTIVE') {
    throw unauthorized('EMPLOYEE_INACTIVE', 'This account is no longer active.')
  }
  return { employee, tokens: await signInEmployee(employee, context) }
}

export const loginAdmin = async (email: string, password: string, context: SignInContext) => {
  await guardSignIn(email, context.ipAddress)
  const admin = await findAdmin(email)
  if (!(await passwordMatches(password, admin?.passwordHash)) || !admin) {
    await recordAddressFailure(email, context.ipAddress)
    throw invalidCredentials()
  }
  await recordSignInSuccess(email)

  if (!admin.isActive || admin.removedAt) {
    throw unauthorized('ADMIN_INACTIVE', 'This account is no longer active.')
  }
  return { admin, tokens: await signInAdmin(admin, context) }
}

/**
 * One sign-in for both kinds of account (decided 2026-10-10).
 *
 * The website has a single login page on one domain, so the caller does not
 * say whether they are an admin or an employee — the credentials do. Admins
 * and employees remain separate accounts in separate tables (D10); this only
 * looks in both.
 *
 * One person can hold both: an HR admin who also checks in as an employee. If
 * the same email and password open an active account of each kind, nothing is
 * issued until the caller says which they want (`as`), and the answer names
 * the choices. That is only ever revealed to someone who already proved they
 * know the password.
 *
 * Both tables are always searched and both hashes always compared, so neither
 * the response nor its timing says which kind of account an email belongs to,
 * or whether it belongs to one at all.
 */
export const login = async (
  email: string,
  password: string,
  context: SignInContext,
  as?: SubjectType,
) => {
  await guardSignIn(email, context.ipAddress)

  const [employee, admin] = await Promise.all([findEmployee(email), findAdmin(email)])
  const [employeeMatches, adminMatches] = await Promise.all([
    passwordMatches(password, employee?.passwordHash),
    passwordMatches(password, admin?.passwordHash),
  ])
  if (!employeeMatches && !adminMatches) {
    await recordAddressFailure(email, context.ipAddress)
    throw invalidCredentials()
  }
  await recordSignInSuccess(email)

  const employeeOpen = employeeMatches && employee?.status === 'ACTIVE' ? employee : null
  const adminOpen = adminMatches && admin?.isActive && !admin.removedAt ? admin : null

  // After the password, for the same reason as above: only someone who knows
  // it learns the account exists but is closed.
  if (!employeeOpen && !adminOpen) {
    throw unauthorized('ACCOUNT_INACTIVE', 'This account is no longer active.')
  }

  if (employeeOpen && adminOpen && !as) {
    return { accountChoice: ['ADMIN', 'EMPLOYEE'] as SubjectType[] }
  }

  // `as` only ever picks between two accounts that both opened. It cannot
  // reach an account the password did not match.
  if (adminOpen && (!employeeOpen || as === 'ADMIN')) {
    return { admin: adminOpen, tokens: await signInAdmin(adminOpen, context) }
  }
  return { employee: employeeOpen!, tokens: await signInEmployee(employeeOpen!, context) }
}

/**
 * Rotates the refresh token: the presented token is revoked and a new one
 * issued, chained via replacedById. Presenting an already-revoked token is
 * therefore detectable as replay.
 */
export const refreshSession = async (
  presentedToken: string,
  context: { userAgent?: string; ipAddress?: string },
): Promise<AuthTokens> => {
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(presentedToken) },
  })
  const invalid = () => unauthorized('INVALID_REFRESH_TOKEN', 'Your session has expired.')

  if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) throw invalid()

  // Re-verify the subject is still permitted — a token issued before
  // termination must not be exchangeable afterwards.
  if (stored.subjectType === 'EMPLOYEE') {
    const employee = await prisma.employee.findUnique({
      where: { id: stored.employeeId! },
      select: { status: true },
    })
    if (!employee || employee.status !== 'ACTIVE') throw invalid()
  } else {
    const admin = await prisma.admin.findUnique({
      where: { id: stored.adminId! },
      select: { isActive: true, removedAt: true },
    })
    if (!admin || !admin.isActive || admin.removedAt) throw invalid()
  }

  const subjectId = (stored.employeeId ?? stored.adminId)!
  const subjectType: SubjectType = stored.subjectType === 'EMPLOYEE' ? 'EMPLOYEE' : 'ADMIN'

  return prisma.$transaction((tx) =>
    issueTokens(subjectId, subjectType, context, tx, stored.id),
  )
}

export const revokeRefreshToken = async (presentedToken: string) => {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(presentedToken), revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

/**
 * Kills every live session for a subject. Called on termination (PRD §6.5) and
 * admin removal (PRD §95), inside the same transaction as the status change so
 * access cannot survive a partial failure.
 */
export const revokeAllSessions = async (
  subjectType: SubjectType,
  subjectId: string,
  tx: Prisma.TransactionClient = prisma,
) => {
  await tx.refreshToken.updateMany({
    where:
      subjectType === 'EMPLOYEE'
        ? { employeeId: subjectId, revokedAt: null }
        : { adminId: subjectId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}
