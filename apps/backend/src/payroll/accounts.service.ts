import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * The ledger accounts payroll posts to (DENDO, 2026-10-22).
 *
 * DENDO has no accounting module, and inventing a chart of accounts in code
 * would be inventing the accountant's decisions. So this is a list an admin
 * keeps: a name, optionally the code their accountant uses, and nothing else.
 * A pay component is mapped to one, and the journal entry groups by it.
 *
 * Nothing here is required. An unmapped component still appears in the
 * journal entry, under an unmapped heading, which is a visible gap rather
 * than a guessed account name.
 */

const accountView = (a: {
  id: string; name: string; code: string | null; note: string | null; isActive: boolean
}) => ({ id: a.id, name: a.name, code: a.code, note: a.note, isActive: a.isActive })

export const listPayrollAccounts = async () => {
  const rows = await prisma.payrollAccount.findMany({ orderBy: [{ name: 'asc' }] })
  return rows.map(accountView)
}

export const createPayrollAccount = async (
  subject: AuthSubject,
  input: { name: string; code?: string; note?: string; isActive: boolean },
) => {
  const clash = await prisma.payrollAccount.findUnique({ where: { name: input.name } })
  if (clash) throw conflict('ACCOUNT_NAME_TAKEN', 'An account with this name already exists.')

  return prisma.$transaction(async (tx) => {
    const created = await tx.payrollAccount.create({
      data: {
        name: input.name,
        code: input.code ?? null,
        note: input.note ?? null,
        isActive: input.isActive,
      },
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.account.create',
        entityType: 'PayrollAccount',
        entityId: created.id,
        afterData: accountView(created) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return accountView(created)
  })
}

export const updatePayrollAccount = async (
  subject: AuthSubject,
  accountId: string,
  input: Partial<{ name: string; code: string; note: string; isActive: boolean }>,
) => {
  const before = await prisma.payrollAccount.findUnique({ where: { id: accountId } })
  if (!before) throw notFound('ACCOUNT_NOT_FOUND', 'That account does not exist.')
  if (input.name && input.name !== before.name) {
    const clash = await prisma.payrollAccount.findUnique({ where: { name: input.name } })
    if (clash) throw conflict('ACCOUNT_NAME_TAKEN', 'An account with this name already exists.')
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.payrollAccount.update({ where: { id: accountId }, data: input })
    await recordAudit(
      subject,
      {
        action: 'payroll.account.update',
        entityType: 'PayrollAccount',
        entityId: accountId,
        beforeData: accountView(before) as unknown as Prisma.InputJsonValue,
        afterData: accountView(updated) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return accountView(updated)
  })
}

/**
 * Removes an account.
 *
 * Journal entries already made keep the account NAME they were given — it is
 * snapshotted onto each line — so deleting one cannot rewrite history. Any
 * component mapped to it simply becomes unmapped (the FK is SetNull).
 */
export const deletePayrollAccount = async (subject: AuthSubject, accountId: string) => {
  const before = await prisma.payrollAccount.findUnique({ where: { id: accountId } })
  if (!before) throw notFound('ACCOUNT_NOT_FOUND', 'That account does not exist.')

  return prisma.$transaction(async (tx) => {
    await tx.payrollAccount.delete({ where: { id: accountId } })
    await recordAudit(
      subject,
      {
        action: 'payroll.account.delete',
        entityType: 'PayrollAccount',
        entityId: accountId,
        beforeData: accountView(before) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return { id: accountId, deleted: true }
  })
}
