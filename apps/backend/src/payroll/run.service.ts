import { Prisma } from '@prisma/client'
import type { PayrollRunStatus } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { suggestForPayslip } from './suggest.js'
import { computeLine, totalsFor, type ComponentInput } from './calculate.js'
import { mapWithLimit } from '../common/concurrency.js'
import { upsertRunJournalEntry } from './journal.service.js'

/**
 * How many people are read from the database at once while a run is built.
 *
 * Each person costs several queries, so an unbounded `Promise.all` over a
 * hundred people opens hundreds of them at once and exhausts the database's
 * connections (found 2026-10-22). Small enough to be safe, large enough that
 * a run of a hundred is still quick.
 */
const READ_CONCURRENCY = 4

/**
 * The payroll run — DENDO's payroll entry (DENDO, 2026-10-22).
 *
 * One run covers one month for everybody. It is built from what the HRMS
 * already knows, corrected by HR where the records are wrong, reviewed,
 * approved by a Super Admin, and only then turned into payslips and an
 * accounting entry.
 *
 * The rules that matter, and why:
 *
 *  - **HR decides, the system adds up.** Working days are a figure HR sets
 *    for the month; LOP days are HR's per person. The records propose both
 *    and settle neither (D109).
 *  - **One live run per month.** A second run for a month already being paid
 *    is how somebody gets paid twice. A cancelled run leaves the month free,
 *    because abandoning an attempt is not the same as having paid.
 *  - **Approval freezes it.** From APPROVED nothing about the money may
 *    change. Editing a REVIEWED run is allowed but drops it back to DRAFT and
 *    records that it had been reviewed, so nobody signs off a version they
 *    did not read.
 *  - **Every manual change carries a reason.** Not optional: a payroll
 *    override without a reason is the one thing an audit cannot resolve.
 *  - **Approving is not paying.** Nor is generating the journal entry. Paid is
 *    its own act, by a Super Admin, after the money has actually gone
 *    (DENDO, 2026-10-22).
 */

/** Statuses that occupy a month. CANCELLED does not. */
const LIVE_STATUSES: PayrollRunStatus[] = ['DRAFT', 'REVIEWED', 'APPROVED', 'PAID']

/** Once approved, the money is settled and nothing may move it. */
const FROZEN_STATUSES: PayrollRunStatus[] = ['APPROVED', 'PAID', 'CANCELLED']

const monthStart = (month: string) => new Date(`${month}-01T00:00:00.000Z`)

const assertSuperAdmin = (subject: AuthSubject, what: string) => {
  if (subject.type !== 'ADMIN' || subject.role !== 'SUPER_ADMIN') {
    throw forbidden('SUPER_ADMIN_ONLY', `Only a Super Admin may ${what}.`)
  }
}

const adminId = (subject: AuthSubject) => (subject.type === 'ADMIN' ? subject.id : null)

// ------------------------------------------------------------- references --

/**
 * The next reference for a month, e.g. PR-2026-10-002.
 *
 * Counts the runs already made for that month rather than keeping a counter,
 * so there is nothing to drift. A cancelled run still consumes its number:
 * reusing it would make two different runs share a reference, and that
 * reference is printed on payslips.
 */
const nextRunReference = async (month: Date, tx: Prisma.TransactionClient) => {
  const taken = await tx.payrollRun.count({ where: { month } })
  const stamp = dateOnlyString(month).slice(0, 7)
  return `PR-${stamp}-${String(taken + 1).padStart(3, '0')}`
}

// ------------------------------------------------------------------ views --

const runInclude = {
  lines: {
    orderBy: [{ employeeCodeSnapshot: 'asc' as const }],
    include: {
      components: { orderBy: [{ displayOrder: 'asc' as const }] },
      overrides: { orderBy: [{ createdAt: 'desc' as const }] },
    },
  },
  journalEntry: { select: { id: true, reference: true } },
}

type RunRow = Prisma.PayrollRunGetPayload<{ include: typeof runInclude }>

