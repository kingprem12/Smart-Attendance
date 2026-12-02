import { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString } from '../common/time.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { getPayslip, letterheadSnapshot, nextPayslipReference } from './payroll.service.js'
import { LOSS_OF_PAY_LINE } from './calculate.js'
import { suggestForPayslip } from './suggest.js'

/**
 * Turning an approved run into payslips (DENDO, 2026-10-22).
 *
 * Nothing is calculated here. Every figure was settled in the run, checked by
 * HR and approved by a Super Admin; this copies it onto a payslip and stamps
 * the two references that let the document be traced back — the run it came
 * from and the accounting entry that booked it.
 *
 * The journal entry must exist first, because its reference is printed on the
 * payslip and a payslip cannot be reissued to add it later (a published
 * payslip is locked). Generating the entry is a single call, so this is one
 * extra step in the right order rather than an obstacle.
 *
 * Payslips arrive as DRAFTS. Issuing them is still HR's deliberate act, the
 * same as for a one-off payslip — approving the payroll is a decision about
 * money, not about what the employee may read.
 */

/**
 * The payslip a run line will produce, as plain fields.
 *
 * Extracted so the PREVIEW and the real payslip come from one place. A
 * preview assembled separately would drift from what generation actually
 * writes, and a preview that differs from the document is worse than no
 * preview — HR would be verifying something that is not what goes out
 * (Raj, 2026-10-22).
 */
const payslipFieldsFor = (
  run: { month: Date; payDate: Date; reference: string; journalEntry: { reference: string } | null },
  line: RunLineForPayslip,
  bankDetail: { accountNumber: string; bankName: string } | null,
  letterhead: Awaited<ReturnType<typeof letterheadSnapshot>>,
  suggestion: Awaited<ReturnType<typeof suggestForPayslip>>,
) => {
  const lines = [
    ...line.components.map((c, index) => ({
      name: c.name,
      type: c.type,
      amount: Number(c.amount),
      yearToDate: suggestion.yearToDate.lines.find((y) => y.name === c.name)?.amount ?? null,
      displayOrder: index,
    })),
    // Its own line, so the breakdown explains the net — which it could not if
    // the deduction were folded into a total.
    ...(Number(line.lopAmount) > 0
      ? [{
          name: LOSS_OF_PAY_LINE,
          type: 'DEDUCTION' as const,
          amount: Number(line.lopAmount),
          yearToDate: null,
          displayOrder: line.components.length,
        }]
      : []),
  ]

  return {
    employeeId: line.employeeId,
    month: run.month,
    payDate: run.payDate,
    monthlyGrossSnapshot: Number(line.monthlyGross),
    employeeCodeSnapshot: line.employeeCodeSnapshot,
    employeeNameSnapshot: line.employeeNameSnapshot,
    employeeTypeSnapshot: line.employeeTypeSnapshot,
    departmentSnapshot: line.departmentSnapshot,
    designationSnapshot: line.designationSnapshot,
    bankAccountSnapshot: bankDetail?.accountNumber ?? null,
    bankNameSnapshot: bankDetail?.bankName ?? null,
    ...letterhead,

    /** The two references, printed on the document (DENDO, 2026-10-22). */
    payrollRunReference: run.reference,
    journalEntryReference: run.journalEntry?.reference ?? null,

    /** The month worked, exactly as the run settled it. */
    workingDays: Number(line.workingDays),
    absentDays: Number(line.absentDays),
    paymentDays: Number(line.payableDays),
    unmarkedDays: Number(line.unmarkedDays),
    lossOfPayDays: Number(line.lopDays),

    totalEarnings: Number(line.grossEarnings),
    totalDeductions: Number(line.totalDeductions),
    netPay: Number(line.netPay),
    grossYearToDate: suggestion.yearToDate.payslipsCounted
      ? suggestion.yearToDate.grossYearToDate
      : null,

    lines,
    leaveLines: suggestion.leave.map((l, index) => ({
      label: l.label,
      allocated: l.allocated,
      used: l.used,
      balance: l.balance,
      displayOrder: index,
    })),
  }
}

type RunLineForPayslip = Prisma.PayrollRunLineGetPayload<{ include: { components: true } }>

