import type { PayComponentType, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import { readSetting } from '../settings/settings.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { breakdownFor } from './structures.service.js'
import { LOSS_OF_PAY_LINE, lossOfPayAmount } from './calculate.js'

/**
 * Payroll (DENDO, 2026-10-15).
 *
 * HR enters each person's monthly salary and works out any deduction by hand;
 * the system formats, stores and serves the payslip. It does NOT compute pay
 * cuts from attendance — that was decided deliberately, so no figure on a
 * payslip is one HR did not choose.
 *
 * Two rules shape everything here:
 *
 *  - **A payslip is a statement about a month that has passed.** Every value
 *    printed on it is snapshotted when it is generated, so renaming a
 *    component, moving someone's department or revising a salary can never
 *    alter what was already issued (PRD §98).
 *  - **Draft until published.** The employee sees nothing until HR publishes,
 *    and a published payslip is locked — nobody should read a figure that was
 *    about to change.
 *
 * Pay is organisation-wide sensitive: a Department Admin sees none of it, not
 * even their own team's. That gate is on the router.
 */

/**
 * The next payslip reference for a month, e.g. PS-2026-10-004.
 *
 * Counted rather than kept in a counter, so there is nothing to drift. Every
 * payslip carries one whether or not it came from a payroll run, so none of
 * them looks half-finished and any of them can be quoted by number (DENDO,
 * 2026-10-26). A run's payslip carries this AND the run's PR- reference —
 * they answer different questions.
 */
export const nextPayslipReference = async (month: Date, tx: Prisma.TransactionClient) => {
  const taken = await tx.payslip.count({ where: { month } })
  const stamp = dateOnlyString(month).slice(0, 7)
  return `PS-${stamp}-${String(taken + 1).padStart(3, '0')}`
}

/**
 * Books a payslip that has no payroll run behind it.
 *
 * A dynamic import because journal.service imports this module for the
 * letterhead, and a static import either way round is a cycle.
 */
const bookPayslip = async (
  subject: AuthSubject,
  payslipId: string,
  tx: Prisma.TransactionClient,
) => {
  const { upsertPayslipJournalEntry } = await import('./journal.service.js')
  return upsertPayslipJournalEntry(subject, payslipId, tx)
}

/**
 * The next payroll-entry reference for a month, e.g. PE-2027-03-001.
 *
 * Its OWN series, not the run's (Raj, 2026-10-26). A PR- number means a
 * monthly payroll run; putting one on a payslip that was never part of a run
 * would mislead whoever traces it, the accountant most of all.
 */
const nextPayrollEntryReference = async (month: Date, tx: Prisma.TransactionClient) => {
  const taken = await tx.payslip.count({
    where: { month, payrollEntryReference: { not: null } },
  })
  const stamp = dateOnlyString(month).slice(0, 7)
  return `PE-${stamp}-${String(taken + 1).padStart(3, '0')}`
}

/** Money is kept to two places; a third would show up as a penny that does not add up. */
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

const componentView = (c: {
  id: string; name: string; type: PayComponentType; calculation: string
  appliesTo: string
  defaultValue: Prisma.Decimal; isActive: boolean; displayOrder: number
  accountId?: string | null
}) => ({
  id: c.id,
  name: c.name,
  type: c.type,
  calculation: c.calculation,
  appliesTo: c.appliesTo,
  defaultValue: Number(c.defaultValue),
  isActive: c.isActive,
  displayOrder: c.displayOrder,
  accountId: c.accountId ?? null,
})

// ------------------------------------------------------- component library --

export const listPayComponents = async (forEmployeeType?: 'EMPLOYEE' | 'INTERN') => {
  const rows = await prisma.payComponent.findMany({
    // Narrowed when the caller says who the payslip is for, so a full-timer is
    // never offered a stipend and an intern is never offered a salary.
    where: forEmployeeType ? { OR: [{ appliesTo: 'ALL' }, { appliesTo: forEmployeeType }] } : {},
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
  })
  return rows.map(componentView)
}

export const createPayComponent = async (
  subject: AuthSubject,
  input: {
    name: string; type: PayComponentType
    calculation: 'FIXED' | 'PERCENT_OF_GROSS'; defaultValue: number
    appliesTo: 'ALL' | 'EMPLOYEE' | 'INTERN'
    isActive: boolean; displayOrder: number
    accountId?: string | null
  },
) => {
  const clash = await prisma.payComponent.findUnique({ where: { name: input.name } })
  if (clash) throw conflict('COMPONENT_NAME_TAKEN', 'A component with this name already exists.')
  assertPercentInRange(input.calculation, input.defaultValue)

  return prisma.$transaction(async (tx) => {
    const created = await tx.payComponent.create({ data: input })
    await recordAudit(
      subject,
      {
        action: 'payroll.component.create',
        entityType: 'PayComponent',
        entityId: created.id,
        afterData: componentView(created) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return componentView(created)
  })
}

export const updatePayComponent = async (
  subject: AuthSubject,
  componentId: string,
  input: Partial<{
    name: string; type: PayComponentType
    calculation: 'FIXED' | 'PERCENT_OF_GROSS'; defaultValue: number
    isActive: boolean; displayOrder: number
    accountId: string | null
  }>,
) => {
  const before = await prisma.payComponent.findUnique({ where: { id: componentId } })
  if (!before) throw notFound('COMPONENT_NOT_FOUND', 'That pay component does not exist.')

  if (input.name && input.name !== before.name) {
    const clash = await prisma.payComponent.findUnique({ where: { name: input.name } })
    if (clash) throw conflict('COMPONENT_NAME_TAKEN', 'A component with this name already exists.')
  }
  assertPercentInRange(
    input.calculation ?? (before.calculation as 'FIXED' | 'PERCENT_OF_GROSS'),
    input.defaultValue ?? Number(before.defaultValue),
  )

  return prisma.$transaction(async (tx) => {
    const updated = await tx.payComponent.update({ where: { id: componentId }, data: input })
    await recordAudit(
      subject,
      {
        action: 'payroll.component.update',
        entityType: 'PayComponent',
        entityId: componentId,
        beforeData: componentView(before) as unknown as Prisma.InputJsonValue,
        afterData: componentView(updated) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return componentView(updated)
  })
}

/**
 * Removes a component from the library.
 *
 * A real delete, not a hidden row: every payslip line is a snapshot of the
 * name and amount, so nothing already issued refers to this. Deleting it
 * removes it from future pickers and nothing else.
 */
export const deletePayComponent = async (subject: AuthSubject, componentId: string) => {
  const before = await prisma.payComponent.findUnique({ where: { id: componentId } })
  if (!before) throw notFound('COMPONENT_NOT_FOUND', 'That pay component does not exist.')

  return prisma.$transaction(async (tx) => {
    await tx.payComponent.delete({ where: { id: componentId } })
    await recordAudit(
      subject,
      {
        action: 'payroll.component.delete',
        entityType: 'PayComponent',
        entityId: componentId,
        beforeData: componentView(before) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return { id: componentId, deleted: true }
  })
}

const assertPercentInRange = (calculation: string, value: number) => {
  // A percentage over 100 would quietly pay more than the gross it is a share
  // of, which reads as a typo nobody catches until the money has gone.
  if (calculation === 'PERCENT_OF_GROSS' && value > 100) {
    throw unprocessable('PERCENT_OUT_OF_RANGE', 'A percentage of gross cannot exceed 100.')
  }
}

// -------------------------------------------------------------- salaries ---

/**
 * Sets what an employee is paid a month, from a date.
 *
 * Appends rather than overwrites, so a payslip issued months ago can still
 * explain the figure it used. Re-sending the same start date revises that
 * entry rather than stacking a second one on the same day.
 */
export const setSalary = async (
  subject: AuthSubject,
  employeeId: string,
  input: {
    monthlyGross: number
    effectiveFrom: string
    note?: string
    /** A structure to copy the breakdown from (DENDO, 2026-10-22). */
    structureId?: string | null
    /** The breakdown itself, when HR is adjusting it for this person alone. */
    lines?: {
      componentId: string
      calculation?: 'FIXED' | 'PERCENT_OF_GROSS'
      value: number
      displayOrder?: number
    }[]
  },
) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true, status: true },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  if (employee.status === 'TERMINATED') {
    throw unprocessable('EMPLOYEE_TERMINATED', 'A terminated employee has no future salary to set.')
  }

  const effectiveFrom = toDateOnly(input.effectiveFrom)
  const previous = await prisma.employeeSalary.findUnique({
    where: { employeeId_effectiveFrom: { employeeId, effectiveFrom } },
  })

  // Resolved before the transaction opens, because it validates: a bad
  // component id should fail without having written anything.
  const sendingBreakdown = input.lines !== undefined || input.structureId !== undefined
  const breakdown = sendingBreakdown
    ? await breakdownFor({ structureId: input.structureId, lines: input.lines })
    : null

  return prisma.$transaction(async (tx) => {
    const row = await tx.employeeSalary.upsert({
      where: { employeeId_effectiveFrom: { employeeId, effectiveFrom } },
      create: {
        employeeId,
        monthlyGross: input.monthlyGross,
        effectiveFrom,
        note: input.note ?? null,
        structureId: input.structureId ?? null,
        setByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      },
      update: {
        monthlyGross: input.monthlyGross,
        note: input.note ?? null,
        ...(sendingBreakdown ? { structureId: input.structureId ?? null } : {}),
      },
    })

    // Replaced wholesale rather than patched: a breakdown is a shape, and
    // half-applying one is how a payslip ends up missing a line.
    if (breakdown) {
      await tx.employeeSalaryLine.deleteMany({ where: { employeeSalaryId: row.id } })
      if (breakdown.length) {
        await tx.employeeSalaryLine.createMany({
          data: breakdown.map((l) => ({
            employeeSalaryId: row.id,
            componentId: l.componentId,
            name: l.name,
            type: l.type,
            calculation: l.calculation,
            value: l.value,
            displayOrder: l.displayOrder,
          })),
        })
      }
    }
    await recordAudit(
      subject,
      {
        action: 'payroll.salary.set',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: previous ? { monthlyGross: Number(previous.monthlyGross) } : undefined,
        afterData: {
          monthlyGross: input.monthlyGross,
          effectiveFrom: input.effectiveFrom,
          structureId: input.structureId ?? null,
          lines: breakdown?.length ?? 0,
        },
      },
      tx,
    )
    const written = await tx.employeeSalary.findUniqueOrThrow({
      where: { id: row.id },
      include: salaryInclude,
    })
    return salaryView(written)
  })
}

const salaryInclude = {
  lines: { orderBy: [{ displayOrder: 'asc' as const }] },
  structure: { select: { name: true } },
}

type SalaryRow = Prisma.EmployeeSalaryGetPayload<{ include: typeof salaryInclude }>

const salaryView = (r: SalaryRow) => ({
  id: r.id,
  employeeId: r.employeeId,
  monthlyGross: Number(r.monthlyGross),
  effectiveFrom: dateOnlyString(r.effectiveFrom),
  note: r.note,
  structureId: r.structureId,
  structureName: r.structure?.name ?? null,
  lines: r.lines.map((l) => ({
    id: l.id,
    componentId: l.componentId,
    name: l.name,
    type: l.type,
    calculation: l.calculation,
    value: Number(l.value),
    displayOrder: l.displayOrder,
  })),
})

export const salaryHistory = async (employeeId: string) => {
  const rows = await prisma.employeeSalary.findMany({
    where: { employeeId },
    orderBy: { effectiveFrom: 'desc' },
    include: salaryInclude,
  })
  return rows.map(salaryView)
}

/** The salary in force on a date — the latest one starting on or before it. */
const salaryOn = async (employeeId: string, on: Date) =>
  prisma.employeeSalary.findFirst({
    where: { employeeId, effectiveFrom: { lte: on } },
    orderBy: { effectiveFrom: 'desc' },
  })

// -------------------------------------------------------------- payslips ---

const payslipInclude = {
  lines: { orderBy: { displayOrder: 'asc' } },
  leaveLines: { orderBy: { displayOrder: 'asc' } },
} satisfies Prisma.PayslipInclude

type PayslipRow = Prisma.PayslipGetPayload<{ include: typeof payslipInclude }>

const payslipView = (p: PayslipRow) => ({
  reference: p.reference,
  /** Decides what the document shows — an intern's prints no journal entry. */
  employeeType: p.employeeTypeSnapshot,
  /** Set only on a payslip issued outside a run; a run's carries PR- instead. */
  payrollEntryReference: p.payrollEntryReference,
  id: p.id,
  employeeId: p.employeeId,
  month: dateOnlyString(p.month).slice(0, 7),
  status: p.status,
  payDate: dateOnlyString(p.payDate),
  paymentMode: p.paymentMode,
  monthlyGross: Number(p.monthlyGrossSnapshot),
  employeeCode: p.employeeCodeSnapshot,
  employeeName: p.employeeNameSnapshot,
  department: p.departmentSnapshot,
  designation: p.designationSnapshot,
  bankAccount: p.bankAccountSnapshot,
  bankName: p.bankNameSnapshot,
  companyName: p.companyNameSnapshot,
  companyAddress: p.companyAddressSnapshot,
  companySecondAddress: p.companySecondAddressSnapshot,
  companyPan: p.companyPanSnapshot,
  companyGstin: p.companyGstinSnapshot,
  footerNote: p.footerNoteSnapshot,
  /**
   * Where this payslip came from (DENDO, 2026-10-22). Null on one generated
   * one-off rather than from a payroll run.
   */
  payrollRunReference: p.payrollRunReference,
  journalEntryReference: p.journalEntryReference,
  totalEarnings: Number(p.totalEarnings),
  totalDeductions: Number(p.totalDeductions),
  netPay: Number(p.netPay),
  publishedAt: p.publishedAt,
  /**
   * The month worked. Null throughout means HR left the block off, and the
   * payslip does not print it (DENDO, 2026-10-20).
   */
  attendance:
    p.workingDays === null && p.paymentDays === null && p.lossOfPayDays === null
      ? null
      : {
          workingDays: p.workingDays === null ? null : Number(p.workingDays),
          absentDays: p.absentDays === null ? null : Number(p.absentDays),
          paymentDays: p.paymentDays === null ? null : Number(p.paymentDays),
          unmarkedDays: p.unmarkedDays === null ? null : Number(p.unmarkedDays),
          lossOfPayDays: p.lossOfPayDays === null ? null : Number(p.lossOfPayDays),
        },
  grossYearToDate: p.grossYearToDate === null ? null : Number(p.grossYearToDate),
  leaveLines: p.leaveLines.map((l) => ({
    id: l.id,
    label: l.label,
    allocated: Number(l.allocated),
    used: Number(l.used),
    balance: Number(l.balance),
  })),
  lines: p.lines.map((l) => ({
    id: l.id,
    name: l.name,
    type: l.type,
    amount: Number(l.amount),
    yearToDate: l.yearToDate === null ? null : Number(l.yearToDate),
  })),
})

/**
 * Prices loss of pay onto a one-off payslip (DENDO, 2026-10-22).
 *
 * Until today the month-worked block on this flow was printed and nothing
 * more: HR could raise the loss-of-pay days and the net pay would not move,
 * which read as the figure being wrong rather than as the block being
 * decorative (Raj, 2026-10-22). It now costs what it costs on a payroll run,
 * using the same formula, so a correction issued by hand and the monthly run
 * cannot disagree.
 *
 * The line is REPLACED rather than added to, so lowering the days lowers the
 * deduction and clearing them removes it. HR's own lines are untouched: the
 * system owns exactly the line named "Loss of Pay" and nothing else.
 *
 * Without working days there is no divisor, so nothing is priced — the block
 * is then back to being a statement about the month, which is honest.
 */
const withLossOfPay = (
  lines: { name: string; type: PayComponentType; amount: number; yearToDate: number | null; displayOrder: number }[],
  monthlyGross: number,
  attendance: { workingDays?: number | null; lossOfPayDays?: number | null } | null | undefined,
) => {
  const kept = lines.filter((line) => line.name !== LOSS_OF_PAY_LINE)
  const workingDays = Number(attendance?.workingDays ?? 0)
  const lopDays = Number(attendance?.lossOfPayDays ?? 0)
  if (workingDays <= 0 || lopDays <= 0) {
    return kept.map((line, index) => ({ ...line, displayOrder: index }))
  }

  const amount = lossOfPayAmount(monthlyGross, workingDays, lopDays)
  return [
    ...kept,
    // Last, and its own line, so the breakdown explains the net rather than
    // folding the deduction into a total nobody can take apart.
    {
      name: LOSS_OF_PAY_LINE,
      type: 'DEDUCTION' as PayComponentType,
      amount,
      yearToDate: null,
      displayOrder: kept.length,
    },
  ].map((line, index) => ({ ...line, displayOrder: index }))
}

const totalsFor = (lines: { type: PayComponentType; amount: number }[]) => {
  const totalEarnings = round2(
    lines.filter((l) => l.type === 'EARNING').reduce((sum, l) => sum + l.amount, 0),
  )
  const totalDeductions = round2(
    lines.filter((l) => l.type === 'DEDUCTION').reduce((sum, l) => sum + l.amount, 0),
  )
  return { totalEarnings, totalDeductions, netPay: round2(totalEarnings - totalDeductions) }
}

/**
 * The account number is printed in FULL on a payslip (DENDO, 2026-10-23).
 *
 * It was masked to the last four from 2026-10-15, on the reasoning that a
 * payslip travels by email and a PDF hands the number to whoever opens it.
 * DENDO has decided the opposite: the full number is what the document is
 * expected to carry, and a masked one is no use to the employee or to anyone
 * checking a payment against a bank statement. Recorded rather than quietly
 * reversed, because the trade-off has not gone away — a payslip PDF is still
 * a forwardable document (D124).
 */

/**
 * The letterhead as it stands right now, ready to be copied onto a payslip.
 *
 * Shared by the one-off dialog and the payroll run, so a payslip issued from
 * either carries the same company details — and a change to the settings
 * reaches both or neither.
 */
export const letterheadSnapshot = async () => {
  const [
    companyName, companyAddress, footerNote,
    companyPan, companyGstin, secondAddressEnabled, secondAddress, secondAddressLabel,
  ] = await Promise.all([
    readSetting('payslipCompanyName'),
    readSetting('payslipCompanyAddress'),
    readSetting('payslipFooterNote'),
    readSetting('payslipCompanyPan'),
    readSetting('payslipCompanyGstin'),
    readSetting('payslipSecondAddressEnabled'),
    readSetting('payslipCompanySecondAddress'),
    readSetting('payslipSecondAddressLabel'),
  ])
  return {
    companyNameSnapshot: companyName,
    companyAddressSnapshot: companyAddress || null,
    footerNoteSnapshot: footerNote || null,
    companyPanSnapshot: companyPan || null,
    companyGstinSnapshot: companyGstin || null,
    // Stored only when it is switched on, so turning the toggle off later
    // does not strip it from payslips already issued with it.
    companySecondAddressSnapshot:
      secondAddressEnabled && secondAddress ? `${secondAddressLabel}: ${secondAddress}` : null,
  }
}

/** The include and view a payslip is read with, shared with the payroll run. */
export const payslipReadShape = () => payslipInclude

/**
 * Builds a DRAFT payslip for one person and one month.
 *
 * `payDate` is required and never guessed: DENDO credits salary on a different
 * date each month (2026-10-15), so a default would be wrong more often than
 * right and wrong in a way nobody would notice.
 *
 * Lines are prefilled from the components HR chose — a fixed amount as it
 * stands, a percentage as a share of the gross — and HR then sets the final
 * figure on every line by hand.
 */
export const generatePayslip = async (
  subject: AuthSubject,
  input: {
    employeeId: string
    month: string
    payDate: string
    componentIds?: string[]
    components?: {
      componentId: string
      calculation?: 'FIXED' | 'PERCENT_OF_GROSS'
      value?: number
    }[]
    paymentMode?: string
    attendance?: {
      workingDays?: number; absentDays?: number; paymentDays?: number
      unmarkedDays?: number; lossOfPayDays?: number
    }
    leaveLines?: { label: string; allocated: number; used: number; balance: number }[]
    grossYearToDate?: number
    lineYearToDate?: { name: string; amount: number }[]
  },
) => {
  const month = toDateOnly(`${input.month}-01`)
  // The salary in force at the END of the month it covers, so a revision
  // partway through the month applies to that month's payslip.
  const monthEnd = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0))

  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
    include: {
      departmentHistory: { where: { effectiveTo: null }, include: { department: true }, take: 1 },
      bankDetail: true,
    },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  const existing = await prisma.payslip.findUnique({
    where: { employeeId_month: { employeeId: input.employeeId, month } },
  })
  if (existing) {
    throw conflict('PAYSLIP_EXISTS', 'A payslip for this person and month already exists.')
  }

  const salary = await salaryOn(input.employeeId, monthEnd)
  if (!salary) {
    throw unprocessable(
      'NO_SALARY_SET',
      'No monthly salary is on record for this employee for that month. Set one first.',
    )
  }
  const gross = Number(salary.monthlyGross)

  // Either shape: the full breakdown with its own figures, or just which
  // components to take at their defaults.
  const chosenIds = input.components?.length
    ? input.components.map((c) => c.componentId)
    : input.componentIds
  const overrides = new Map(
    (input.components ?? []).map((c) => [c.componentId, c]),
  )

  const components = await prisma.payComponent.findMany({
    where: chosenIds?.length ? { id: { in: chosenIds } } : { isActive: true },
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
  })
  if (components.length === 0) {
    throw unprocessable(
      'NO_COMPONENTS',
      'No pay components were selected, and none are active. Set them up first.',
    )
  }

  const lines = components.map((c, index) => {
    // What HR typed for this payslip, or the component's own default.
    const override = overrides.get(c.id)
    const calculation = override?.calculation ?? c.calculation
    const value = override?.value ?? Number(c.defaultValue)
    assertPercentInRange(calculation, value)

    const ytd = input.lineYearToDate?.find((y) => y.name === c.name)

    return {
      name: c.name,
      type: c.type,
      amount:
        calculation === 'PERCENT_OF_GROSS'
          ? round2((gross * value) / 100)
          : round2(value),
      yearToDate: ytd ? round2(ytd.amount) : null,
      displayOrder: index,
    }
  })
  const priced = withLossOfPay(lines, gross, input.attendance)
  const totals = totalsFor(priced)

  // The letterhead as it stands today, copied onto the payslip like everything
  // else on it.
  const letterhead = await letterheadSnapshot()

  return prisma.$transaction(async (tx) => {
    const created = await tx.payslip.create({
      data: {
        reference: await nextPayslipReference(month, tx),
        // No run produced this one, so it is its own payroll entry.
        payrollEntryReference: await nextPayrollEntryReference(month, tx),
        employeeId: input.employeeId,
        month,
        payDate: toDateOnly(input.payDate),
        ...(input.paymentMode ? { paymentMode: input.paymentMode } : {}),
        monthlyGrossSnapshot: gross,
        employeeCodeSnapshot: employee.employeeCode,
        employeeNameSnapshot: `${employee.firstName} ${employee.lastName}`,
        employeeTypeSnapshot: employee.type,
        departmentSnapshot: employee.departmentHistory[0]?.department.name ?? null,
        designationSnapshot: employee.designation,
        bankAccountSnapshot: employee.bankDetail?.accountNumber ?? null,
        bankNameSnapshot: employee.bankDetail?.bankName ?? null,
        ...letterhead,
        ...totals,
        ...(input.attendance ?? {}),
        grossYearToDate: input.grossYearToDate ?? null,
        lines: { create: priced },
        ...(input.leaveLines?.length
          ? {
              leaveLines: {
                create: input.leaveLines.map((l, index) => ({ ...l, displayOrder: index })),
              },
            }
          : {}),
      },
      include: payslipInclude,
    })
    /**
     * Booked as it is created, so its journal entry number is on the document
     * from the start (Raj, 2026-10-26). Safe to book this early only because
     * deleting the draft takes the entry with it — the foreign key cascades.
     */
    const entry = await bookPayslip(subject, created.id, tx)
    const stamped = await tx.payslip.update({
      where: { id: created.id },
      data: { journalEntryReference: entry.reference },
      include: payslipInclude,
    })

    await recordAudit(
      subject,
      {
        action: 'payroll.payslip.generate',
        entityType: 'Payslip',
        entityId: created.id,
        afterData: {
          month: input.month,
          employeeCode: employee.employeeCode,
          payrollEntry: stamped.payrollEntryReference,
          journalEntry: entry.reference,
          ...totals,
        },
      },
      tx,
    )
    return payslipView(stamped)
  })
}

const assertDraft = (status: string) => {
  if (status !== 'DRAFT') {
    throw conflict(
      'PAYSLIP_PUBLISHED',
      'This payslip has been issued and can no longer be changed.',
    )
  }
}

/** Edits a draft. HR sets the final figure on every line. */
export const updatePayslip = async (
  subject: AuthSubject,
  payslipId: string,
  input: {
    payDate?: string
    paymentMode?: string
    lines?: { name: string; type: PayComponentType; amount: number; yearToDate?: number }[]
    attendance?: {
      workingDays?: number; absentDays?: number; paymentDays?: number
      unmarkedDays?: number; lossOfPayDays?: number
    }
    leaveLines?: { label: string; allocated: number; used: number; balance: number }[]
    grossYearToDate?: number
  },
) => {
  const before = await prisma.payslip.findUnique({
    where: { id: payslipId },
    include: { lines: { orderBy: { displayOrder: 'asc' } } },
  })
  if (!before) throw notFound('PAYSLIP_NOT_FOUND', 'That payslip does not exist.')
  assertDraft(before.status)

  /**
   * The breakdown and the month as they will stand AFTER this edit.
   *
   * Both are needed even when only one was sent, because loss of pay is
   * priced from the two together: raising the days with no `lines` in the
   * request still has to move the deduction, and that is the whole of what
   * was reported wrong (Raj, 2026-10-22).
   */
  const effectiveLines = (input.lines ?? before.lines).map((l, index) => ({
    name: l.name,
    type: l.type,
    amount: Number(l.amount),
    yearToDate: l.yearToDate === undefined || l.yearToDate === null ? null : Number(l.yearToDate),
    displayOrder: index,
  }))
  const effectiveAttendance = {
    workingDays: input.attendance?.workingDays ?? (
      before.workingDays === null ? null : Number(before.workingDays)
    ),
    lossOfPayDays: input.attendance?.lossOfPayDays ?? (
      before.lossOfPayDays === null ? null : Number(before.lossOfPayDays)
    ),
  }
  const priced = withLossOfPay(
    effectiveLines,
    Number(before.monthlyGrossSnapshot),
    effectiveAttendance,
  )
  const totals = totalsFor(priced)

  return prisma.$transaction(async (tx) => {
    // Replaced wholesale rather than patched: the request carries the whole
    // breakdown, and merging would leave a line HR had removed in place. Done
    // on every edit, not only when `lines` was sent, because the loss-of-pay
    // line may need adding or removing when only the days changed.
    await tx.payslipLine.deleteMany({ where: { payslipId } })
    await tx.payslipLine.createMany({
      data: priced.map((l, index) => ({
        payslipId, name: l.name, type: l.type, amount: l.amount,
        yearToDate: l.yearToDate,
        displayOrder: index,
      })),
    })
    // The leave summary is replaced wholesale too, for the same reason: HR
    // sends the table they want printed, not a patch to the one there.
    if (input.leaveLines) {
      await tx.payslipLeaveLine.deleteMany({ where: { payslipId } })
      if (input.leaveLines.length > 0) {
        await tx.payslipLeaveLine.createMany({
          data: input.leaveLines.map((l, index) => ({ ...l, payslipId, displayOrder: index })),
        })
      }
    }
    const updated = await tx.payslip.update({
      where: { id: payslipId },
      data: {
        ...(input.payDate ? { payDate: toDateOnly(input.payDate) } : {}),
        ...(input.paymentMode ? { paymentMode: input.paymentMode } : {}),
        ...(input.attendance ?? {}),
        ...(input.grossYearToDate === undefined
          ? {}
          : { grossYearToDate: input.grossYearToDate }),
        ...totals,
      },
      include: payslipInclude,
    })
    /**
     * Rebuilt, because the figures just changed (Raj, 2026-10-26). An entry
     * left as it was would describe a payslip that no longer exists, and the
     * books would be out of step with the document they are meant to explain.
     * The JE- number is kept — it is already printed.
     */
    if (!updated.payrollRunReference) {
      await bookPayslip(subject, payslipId, tx)
    }

    await recordAudit(
      subject,
      {
        action: 'payroll.payslip.update',
        entityType: 'Payslip',
        entityId: payslipId,
        beforeData: { netPay: Number(before.netPay) },
        afterData: { netPay: Number(updated.netPay) },
      },
      tx,
    )
    return payslipView(updated)
  })
}

/**
 * Issues the payslip. From here the employee can see it and nobody can change
 * it — a figure somebody has been paid on is not something to edit quietly.
 */
export const publishPayslip = async (subject: AuthSubject, payslipId: string) => {
  const before = await prisma.payslip.findUnique({ where: { id: payslipId } })
  if (!before) throw notFound('PAYSLIP_NOT_FOUND', 'That payslip does not exist.')
  if (before.status === 'PUBLISHED') {
    throw conflict('ALREADY_PUBLISHED', 'This payslip has already been issued.')
  }

  return prisma.$transaction(async (tx) => {
    /**
     * The entry is made at generation now (Raj, 2026-10-26), so this is only
     * a safety net — for a draft created before that change, which has none.
     * A payslip that came FROM a run is left alone: the run's entry books it,
     * and a second would double-count the month.
     */
    let journalEntryReference = before.journalEntryReference
    if (!before.payrollRunReference && !journalEntryReference) {
      const entry = await bookPayslip(subject, payslipId, tx)
      journalEntryReference = entry.reference
    }

    const published = await tx.payslip.update({
      where: { id: payslipId },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        publishedByAdminId: subject.type === 'ADMIN' ? subject.id : null,
        ...(journalEntryReference === before.journalEntryReference
          ? {}
          : { journalEntryReference }),
      },
      include: payslipInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.payslip.publish',
        entityType: 'Payslip',
        entityId: payslipId,
        afterData: {
          employeeCode: published.employeeCodeSnapshot,
          month: dateOnlyString(published.month).slice(0, 7),
          netPay: Number(published.netPay),
        },
      },
      tx,
    )
    return payslipView(published)
  })
}

/** Discards a draft. A published payslip is never deleted. */
export const deletePayslip = async (subject: AuthSubject, payslipId: string) => {
  const before = await prisma.payslip.findUnique({ where: { id: payslipId } })
  if (!before) throw notFound('PAYSLIP_NOT_FOUND', 'That payslip does not exist.')
  assertDraft(before.status)

  return prisma.$transaction(async (tx) => {
    await tx.payslip.delete({ where: { id: payslipId } })
    await recordAudit(
      subject,
      {
        action: 'payroll.payslip.delete_draft',
        entityType: 'Payslip',
        entityId: payslipId,
        beforeData: {
          employeeCode: before.employeeCodeSnapshot,
          month: dateOnlyString(before.month).slice(0, 7),
        },
      },
      tx,
    )
    return { id: payslipId, deleted: true }
  })
}

export const listPayslips = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; month?: string; employeeId?: string; status?: string },
) => {
  // An employee sees their own, and only once issued.
  const mine = subject.type === 'EMPLOYEE'
  // Anyone else must be org-wide. The route cannot gate this one by role,
  // because it is also the employee's own list — so the guard lives here, and
  // without it a Department Admin listing payslips would read everybody's pay
  // (found by a live check, 2026-10-15; the route-level tests had covered only
  // the admin-only endpoints).
  if (!mine && !isOrgWide(subject)) throw forbidden()
  const where: Prisma.PayslipWhereInput = {
    ...(mine
      ? { employeeId: subject.id, status: 'PUBLISHED' as const }
      : {
          ...(query.employeeId ? { employeeId: query.employeeId } : {}),
          ...(query.status ? { status: query.status as never } : {}),
        }),
    ...(query.month ? { month: toDateOnly(`${query.month}-01`) } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.payslip.findMany({
      where,
      include: payslipInclude,
      orderBy: [{ month: 'desc' }, { employeeCodeSnapshot: 'asc' }],
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.payslip.count({ where }),
  ])
  return paginate(rows.map(payslipView), total, query.page, query.pageSize)
}

export const getPayslip = async (subject: AuthSubject, payslipId: string) => {
  const row = await prisma.payslip.findUnique({ where: { id: payslipId }, include: payslipInclude })
  if (!row) throw notFound('PAYSLIP_NOT_FOUND', 'That payslip does not exist.')

  if (subject.type === 'EMPLOYEE') {
    // 404 rather than 403 for somebody else's, so it does not confirm one
    // exists. A draft is invisible to the employee for the same reason.
    if (row.employeeId !== subject.id || row.status !== 'PUBLISHED') {
      throw notFound('PAYSLIP_NOT_FOUND', 'That payslip does not exist.')
    }
  } else if (!isOrgWide(subject)) {
    throw forbidden()
  }
  return payslipView(row)
}