const lineView = (l: RunRow['lines'][number]) => ({
  id: l.id,
  employeeId: l.employeeId,
  employeeCode: l.employeeCodeSnapshot,
  employeeName: l.employeeNameSnapshot,
  employeeType: l.employeeTypeSnapshot,
  department: l.departmentSnapshot,
  designation: l.designationSnapshot,
  workingDays: Number(l.workingDays),
  workedDays: Number(l.workedDays),
  paidLeaveDays: Number(l.paidLeaveDays),
  lopDays: Number(l.lopDays),
  absentDays: Number(l.absentDays),
  unmarkedDays: Number(l.unmarkedDays),
  payableDays: Number(l.payableDays),
  /** Which figures HR typed rather than accepted, so the panel can mark them. */
  overriddenFields: l.overriddenFields,
  monthlyGross: Number(l.monthlyGross),
  grossEarnings: Number(l.grossEarnings),
  lopAmount: Number(l.lopAmount),
  otherDeductions: Number(l.otherDeductions),
  totalDeductions: Number(l.totalDeductions),
  netPay: Number(l.netPay),
  validationCodes: l.validationCodes,
  isExcluded: l.isExcluded,
  excludeReason: l.excludeReason,
  payslipId: l.payslipId,
  components: l.components.map((c) => ({
    id: c.id,
    componentId: c.componentId,
    name: c.name,
    type: c.type,
    calculation: c.calculation,
    value: Number(c.value),
    amount: Number(c.amount),
    isOverridden: c.isOverridden,
    displayOrder: c.displayOrder,
  })),
  overrides: l.overrides.map((o) => ({
    id: o.id,
    field: o.field,
    previousValue: o.previousValue,
    newValue: o.newValue,
    reason: o.reason,
    changedByAdminId: o.changedByAdminId,
    at: o.createdAt.toISOString(),
  })),
})

const runView = (r: RunRow) => ({
  id: r.id,
  reference: r.reference,
  month: dateOnlyString(r.month).slice(0, 7),
  frequency: r.frequency,
  status: r.status,
  workingDays: Number(r.workingDays),
  payDate: dateOnlyString(r.payDate),
  note: r.note,
  totalGross: Number(r.totalGross),
  totalLop: Number(r.totalLop),
  totalDeductions: Number(r.totalDeductions),
  totalNet: Number(r.totalNet),
  needsReapproval: r.needsReapproval,
  reviewedAt: r.reviewedAt?.toISOString() ?? null,
  reviewedByAdminId: r.reviewedByAdminId,
  approvedAt: r.approvedAt?.toISOString() ?? null,
  approvedByAdminId: r.approvedByAdminId,
  paidAt: r.paidAt?.toISOString() ?? null,
  paidByAdminId: r.paidByAdminId,
  cancelledAt: r.cancelledAt?.toISOString() ?? null,
  cancelReason: r.cancelReason,
  journalEntry: r.journalEntry,
  /** Lines that cannot be paid yet, so the dashboard can say so up front. */
  blockingCount: r.lines.filter((l) => !l.isExcluded && l.validationCodes.length > 0).length,
  lines: r.lines.map(lineView),
})

const loadRun = async (runId: string) => {
  const row = await prisma.payrollRun.findUnique({ where: { id: runId }, include: runInclude })
  if (!row) throw notFound('RUN_NOT_FOUND', 'That payroll run does not exist.')
  return row
}

// --------------------------------------------------------------- building --

/** The salary in force on a date — the latest starting on or before it. */
const salaryFor = async (employeeId: string, on: Date) =>
  prisma.employeeSalary.findFirst({
    where: { employeeId, effectiveFrom: { lte: on } },
    orderBy: { effectiveFrom: 'desc' },
    include: { lines: { orderBy: { displayOrder: 'asc' } } },
  })

/**
 * Builds one person's line from the records.
 *
 * `monthEnd` rather than the first of the month decides which salary applies,
 * so a raise taking effect mid-month is the one that gets used — which is
 * what HR means by setting it from that date. Where that is wrong HR edits
 * the line, with a reason.
 */
