import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * EPF Form 11 (DENDO, 2026-10-22).
 *
 * The declaration a new joiner fills about any previous provident-fund
 * membership. Recorded here because HR is asked for it and needs somewhere to
 * keep it — and deliberately NOT wired into pay.
 *
 * DENDO deducts no provident fund today (DENDO, 2026-10-22). Holding a
 * declaration is not the same as operating a scheme, and deriving a deduction
 * from this record would be the system inventing a statutory rate nobody
 * reviewed (D111). If DENDO ever runs EPF, the rate and ceiling become
 * components an admin configures, like every other deduction.
 *
 * One per person, created on first save and edited thereafter. Nothing is
 * validated against a format: a wrong-looking UAN is the employee's to
 * correct, and refusing it would just mean no record at all.
 */

type Form11 = Prisma.EpfForm11GetPayload<object>

const view = (f: Form11) => ({
  employeeId: f.employeeId,
  wasEpfMember: f.wasEpfMember,
  wasPensionMember: f.wasPensionMember,
  uan: f.uan,
  previousPfNumber: f.previousPfNumber,
  previousPensionNumber: f.previousPensionNumber,
  dateOfExitPrevious: f.dateOfExitPrevious ? dateOnlyString(f.dateOfExitPrevious) : null,
  isInternationalWorker: f.isInternationalWorker,
  passportNumber: f.passportNumber,
  passportValidFrom: f.passportValidFrom ? dateOnlyString(f.passportValidFrom) : null,
  passportValidTo: f.passportValidTo ? dateOnlyString(f.passportValidTo) : null,
  declaredOn: f.declaredOn ? dateOnlyString(f.declaredOn) : null,
  note: f.note,
  documentFileId: f.documentFileId,
  updatedAt: f.updatedAt.toISOString(),
})

/** Null rather than a 404 when nobody has filled it in — the normal case. */
export const getEpfForm11 = async (employeeId: string) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  const row = await prisma.epfForm11.findUnique({ where: { employeeId } })
  return row ? view(row) : null
}

export const saveEpfForm11 = async (
  subject: AuthSubject,
  employeeId: string,
  input: Partial<{
    wasEpfMember: boolean
    wasPensionMember: boolean
    uan: string | null
    previousPfNumber: string | null
    previousPensionNumber: string | null
    dateOfExitPrevious: string | null
    isInternationalWorker: boolean
    passportNumber: string | null
    passportValidFrom: string | null
    passportValidTo: string | null
    declaredOn: string | null
    note: string | null
    documentFileId: string | null
  }>,
) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  const before = await prisma.epfForm11.findUnique({ where: { employeeId } })

  const date = (value: string | null | undefined) =>
    value === undefined ? undefined : value === null ? null : toDateOnly(value)

  const data = {
    wasEpfMember: input.wasEpfMember,
    wasPensionMember: input.wasPensionMember,
    uan: input.uan,
    previousPfNumber: input.previousPfNumber,
    previousPensionNumber: input.previousPensionNumber,
    dateOfExitPrevious: date(input.dateOfExitPrevious),
    isInternationalWorker: input.isInternationalWorker,
    passportNumber: input.passportNumber,
    passportValidFrom: date(input.passportValidFrom),
    passportValidTo: date(input.passportValidTo),
    declaredOn: date(input.declaredOn),
    note: input.note,
    documentFileId: input.documentFileId,
  }

  return prisma.$transaction(async (tx) => {
    const row = await tx.epfForm11.upsert({
      where: { employeeId },
      create: { employeeId, ...data, recordedByAdminId: subject.type === 'ADMIN' ? subject.id : null },
      update: data,
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.epfForm11.save',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: before ? (view(before) as unknown as Prisma.InputJsonValue) : undefined,
        afterData: view(row) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(row)
  })
}
