import bcrypt from 'bcryptjs'
import type { AdminRole, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { revokeAllSessions } from '../auth/auth.service.js'
import { paginate, skipTake } from '../common/pagination.js'
import type { AuthSubject } from '../middleware/authenticate.js'

type AdminRow = Prisma.AdminGetPayload<{ include: { department: true } }>

const view = (admin: AdminRow) => ({
  id: admin.id,
  name: admin.name,
  email: admin.email,
  role: admin.role,
  departmentId: admin.departmentId,
  department: admin.department ? { id: admin.department.id, name: admin.department.name } : null,
  isActive: admin.isActive,
  removedAt: admin.removedAt,
  lastLoginAt: admin.lastLoginAt,
})

/**
 * Counts Super Admins who can still log in.
 *
 * DENDO currently operates with a SINGLE Super Admin, which makes this the
 * guard that prevents locking the organisation out of admin management
 * entirely — there is no self-service recovery path for the last one (D41).
 */
const activeSuperAdminCount = (tx: Prisma.TransactionClient = prisma) =>
  tx.admin.count({ where: { role: 'SUPER_ADMIN', isActive: true, removedAt: null } })

const assertNotLastSuperAdmin = async (
  admin: { id: string; role: AdminRole; isActive: boolean; removedAt: Date | null },
  action: 'remove' | 'demote',
) => {
  if (admin.role !== 'SUPER_ADMIN' || !admin.isActive || admin.removedAt) return
  const remaining = await activeSuperAdminCount()
  if (remaining <= 1) {
    throw conflict(
      'LAST_SUPER_ADMIN',
      action === 'remove'
        ? 'This is the only Super Admin. Create another before removing this account.'
        : 'This is the only Super Admin. Create another before changing this role.',
    )
  }
}

export const listAdmins = async (query: {
  page: number
  pageSize: number
  role?: AdminRole
  includeRemoved: boolean
}) => {
  const where: Prisma.AdminWhereInput = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.includeRemoved ? {} : { removedAt: null }),
  }
  const [rows, total] = await Promise.all([
    prisma.admin.findMany({
      where,
      include: { department: true },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.admin.count({ where }),
  ])
  return paginate(rows.map(view), total, query.page, query.pageSize)
}

export const createAdmin = async (
  subject: AuthSubject,
  input: { name: string; email: string; password: string; role: AdminRole; departmentId?: string },
) => {
  // Unique among NON-REMOVED admins only (OQ-12): removal is soft, so a
  // departed admin must not occupy their address forever.
  const existing = await prisma.admin.findFirst({
    where: { email: input.email, removedAt: null },
  })
  if (existing) throw conflict('ADMIN_EMAIL_TAKEN', 'An active admin already uses this email.')

  if (input.departmentId) {
    const department = await prisma.department.findUnique({ where: { id: input.departmentId } })
    if (!department) throw unprocessable('DEPARTMENT_NOT_FOUND', 'The selected department does not exist.')
    if (department.status !== 'ACTIVE') {
      throw unprocessable('DEPARTMENT_INACTIVE', 'Cannot scope an admin to an inactive department.')
    }
  }

  const passwordHash = await bcrypt.hash(input.password, 10)
  return prisma.$transaction(async (tx) => {
    const created = await tx.admin.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        role: input.role,
        departmentId: input.departmentId ?? null,
      },
      include: { department: true },
    })
    await recordAudit(
      subject,
      {
        action: 'admin.create',
        entityType: 'Admin',
        entityId: created.id,
        afterData: { email: input.email, role: input.role, departmentId: input.departmentId ?? null },
      },
      tx,
    )
    return view(created)
  })
}

