/**
 * What the HRMS already knows about a month (DENDO, 2026-10-20).
 *
 * Raj asked for every figure on a payslip to be enterable by hand, with the
 * option of filling it from the records instead. This is the second half: it
 * reads attendance, leave and the payslips already issued, and hands back
 * numbers HR can accept or type over.
 *
 * It only ever SUGGESTS. Nothing here is written to a payslip on its own —
 * the system still calculates no pay (D78), and a figure the system derived
 * sitting beside amounts HR chose would otherwise be mistaken for one HR
 * approved.
 */
import { prisma } from '../database/prisma.js'
import { notFound } from '../common/errors.js'
import { toDateOnly, dateOnlyString } from '../common/time.js'
import { resolveWorkingDays } from '../work-calendar/work-calendar.service.js'
import { bucketsFor, leaveYearStart, poolLabel } from '../leave/policy.js'
import { getLeaveBalance } from '../leave/leave.service.js'

const round2 = (value: number) => Math.round(value * 100) / 100

/** First and last day of a `YYYY-MM`. */
const monthRange = (month: string) => {
  const from = toDateOnly(`${month}-01`)
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0))
  return { from, to }
}

/**
 * The month as the register has it.
 *
 * `paymentDays` is working days less the unpaid ones, which is the figure a
 * payslip means by it. Absent days are counted but NOT deducted — being marked
 * absent is a matter for HR, not an automatic pay cut (D78).
 */
const attendanceFor = async (employeeId: string, month: string) => {
  const { from, to } = monthRange(month)

  const resolved = await resolveWorkingDays(from, to, employeeId)
  const workingDates = [...resolved.entries()]
    .filter(([, day]) => day.isWorkingDay)
    .map(([date]) => date)

  const records = await prisma.attendance.findMany({
    where: { employeeId, workDate: { gte: from, lte: to } },
    select: { workDate: true, status: true },
  })
  const byDate = new Map(records.map((r) => [dateOnlyString(r.workDate), r.status]))

  const absentDays = workingDates.filter((d) => byDate.get(d) === 'ABSENT').length
  const unmarkedDays = workingDates.filter((d) => !byDate.has(d)).length

  /**
   * Days actually worked (DENDO, 2026-10-22).
   *
   * Working from home counts — it is work. A half day counts as half. This is
   * informational on a payroll line: no pay is derived from it, because pay
   * comes off LOP days and nothing else (D106).
   */
  const presentDays = round2(
    workingDates.reduce((total, date) => {
      const status = byDate.get(date)
      if (status === 'PRESENT' || status === 'WFH') return total + 1
      if (status === 'HALF_DAY') return total + 0.5
      return total
    }, 0),
  )

  /**
   * Unpaid days inside the month.
   *
   * Two sources: a Loss of Pay request, which is unpaid throughout, and the
   * unpaid portion of a leave the balance could not cover (D68). A request
   * straddling the month boundary is counted in full rather than apportioned —
   * splitting it would need the working days of each half, and HR can correct
   * the figure by hand, which is the whole point of this being a suggestion.
   */
  const leaves = await prisma.leaveRequest.findMany({
    where: {
      employeeId,
      status: 'APPROVED',
      fromDate: { lte: to },
      toDate: { gte: from },
    },
    select: { type: true, days: true, unpaidDays: true },
  })
  const lossOfPayDays = round2(
    leaves.reduce(
      (total, leave) =>
        total + (leave.type === 'LOSS_OF_PAY' ? Number(leave.days) : Number(leave.unpaidDays ?? 0)),
      0,
    ),
  )

  /** Approved leave the balance DID cover, so it is paid. */
  const paidLeaveDays = round2(
    leaves.reduce(
      (total, leave) =>
        leave.type === 'LOSS_OF_PAY'
          ? total
          : total + Math.max(0, Number(leave.days) - Number(leave.unpaidDays ?? 0)),
      0,
    ),
  )

  return {
    workingDays: workingDates.length,
    presentDays,
    paidLeaveDays,
    absentDays,
    unmarkedDays,
    lossOfPayDays,
    paymentDays: round2(Math.max(0, workingDates.length - lossOfPayDays)),
  }
}

/** Each pool as it stands, for the leave summary on the payslip. */
const leaveFor = async (employeeId: string) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { type: true },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  return Promise.all(
    bucketsFor(employee.type).map(async (bucket) => {
      const pool = await getLeaveBalance(employeeId, bucket)
      return {
        label: poolLabel(employee.type, bucket),
        allocated: pool.accruedTotal,
        used: pool.consumedTotal,
        balance: pool.balance,
      }
    }),
  )
}

/**
 * Earned so far this leave year, from payslips already ISSUED.
 *
 * Drafts are excluded: a draft is not a payment, and counting one would make a
 * year-to-date figure that changes when HR edits something unrelated.
 *
 * Matched by line NAME, because that is what a payslip stores — a renamed
 * component does not merge with its old name, which is correct: they were
 * different lines on the payslips that carry them.
 *
 * DENDO began issuing payslips in October 2026, so this year's figures are
 * partial by construction. Raj accepted that (2026-10-20); from April 2027 it
 * is complete on its own.
 */
const yearToDateFor = async (employeeId: string, month: string) => {
  const { from } = monthRange(month)
  const yearStart = leaveYearStart(from)

  const issued = await prisma.payslip.findMany({
    where: {
      employeeId,
      status: 'PUBLISHED',
      month: { gte: yearStart, lte: from },
    },
    include: { lines: true },
  })

  const byLine = new Map<string, number>()
  let gross = 0
  for (const payslip of issued) {
    gross += Number(payslip.totalEarnings)
    for (const line of payslip.lines) {
      byLine.set(line.name, round2((byLine.get(line.name) ?? 0) + Number(line.amount)))
    }
  }

  return {
    leaveYearStart: dateOnlyString(yearStart),
    payslipsCounted: issued.length,
    grossYearToDate: round2(gross),
    lines: [...byLine.entries()].map(([name, amount]) => ({ name, amount })),
  }
}

export const suggestForPayslip = async (employeeId: string, month: string) => {
  const [attendance, leave, yearToDate] = await Promise.all([
    attendanceFor(employeeId, month),
    leaveFor(employeeId),
    yearToDateFor(employeeId, month),
  ])
  return { employeeId, month, attendance, leave, yearToDate }
}
