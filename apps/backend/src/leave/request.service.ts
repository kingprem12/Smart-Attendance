/**
 * Permission (PRD §59–§61) and WFH (PRD §62–§63).
 *
 * Both are simpler than leave — no balance, no ledger — but share its
 * cancellation rule: a request is cancelled whole and re-submitted, never
 * partially edited (PRD §64).
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { toDateOnly } from '../common/time.js'
import { workingDatesBetween } from '../work-calendar/work-calendar.service.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { notifyEmployee } from '../notifications/notification.service.js'
import { assertNotStarted } from './leave.service.js'

/**
 * Denormalised onto every request an admin reviews. The approvals queue is
 * organisation-wide, and a decision on leave nobody can attribute to a person
 * is not a decision anyone should be asked to make.
 */
const requesterSelect = {
  employee: { select: { employeeCode: true, firstName: true, lastName: true } },
} satisfies { employee: unknown }

type WithRequester<T> = Omit<T, 'employee'> & {
  employeeCode: string
  employeeName: string
}

const withRequester = <T extends { employee: { employeeCode: string; firstName: string; lastName: string } }>(
  row: T,
): WithRequester<T> => {
  const { employee, ...rest } = row
  return {
    ...rest,
    employeeCode: employee.employeeCode,
    employeeName: `${employee.firstName} ${employee.lastName}`,
  }
}

const timeValue = (hhmm: string) => new Date(`1970-01-01T${hhmm.slice(0, 5)}:00Z`)

const minutesBetween = (start: string, end: string) => {
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  return (eh! * 60 + em!) - (sh! * 60 + sm!)
}

const scopeWhere = (subject: AuthSubject) => {
  if (isOrgWide(subject)) return {}
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return {
      employee: {
        departmentHistory: { some: { departmentId: subject.departmentId, effectiveTo: null } },
      },
    }
  }
  return { employeeId: subject.id }
}

// ----------------------------------------------------------- permission ----

export const createPermission = async (
  employeeId: string,
  input: { date: string; startTime: string; endTime: string; reason: string },
) => {
  const date = toDateOnly(input.date)
  const clash = await prisma.permissionRequest.findFirst({
    where: { employeeId, date, status: { in: ['PENDING', 'APPROVED'] } },
  })
  if (clash) {
    throw conflict(
      'PERMISSION_ALREADY_EXISTS',
      'You already have a permission request for this date. Cancel it before applying again.',
    )
  }

  // No fixed maximum duration — the admin judges each case (PRD §59).
  return prisma.permissionRequest.create({
    data: {
      employeeId,
      date,
      startTime: timeValue(input.startTime),
      endTime: timeValue(input.endTime),
      durationMinutes: minutesBetween(input.startTime, input.endTime),
      reason: input.reason,
    },
  })
}