const buildLine = async (
  employee: {
    id: string; employeeCode: string; firstName: string; lastName: string
    type: 'EMPLOYEE' | 'INTERN'; designation: string | null
  },
  month: string,
  monthEnd: Date,
  runWorkingDays: number,
  departmentName: string | null,
) => {
  const [salary, suggestion] = await Promise.all([
    salaryFor(employee.id, monthEnd),
    suggestForPayslip(employee.id, month),
  ])

  const components: ComponentInput[] = (salary?.lines ?? []).map((l) => ({
    name: l.name,
    type: l.type,
    calculation: l.calculation as 'FIXED' | 'PERCENT_OF_GROSS',
    value: Number(l.value),
    displayOrder: l.displayOrder,
  }))

  const monthlyGross = salary ? Number(salary.monthlyGross) : 0
  const lopDays = suggestion.attendance.lossOfPayDays
  const computed = computeLine({
    monthlyGross,
    workingDays: runWorkingDays,
    lopDays,
    components,
  })

  return {
    employeeId: employee.id,
    employeeCodeSnapshot: employee.employeeCode,
    employeeNameSnapshot: `${employee.firstName} ${employee.lastName}`.trim(),
    employeeTypeSnapshot: employee.type,
    departmentSnapshot: departmentName,
    designationSnapshot: employee.designation,
    workingDays: runWorkingDays,
    workedDays: suggestion.attendance.presentDays,
    paidLeaveDays: suggestion.attendance.paidLeaveDays,
    lopDays,
    absentDays: suggestion.attendance.absentDays,
    unmarkedDays: suggestion.attendance.unmarkedDays,
    payableDays: computed.payableDays,
    overriddenFields: [] as string[],
    monthlyGross,
    grossEarnings: computed.grossEarnings,
    lopAmount: computed.lopAmount,
    otherDeductions: computed.otherDeductions,
    totalDeductions: computed.totalDeductions,
    netPay: computed.netPay,
    validationCodes: computed.validationCodes,
    components: computed.components,
  }
}

/**
 * Opens a run for a month.
 *
 * Everybody active is included, because leaving somebody out by accident is
 * the failure that matters here; HR excludes a person explicitly, with a
 * reason, which is visible.
 */
export const createRun = async (
  subject: AuthSubject,
  input: {
    month: string
    payDate: string
    workingDays: number
    note?: string
    employeeIds?: string[]
  },
) => {
  const month = monthStart(input.month)
  const monthEnd = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0))

  // Checked here for the message, which can name the run that holds the month.
  // The rule itself is a partial unique index in the database, because this
  // check and the insert are two statements and a double-click is enough to
  // slip between them — see the catch below.
  await assertMonthFree(month, input.month)

  const employees = await prisma.employee.findMany({
    where: {
      status: 'ACTIVE',
      ...(input.employeeIds?.length ? { id: { in: input.employeeIds } } : {}),
    },
    select: {
      id: true, employeeCode: true, firstName: true, lastName: true,
      type: true, designation: true,
      departmentHistory: {
        where: { effectiveFrom: { lte: monthEnd } },
        orderBy: { effectiveFrom: 'desc' },
        take: 1,
        select: { department: { select: { name: true } } },
      },
    },
    orderBy: { employeeCode: 'asc' },
  })
  if (employees.length === 0) {
    throw unprocessable('NOBODY_TO_PAY', 'There is nobody active to include in a payroll run.')
  }

  const built = await mapWithLimit(employees, READ_CONCURRENCY, (e) =>
    buildLine(
      e,
      input.month,
      monthEnd,
      input.workingDays,
      e.departmentHistory[0]?.department.name ?? null,
    ),
  )
  const totals = totalsFor(built)

  const created = await prisma.$transaction(async (tx) => {
    const reference = await nextRunReference(month, tx)
    const run = await tx.payrollRun.create({
      data: {
        reference,
        month,
        payDate: toDateOnly(input.payDate),
        workingDays: input.workingDays,
        note: input.note ?? null,
        preparedByAdminId: adminId(subject),
        ...totals,
        lines: {
          create: built.map(({ components, ...line }) => ({
            ...line,
            components: {
              create: components.map((c) => ({
                name: c.name,
                type: c.type,
                calculation: c.calculation,
                value: c.value,
                amount: c.amount,
                isOverridden: c.isOverridden,
                displayOrder: c.displayOrder,
              })),
            },
          })),
        },
      },
      include: runInclude,
    })
    /**
     * Booked as the run is opened, so its journal entry number is there from
     * the start and a payslip previewed from it can show one (Raj,
     * 2026-10-26). Safe this early because cancelling the run deletes it.
     */
    await upsertRunJournalEntry(subject, run.id, tx)

    await recordAudit(
      subject,
      {
        action: 'payroll.run.create',
        entityType: 'PayrollRun',
        entityId: run.id,
        afterData: {
          reference: run.reference,
          month: input.month,
          workingDays: input.workingDays,
          people: built.length,
        },
      },
      tx,
    )
    // Re-read, because `run` was loaded before the journal entry was made and
    // would otherwise report it as missing — which is exactly the thing this
    // change exists to put on screen.
    return tx.payrollRun.findUniqueOrThrow({ where: { id: run.id }, include: runInclude })
  }).catch(async (caught: unknown) => {
    // The partial unique index fired, or two runs raced for the same
    // reference. Either way the month is taken — report it as such rather
    // than as a database error nobody can act on.
    if (
      caught instanceof Prisma.PrismaClientKnownRequestError
      && caught.code === 'P2002'
    ) {
      await assertMonthFree(month, input.month)
      throw conflict(
        'RUN_EXISTS',
        `Another payroll run for ${input.month} was created at the same moment. ` +
          'Reload and work from that one.',
      )
    }
    throw caught
  })

  return runView(created)
}

