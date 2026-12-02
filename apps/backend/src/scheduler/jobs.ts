import type { EmployeeType, LeaveType } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { logger } from '../common/logger.js'
import { businessDate, addDays, dateOnlyString, minutesOfDay } from '../common/time.js'
import { resolveWorkingDays } from '../work-calendar/work-calendar.service.js'
import { bucketsFor, isLeaveYearStart, leaveYearStart, poolLabel } from '../leave/policy.js'
import { purgeExpiredCertificates } from '../files/file.service.js'
import { notifyEmployee } from '../notifications/notification.service.js'

/**
 * Scheduled work (D16). Every job is idempotent and safe to re-run: a missed
 * or repeated firing must never corrupt data.
 */

const readSetting = async <T>(key: string, fallback: T): Promise<T> => {
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  return (row?.value as T) ?? fallback
}

/**
 * The monthly leave credit, and the April reset (DENDO, 2026-10-20; PRD §53a).
 *
 * A full-time employee is credited 1 Casual and 1 Sick a month; an intern is
 * credited 1 into their single pool, which they spend as either. Both cap at
 * 12 for the leave year, and on 1 April every balance is zeroed before the new
 * year's first credit — unused leave is not carried over.
 *
 * Terminated employees are excluded, which is what freezes their balance
 * (D21): no rows are deleted, accrual simply stops.
 *
 * Idempotent twice over. The unique index on
 * (employeeId, type, entryType, periodMonth) means a second run this month
 * inserts no accrual, and the reset uses April's periodMonth with entryType
 * ADJUSTMENT, so it too can only land once a year. Admin adjustments carry a
 * null periodMonth and are unaffected.
 */
export const runMonthlyLeaveAccrual = async (now = new Date()) => {
  const today = businessDate(now)
  const periodMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
  const casualAmount = await readSetting('casualLeaveMonthlyAccrual', 1)
  const sickAmount = await readSetting('sickLeaveMonthlyAccrual', 1)
  const annualCap = await readSetting('leaveAnnualCap', 12)

  const employees = await prisma.employee.findMany({
    where: { status: 'ACTIVE', joiningDate: { lte: today } },
    select: { id: true, type: true },
  })

  // 1 April: zero every pool before the year's first credit.
  let reset = 0
  if (isLeaveYearStart(today)) {
    reset = await resetLeaveBalances(employees, periodMonth)
  }

  const yearStart = leaveYearStart(today)
  const rows: {
    employeeId: string
    type: LeaveType
    entryType: 'ACCRUAL'
    amount: number
    periodMonth: Date
    note: string
  }[] = []

  for (const employee of employees) {
    for (const bucket of bucketsFor(employee.type)) {
      const amount = bucket === 'SICK' ? sickAmount : casualAmount
      if (amount <= 0) continue

      // The cap is on what has been CREDITED this leave year, not on the
      // balance: leave taken must not earn somebody a further month's credit,
      // and an admin's adjustment is their decision to make, not something
      // accrual should quietly undo.
      const credited = await prisma.leaveLedgerEntry.aggregate({
        where: {
          employeeId: employee.id,
          type: bucket,
          entryType: 'ACCRUAL',
          periodMonth: { gte: yearStart },
        },
        _sum: { amount: true },
      })
      const room = annualCap - Number(credited._sum.amount ?? 0)
      if (room <= 0) continue

      rows.push({
        employeeId: employee.id,
        type: bucket,
        entryType: 'ACCRUAL',
        amount: Math.min(amount, room),
        periodMonth,
        note: `Monthly ${poolLabel(employee.type, bucket)} accrual`,
      })
    }
  }

  const result = await prisma.leaveLedgerEntry.createMany({ data: rows, skipDuplicates: true })

  logger.info(
    {
      periodMonth: dateOnlyString(periodMonth),
      credited: result.count,
      eligible: employees.length,
      reset,
    },
    'Monthly leave accrual complete',
  )
  return { credited: result.count, eligible: employees.length, reset }
}

/**
 * Zeroes every pool on 1 April.
 *
 * Written as a compensating ADJUSTMENT per pool rather than by deleting rows:
 * the ledger is append-only, and an employee looking back should see what they
 * had and that the year reset it, not a gap where last year used to be.
 *
 * A pool already at zero gets no row — an entry recording nothing is noise.
 */
const resetLeaveBalances = async (
  employees: { id: string; type: EmployeeType }[],
  periodMonth: Date,
) => {
  const rows: {
    employeeId: string
    type: LeaveType
    entryType: 'ADJUSTMENT'
    amount: number
    periodMonth: Date
    note: string
  }[] = []

  for (const employee of employees) {
    for (const bucket of bucketsFor(employee.type)) {
      const held = await prisma.leaveLedgerEntry.aggregate({
        where: { employeeId: employee.id, type: bucket },
        _sum: { amount: true },
      })
      const balance = Number(held._sum.amount ?? 0)
      if (balance === 0) continue

      rows.push({
        employeeId: employee.id,
        type: bucket,
        entryType: 'ADJUSTMENT',
        amount: -balance,
        periodMonth,
        note: `April reset — ${balance} day(s) not carried over`,
      })
    }
  }

  const result = await prisma.leaveLedgerEntry.createMany({ data: rows, skipDuplicates: true })
  return result.count
}

