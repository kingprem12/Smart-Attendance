import type { Prisma, QueryStatus } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import { notifyEmployee, notifyAdmins } from '../notifications/notification.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * Employee queries and feedback (PRD §76–§85).
 *
 * Two rules dominate this module:
 *
 *   1. A confidential query is visible ONLY to Super Admin and HR Admin
 *      (PRD §84, §105). Department Admin is denied at the query level, not
 *      filtered afterwards.
 *   2. A resolved query cannot be reopened by simply replying (PRD §83) —
 *      reopening is an explicit request an admin decides.
 */

const queryInclude = {
  messages: {
    orderBy: { createdAt: 'asc' },
    include: { authorAdmin: { select: { name: true } } },
  },
  reopenRequests: { orderBy: { createdAt: 'desc' } },
  employee: { select: { employeeCode: true, firstName: true, lastName: true } },
} satisfies Prisma.QueryInclude

type QueryRow = Prisma.QueryGetPayload<{ include: typeof queryInclude }>

const view = (q: QueryRow) => ({
  id: q.id,
  employeeId: q.employeeId,
  employeeCode: q.employee.employeeCode,
  subject: q.subject,
  body: q.body,
  isConfidential: q.isConfidential,
  status: q.status,
  departmentNameSnapshot: q.departmentNameSnapshot,
  resolvedAt: q.resolvedAt,
  closedAt: q.closedAt,
  createdAt: q.createdAt,
  messages: q.messages.map((m) => ({
    id: m.id,
    authorType: m.authorType,
    authorName: m.authorAdmin?.name ?? 'Employee',
    body: m.body,
    createdAt: m.createdAt,
  })),
  reopenRequests: q.reopenRequests.map((r) => ({
    id: r.id,
    reason: r.reason,
    status: r.status,
    rejectionReason: r.rejectionReason,
    createdAt: r.createdAt,
  })),
})

/**
 * Visibility as a WHERE fragment, so an unauthorised row is never loaded
 * (PRD §107). Post-filtering would mean a confidential query briefly exists in
 * memory for someone not entitled to it.
 */
const visibilityWhere = (subject: AuthSubject): Prisma.QueryWhereInput => {
  if (subject.type === 'EMPLOYEE') return { employeeId: subject.id }
  if (isOrgWide(subject)) return {}
  if (subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return {
      // Matched on the SNAPSHOT, so a later transfer does not move an old query
      // between admins (PRD §98).
      departmentIdSnapshot: subject.departmentId,
      // Never confidential, whatever the filter asks for (PRD §84, D8).
      isConfidential: false,
    }
  }
  throw forbidden()
}

export const listQueries = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; status?: QueryStatus; isConfidential?: boolean },
) => {
  const scope = visibilityWhere(subject)
  const where: Prisma.QueryWhereInput = {
    ...scope,
    ...(query.status ? { status: query.status } : {}),
    // A Department Admin asking for confidential queries still gets none: the
    // scope wins over the filter.
    ...(query.isConfidential !== undefined && scope.isConfidential === undefined
      ? { isConfidential: query.isConfidential }
      : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.query.findMany({
      where, include: queryInclude, orderBy: { createdAt: 'desc' },
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.query.count({ where }),
  ])
  return paginate(rows.map(view), total, query.page, query.pageSize)
}

const loadVisible = async (subject: AuthSubject, queryId: string) => {
  const found = await prisma.query.findFirst({
    where: { id: queryId, ...visibilityWhere(subject) },
    include: queryInclude,
  })
  // 404 rather than 403: a 403 would confirm a confidential query exists to
  // someone not permitted to know that.
  if (!found) throw notFound('QUERY_NOT_FOUND', 'Query not found.')
  return found
}

export const getQuery = async (subject: AuthSubject, queryId: string) =>
  view(await loadVisible(subject, queryId))

export const createQuery = async (
  employeeId: string,
  input: { subject: string; body: string; isConfidential: boolean },
) => {
  const assignment = await prisma.employeeDepartmentAssignment.findFirst({
    where: { employeeId, effectiveTo: null },
    include: { department: true },
  })

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.query.create({
      data: {
        employeeId,
        subject: input.subject,
        body: input.body,
        isConfidential: input.isConfidential,
        // Snapshotted at submission so routing does not shift under a transfer.
        departmentIdSnapshot: assignment?.departmentId ?? null,
        departmentNameSnapshot: assignment?.department.name ?? null,
      },
      include: queryInclude,
    })

    // A confidential query must not even appear in a Department Admin's
    // notification feed.
    await notifyAdmins(
      input.isConfidential ? ['SUPER_ADMIN', 'HR_ADMIN'] : ['SUPER_ADMIN', 'HR_ADMIN', 'DEPARTMENT_ADMIN'],
      {
        type: 'GENERAL',
        title: input.isConfidential ? 'New confidential query' : 'New employee query',
        body: input.subject,
        payload: { entity: 'Query', id: row.id },
      },
      { departmentId: assignment?.departmentId ?? undefined },
      tx,
    )
    return row
  })
  return view(created)
}

/**
 * A reply never changes status. An employee responding to a resolved query does
 * NOT reopen it (PRD §83) — that requires an explicit reopen request.
 */