/** Refuses when a month already has a run that is not cancelled. */
const assertMonthFree = async (month: Date, label: string) => {
  const existing = await prisma.payrollRun.findFirst({
    where: { month, status: { in: LIVE_STATUSES } },
  })
  if (existing) {
    throw conflict(
      'RUN_EXISTS',
      `${existing.reference} already covers ${label} (${existing.status.toLowerCase()}). ` +
        'Cancel it before starting another.',
    )
  }
}

/**
 * Re-reads the records and rebuilds the run — except for whatever HR has
 * overridden, which is kept.
 *
 * That exception is the point. A recalculation exists because attendance was
 * corrected after the run was opened; it must not also undo the judgement HR
 * already applied on top.
 */
export const recalculateRun = async (subject: AuthSubject, runId: string) => {
  const run = await loadRun(runId)
  assertEditable(run)

  const month = dateOnlyString(run.month).slice(0, 7)
  const monthEnd = new Date(
    Date.UTC(run.month.getUTCFullYear(), run.month.getUTCMonth() + 1, 0),
  )

  const rebuilt = await mapWithLimit(run.lines, READ_CONCURRENCY, async (line) => {
      const employee = await prisma.employee.findUnique({
        where: { id: line.employeeId },
        select: {
          id: true, employeeCode: true, firstName: true, lastName: true,
          type: true, designation: true,
        },
      })
      // Unreachable in practice: PayrollRunLine.employee is onDelete Restrict,
      // so a person cannot be removed while a run holds a line for them, and
      // leaving is a status change rather than a deletion. Guarded anyway,
      // and the line is then left exactly as it was rather than zeroed —
      // which is the safer of the two wrong answers.
      if (!employee) return null

      const fresh = await buildLine(
        employee,
        month,
        monthEnd,
        Number(run.workingDays),
        line.departmentSnapshot,
      )

      // Anything HR typed stays typed. The rest is taken from the records.
      const kept = new Set(line.overriddenFields)
      const inputs = {
        workingDays: kept.has('workingDays') ? Number(line.workingDays) : fresh.workingDays,
        workedDays: kept.has('workedDays') ? Number(line.workedDays) : fresh.workedDays,
        paidLeaveDays: kept.has('paidLeaveDays')
          ? Number(line.paidLeaveDays)
          : fresh.paidLeaveDays,
        lopDays: kept.has('lopDays') ? Number(line.lopDays) : fresh.lopDays,
        absentDays: kept.has('absentDays') ? Number(line.absentDays) : fresh.absentDays,
        unmarkedDays: kept.has('unmarkedDays') ? Number(line.unmarkedDays) : fresh.unmarkedDays,
        monthlyGross: kept.has('monthlyGross') ? Number(line.monthlyGross) : fresh.monthlyGross,
      }

      // A component HR typed an amount for keeps that amount; the others are
      // taken from the structure as it now stands.
      const overriddenAmounts = new Map(
        line.components.filter((c) => c.isOverridden).map((c) => [c.name, Number(c.amount)]),
      )
      const components: ComponentInput[] = fresh.components.map((c) => ({
        name: c.name,
        type: c.type,
        calculation: c.calculation,
        value: c.value,
        displayOrder: c.displayOrder,
        overrideAmount: overriddenAmounts.get(c.name) ?? null,
      }))
      // A component that exists only as an override — HR added it by hand —
      // would otherwise vanish on a recalculation.
      for (const existing of line.components) {
        if (existing.isOverridden && !fresh.components.some((c) => c.name === existing.name)) {
          components.push({
            name: existing.name,
            type: existing.type,
            calculation: existing.calculation as 'FIXED' | 'PERCENT_OF_GROSS',
            value: Number(existing.value),
            displayOrder: existing.displayOrder,
            overrideAmount: Number(existing.amount),
          })
        }
      }

      const computed = computeLine({
        monthlyGross: inputs.monthlyGross,
        workingDays: inputs.workingDays,
        lopDays: inputs.lopDays,
        components,
      })
      return { line, inputs, computed }
  })

  const live = rebuilt.filter((r): r is NonNullable<typeof r> => r !== null)
  const totals = totalsFor(live.filter((r) => !r.line.isExcluded).map((r) => r.computed))

  await prisma.$transaction(async (tx) => {
    for (const { line, inputs, computed } of live) {
      await tx.payrollRunLineComponent.deleteMany({ where: { runLineId: line.id } })
      await tx.payrollRunLine.update({
        where: { id: line.id },
        data: {
          ...inputs,
          payableDays: computed.payableDays,
          grossEarnings: computed.grossEarnings,
          lopAmount: computed.lopAmount,
          otherDeductions: computed.otherDeductions,
          totalDeductions: computed.totalDeductions,
          netPay: computed.netPay,
          validationCodes: computed.validationCodes,
          components: {
            create: computed.components.map((c) => ({
              name: c.name,
              type: c.type,
              calculation: c.calculation,
              value: c.value,
              amount: c.amount,
              isOverridden: c.isOverridden,
              displayOrder: c.displayOrder,
            })),
          },
        },
      })
    }
    await tx.payrollRun.update({
      where: { id: runId },
      data: { ...totals, ...demoteIfReviewed(run.status) },
    })
    // The figures just moved, so the entry describing them has to move too.
    await upsertRunJournalEntry(subject, runId, tx)

    await recordAudit(
      subject,
      {
        action: 'payroll.run.recalculate',
        entityType: 'PayrollRun',
        entityId: runId,
        afterData: { ...totals, lines: live.length },
      },
      tx,
    )
  })

  return runView(await loadRun(runId))
}