export const generatePayslipsForRun = async (subject: AuthSubject, runId: string) => {
  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: {
      journalEntry: { select: { reference: true } },
      lines: { where: { isExcluded: false }, include: { components: true } },
    },
  })
  if (!run) throw notFound('RUN_NOT_FOUND', 'That payroll run does not exist.')
  if (run.status !== 'APPROVED' && run.status !== 'PAID') {
    throw conflict(
      'RUN_NOT_APPROVED',
      `${run.reference} is ${run.status.toLowerCase()}. Payslips come from an approved run.`,
    )
  }
  if (!run.journalEntry) {
    throw unprocessable(
      'NO_JOURNAL_ENTRY',
      'Make the journal entry first — its reference is printed on each payslip, and an ' +
        'issued payslip cannot be changed to add it afterwards.',
    )
  }

  const month = dateOnlyString(run.month).slice(0, 7)
  const letterhead = await letterheadSnapshot()
  const created: string[] = []
  const skipped: { employeeName: string; reason: string }[] = []

  for (const line of run.lines) {
    if (line.payslipId) {
      skipped.push({ employeeName: line.employeeNameSnapshot, reason: 'ALREADY_GENERATED' })
      continue
    }

    const existing = await prisma.payslip.findUnique({
      where: { employeeId_month: { employeeId: line.employeeId, month: run.month } },
    })
    if (existing) {
      // Generated one-off before the run reached this person. Linked rather
      // than duplicated: one payslip per person per month, always.
      await prisma.payrollRunLine.update({
        where: { id: line.id },
        data: { payslipId: existing.id },
      })
      skipped.push({ employeeName: line.employeeNameSnapshot, reason: 'PAYSLIP_ALREADY_EXISTED' })
      continue
    }

    const [employee, suggestion] = await Promise.all([
      prisma.employee.findUnique({
        where: { id: line.employeeId },
        select: { bankDetail: true },
      }),
      // Only for the leave summary and the year-to-date figures, which are
      // statements about the person rather than about the payroll.
      suggestForPayslip(line.employeeId, month),
    ])

    const { lines, leaveLines, ...fields } = payslipFieldsFor(
      run,
      line,
      employee?.bankDetail ?? null,
      letterhead,
      suggestion,
    )

    const payslip = await prisma.$transaction(async (tx) => {
      const row = await tx.payslip.create({
        data: {
          // A run's payslip carries its own reference too, so every payslip
          // can be quoted by number (DENDO, 2026-10-26).
          reference: await nextPayslipReference(run.month, tx),
          ...fields,
          lines: { create: lines },
          ...(leaveLines.length ? { leaveLines: { create: leaveLines } } : {}),
        },
      })
      await tx.payrollRunLine.update({
        where: { id: line.id },
        data: { payslipId: row.id },
      })
      return row
    })

    created.push(payslip.id)
  }

  await recordAudit(subject, {
    action: 'payroll.run.payslips',
    entityType: 'PayrollRun',
    entityId: runId,
    afterData: {
      run: run.reference,
      created: created.length,
      skipped: skipped.length,
    } as unknown as Prisma.InputJsonValue,
  })

  if (created.length === 0 && skipped.length === 0) {
    throw unprocessable('NOTHING_TO_GENERATE', 'Every line in this run is excluded.')
  }

  return { runId, created: created.length, payslipIds: created, skipped }
}

/**
 * The payslip for one line of a run — the real one if it exists, otherwise a
 * preview of the one that will be generated (Raj, 2026-10-22).
 *
 * HR asked to be able to see the payslip from the run, for a draft run as
 * well as an approved one, so a month can be checked before anything is
 * issued. One endpoint serves both cases because the caller should not have
 * to know which it is getting, and `isPreview` says which it was.
 *
 * The preview is built by `payslipFieldsFor`, the same function generation
 * uses, so it cannot quietly differ from the document that goes out. It is
 * not written anywhere: previewing a draft run must not create a payslip, and
 * it must not count towards the year-to-date figures either.
 */
