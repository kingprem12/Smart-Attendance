/**
 * Reimbursement (DENDO, 2026-10-15/16; PRD §117b).
 *
 * An employee claims back what they spent for the company. HR approves or
 * rejects it, and records separately when the money actually went out.
 *
 * Two rules shape this module:
 *
 *  - **It is not salary.** A claim never reaches a payslip, so expenses and
 *    pay stay apart (DENDO). Nothing here touches the payroll tables.
 *  - **A claim is a record of something that happened**, so the category name
 *    is copied onto it and the receipt is held, not re-derived. Renaming or
 *    retiring a category leaves claims already filed reading as filed.
 */
import type { Prisma, ReimbursementStatus } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import { readSetting } from '../settings/settings.service.js'
import { notifyEmployee } from '../notifications/notification.service.js'
import { assertUsableReceipt } from '../files/file.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

const round2 = (value: number) => Math.round(value * 100) / 100

// ----------------------------------------------------------- categories ----

const categoryView = (c: {
  id: string; name: string; isActive: boolean; displayOrder: number
}) => ({ id: c.id, name: c.name, isActive: c.isActive, displayOrder: c.displayOrder })

/**
 * The picker an employee chooses from, and the list HR maintains.
 *
 * An employee is shown only what is in use: a retired category must keep its
 * name readable on old claims without inviting new ones.
 */
export const listCategories = async (subject: AuthSubject) => {
  const rows = await prisma.expenseCategory.findMany({
    where: subject.type === 'EMPLOYEE' ? { isActive: true } : {},
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
  })
  return rows.map(categoryView)
}

export const createCategory = async (
  subject: AuthSubject,
  input: { name: string; isActive: boolean; displayOrder: number },
) => {
  const clash = await prisma.expenseCategory.findUnique({ where: { name: input.name } })
  if (clash) throw conflict('CATEGORY_NAME_TAKEN', 'A category with this name already exists.')

  return prisma.$transaction(async (tx) => {
    const created = await tx.expenseCategory.create({ data: input })
    await recordAudit(
      subject,
      {
        action: 'reimbursement.category.create',
        entityType: 'ExpenseCategory',
        entityId: created.id,
        afterData: input as Prisma.InputJsonValue,
      },
      tx,
    )
    return categoryView(created)
  })
}

export const updateCategory = async (
  subject: AuthSubject,
  categoryId: string,
  input: { name?: string; isActive?: boolean; displayOrder?: number },
) => {
  const existing = await prisma.expenseCategory.findUnique({ where: { id: categoryId } })
  if (!existing) throw notFound('CATEGORY_NOT_FOUND', 'That category does not exist.')

  if (input.name && input.name !== existing.name) {
    const clash = await prisma.expenseCategory.findUnique({ where: { name: input.name } })
    if (clash) throw conflict('CATEGORY_NAME_TAKEN', 'A category with this name already exists.')
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.expenseCategory.update({ where: { id: categoryId }, data: input })
    await recordAudit(
      subject,
      {
        action: 'reimbursement.category.update',
        entityType: 'ExpenseCategory',
        entityId: categoryId,
        beforeData: categoryView(existing) as Prisma.InputJsonValue,
        afterData: categoryView(updated) as Prisma.InputJsonValue,
      },
      tx,
    )
    return categoryView(updated)
  })
}

/**
 * Removes a category.
 *
 * Refused while any claim still awaits a decision under it: the category is
 * what HR is deciding against, and pulling it mid-review would leave the claim
 * naming something that no longer exists in the picker. Decided claims do not
 * block it — they carry their own copy of the name.
 */