const assertEditable = (run: { status: PayrollRunStatus; reference: string }) => {
  if (FROZEN_STATUSES.includes(run.status)) {
    throw conflict(
      'RUN_NOT_EDITABLE',
      `${run.reference} is ${run.status.toLowerCase()}. Nothing about its figures may change.`,
    )
  }
}

/**
 * A reviewed run that changes goes back to DRAFT, flagged.
 *
 * Nobody should approve a version they did not read, and the flag is how the
 * dashboard says "this was reviewed, then edited".
 */
const demoteIfReviewed = (status: PayrollRunStatus) =>
  status === 'REVIEWED'
    ? { status: 'DRAFT' as PayrollRunStatus, needsReapproval: true }
    : {}

// --------------------------------------------------------------- overrides --

const DAY_FIELDS = [
  'workingDays', 'workedDays', 'paidLeaveDays', 'lopDays', 'absentDays', 'unmarkedDays',
] as const

/**
 * HR correcting a line, with a reason.
 *
 * The reason is required by the schema, not by politeness: the original
 * value, the new one, who and when are all recoverable from the database
 * anyway, and the reason is the only part that is not.
 */
export const updateRunLine = async (
  subject: AuthSubject,
  lineId: string,
  input: {
    reason: string
    workingDays?: number
    workedDays?: number
    paidLeaveDays?: number
    lopDays?: number
    absentDays?: number
    unmarkedDays?: number
    monthlyGross?: number
    components?: { name: string; amount: number }[]
    isExcluded?: boolean
    excludeReason?: string
  },
) => {
  const line = await prisma.payrollRunLine.findUnique({
    where: { id: lineId },
    include: { run: true, components: { orderBy: { displayOrder: 'asc' } } },
  })
  if (!line) throw notFound('RUN_LINE_NOT_FOUND', 'That payroll line does not exist.')
  assertEditable(line.run)

  const overrides: {
    field: string; previousValue: string; newValue: string
  }[] = []
  const overriddenFields = new Set(line.overriddenFields)

  const inputs = {
    workingDays: Number(line.workingDays),
    workedDays: Number(line.workedDays),
    paidLeaveDays: Number(line.paidLeaveDays),
    lopDays: Number(line.lopDays),
    absentDays: Number(line.absentDays),
    unmarkedDays: Number(line.unmarkedDays),
    monthlyGross: Number(line.monthlyGross),
  }

  for (const field of [...DAY_FIELDS, 'monthlyGross'] as const) {
    const sent = input[field]
    if (sent === undefined) continue
    const previous = inputs[field]
    if (sent === previous) continue
    overrides.push({ field, previousValue: String(previous), newValue: String(sent) })
    overriddenFields.add(field)
    inputs[field] = sent
  }

  // Component amounts HR typed for this month only. The library default and
  // the person's structure are both left alone — this is one month's figure.
  const typed = new Map((input.components ?? []).map((c) => [c.name, c.amount]))
  const components: ComponentInput[] = line.components.map((c) => {
    const sent = typed.get(c.name)
    const wasOverridden = c.isOverridden
    const previous = Number(c.amount)
    if (sent !== undefined && sent !== previous) {
      overrides.push({
        field: `component:${c.name}`,
        previousValue: String(previous),
        newValue: String(sent),
      })
    }
    return {
      name: c.name,
      type: c.type,
      calculation: c.calculation as 'FIXED' | 'PERCENT_OF_GROSS',
      value: Number(c.value),
      displayOrder: c.displayOrder,
      overrideAmount: sent !== undefined ? sent : wasOverridden ? previous : null,
    }
  })
  for (const [name] of typed) {
    if (!line.components.some((c) => c.name === name)) {
      throw unprocessable(
        'COMPONENT_NOT_ON_LINE',
        `"${name}" is not a line on this payslip. Add it to the person's salary structure first.`,
      )
    }
  }

  if (input.isExcluded !== undefined && input.isExcluded !== line.isExcluded) {
    overrides.push({
      field: 'isExcluded',
      previousValue: String(line.isExcluded),
      newValue: String(input.isExcluded),
    })
  }

  if (overrides.length === 0) {
    throw unprocessable('NOTHING_CHANGED', 'None of those values differ from what is there.')
  }

  const computed = computeLine({
    monthlyGross: inputs.monthlyGross,
    workingDays: inputs.workingDays,
    lopDays: inputs.lopDays,
    components,
  })

  await prisma.$transaction(async (tx) => {
    await tx.payrollRunLineComponent.deleteMany({ where: { runLineId: lineId } })
    await tx.payrollRunLine.update({
      where: { id: lineId },
      data: {
        ...inputs,
        payableDays: computed.payableDays,
        grossEarnings: computed.grossEarnings,
        lopAmount: computed.lopAmount,
        otherDeductions: computed.otherDeductions,
        totalDeductions: computed.totalDeductions,
        netPay: computed.netPay,
        validationCodes: computed.validationCodes,
        overriddenFields: [...overriddenFields],
        ...(input.isExcluded !== undefined
          ? { isExcluded: input.isExcluded, excludeReason: input.excludeReason ?? null }
          : {}),
        components: {
          create: computed.components.map((c) => ({
            name: c.name,
            type: c.type,
            calculation: c.calculation,
            value: c.value,
            amount: c.amount,
            isOverridden: c.isOverridden,
            displayOrder: c.displayOrder,
          })),
        },
        overrides: {
          create: overrides.map((o) => ({
            ...o,
            reason: input.reason,
            changedByAdminId: adminId(subject),
          })),
        },
      },
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.run.line.override',
        entityType: 'PayrollRunLine',
        entityId: lineId,
        afterData: { reason: input.reason, changes: overrides } as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    await refreshTotals(tx, line.runId, line.run.status)
    await upsertRunJournalEntry(subject, line.runId, tx)
  })

  return runView(await loadRun(line.runId))
}

/** The run's totals, re-added from the lines it is actually paying. */
const refreshTotals = async (
  tx: Prisma.TransactionClient,
  runId: string,
  status: PayrollRunStatus,
) => {
  const lines = await tx.payrollRunLine.findMany({
    where: { runId, isExcluded: false },
    select: {
      grossEarnings: true, lopAmount: true, totalDeductions: true, netPay: true,
    },
  })
  const totals = totalsFor(
    lines.map((l) => ({
      grossEarnings: Number(l.grossEarnings),
      lopAmount: Number(l.lopAmount),
      totalDeductions: Number(l.totalDeductions),
      netPay: Number(l.netPay),
    })),
  )
  await tx.payrollRun.update({
    where: { id: runId },
    data: { ...totals, ...demoteIfReviewed(status) },
  })
}

/**
 * Changes the month's working days for everybody in the run.
 *
 * Anybody whose working days HR had already overridden keeps theirs — a
 * company-wide figure should not quietly undo a mid-month joiner's.
 */
export const setRunWorkingDays = async (
  subject: AuthSubject,
  runId: string,
  input: { workingDays: number; payDate?: string; note?: string },
) => {
  const run = await loadRun(runId)
  assertEditable(run)

  await prisma.$transaction(async (tx) => {
    await tx.payrollRun.update({
      where: { id: runId },
      data: {
        workingDays: input.workingDays,
        ...(input.payDate ? { payDate: toDateOnly(input.payDate) } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
    })
    await tx.payrollRunLine.updateMany({
      where: { runId, NOT: { overriddenFields: { has: 'workingDays' } } },
      data: { workingDays: input.workingDays },
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.run.workingDays',
        entityType: 'PayrollRun',
        entityId: runId,
        beforeData: { workingDays: Number(run.workingDays) },
        afterData: { workingDays: input.workingDays },
      },
      tx,
    )
  })

  // Recalculated afterwards so every line's LOP is worked out against the new
  // divisor — which is the only reason to change the figure at all.
  return recalculateRun(subject, runId)
}

// ----------------------------------------------------------------- status --

export const reviewRun = async (subject: AuthSubject, runId: string) => {
  const run = await loadRun(runId)
  if (run.status !== 'DRAFT') {
    throw conflict('NOT_DRAFT', `${run.reference} is ${run.status.toLowerCase()}, not a draft.`)
  }
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: 'REVIEWED',
        reviewedByAdminId: adminId(subject),
        reviewedAt: new Date(),
        needsReapproval: false,
      },
      include: runInclude,
    })
    await recordAudit(
      subject,
      { action: 'payroll.run.review', entityType: 'PayrollRun', entityId: runId },
      tx,
    )
    return row
  })
  return runView(updated)
}