export const payslipForRunLine = async (subject: AuthSubject, lineId: string) => {
  const line = await prisma.payrollRunLine.findUnique({
    where: { id: lineId },
    include: { run: { include: { journalEntry: { select: { reference: true } } } }, components: true },
  })
  if (!line) throw notFound('RUN_LINE_NOT_FOUND', 'That payroll line does not exist.')

  if (line.payslipId) {
    return { isPreview: false, payslip: await getPayslip(subject, line.payslipId) }
  }

  const month = dateOnlyString(line.run.month).slice(0, 7)
  const [employee, suggestion, letterhead] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: line.employeeId },
      select: { bankDetail: true },
    }),
    suggestForPayslip(line.employeeId, month),
    letterheadSnapshot(),
  ])

  const fields = payslipFieldsFor(
    line.run,
    line,
    employee?.bankDetail ?? null,
    letterhead,
    suggestion,
  )

  return {
    isPreview: true,
    payslip: {
      // No id, because nothing was written. The synthetic ones below are only
      // for rendering a list.
      id: `preview-${line.id}`,
      employeeId: fields.employeeId,
      month,
      status: 'DRAFT' as const,
      payDate: dateOnlyString(fields.payDate),
      paymentMode: 'Bank Transfer',
      monthlyGross: fields.monthlyGrossSnapshot,
      employeeCode: fields.employeeCodeSnapshot,
      employeeName: fields.employeeNameSnapshot,
      employeeType: fields.employeeTypeSnapshot,
      department: fields.departmentSnapshot,
      designation: fields.designationSnapshot,
      bankAccount: fields.bankAccountSnapshot,
      bankName: fields.bankNameSnapshot,
      companyName: fields.companyNameSnapshot,
      companyAddress: fields.companyAddressSnapshot,
      companySecondAddress: fields.companySecondAddressSnapshot,
      companyPan: fields.companyPanSnapshot,
      companyGstin: fields.companyGstinSnapshot,
      footerNote: fields.footerNoteSnapshot,
      payrollRunReference: fields.payrollRunReference,
      // Null until the entry is made, which is honest: the preview shows the
      // document as it stands, and that reference genuinely is not known yet.
      journalEntryReference: fields.journalEntryReference,
      totalEarnings: fields.totalEarnings,
      totalDeductions: fields.totalDeductions,
      netPay: fields.netPay,
      attendance: {
        workingDays: fields.workingDays,
        absentDays: fields.absentDays,
        paymentDays: fields.paymentDays,
        unmarkedDays: fields.unmarkedDays,
        lossOfPayDays: fields.lossOfPayDays,
      },
      grossYearToDate: fields.grossYearToDate,
      leaveLines: fields.leaveLines.map((l, index) => ({ id: `preview-leave-${index}`, ...l })),
      lines: fields.lines.map((l, index) => ({ id: `preview-line-${index}`, ...l })),
      publishedAt: null,
    },
  }
}

/**
 * Issues every draft payslip a run produced (Raj, 2026-10-23).
 *
 * Generating and issuing stay two acts — approving payroll is a decision about
 * money, issuing is a decision about what the employee reads, and approval
 * must not silently publish. But that argues for ONE deliberate act, not one
 * per person: a run of fifty would otherwise be fifty clicks before anybody
 * could see their payslip.
 *
 * Idempotent. A payslip already issued is counted and skipped rather than
 * treated as an error, because the usual reason for a second call is that the
 * first was interrupted part way.
 */
export const publishPayslipsForRun = async (subject: AuthSubject, runId: string) => {
  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    select: { id: true, reference: true, status: true },
  })
  if (!run) throw notFound('RUN_NOT_FOUND', 'That payroll run does not exist.')
  if (run.status !== 'APPROVED' && run.status !== 'PAID') {
    throw conflict(
      'RUN_NOT_APPROVED',
      `${run.reference} is ${run.status.toLowerCase()}. Payslips are issued from an approved run.`,
    )
  }

  // Excluded people are left out: HR excluded them with a reason, and issuing
  // a payslip to somebody deliberately kept out of the run would undo that.
  const lines = await prisma.payrollRunLine.findMany({
    where: { runId, isExcluded: false, payslipId: { not: null } },
    select: { payslipId: true, employeeNameSnapshot: true },
  })
  if (lines.length === 0) {
    throw unprocessable(
      'NO_PAYSLIPS',
      'No payslips have been generated for this run yet. Generate them first.',
    )
  }

  const payslips = await prisma.payslip.findMany({
    where: { id: { in: lines.map((l) => l.payslipId!) } },
    select: { id: true, status: true, employeeNameSnapshot: true },
  })
  const drafts = payslips.filter((p) => p.status === 'DRAFT')
  const already = payslips.length - drafts.length

  if (drafts.length === 0) {
    return {
      runId,
      issued: 0,
      alreadyIssued: already,
      names: [] as string[],
    }
  }

  // One transaction, so a run is either issued or not: half a month's
  // payslips visible is worse than none, because nobody can tell which half.
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.payslip.updateMany({
      where: { id: { in: drafts.map((p) => p.id) }, status: 'DRAFT' },
      data: {
        status: 'PUBLISHED',
        publishedAt: now,
        publishedByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      },
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.run.payslips.publish',
        entityType: 'PayrollRun',
        entityId: runId,
        afterData: {
          run: run.reference,
          issued: drafts.length,
          employees: drafts.map((p) => p.employeeNameSnapshot),
        } as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
  })

  return {
    runId,
    issued: drafts.length,
    alreadyIssued: already,
    names: drafts.map((p) => p.employeeNameSnapshot),
  }
}
