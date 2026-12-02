import type { ActorType, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import type { AuthSubject } from '../middleware/authenticate.js'

export interface AuditInput {
  action: string
  entityType: string
  entityId?: string | null
  beforeData?: Prisma.InputJsonValue | null
  afterData?: Prisma.InputJsonValue | null
  ipAddress?: string | null
  userAgent?: string | null
}

/**
 * Writes an audit record (PRD §96–§97).
 *
 * The acting admin's name and email are SNAPSHOTTED alongside the foreign key,
 * so the trail stays readable after the admin account is removed (PRD §95).
 *
 * Pass `tx` to enrol the audit write in the caller's transaction. Auditing a
 * change that then rolls back would be worse than not auditing it, so anything
 * that mutates state should do both in one transaction.
 */
export const recordAudit = async (
  subject: AuthSubject | { type: 'SYSTEM' },
  input: AuditInput,
  tx: Prisma.TransactionClient = prisma,
) => {
  let actorType: ActorType = 'SYSTEM'
  let actorAdminId: string | null = null
  let actorNameSnapshot: string | null = null
  let actorEmailSnapshot: string | null = null

  if (subject.type === 'ADMIN') {
    actorType = 'ADMIN'
    actorAdminId = subject.id
    const admin = await tx.admin.findUnique({
      where: { id: subject.id },
      select: { name: true, email: true },
    })
    actorNameSnapshot = admin?.name ?? null
    actorEmailSnapshot = admin?.email ?? null
  } else if (subject.type === 'EMPLOYEE') {
    actorType = 'EMPLOYEE'
    const employee = await tx.employee.findUnique({
      where: { id: subject.id },
      select: { firstName: true, lastName: true, email: true },
    })
    actorNameSnapshot = employee ? `${employee.firstName} ${employee.lastName}` : null
    actorEmailSnapshot = employee?.email ?? null
  }

  await tx.auditLog.create({
    data: {
      actorType,
      actorAdminId,
      actorNameSnapshot,
      actorEmailSnapshot,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      beforeData: input.beforeData ?? undefined,
      afterData: input.afterData ?? undefined,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    },
  })
}