/**
 * A Super Admin signing the run off.
 *
 * Only from REVIEWED: approving straight out of draft would mean the figures
 * were never checked by anyone but the person who entered them. And every
 * line being paid must be free of validation problems — approving a run with
 * a negative net in it is how that negative gets paid.
 */
export const approveRun = async (subject: AuthSubject, runId: string) => {
  assertSuperAdmin(subject, 'approve a payroll run')
  const run = await loadRun(runId)
  if (run.status !== 'REVIEWED') {
    throw conflict(
      'NOT_REVIEWED',
      `${run.reference} is ${run.status.toLowerCase()}. HR must review it before it is approved.`,
    )
  }
  const blocking = run.lines.filter((l) => !l.isExcluded && l.validationCodes.length > 0)
  if (blocking.length > 0) {
    throw unprocessable(
      'RUN_HAS_PROBLEMS',
      `${blocking.length} line${blocking.length === 1 ? '' : 's'} cannot be paid yet: ` +
        blocking
          .slice(0, 5)
          .map((l) => `${l.employeeNameSnapshot} (${l.validationCodes.join(', ')})`)
          .join('; '),
    )
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: 'APPROVED',
        approvedByAdminId: adminId(subject),
        approvedAt: new Date(),
        needsReapproval: false,
      },
      include: runInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.run.approve',
        entityType: 'PayrollRun',
        entityId: runId,
        afterData: { totalNet: Number(row.totalNet), lines: row.lines.length },
      },
      tx,
    )
    return row
  })
  return runView(updated)
}