export const deleteCategory = async (subject: AuthSubject, categoryId: string) => {
  const existing = await prisma.expenseCategory.findUnique({ where: { id: categoryId } })
  if (!existing) throw notFound('CATEGORY_NOT_FOUND', 'That category does not exist.')

  const open = await prisma.reimbursementClaim.count({
    where: { categoryId, status: 'PENDING' },
  })
  if (open > 0) {
    throw conflict(
      'CATEGORY_HAS_OPEN_CLAIMS',
      `${open} claim(s) under this category are still awaiting a decision. Decide them first, or retire the category instead.`,
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.expenseCategory.delete({ where: { id: categoryId } })
    await recordAudit(
      subject,
      {
        action: 'reimbursement.category.delete',
        entityType: 'ExpenseCategory',
        entityId: categoryId,
        beforeData: categoryView(existing) as Prisma.InputJsonValue,
      },
      tx,
    )
    return { id: categoryId, deleted: true }
  })
}

// --------------------------------------------------------------- claims ----

const claimInclude = {
  employee: { select: { employeeCode: true, firstName: true, lastName: true } },
  receipt: { select: { id: true, originalName: true, mimeType: true, purgedAt: true } },
} satisfies Prisma.ReimbursementClaimInclude

type ClaimRow = Prisma.ReimbursementClaimGetPayload<{ include: typeof claimInclude }>

const claimView = (c: ClaimRow) => ({
  id: c.id,
  employeeId: c.employeeId,
  employeeCode: c.employee.employeeCode,
  employeeName: `${c.employee.firstName} ${c.employee.lastName}`,
  categoryId: c.categoryId,
  category: c.categoryNameSnapshot,
  description: c.description,
  amount: Number(c.amount),
  spentOn: dateOnlyString(c.spentOn),
  status: c.status,
  receiptFileId: c.receiptFileId,
  receiptName: c.receipt?.originalName ?? null,
  /** The bytes are gone but the claim still records that a bill was supplied. */
  receiptPurged: !!c.receipt?.purgedAt,
  rejectionReason: c.rejectionReason,
  decisionAt: c.decisionAt,
  cancelledAt: c.cancelledAt,
  paidAt: c.paidAt,
  paymentMode: c.paymentMode,
  paymentNote: c.paymentNote,
  createdAt: c.createdAt,
})

/**
 * Who may see which claims.
 *
 * An employee sees their own. Beyond that it is Super Admin and HR only — the
 * same line payroll draws (D84), because a claim says what somebody spent and
 * what the company owes them. A Department Admin approves nothing (PRD §25)
 * and so has no decision to make here.
 */
const scopeWhere = (subject: AuthSubject): Prisma.ReimbursementClaimWhereInput => {
  if (subject.type === 'EMPLOYEE') return { employeeId: subject.id }
  if (!isOrgWide(subject)) throw forbidden()
  return {}
}

export const createClaim = async (
  employeeId: string,
  input: {
    categoryId: string; description: string; amount: number
    spentOn: string; receiptFileId?: string
  },
) => {
  const category = await prisma.expenseCategory.findUnique({ where: { id: input.categoryId } })
  if (!category) throw unprocessable('CATEGORY_NOT_FOUND', 'That category does not exist.')
  if (!category.isActive) {
    throw unprocessable('CATEGORY_RETIRED', 'That category is no longer in use. Choose another.')
  }

  const spentOn = toDateOnly(input.spentOn)
  // A claim is for money already spent. A future date is a typo, and it would
  // sit in the queue looking like a prediction.
  if (spentOn.getTime() > Date.now()) {
    throw unprocessable('SPENT_ON_IN_FUTURE', 'The date spent cannot be in the future.')
  }

  const amount = round2(input.amount)
  const threshold = await readSetting('reimbursementReceiptRequiredAbove')
  if (amount > threshold && !input.receiptFileId) {
    throw unprocessable(
      'RECEIPT_REQUIRED',
      `A bill is required for a claim above ${threshold}. Attach an image or a PDF.`,
    )
  }
  if (input.receiptFileId) {
    // Without this the id is only a well-formed UUID: it could point at
    // another employee's upload, or at a medical certificate.
    await assertUsableReceipt(employeeId, input.receiptFileId)
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.reimbursementClaim.create({
      data: {
        employeeId,
        categoryId: category.id,
        categoryNameSnapshot: category.name,
        description: input.description,
        amount,
        spentOn,
        receiptFileId: input.receiptFileId ?? null,
      },
      include: claimInclude,
    })
    await recordAudit(
      { type: 'EMPLOYEE', id: employeeId } as AuthSubject,
      {
        action: 'reimbursement.claim.create',
        entityType: 'ReimbursementClaim',
        entityId: created.id,
        afterData: { category: category.name, amount, spentOn: input.spentOn },
      },
      tx,
    )
    return claimView(created)
  })
}