export const updateAdmin = async (
  subject: AuthSubject,
  adminId: string,
  input: { name?: string; role?: AdminRole; departmentId?: string | null; password?: string },
) => {
  const before = await prisma.admin.findUnique({ where: { id: adminId } })
  if (!before) throw notFound('ADMIN_NOT_FOUND', 'Admin not found.')
  if (before.removedAt) throw conflict('ADMIN_REMOVED', 'This admin account has been removed.')

  const roleChanged = input.role !== undefined && input.role !== before.role
  if (roleChanged && input.role !== 'SUPER_ADMIN') {
    await assertNotLastSuperAdmin(before, 'demote')
  }

  // Resolve the department the account will END UP with, so the role/department
  // pairing is validated against the final state rather than the request alone.
  const nextRole = input.role ?? before.role
  const nextDepartmentId =
    input.departmentId !== undefined ? input.departmentId : before.departmentId
  if (nextRole === 'DEPARTMENT_ADMIN' && !nextDepartmentId) {
    throw unprocessable('DEPARTMENT_REQUIRED', 'A Department Admin must have a department.')
  }
  const effectiveDepartmentId = nextRole === 'DEPARTMENT_ADMIN' ? nextDepartmentId : null

  if (effectiveDepartmentId) {
    const department = await prisma.department.findUnique({ where: { id: effectiveDepartmentId } })
    if (!department) throw unprocessable('DEPARTMENT_NOT_FOUND', 'The selected department does not exist.')
    if (department.status !== 'ACTIVE') {
      throw unprocessable('DEPARTMENT_INACTIVE', 'Cannot scope an admin to an inactive department.')
    }
  }

  const departmentChanged = effectiveDepartmentId !== before.departmentId

  return prisma.$transaction(async (tx) => {
    const updated = await tx.admin.update({
      where: { id: adminId },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.role ? { role: input.role } : {}),
        departmentId: effectiveDepartmentId,
        ...(input.password ? { passwordHash: await bcrypt.hash(input.password, 10) } : {}),
      },
      include: { department: true },
    })

    // A change to role, department scope, or password ends existing sessions
    // (D42). The access token carries no role — it is re-read per request — so
    // this is not closing a privilege hole; it is making sure someone demoted
    // mid-session is actually signed out rather than silently losing abilities.
    if (roleChanged || departmentChanged || input.password) {
      await revokeAllSessions('ADMIN', adminId, tx)
    }

    await recordAudit(
      subject,
      {
        action: 'admin.update',
        entityType: 'Admin',
        entityId: adminId,
        beforeData: { role: before.role, departmentId: before.departmentId, name: before.name },
        afterData: {
          role: updated.role,
          departmentId: updated.departmentId,
          name: updated.name,
          // Never the password itself — only that it changed.
          passwordChanged: Boolean(input.password),
          sessionsRevoked: roleChanged || departmentChanged || Boolean(input.password),
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(updated)
  })
}

/**
 * Soft removal (PRD §95). Access is revoked; the account row and every audit
 * entry it produced remain, so historical administrative actions stay
 * attributable.
 */
export const removeAdmin = async (subject: AuthSubject, adminId: string) => {
  const admin = await prisma.admin.findUnique({ where: { id: adminId } })
  if (!admin) throw notFound('ADMIN_NOT_FOUND', 'Admin not found.')
  if (admin.removedAt) throw conflict('ALREADY_REMOVED', 'This admin account is already removed.')

  if (subject.id === adminId) {
    throw conflict('CANNOT_REMOVE_SELF', 'You cannot remove your own admin account.')
  }
  await assertNotLastSuperAdmin(admin, 'remove')

  await prisma.$transaction(async (tx) => {
    await tx.admin.update({
      where: { id: adminId },
      data: { isActive: false, removedAt: new Date() },
    })
    await revokeAllSessions('ADMIN', adminId, tx)
    await recordAudit(
      subject,
      {
        action: 'admin.remove',
        entityType: 'Admin',
        entityId: adminId,
        beforeData: { role: admin.role, email: admin.email, isActive: true },
        afterData: { isActive: false, removed: true },
      },
      tx,
    )
  })
}