/**
 * Marking the money as gone out.
 *
 * Deliberately its own act, and deliberately not a consequence of approving
 * or of the journal entry existing (DENDO, 2026-10-22). Payslips must have
 * been issued first — telling the employee they were paid is the part that
 * makes this true for them.
 */
export const markRunPaid = async (subject: AuthSubject, runId: string) => {
  assertSuperAdmin(subject, 'mark a payroll run paid')
  const run = await loadRun(runId)
  if (run.status !== 'APPROVED') {
    throw conflict(
      'NOT_APPROVED',
      `${run.reference} is ${run.status.toLowerCase()}. Only an approved run can be marked paid.`,
    )
  }
  const unissued = run.lines.filter((l) => !l.isExcluded && !l.payslipId)
  if (unissued.length > 0) {
    throw unprocessable(
      'PAYSLIPS_NOT_ISSUED',
      `${unissued.length} payslip${unissued.length === 1 ? ' has' : 's have'} not been ` +
        'generated yet. Generate them before marking the run paid.',
    )
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.payrollRun.update({
      where: { id: runId },
      data: { status: 'PAID', paidByAdminId: adminId(subject), paidAt: new Date() },
      include: runInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.run.paid',
        entityType: 'PayrollRun',
        entityId: runId,
        afterData: { totalNet: Number(row.totalNet) },
      },
      tx,
    )
    return row
  })
  return runView(updated)
}

