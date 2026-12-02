import type { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import type { AdminRole } from '@prisma/client'
import { env } from '../config/env.js'
import { prisma } from '../database/prisma.js'
import { unauthorized } from '../common/errors.js'

export type SubjectType = 'EMPLOYEE' | 'ADMIN'

export interface AuthSubject {
  id: string
  type: SubjectType
  /** Present only for admins. */
  role?: AdminRole
  /** Present only for DEPARTMENT_ADMIN. */
  departmentId?: string | null
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      subject?: AuthSubject
    }
  }
}

export interface AccessTokenPayload {
  sub: string
  subjectType: SubjectType
}

/**
 * Verifies the access token AND re-checks the subject against the database on
 * every request.
 *
 * The database round-trip is deliberate. A terminated employee must lose access
 * immediately (PRD §6.5), and a token issued minutes ago would otherwise remain
 * valid until it expired. Revoking the refresh token alone is not sufficient,
 * because the access token outlives it.
 */
export const authenticate = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) throw unauthorized()

    let payload: AccessTokenPayload
    try {
      payload = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET) as AccessTokenPayload
    } catch {
      throw unauthorized('INVALID_TOKEN', 'Your session is no longer valid.')
    }

    if (payload.subjectType === 'EMPLOYEE') {
      const employee = await prisma.employee.findUnique({
        where: { id: payload.sub },
        select: { id: true, status: true },
      })
      if (!employee) throw unauthorized('INVALID_TOKEN', 'Your session is no longer valid.')
      if (employee.status !== 'ACTIVE') {
        throw unauthorized('EMPLOYEE_INACTIVE', 'This account is no longer active.')
      }
      req.subject = { id: employee.id, type: 'EMPLOYEE' }
    } else {
      const admin = await prisma.admin.findUnique({
        where: { id: payload.sub },
        select: { id: true, role: true, departmentId: true, isActive: true, removedAt: true },
      })
      if (!admin) throw unauthorized('INVALID_TOKEN', 'Your session is no longer valid.')
      if (!admin.isActive || admin.removedAt) {
        throw unauthorized('ADMIN_INACTIVE', 'This account is no longer active.')
      }
      req.subject = {
        id: admin.id,
        type: 'ADMIN',
        role: admin.role,
        departmentId: admin.departmentId,
      }
    }
    next()
  } catch (error) {
    next(error)
  }
}