export const listPermissions = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; status?: string },
) => {
  const where: Prisma.PermissionRequestWhereInput = {
    ...(scopeWhere(subject) as Prisma.PermissionRequestWhereInput),
    ...(query.status ? { status: query.status as never } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.permissionRequest.findMany({
      where, orderBy: { createdAt: 'desc' }, include: requesterSelect,
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.permissionRequest.count({ where }),
  ])
  return paginate(rows.map(withRequester), total, query.page, query.pageSize)
}

export const decidePermission = async (
  subject: AuthSubject,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
) => {
  const request = await prisma.permissionRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('PERMISSION_NOT_FOUND', 'Permission request not found.')
  if (request.status !== 'PENDING') {
    throw conflict('REQUEST_ALREADY_DECIDED', 'This request has already been decided.')
  }

  return prisma.$transaction(async (tx) => {
    const decided = await tx.permissionRequest.update({
      where: { id: requestId },
      data: {
        status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        reviewedByAdminId: subject.id,
        decisionAt: new Date(),
        rejectionReason: input.rejectionReason ?? null,
      },
    })
    await notifyEmployee(
      request.employeeId,
      {
        type: 'PERMISSION_DECISION',
        title: `Permission ${input.decision === 'APPROVE' ? 'approved' : 'rejected'}`,
        body: input.rejectionReason ?? `Your permission request was ${input.decision === 'APPROVE' ? 'approved' : 'rejected'}.`,
        payload: { entity: 'PermissionRequest', id: requestId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: `permission.${input.decision.toLowerCase()}`,
        entityType: 'PermissionRequest',
        entityId: requestId,
        afterData: { durationMinutes: request.durationMinutes },
      },
      tx,
    )
    return decided
  })
}

export const cancelPermission = async (employeeId: string, requestId: string) => {
  const request = await prisma.permissionRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('PERMISSION_NOT_FOUND', 'Permission request not found.')
  if (request.employeeId !== employeeId) throw forbidden()
  if (request.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Already cancelled.')
  assertNotStarted(request.status, request.date)

  return prisma.permissionRequest.update({
    where: { id: requestId },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
  })
}

// ------------------------------------------------------------------ WFH ----

export const createWfh = async (
  employeeId: string,
  input: { fromDate: string; toDate: string; reason?: string },
) => {
  const from = toDateOnly(input.fromDate)
  const to = toDateOnly(input.toDate)
  const overlap = await prisma.wfhRequest.findFirst({
    where: {
      employeeId,
      status: { in: ['PENDING', 'APPROVED'] },
      fromDate: { lte: to },
      toDate: { gte: from },
    },
  })
  if (overlap) {
    throw conflict(
      'WFH_OVERLAP',
      'You already have a WFH request covering these dates. Cancel it before applying again.',
    )
  }

  return prisma.wfhRequest.create({
    data: { employeeId, fromDate: from, toDate: to, reason: input.reason ?? null },
  })
}

export const listWfh = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; status?: string },
) => {
  const where: Prisma.WfhRequestWhereInput = {
    ...(scopeWhere(subject) as Prisma.WfhRequestWhereInput),
    ...(query.status ? { status: query.status as never } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.wfhRequest.findMany({
      where, orderBy: { createdAt: 'desc' }, include: requesterSelect,
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.wfhRequest.count({ where }),
  ])
  return paginate(rows.map(withRequester), total, query.page, query.pageSize)
}

export const decideWfh = async (
  subject: AuthSubject,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
) => {
  const request = await prisma.wfhRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('WFH_NOT_FOUND', 'WFH request not found.')
  if (request.status !== 'PENDING') {
    throw conflict('REQUEST_ALREADY_DECIDED', 'This request has already been decided.')
  }

  return prisma.$transaction(async (tx) => {
    const decided = await tx.wfhRequest.update({
      where: { id: requestId },
      data: {
        status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        reviewedByAdminId: subject.id,
        decisionAt: new Date(),
        rejectionReason: input.rejectionReason ?? null,
      },
    })

    // Approved WFH marks the covered working days, so they never read as
    // absence (D44). Days with a real punch are left alone.
    if (input.decision === 'APPROVE') {
      const dates = await workingDatesBetween(request.fromDate, request.toDate, request.employeeId)
      for (const workDate of dates) {
        const existing = await tx.attendance.findUnique({
          where: { employeeId_workDate: { employeeId: request.employeeId, workDate } },
        })
        if (existing?.checkInAt) continue
        await tx.attendance.upsert({
          where: { employeeId_workDate: { employeeId: request.employeeId, workDate } },
          create: { employeeId: request.employeeId, workDate, status: 'WFH' },
          update: { status: 'WFH' },
        })
      }
    }

    await notifyEmployee(
      request.employeeId,
      {
        type: 'WFH_DECISION',
        title: `Work from home ${input.decision === 'APPROVE' ? 'approved' : 'rejected'}`,
        body: input.rejectionReason ?? `Your WFH request was ${input.decision === 'APPROVE' ? 'approved' : 'rejected'}.`,
        payload: { entity: 'WfhRequest', id: requestId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: `wfh.${input.decision.toLowerCase()}`,
        entityType: 'WfhRequest',
        entityId: requestId,
        afterData: { rejectionReason: input.rejectionReason ?? null },
      },
      tx,
    )
    return decided
  })
}

export const cancelWfh = async (employeeId: string, requestId: string) => {
  const request = await prisma.wfhRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('WFH_NOT_FOUND', 'WFH request not found.')
  if (request.employeeId !== employeeId) throw forbidden()
  if (request.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Already cancelled.')
  assertNotStarted(request.status, request.fromDate)

  return prisma.$transaction(async (tx) => {
    const cancelled = await tx.wfhRequest.update({
      where: { id: requestId },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    })
    if (request.status === 'APPROVED') {
      await tx.attendance.deleteMany({
        where: {
          employeeId,
          workDate: { gte: request.fromDate, lte: request.toDate },
          checkInAt: null,
          status: 'WFH',
        },
      })
    }
    return cancelled
  })
}