/**
 * The previous name, kept so nothing that schedules or tests the job breaks
 * while the rename settles.
 */
export const runCasualLeaveAccrual = runMonthlyLeaveAccrual

/**
 * Reminds employees who have not checked out an hour after their shift ended
 * (PRD §39, §87).
 *
 * It sends a reminder and raises a flag. It does NOT write a checkout — PRD §40
 * forbids the system inventing one, and that rule is the reason this job exists
 * at all rather than an auto-closeout.
 *
 * The flag doubles as the idempotency guard: one per attendance record.
 */
export const runForgottenCheckoutReminder = async (now = new Date()) => {
  const delayMinutes = await readSetting('forgotCheckoutReminderDelayMinutes', 60)
  const nowMinute = minutesOfDay(now)
  const today = businessDate(now)

  const open = await prisma.attendance.findMany({
    where: {
      checkInAt: { not: null },
      checkOutAt: null,
      workDate: { gte: addDays(today, -2) },
      // Skip records already flagged, so a repeat run does not re-notify.
      flags: { none: { type: 'FORGOT_CHECK_OUT' } },
    },
    select: { id: true, employeeId: true, workDate: true, shiftEndMinuteSnapshot: true, shiftStartMinuteSnapshot: true },
  })

  let reminded = 0
  for (const record of open) {
    if (record.shiftEndMinuteSnapshot === null) continue
    const start = record.shiftStartMinuteSnapshot ?? 0
    const overnight = record.shiftEndMinuteSnapshot <= start
    // Both sides measured in minutes from the start of the record's workDate:
    // an overnight end lands on the next day (+1440), and "now" is however
    // many whole days later plus its minute of the day. The midnight crossing
    // is counted once, by the end. Adding a day for "past midnight" as well
    // flagged night workers at 00:15, mid-shift.
    const endMinute = overnight ? record.shiftEndMinuteSnapshot + 1440 : record.shiftEndMinuteSnapshot
    const daysSinceWorkDate = Math.round((today.getTime() - record.workDate.getTime()) / 86_400_000)
    const minutesSinceEnd = daysSinceWorkDate * 1440 + nowMinute - endMinute

    if (minutesSinceEnd < delayMinutes) continue

    await prisma.$transaction(async (tx) => {
      await tx.attendanceFlag.create({
        data: {
          attendanceId: record.id,
          type: 'FORGOT_CHECK_OUT',
          detail: `No check-out recorded ${Math.round(minutesSinceEnd)} minutes after the shift ended.`,
        },
      })
      await notifyEmployee(
        record.employeeId,
        {
          type: 'FORGOT_CHECKOUT_REMINDER',
          title: 'You have not checked out',
          body: 'Your shift ended over an hour ago. Please check out, or submit an attendance correction.',
          payload: { entity: 'Attendance', id: record.id },
        },
        tx,
      )
    })
    reminded += 1
  }

  logger.info({ candidates: open.length, reminded }, 'Forgotten-checkout reminders sent')
  return { reminded }
}

/**
 * Marks unexplained working days as ABSENT for a finished day.
 *
 * Runs over YESTERDAY, never today: a day still in progress has no unexplained
 * absence, only an unfinished one.
 *
 * A day is ABSENT when it was a working day (D13/D14), the employee had a shift
 * assigned, and no attendance row exists — approved leave and WFH already wrote
 * their own rows on approval (D44), so anything still missing is genuinely
 * unaccounted for.
 *
 * Non-working days get NO row (D46). Writing WEEKLY_OFF/HOLIDAY for every
 * employee every Sunday would add roughly 26 rows per employee per year that
 * carry no information the calendar does not already hold; the register derives
 * those days instead.
 */
export const runAttendanceFinalisation = async (now = new Date()) => {
  const target = addDays(businessDate(now), -1)
  const resolved = await resolveWorkingDays(target, target)
  const day = resolved.get(dateOnlyString(target))

  if (!day?.isWorkingDay) {
    logger.info({ date: dateOnlyString(target) }, 'Finalisation skipped: not a working day')
    return { marked: 0, skipped: 'NON_WORKING_DAY' as const }
  }

  const employees = await prisma.employee.findMany({
    where: {
      status: 'ACTIVE',
      joiningDate: { lte: target },
      // Only employees actually rostered that day.
      shiftAssignments: {
        some: {
          effectiveFrom: { lte: target },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: target } }],
        },
      },
      attendances: { none: { workDate: target } },
      // A comp-off is a day HR granted this person off, so it is explained —
      // marking it ABSENT would be the system contradicting its own record
      // (2026-10-15).
      dayOffs: { none: { date: target } },
    },
    select: { id: true },
  })

  if (employees.length > 0) {
    await prisma.attendance.createMany({
      data: employees.map((e) => ({ employeeId: e.id, workDate: target, status: 'ABSENT' as const })),
      skipDuplicates: true,
    })
  }

  logger.info({ date: dateOnlyString(target), marked: employees.length }, 'Attendance finalised')
  return { marked: employees.length, skipped: null }
}

/** Retention purge (D28). The only job that destroys data. */
export const runCertificatePurge = async () => {
  const result = await purgeExpiredCertificates()
  logger.info(result, 'Certificate retention purge complete')
  return result
}
