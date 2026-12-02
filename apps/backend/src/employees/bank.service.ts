import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * Where an employee's salary or an intern's stipend is paid.
 *
 * The employee supplies it once; afterwards only HR or a Super Admin may amend
 * it (decided 2026-09-21). An account number is the target of a common payroll
 * fraud — someone with a borrowed phone redirects a salary — and a transfer to
 * the wrong account is hard to recall, so the convenience of self-service edits
 * is not worth what it costs when it is abused.
 */

/**
 * What an employee is allowed to see of their own details.
 *
 * The account number used to come back masked, on the reasoning that showing
 * it in full adds nothing — they know their own account — while putting it on
 * screen over somebody's shoulder every time they open the page. DENDO has
 * decided it should be shown in full, to match the payslip (D124).
 */
const view = (
  row: Prisma.BankDetailGetPayload<{ include: { proofFile: true } }>,
) => ({
  id: row.id,
  accountHolderName: row.accountHolderName,
  bankName: row.bankName,
  branchName: row.branchName,
  accountNumber: row.accountNumber,
  ifscCode: row.ifscCode,
  accountType: row.accountType,
  proofFileId: row.proofFileId,
  proofFileName: row.proofFile?.originalName ?? null,
  updatedAt: row.updatedAt,
})

export const getOwnBankDetail = async (employeeId: string) => {
  const row = await prisma.bankDetail.findUnique({
    where: { employeeId },
    include: { proofFile: true },
  })
  return row ? view(row) : null
}

export const getBankDetailForAdmin = async (employeeId: string) => {
  const row = await prisma.bankDetail.findUnique({
    where: { employeeId },
    include: { proofFile: true },
  })
  // HR is the one who has to type it into a payroll run, and a number they
  // cannot read defeats the point of recording it.
  return row ? view(row) : null
}

export interface BankDetailInput {
  accountHolderName: string
  bankName: string
  branchName: string
  accountNumber: string
  ifscCode: string
  accountType: 'SAVINGS' | 'CURRENT'
  proofFileId: string
}

/** The proof must be a real upload, made by this employee, not already in use. */
const assertUsableProof = async (employeeId: string, fileId: string) => {
  const file = await prisma.fileObject.findUnique({
    where: { id: fileId },
    include: { bankProof: true },
  })
  if (!file) throw unprocessable('FILE_NOT_FOUND', 'That bank proof upload does not exist.')
  if (file.uploadedByType !== 'EMPLOYEE' || file.uploadedById !== employeeId) {
    throw unprocessable('FILE_NOT_YOURS', 'That upload belongs to someone else.')
  }
  if (file.bankProof && file.bankProof.employeeId !== employeeId) {
    throw conflict('FILE_ALREADY_USED', 'That upload is already attached to another record.')
  }
}

/**
 * The employee's one submission.
 *
 * Refused once details exist, rather than quietly updating them: the whole
 * point of locking the record is that a second write is the dangerous one.
 */
export const submitOwnBankDetail = async (employeeId: string, input: BankDetailInput) => {
  const existing = await prisma.bankDetail.findUnique({ where: { employeeId } })
  if (existing) {
    throw conflict(
      'BANK_DETAILS_ALREADY_SUBMITTED',
      'Your bank details are already on record. Contact HR to change them.',
    )
  }
  await assertUsableProof(employeeId, input.proofFileId)

  return prisma.$transaction(async (tx) => {
    const created = await tx.bankDetail.create({
      data: { employeeId, ...input, ifscCode: input.ifscCode.toUpperCase() },
      include: { proofFile: true },
    })
    await recordAudit(
      { id: employeeId, type: 'EMPLOYEE' },
      {
        action: 'bank_detail.submit',
        entityType: 'BankDetail',
        entityId: created.id,
        // The number itself is deliberately absent from the audit payload. The
        // trail records that it was set and by whom; repeating the value into
        // a second table widens the blast radius of any leak for no gain.
        afterData: {
          employeeId,
          bankName: input.bankName,
          accountType: input.accountType,
          accountNumberLast4: input.accountNumber.slice(-4),
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(created)
  })
}

/** HR correcting or replacing what is on record. */
export const updateBankDetailForEmployee = async (
  subject: AuthSubject,
  employeeId: string,
  input: Partial<BankDetailInput>,
) => {
  const existing = await prisma.bankDetail.findUnique({ where: { employeeId } })
  if (!existing) {
    throw notFound('BANK_DETAILS_NOT_FOUND', 'This employee has no bank details on record.')
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.bankDetail.update({
      where: { employeeId },
      data: {
        ...input,
        ...(input.ifscCode ? { ifscCode: input.ifscCode.toUpperCase() } : {}),
        updatedByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      },
      include: { proofFile: true },
    })
    await recordAudit(
      subject,
      {
        action: 'bank_detail.update',
        entityType: 'BankDetail',
        entityId: updated.id,
        beforeData: {
          bankName: existing.bankName,
          accountType: existing.accountType,
          accountNumberLast4: existing.accountNumber.slice(-4),
        } as Prisma.InputJsonValue,
        afterData: {
          employeeId,
          bankName: updated.bankName,
          accountType: updated.accountType,
          accountNumberLast4: updated.accountNumber.slice(-4),
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(updated)
  })
}
