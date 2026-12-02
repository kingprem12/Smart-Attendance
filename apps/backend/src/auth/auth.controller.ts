import type { Request, Response } from 'express'
import { prisma } from '../database/prisma.js'
import { notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import * as authService from './auth.service.js'

const context = (req: Request) => ({
  userAgent: req.headers['user-agent'],
  ipAddress: req.ip,
})

/** Public shape of an employee. passwordHash is never included. */
const employeeView = (employee: {
  id: string
  employeeCode: string
  firstName: string
  lastName: string
  email: string
  type: string
  status: string
  designation: string | null
  joiningDate: Date
  mobileNumber: string | null
}) => ({
  id: employee.id,
  employeeCode: employee.employeeCode,
  firstName: employee.firstName,
  lastName: employee.lastName,
  email: employee.email,
  type: employee.type,
  status: employee.status,
  designation: employee.designation,
  joiningDate: employee.joiningDate.toISOString().slice(0, 10),
  mobileNumber: employee.mobileNumber,
})

export const employeeLogin = async (req: Request, res: Response) => {
  const { email, password } = req.body
  const { tokens } = await authService.loginEmployee(email, password, context(req))
  res.json(tokens)
}

export const adminLogin = async (req: Request, res: Response) => {
  const { email, password } = req.body
  const { admin, tokens } = await authService.loginAdmin(email, password, context(req))
  await recordAudit(
    { id: admin.id, type: 'ADMIN', role: admin.role, departmentId: admin.departmentId },
    { action: 'auth.admin_login', entityType: 'Admin', entityId: admin.id, ...context(req) },
  )
  res.json(tokens)
}

export const login = async (req: Request, res: Response) => {
  const { email, password, as } = req.body
  const result = await authService.login(email, password, context(req), as)
  if ('accountChoice' in result) {
    res.json({ accountChoice: result.accountChoice })
    return
  }
  if ('admin' in result && result.admin) {
    const { admin } = result
    await recordAudit(
      { id: admin.id, type: 'ADMIN', role: admin.role, departmentId: admin.departmentId },
      { action: 'auth.admin_login', entityType: 'Admin', entityId: admin.id, ...context(req) },
    )
  }
  res.json(result.tokens)
}

export const refresh = async (req: Request, res: Response) => {
  const tokens = await authService.refreshSession(req.body.refreshToken, context(req))
  res.json(tokens)
}

export const logout = async (req: Request, res: Response) => {
  const presented = req.body?.refreshToken
  if (presented) await authService.revokeRefreshToken(presented)
  res.status(204).send()
}

export const me = async (req: Request, res: Response) => {
  const subject = req.subject!
  if (subject.type === 'EMPLOYEE') {
    const employee = await prisma.employee.findUnique({
      where: { id: subject.id },
      include: {
        departmentHistory: {
          where: { effectiveTo: null },
          include: { department: true },
          take: 1,
        },
      },
    })
    if (!employee) throw notFound()
    const current = employee.departmentHistory[0]
    res.json({
      ...employeeView(employee),
      // Resolved from the open temporal assignment — the employee row itself
      // carries no departmentId, so history cannot be rewritten by a transfer.
      currentDepartment: current
        ? { id: current.department.id, name: current.department.name, status: current.department.status }
        : null,
    })
    return
  }

  const admin = await prisma.admin.findUnique({
    where: { id: subject.id },
    include: { department: true },
  })
  if (!admin) throw notFound()
  res.json({
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: admin.role,
    departmentId: admin.departmentId,
    department: admin.department ? { id: admin.department.id, name: admin.department.name } : null,
    isActive: admin.isActive,
    lastLoginAt: admin.lastLoginAt,
  })
}