/**
 * Abandons a run, with a reason, and frees the month.
 *
 * Refused once paid: the money has gone, and a record saying otherwise would
 * be a lie. Kept rather than deleted, so the month's history is honest.
 */
export const cancelRun = async (
  subject: AuthSubject,
  runId: string,
  input: { reason: string },
) => {
  const run = await loadRun(runId)
  if (run.status === 'PAID') {
    throw conflict('RUN_PAID', `${run.reference} has been paid and cannot be cancelled.`)
  }
  if (run.status === 'CANCELLED') {
    throw conflict('RUN_CANCELLED', `${run.reference} is already cancelled.`)
  }
  if (run.status === 'APPROVED') assertSuperAdmin(subject, 'cancel an approved payroll run')

  const updated = await prisma.$transaction(async (tx) => {
    /**
     * The entry goes with the run (DENDO, 2026-10-26). A cancelled run never
     * paid anybody, so its entry has no business in the books — the run
     * itself is kept, so the month's history stays honest.
     */
    await tx.journalEntry.deleteMany({ where: { runId } })

    const row = await tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: 'CANCELLED',
        cancelledByAdminId: adminId(subject),
        cancelledAt: new Date(),
        cancelReason: input.reason,
      },
      include: runInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.run.cancel',
        entityType: 'PayrollRun',
        entityId: runId,
        afterData: { reason: input.reason },
      },
      tx,
    )
    return row
  })
  return runView(updated)
}

// ------------------------------------------------------------------ reads --

export const listRuns = async (filters: { month?: string; status?: PayrollRunStatus }) => {
  const rows = await prisma.payrollRun.findMany({
    where: {
      ...(filters.month ? { month: monthStart(filters.month) } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    },
    orderBy: [{ month: 'desc' }, { reference: 'desc' }],
    include: runInclude,
  })
  // The list does not need every line, and a year of runs with every line
  // would be a large payload for a page that shows totals.
  return rows.map((r) => {
    const { lines, ...rest } = runView(r)
    return { ...rest, people: lines.length }
  })
}

export const getRun = async (runId: string) => runView(await loadRun(runId))