export const addMessage = async (subject: AuthSubject, queryId: string, body: string) => {
  const query = await loadVisible(subject, queryId)
  if (query.status === 'CLOSED') {
    throw conflict('QUERY_CLOSED', 'This query is closed and cannot receive further messages.')
  }

  const created = await prisma.$transaction(async (tx) => {
    const message = await tx.queryMessage.create({
      data: {
        queryId,
        authorType: subject.type,
        authorAdminId: subject.type === 'ADMIN' ? subject.id : null,
        body,
      },
      include: { authorAdmin: { select: { name: true } } },
    })
    if (subject.type === 'ADMIN') {
      await tx.query.update({ where: { id: queryId }, data: { handlingAdminId: subject.id } })
      await notifyEmployee(
        query.employeeId,
        {
          type: 'QUERY_RESPONSE',
          title: 'Response to your query',
          body: query.subject,
          payload: { entity: 'Query', id: queryId },
        },
        tx,
      )
    }
    return message
  })

  return {
    id: created.id,
    authorType: created.authorType,
    authorName: created.authorAdmin?.name ?? 'Employee',
    body: created.body,
    createdAt: created.createdAt,
  }
}

/** PRD §78: PENDING → IN_REVIEW → RESOLVED → CLOSED, and no other path. */
const ALLOWED_TRANSITIONS: Record<QueryStatus, QueryStatus[]> = {
  PENDING: ['IN_REVIEW'],
  IN_REVIEW: ['RESOLVED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
}

export const updateStatus = async (subject: AuthSubject, queryId: string, status: QueryStatus) => {
  const query = await loadVisible(subject, queryId)
  if (!ALLOWED_TRANSITIONS[query.status].includes(status)) {
    throw conflict(
      'INVALID_STATUS_TRANSITION',
      `A query cannot move from ${query.status} to ${status}.`,
    )
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.query.update({
      where: { id: queryId },
      data: {
        status,
        handlingAdminId: subject.id,
        ...(status === 'RESOLVED' ? { resolvedAt: new Date() } : {}),
        ...(status === 'CLOSED' ? { closedAt: new Date() } : {}),
      },
      include: queryInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'query.status_change',
        entityType: 'Query',
        entityId: queryId,
        beforeData: { status: query.status },
        afterData: { status },
      },
      tx,
    )
    if (status === 'RESOLVED') {
      await notifyEmployee(
        query.employeeId,
        {
          type: 'QUERY_RESPONSE',
          title: 'Your query was resolved',
          body: 'If this has not been addressed, you can request that it be reopened.',
          payload: { entity: 'Query', id: queryId },
        },
        tx,
      )
    }
    return row
  })
  return view(updated)
}

// ---------------------------------------------------------------- reopen ----

export const requestReopen = async (employeeId: string, queryId: string, reason: string) => {
  const query = await prisma.query.findUnique({ where: { id: queryId } })
  if (!query || query.employeeId !== employeeId) throw notFound('QUERY_NOT_FOUND', 'Query not found.')
  if (query.status !== 'RESOLVED') {
    throw conflict('QUERY_NOT_RESOLVED', 'Only a resolved query can be reopened.')
  }
  const pending = await prisma.queryReopenRequest.findFirst({
    where: { queryId, status: 'PENDING' },
  })
  if (pending) {
    throw conflict('REOPEN_ALREADY_PENDING', 'A reopen request is already awaiting review.')
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.queryReopenRequest.create({ data: { queryId, reason } })
    await notifyAdmins(
      query.isConfidential ? ['SUPER_ADMIN', 'HR_ADMIN'] : ['SUPER_ADMIN', 'HR_ADMIN', 'DEPARTMENT_ADMIN'],
      {
        type: 'GENERAL',
        title: 'Reopen requested',
        body: query.subject,
        payload: { entity: 'Query', id: queryId },
      },
      { departmentId: query.departmentIdSnapshot ?? undefined },
      tx,
    )
    return created
  })
}

/**
 * Approve → RESOLVED becomes IN_REVIEW. Reject → it stays RESOLVED (PRD §83).
 * Either way the employee is told.
 */
export const decideReopen = async (
  subject: AuthSubject,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
) => {
  const reopen = await prisma.queryReopenRequest.findUnique({
    where: { id: requestId },
    include: { query: true },
  })
  if (!reopen) throw notFound('REOPEN_NOT_FOUND', 'Reopen request not found.')
  if (reopen.status !== 'PENDING') {
    throw conflict('REQUEST_ALREADY_DECIDED', 'This request has already been decided.')
  }
  // Confidential scoping applies here too — a Department Admin must not be able
  // to act on a confidential query through the reopen route.
  await loadVisible(subject, reopen.queryId)

  return prisma.$transaction(async (tx) => {
    const decided = await tx.queryReopenRequest.update({
      where: { id: requestId },
      data: {
        status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        reviewedByAdminId: subject.id,
        decisionAt: new Date(),
        rejectionReason: input.rejectionReason ?? null,
      },
    })
    if (input.decision === 'APPROVE') {
      await tx.query.update({
        where: { id: reopen.queryId },
        data: { status: 'IN_REVIEW', resolvedAt: null },
      })
    }
    await notifyEmployee(
      reopen.query.employeeId,
      {
        type: 'QUERY_REOPEN_DECISION',
        title: input.decision === 'APPROVE' ? 'Query reopened' : 'Reopen request declined',
        body: input.rejectionReason ?? reopen.query.subject,
        payload: { entity: 'Query', id: reopen.queryId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: `query.reopen_${input.decision.toLowerCase()}`,
        entityType: 'Query',
        entityId: reopen.queryId,
        afterData: { rejectionReason: input.rejectionReason ?? null },
      },
      tx,
    )
    return decided
  })
}
