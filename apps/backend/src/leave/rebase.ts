/**
 * Puts existing employees onto the new leave policy (DENDO, 2026-10-20).
 *
 * Until now sick leave had no allowance and casual leave accrued without ever
 * resetting. The new rules — 1 of each a month, capped at 12, wiped every
 * April — have to be applied to people who already have history, and Raj's
 * instruction was: **start now, keep leave already taken, recompute
 * entitlements**.
 *
 * So this applies the policy as if it had been in force since the start of
 * the current leave year:
 *
 *  1. **Zero whatever stood at 31 March**, as the April reset would have.
 *  2. **Credit each month from April** (or from joining, whichever is later)
 *     up to the current month, for every pool the person has.
 *  3. **Charge sick leave already approved** in that window, which was never
 *     charged because there was no pool to charge it to.
 *
 * Nothing is deleted and nothing is invented: every row is the entry the
 * policy would have written on the day, with a note saying it was a rebase.
 * It is idempotent — the ledger's unique index stops a second run duplicating
 * accruals, and the rebase rows carry markers this checks for.
 */
import type { EmployeeType, LeaveType } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { logger } from '../common/logger.js'
import { businessDate, dateOnlyString } from '../common/time.js'
import { bucketFor, bucketsFor, leaveYearStart, poolLabel } from './policy.js'

const RESET_NOTE = 'Policy change 2026-10-20 — balance before the April reset'
const CHARGE_NOTE = 'Policy change 2026-10-20 — sick leave taken before sick leave had a balance'

/** Each month from `from` to `to`, as first-of-month dates. */
const monthsBetween = (from: Date, to: Date) => {
  const months: Date[] = []
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1))
  const last = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1))
  while (cursor <= last) {
    months.push(new Date(cursor))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return months
}

export const rebaseLeaveToPolicy = async (
  options: { dryRun?: boolean; now?: Date } = {},
) => {
  const now = options.now ?? new Date()
  const today = businessDate(now)
  const yearStart = leaveYearStart(today)
  const monthlyAmount = 1

  const employees = await prisma.employee.findMany({
    where: { status: { not: 'TERMINATED' } },
    select: { id: true, type: true, joiningDate: true, employeeCode: true },
  })

  const plan: {
    employeeId: string
    employeeCode: string
    resets: { type: LeaveType; amount: number }[]
    accruals: { type: LeaveType; month: string; amount: number }[]
    charges: { type: LeaveType; amount: number; requestId: string }[]
  }[] = []

  for (const employee of employees) {
    const resets: { type: LeaveType; amount: number }[] = []
    const accruals: { type: LeaveType; month: string; amount: number }[] = []
    const charges: { type: LeaveType; amount: number; requestId: string }[] = []

    const pools = bucketsFor(employee.type as EmployeeType)
    // From the later of the year's start and the day they joined: somebody who
    // joined in July is not owed April, May and June.
    const from = employee.joiningDate > yearStart ? employee.joiningDate : yearStart
    const months = monthsBetween(from, today)

    for (const pool of pools) {
      // 1. Whatever stood before this leave year began.
      const beforeYear = await prisma.leaveLedgerEntry.aggregate({
        where: {
          employeeId: employee.id,
          type: pool,
          OR: [{ periodMonth: { lt: yearStart } }, { periodMonth: null }],
        },
        _sum: { amount: true },
      })
      const carried = Number(beforeYear._sum.amount ?? 0)
      if (carried !== 0) resets.push({ type: pool, amount: -carried })

      // 2. The months this leave year, as the job would have credited them.
      for (const month of months) {
        accruals.push({ type: pool, month: dateOnlyString(month), amount: monthlyAmount })
      }
    }

    // 3. Sick leave approved this leave year that was never charged.
    const sickTaken = await prisma.leaveRequest.findMany({
      where: {
        employeeId: employee.id,
        type: 'SICK',
        status: 'APPROVED',
        fromDate: { gte: yearStart },
      },
      select: { id: true, days: true, unpaidDays: true },
    })
    for (const request of sickTaken) {
      const alreadyCharged = await prisma.leaveLedgerEntry.count({
        where: { leaveRequestId: request.id, entryType: 'CONSUMPTION' },
      })
      if (alreadyCharged > 0) continue

      const chargeable = Number(request.days) - Number(request.unpaidDays ?? 0)
      if (chargeable <= 0) continue
      charges.push({
        type: bucketFor(employee.type as EmployeeType, 'SICK')!,
        amount: -chargeable,
        requestId: request.id,
      })
    }

    if (resets.length || accruals.length || charges.length) {
      plan.push({ employeeId: employee.id, employeeCode: employee.employeeCode, resets, accruals, charges })
    }
  }

  if (options.dryRun) {
    return {
      dryRun: true,
      leaveYear: dateOnlyString(yearStart),
      employees: plan.length,
      resets: plan.reduce((n, p) => n + p.resets.length, 0),
      accruals: plan.reduce((n, p) => n + p.accruals.length, 0),
      charges: plan.reduce((n, p) => n + p.charges.length, 0),
      plan,
    }
  }

  let written = 0
  for (const entry of plan) {
    await prisma.$transaction(async (tx) => {
      for (const reset of entry.resets) {
        const result = await tx.leaveLedgerEntry.createMany({
          data: [{
            employeeId: entry.employeeId,
            type: reset.type,
            entryType: 'ADJUSTMENT',
            amount: reset.amount,
            // April's periodMonth, so the ledger's unique index makes a second
            // run a no-op rather than zeroing the balance twice.
            periodMonth: yearStart,
            note: RESET_NOTE,
          }],
          skipDuplicates: true,
        })
        written += result.count
      }
      for (const accrual of entry.accruals) {
        const result = await tx.leaveLedgerEntry.createMany({
          data: [{
            employeeId: entry.employeeId,
            type: accrual.type,
            entryType: 'ACCRUAL',
            amount: accrual.amount,
            periodMonth: new Date(`${accrual.month}T00:00:00Z`),
            note: `Monthly ${poolLabel('EMPLOYEE', accrual.type)} accrual`,
          }],
          skipDuplicates: true,
        })
        written += result.count
      }
      for (const charge of entry.charges) {
        const result = await tx.leaveLedgerEntry.createMany({
          data: [{
            employeeId: entry.employeeId,
            type: charge.type,
            entryType: 'CONSUMPTION',
            amount: charge.amount,
            leaveRequestId: charge.requestId,
            note: CHARGE_NOTE,
          }],
          skipDuplicates: true,
        })
        written += result.count
      }
    })
  }

  logger.info(
    { leaveYear: dateOnlyString(yearStart), employees: plan.length, written },
    'Leave policy rebase complete',
  )
  return { dryRun: false, leaveYear: dateOnlyString(yearStart), employees: plan.length, written }
}
