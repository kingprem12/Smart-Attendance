import type { NotificationType, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { paginate, skipTake } from '../common/pagination.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { dispatchPush } from './dispatcher.js'

/**
 * Notifications (PRD §86–§88).
 *
 * Recipients are employees OR admins (D32) — an admin is notified when a
 * request lands in their queue. The in-app record is authoritative; a push is a
 * best-effort delivery on top of it, which is why a push failure never fails
 * the caller.
 */

export interface NotifyInput {
  type: NotificationType
  title: string
  body: string
  /** Loose pointer to the triggering record, e.g. { entity, id }. */
  payload?: Prisma.InputJsonValue
}

export const notifyEmployee = async (
  employeeId: string,
  input: NotifyInput,
  tx: Prisma.TransactionClient = prisma,
) => {
  const created = await tx.notification.create({
    data: {
      recipientType: 'EMPLOYEE',
      employeeId,
      type: input.type,
      title: input.title,
      body: input.body,
      payload: input.payload,
    },
  })
  // Fire-and-forget: the stored notification is the record of truth, so a push
  // failure must not roll back the decision that caused it.
  void dispatchPush(employeeId, input).catch(() => undefined)
  return created
}

/** Notifies every admin holding one of the given roles. */
export const notifyAdmins = async (
  roles: ('SUPER_ADMIN' | 'HR_ADMIN' | 'DEPARTMENT_ADMIN')[],
  input: NotifyInput,
  options: { departmentId?: string } = {},
  tx: Prisma.TransactionClient = prisma,
) => {
  const admins = await tx.admin.findMany({
    where: {
      role: { in: roles },
      isActive: true,
      removedAt: null,
      // A Department Admin is only told about their own department.
      ...(options.departmentId
        ? { OR: [{ role: { not: 'DEPARTMENT_ADMIN' } }, { departmentId: options.departmentId }] }
        : {}),
    },
    select: { id: true },
  })
  if (admins.length === 0) return
  await tx.notification.createMany({
    data: admins.map((a) => ({
      recipientType: 'ADMIN' as const,
      adminId: a.id,
      type: input.type,
      title: input.title,
      body: input.body,
      payload: input.payload,
    })),
  })
}

const recipientWhere = (subject: AuthSubject): Prisma.NotificationWhereInput =>
  subject.type === 'EMPLOYEE' ? { employeeId: subject.id } : { adminId: subject.id }

export const listNotifications = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; unreadOnly: boolean },
) => {
  // Always the authenticated subject — there is no way to read another
  // subject's notifications.
  const where: Prisma.NotificationWhereInput = {
    ...recipientWhere(subject),
    ...(query.unreadOnly ? { readAt: null } : {}),
  }
  const [rows, total, unread] = await Promise.all([
    prisma.notification.findMany({
      where, orderBy: { createdAt: 'desc' }, ...skipTake(query.page, query.pageSize),
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { ...recipientWhere(subject), readAt: null } }),
  ])
  return { ...paginate(rows, total, query.page, query.pageSize), unreadCount: unread }
}

export const markRead = async (subject: AuthSubject, input: { ids?: string[]; all?: boolean }) => {
  await prisma.notification.updateMany({
    where: {
      ...recipientWhere(subject),
      readAt: null,
      ...(input.all ? {} : { id: { in: input.ids ?? [] } }),
    },
    data: { readAt: new Date() },
  })
}

export const registerDeviceToken = async (
  employeeId: string,
  input: { token: string; platform: 'ANDROID' | 'IOS' },
) => {
  await prisma.deviceToken.upsert({
    where: { token: input.token },
    create: { employeeId, token: input.token, platform: input.platform },
    // A device can change hands; re-registering re-points the token.
    update: { employeeId, platform: input.platform, lastSeenAt: new Date() },
  })
}