export const listClaims = async (
  subject: AuthSubject,
  query: {
    page: number; pageSize: number; status?: string
    employeeId?: string; categoryId?: string; from?: string; to?: string
  },
) => {
  const scope = scopeWhere(subject)
  const mine = subject.type === 'EMPLOYEE'
  const where: Prisma.ReimbursementClaimWhereInput = {
    ...scope,
    ...(query.status ? { status: query.status as ReimbursementStatus } : {}),
    // An employee's own list is already narrowed to them; honouring employeeId
    // for them would be a way to ask about somebody else.
    ...(!mine && query.employeeId ? { employeeId: query.employeeId } : {}),
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.from || query.to
      ? {
          spentOn: {
            ...(query.from ? { gte: toDateOnly(query.from) } : {}),
            ...(query.to ? { lte: toDateOnly(query.to) } : {}),
          },
        }
      : {}),
  }

  const [rows, total, pending] = await Promise.all([
    prisma.reimbursementClaim.findMany({
      where,
      include: claimInclude,
      orderBy: [{ createdAt: 'desc' }],
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.reimbursementClaim.count({ where }),
    // What is still waiting, so the queue can be badged without a second call.
    prisma.reimbursementClaim.count({ where: { ...scope, status: 'PENDING' } }),
  ])
  return { ...paginate(rows.map(claimView), total, query.page, query.pageSize), pendingCount: pending }
}

export const getClaim = async (subject: AuthSubject, claimId: string) => {
  const row = await prisma.reimbursementClaim.findUnique({
    where: { id: claimId },
    include: claimInclude,
  })
  if (!row) throw notFound('CLAIM_NOT_FOUND', 'That claim does not exist.')

  if (subject.type === 'EMPLOYEE') {
    // 404 rather than 403 for somebody else's, so the refusal does not confirm
    // that a claim exists.
    if (row.employeeId !== subject.id) throw notFound('CLAIM_NOT_FOUND', 'That claim does not exist.')
  } else if (!isOrgWide(subject)) {
    throw forbidden()
  }
  return claimView(row)
}

export const decideClaim = async (
  subject: AuthSubject,
  claimId: string,
  input: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
) => {
  const claim = await prisma.reimbursementClaim.findUnique({ where: { id: claimId } })
  if (!claim) throw notFound('CLAIM_NOT_FOUND', 'That claim does not exist.')
  if (claim.status !== 'PENDING') {
    throw conflict('CLAIM_ALREADY_DECIDED', 'This claim has already been decided.')
  }

  const approved = input.decision === 'APPROVE'

  return prisma.$transaction(async (tx) => {
    const decided = await tx.reimbursementClaim.update({
      where: { id: claimId },
      data: {
        status: approved ? 'APPROVED' : 'REJECTED',
        reviewedByAdminId: subject.id,
        decisionAt: new Date(),
        rejectionReason: input.rejectionReason ?? null,
      },
      include: claimInclude,
    })
    await notifyEmployee(
      claim.employeeId,
      {
        type: 'REIMBURSEMENT_DECISION',
        title: `Reimbursement ${approved ? 'approved' : 'rejected'}`,
        body:
          input.rejectionReason ??
          `Your claim for ${Number(claim.amount)} was ${approved ? 'approved' : 'rejected'}.`,
        payload: { entity: 'ReimbursementClaim', id: claimId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: `reimbursement.claim.${approved ? 'approve' : 'reject'}`,
        entityType: 'ReimbursementClaim',
        entityId: claimId,
        afterData: { amount: Number(claim.amount), reason: input.rejectionReason ?? null },
      },
      tx,
    )
    return claimView(decided)
  })
}

/**
 * Records that the money went out.
 *
 * Its own step, after approval: approving says the company owes it, and only
 * HR knows when the transfer actually happened. Paying something that was
 * never approved is refused, so the approval is always on record first.
 */
export const payClaim = async (
  subject: AuthSubject,
  claimId: string,
  input: { paymentMode?: string; paymentNote?: string },
) => {
  const claim = await prisma.reimbursementClaim.findUnique({ where: { id: claimId } })
  if (!claim) throw notFound('CLAIM_NOT_FOUND', 'That claim does not exist.')
  if (claim.status === 'PAID') throw conflict('ALREADY_PAID', 'This claim is already marked paid.')
  if (claim.status !== 'APPROVED') {
    throw conflict('CLAIM_NOT_APPROVED', 'Only an approved claim can be marked paid.')
  }

  return prisma.$transaction(async (tx) => {
    const paid = await tx.reimbursementClaim.update({
      where: { id: claimId },
      data: {
        status: 'PAID',
        paidAt: new Date(),
        paymentMode: input.paymentMode ?? 'Bank Transfer',
        paymentNote: input.paymentNote ?? null,
      },
      include: claimInclude,
    })
    await notifyEmployee(
      claim.employeeId,
      {
        type: 'REIMBURSEMENT_DECISION',
        title: 'Reimbursement paid',
        body: `Your claim for ${Number(claim.amount)} has been paid.`,
        payload: { entity: 'ReimbursementClaim', id: claimId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: 'reimbursement.claim.pay',
        entityType: 'ReimbursementClaim',
        entityId: claimId,
        afterData: { amount: Number(claim.amount), paymentMode: paid.paymentMode },
      },
      tx,
    )
    return claimView(paid)
  })
}

/**
 * The employee withdraws a claim.
 *
 * Only while it is still waiting. Once HR has decided, the decision is the
 * record — the same rule as a leave request, which cannot be cancelled out
 * from under an approval (PRD §64, D70).
 */
export const cancelClaim = async (employeeId: string, claimId: string) => {
  const claim = await prisma.reimbursementClaim.findUnique({ where: { id: claimId } })
  if (!claim) throw notFound('CLAIM_NOT_FOUND', 'That claim does not exist.')
  if (claim.employeeId !== employeeId) throw notFound('CLAIM_NOT_FOUND', 'That claim does not exist.')
  if (claim.status === 'CANCELLED') throw conflict('ALREADY_CANCELLED', 'Already cancelled.')
  if (claim.status !== 'PENDING') {
    throw conflict(
      'CLAIM_ALREADY_DECIDED',
      'This claim has already been decided and can no longer be withdrawn.',
    )
  }

  const cancelled = await prisma.reimbursementClaim.update({
    where: { id: claimId },
    data: { status: 'CANCELLED', cancelledAt: new Date() },
    include: claimInclude,
  })
  return claimView(cancelled)
}

/**
 * What HR owes and has paid, over a period — the one number that is tedious to
 * work out by hand from the list.
 */
export const claimTotals = async (subject: AuthSubject, query: { from?: string; to?: string }) => {
  const where: Prisma.ReimbursementClaimWhereInput = {
    ...scopeWhere(subject),
    ...(query.from || query.to
      ? {
          spentOn: {
            ...(query.from ? { gte: toDateOnly(query.from) } : {}),
            ...(query.to ? { lte: toDateOnly(query.to) } : {}),
          },
        }
      : {}),
  }
  const grouped = await prisma.reimbursementClaim.groupBy({
    by: ['status'],
    where,
    _sum: { amount: true },
    _count: true,
  })
  const of = (status: ReimbursementStatus) => grouped.find((g) => g.status === status)
  const row = (status: ReimbursementStatus) => ({
    count: of(status)?._count ?? 0,
    amount: round2(Number(of(status)?._sum.amount ?? 0)),
  })
  return {
    pending: row('PENDING'),
    approved: row('APPROVED'),
    paid: row('PAID'),
    rejected: row('REJECTED'),
    cancelled: row('CANCELLED'),
  }
}
