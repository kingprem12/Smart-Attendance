import type { LeaveLedgerEntryType, LeaveType, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { countWorkingDays, workingDatesBetween } from '../work-calendar/work-calendar.service.js'
import { businessDate, dateOnlyString, toDateOnly } from '../common/time.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import { assertUsableCertificate } from '../files/file.service.js'
import { notifyEmployee } from '../notifications/notification.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { readSetting } from '../settings/settings.service.js'
import {
  bucketFor, bucketsFor, leaveYearStart, poolLabel, unpaidFor,
} from './policy.js'

/**
 * Denormalised onto every request an admin reviews. The approvals queue is
 * organisation-wide, and a decision on leave nobody can attribute to a person
 * is not a decision anyone should be asked to make.
 */
const requesterSelect = {
  employee: { select: { employeeCode: true, firstName: true, lastName: true } },
} satisfies { employee: unknown }

type WithRequester<T> = Omit<T, 'employee'> & {
  employeeCode: string
  employeeName: string
}

const withRequester = <T extends { employee: { employeeCode: string; firstName: string; lastName: string } }>(
  row: T,
): WithRequester<T> => {
  const { employee, ...rest } = row
  return {
    ...rest,
    employeeCode: employee.employeeCode,
    employeeName: `${employee.firstName} ${employee.lastName}`,
  }
}


// ------------------------------------------------------------- balance -----

/**
 * Casual Leave balance is the SUM of the append-only ledger — never a stored
 * counter, which could drift or be reset (PRD §54, D11).
 *
 * It may be negative: an admin is permitted to approve beyond the balance
 * (D22), and nothing here "repairs" that.
 */
export const getLeaveBalance = async (
  employeeId: string,
  type: LeaveType = 'CASUAL',
) => {
  const entries = await prisma.leaveLedgerEntry.findMany({
    where: { employeeId, type },
    orderBy: { createdAt: 'asc' },
  })
  /**
   * Totals are grouped by ENTRY TYPE, not by sign.
   *
   * `consumedTotal` once summed every negative amount, which was
   * indistinguishable from consumption while the only debits were leave taken.
   * It no longer is: an admin reducing a balance (D58) writes a negative
   * ADJUSTMENT, and counting that as "used" tells an employee they took leave
   * they did not take. Reversals are netted off for the same reason — a
   * cancelled leave that was refunded is not leave consumed.
   */
  const totalOf = (entryType: LeaveLedgerEntryType) =>
    entries
      .filter((e) => e.entryType === entryType)
      .reduce((total, e) => total + Number(e.amount), 0)

  const accrual = entries.filter((e) => e.entryType === 'ACCRUAL')
  return {
    employeeId,
    type,
    // The balance is still every row summed — that is the whole ledger, and
    // an adjustment must move it.
    balance: Number(entries.reduce((t, e) => t + Number(e.amount), 0).toFixed(2)),
    accruedTotal: Number(totalOf('ACCRUAL').toFixed(2)),
    // CONSUMPTION is negative and REVERSAL positive, so adding them nets the
    // refund off before the sign is flipped for display.
    consumedTotal: Number(Math.abs(totalOf('CONSUMPTION') + totalOf('REVERSAL')).toFixed(2)),
    lastAccrualMonth: accrual.at(-1)?.periodMonth
      ? dateOnlyString(accrual.at(-1)!.periodMonth!)
      : null,
  }
}

/**
 * The Casual Leave balance, under the name every existing caller already uses.
 *
 * Kept as a wrapper rather than renamed across the codebase: casual leave is
 * still the pool an intern spends and the one the dashboard shows, and a
 * rename would have touched a dozen files to say the same thing.
 */
export const getCasualLeaveBalance = (employeeId: string) =>
  getLeaveBalance(employeeId, 'CASUAL')

/**
 * Every pool this person has, labelled for reading (DENDO, 2026-10-20).
 *
 * A full-time employee has two; an intern has one, and it is called "Leave"
 * rather than "Casual Leave", because an intern spends it as either.
 */
export const getLeaveBalances = async (employeeId: string) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { type: true },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  const pools = await Promise.all(
    bucketsFor(employee.type).map(async (bucket) => ({
      ...(await getLeaveBalance(employeeId, bucket)),
      label: poolLabel(employee.type, bucket),
    })),
  )
  return { employeeId, employeeType: employee.type, pools }
}

/**
 * Sets an employee's Casual Leave balance to `targetBalance` (PRD §22, D11).
 *
 * The balance is a SUM of the append-only ledger, never a stored number, so
 * "editing" it means appending the difference as an ADJUSTMENT rather than
 * overwriting anything. History stays intact and the correction is visible in
 * the ledger next to what it corrected.
 *
 * The admin supplies the balance they want; the delta is derived here. Asking
 * for a delta instead would make the admin do arithmetic against a number that
 * can change between loading the page and submitting it.
 *
 * `periodMonth` is null, which is what keeps the accrual job's uniqueness guard
 * on (employeeId, type, entryType, periodMonth) from limiting an employee to a
 * single lifetime adjustment: Postgres treats NULLs as distinct in a unique
 * index, so any number of adjustments coexist.
 */
export const adjustLeaveBalance = async (
  subject: AuthSubject,
  employeeId: string,
  input: { targetBalance: number; reason: string; type?: LeaveType },
) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { id: true, status: true, type: true },
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  // A terminated employee's balance is frozen (D21). Letting an adjustment
  // through here would be the one way to move it after termination.
  if (employee.status === 'TERMINATED') {
    throw unprocessable(
      'EMPLOYEE_TERMINATED',
      'A terminated employee\'s leave balance cannot be adjusted.',
    )
  }

  /**
   * Which pool is being corrected (DENDO, 2026-10-20).
   *
   * Defaulting to casual keeps every existing caller working, and an intern
   * has only the one pool — so asking to adjust their sick leave would be
   * adjusting something they do not have.
   */
  const pool = input.type ?? 'CASUAL'
  if (employee.type === 'INTERN' && pool !== 'CASUAL') {
    throw unprocessable(
      'NO_SUCH_POOL',
      'An intern has a single leave pool, spent as casual or sick.',
    )
  }
  if (pool === 'LOSS_OF_PAY') {
    throw unprocessable('NO_SUCH_POOL', 'Loss of Pay is unpaid and has no balance.')
  }

  const before = await getLeaveBalance(employeeId, pool)
  const delta = Number((input.targetBalance - before.balance).toFixed(2))
  if (delta === 0) {
    throw unprocessable(
      'NO_BALANCE_CHANGE',
      `The balance is already ${before.balance} days.`,
    )
  }

  await prisma.$transaction(async (tx) => {
    await tx.leaveLedgerEntry.create({
      data: {
        employeeId,
        type: pool,
        entryType: 'ADJUSTMENT',
        amount: delta,
        periodMonth: null,
        note: input.reason,
      },
    })
    // Audited with before/after, because a balance change no one can trace is
    // exactly the drift the ledger exists to prevent (PRD §97).
    await recordAudit(
      subject,
      {
        action: 'leave.balance.adjust',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: { pool, balance: before.balance } as never,
        afterData: { pool, balance: input.targetBalance, delta, reason: input.reason } as never,
      },
      tx,
    )
  })

  return getLeaveBalance(employeeId, pool)
}

/** The previous name, kept for callers that only ever meant casual leave. */
export const adjustCasualLeaveBalance = (
  subject: AuthSubject,
  employeeId: string,
  input: { targetBalance: number; reason: string },
) => adjustLeaveBalance(subject, employeeId, input)

// -------------------------------------------------------------- charging ---

/**
 * How many days a request costs.
 *
 * Working days only — non-working Saturdays, Sundays, and holidays inside the
 * range are excluded (D20), so Friday–Monday over a weekend charges 2, not 4.
 * `calendarDays` keeps the full span alongside it so the difference is
 * auditable rather than looking like an arithmetic bug.
 *
 * A partial day is half of one day (D43).
 */
export const computeLeaveDays = async (
  input: { fromDate: string; toDate: string; fromTime?: string; toTime?: string },
  /**
   * Whose calendar to charge against. Given, the employee's own days off
   * (comp-off, 2026-10-15) are excluded — charging leave for a day HR already
   * granted them off would take the day twice. Omitted, the answer is the
   * organisation's, which is what a bare quote wants.
   */
  employeeId?: string,
) => {
  const from = toDateOnly(input.fromDate)
  const to = toDateOnly(input.toDate)
  const calendarDays = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1

  if (input.fromTime) {
    const working = await countWorkingDays(from, to, employeeId)
    // A partial day on a non-working day costs nothing.
    return { days: working > 0 ? 0.5 : 0, calendarDays, isPartialDay: true }
  }
  return { days: await countWorkingDays(from, to, employeeId), calendarDays, isPartialDay: false }
}

// --------------------------------------------------------------- create ----

export const createLeaveRequest = async (
  employeeId: string,
  input: {
    type: LeaveType; fromDate: string; toDate: string; fromTime?: string; toTime?: string
    reason: string; medicalCertificateFileId?: string
  },
) => {
  const { days, calendarDays } = await computeLeaveDays(input, employeeId)
  if (days === 0) {
    throw unprocessable(
      'NO_WORKING_DAYS',
      'The selected dates contain no working days. No leave is required.',
    )
  }

  const overlap = await prisma.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ['PENDING', 'APPROVED'] },
      fromDate: { lte: toDateOnly(input.toDate) },
      toDate: { gte: toDateOnly(input.fromDate) },
    },
  })
  if (overlap) {
    throw conflict(
      'LEAVE_OVERLAP',
      'You already have a leave request covering these dates. Cancel it before applying again.',
    )
  }

  /**
   * Which pool this absence spends, and what it cannot cover.
   *
   * Sick leave now has a balance of its own, and an intern's sick request
   * spends their single pool (DENDO, 2026-10-20). Loss of Pay has no pool and
   * is unpaid by definition, so it falls through with nothing charged.
   */
  const employee = await prisma.employee.findUniqueOrThrow({
    where: { id: employeeId },
    select: { type: true },
  })
  const bucket = bucketFor(employee.type, input.type)
  let unpaidDays = 0

  if (bucket) {
    unpaidDays = unpaidFor(days, (await getLeaveBalance(employeeId, bucket)).balance)
  }

  if (input.type === 'CASUAL') {
    // PRD §55: at most 7 days per request — read from settings rather than a
    // constant, so an admin can change the cap without a deployment (§22).
    // The rule is identical for interns (D31).
    const maxDays = await readSetting('casualLeaveMaxRequestDays')
    if (days > maxDays) {
      throw unprocessable(
        'CL_REQUEST_EXCEEDS_LIMIT',
        `Casual Leave requests cannot exceed ${maxDays} days.`,
      )
    }
    // A short balance no longer refuses the request (revised 2026-09-21,
    // replacing D26/D29's "apply for Loss of Pay instead"). The absence is one
    // event: five days against a balance of three charges three to the ledger
    // and leaves two unpaid, rather than making the employee choose between
    // being refused and taking all five unpaid.
    //
    // The unpaid split is computed above, for whichever pool applies. It is
    // recomputed at approval, where the balance that matters is the one true
    // at the moment the leave is actually granted.
  }

  // PRD §57: a medical certificate is mandatory for sick leave beyond one day.
  // Submission is blocked, not merely warned (PRD §121). The database enforces
  // this too, via sick_leave_certificate_chk.
  if (input.type === 'SICK' && days > 1 && !input.medicalCertificateFileId) {
    throw unprocessable(
      'MEDICAL_CERTIFICATE_REQUIRED',
      'A medical certificate is required for sick leave exceeding one day.',
    )
  }
  // A well-formed UUID is not proof of anything: verify the file exists, was
  // uploaded as a certificate by THIS employee, and is not already attached to
  // another request.
  if (input.medicalCertificateFileId) {
    await assertUsableCertificate(employeeId, input.medicalCertificateFileId)
  }

  return prisma.leaveRequest.create({
    data: {
      employeeId,
      type: input.type,
      fromDate: toDateOnly(input.fromDate),
      toDate: toDateOnly(input.toDate),
      fromTime: input.fromTime ? new Date(`1970-01-01T${input.fromTime.slice(0, 5)}:00Z`) : null,
      toTime: input.toTime ? new Date(`1970-01-01T${input.toTime.slice(0, 5)}:00Z`) : null,
      days,
      unpaidDays,
      calendarDays,
      reason: input.reason,
      medicalCertificateFileId: input.medicalCertificateFileId ?? null,
    },
  })
}

// -------------------------------------------------------------- decision ---

/**
 * Writes the attendance rows an approved absence implies (D44).
 *
 * Only for days with no check-in: if somebody actually worked, their punch is
 * the truth and must not be overwritten by an approval.
 */
const writeAbsenceAttendance = async (
  tx: Prisma.TransactionClient,
  employeeId: string,
  dates: Date[],
  status: 'LEAVE' | 'HALF_DAY' | 'WFH',
) => {
  for (const workDate of dates) {
    const existing = await tx.attendance.findUnique({
      where: { employeeId_workDate: { employeeId, workDate } },
    })
    if (existing?.checkInAt) continue
    await tx.attendance.upsert({
      where: { employeeId_workDate: { employeeId, workDate } },
      create: { employeeId, workDate, status },
      update: { status },
    })
  }
}

const clearAbsenceAttendance = async (
  tx: Prisma.TransactionClient,
  employeeId: string,
  from: Date,
  to: Date,
) => {
  // Only rows this approval created — never one carrying a real punch.
  await tx.attendance.deleteMany({
    where: {
      employeeId,
      workDate: { gte: from, lte: to },
      checkInAt: null,
      status: { in: ['LEAVE', 'HALF_DAY', 'WFH'] },
    },
  })
}

export const decideLeaveRequest = async (
  subject: AuthSubject,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string; allowNegativeBalance: boolean },
) => {
  const request = await prisma.leaveRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('LEAVE_NOT_FOUND', 'Leave request not found.')
  if (request.status !== 'PENDING') {
    throw conflict('REQUEST_ALREADY_DECIDED', 'This request has already been decided.')
  }

  const now = new Date()
  const days = Number(request.days)

  if (input.decision === 'REJECT') {
    return prisma.$transaction(async (tx) => {
      const rejected = await tx.leaveRequest.update({
        where: { id: requestId },
        data: {
          status: 'REJECTED',
          reviewedByAdminId: subject.id,
          decisionAt: now,
          rejectionReason: input.rejectionReason ?? null,
        },
      })
      await notifyEmployee(
        request.employeeId,
        {
          type: 'LEAVE_DECISION',
          title: 'Leave request rejected',
          body: input.rejectionReason
            ? `Your leave request was rejected: ${input.rejectionReason}`
            : 'Your leave request was rejected.',
          payload: { entity: 'LeaveRequest', id: requestId },
        },
        tx,
      )
      await recordAudit(
        subject,
        {
          action: 'leave.reject',
          entityType: 'LeaveRequest',
          entityId: requestId,
          afterData: { rejectionReason: input.rejectionReason ?? null },
        },
        tx,
      )
      return rejected
    })
  }

  const approver = await prisma.employee.findUniqueOrThrow({
    where: { id: request.employeeId },
    select: { type: true },
  })
  const bucket = bucketFor(approver.type, request.type)
  const { balance } = bucket
    ? await getLeaveBalance(request.employeeId, bucket)
    : { balance: 0 }

  // Recomputed rather than trusted from submission: the balance moves between
  // the two, because accrual runs monthly and another request may be approved
  // first. Whichever way it moved, the split that matters is the one true when
  // the leave is actually granted — more balance means fewer unpaid days, less
  // means more, and the employee is never charged for days they do not have.
  //
  // This is also why CL_BALANCE_INSUFFICIENT_AT_APPROVAL is gone: a shortfall
  // at approval is no longer a conflict to override but a larger unpaid
  // portion. `allowNegativeBalance` is kept on the endpoint for admins who
  // deliberately grant paid leave into deficit.
  const unpaidDays = bucket && !input.allowNegativeBalance ? unpaidFor(days, balance) : 0
  const chargeable = Number((days - unpaidDays).toFixed(2))

  // Still an override worth surfacing: the admin asked for the whole absence
  // to be paid when the balance could not cover it, which is a decision about
  // someone's pay and must not be inferable only from a negative total (D22).
  const approvedIntoNegative =
    Boolean(bucket) && Boolean(input.allowNegativeBalance) && days > balance

  return prisma.$transaction(async (tx) => {
    const approved = await tx.leaveRequest.update({
      where: { id: requestId },
      data: {
        status: 'APPROVED',
        reviewedByAdminId: subject.id,
        decisionAt: now,
        balanceAtDecision: balance,
        approvedIntoNegativeBalance: approvedIntoNegative,
        unpaidDays,
      },
    })

    // Consumption is written in the SAME transaction as the status change, so
    // the balance can never disagree with the decision.
    // Only the paid portion is charged. Writing the full `days` would take
    // balance the employee never had, and a zero-amount entry for a wholly
    // unpaid absence would be a ledger row recording nothing.
    if (bucket && chargeable > 0) {
      await tx.leaveLedgerEntry.create({
        data: {
          employeeId: request.employeeId,
          type: bucket,
          entryType: 'CONSUMPTION',
          amount: -chargeable,
          leaveRequestId: requestId,
          note:
            unpaidDays > 0
              ? `Leave ${dateOnlyString(request.fromDate)} to ${dateOnlyString(request.toDate)} — ${chargeable} paid, ${unpaidDays} unpaid`
              : `Leave ${dateOnlyString(request.fromDate)} to ${dateOnlyString(request.toDate)}`,
        },
      })
    }

    const dates = await workingDatesBetween(request.fromDate, request.toDate, request.employeeId)
    await writeAbsenceAttendance(
      tx,
      request.employeeId,
      dates,
      request.fromTime ? 'HALF_DAY' : 'LEAVE',
    )

    await notifyEmployee(
      request.employeeId,
      {
        type: 'LEAVE_DECISION',
        title: 'Leave request approved',
        body: `Your ${request.type.toLowerCase().replace('_', ' ')} request for ${days} day(s) was approved.`,
        payload: { entity: 'LeaveRequest', id: requestId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: 'leave.approve',
        entityType: 'LeaveRequest',
        entityId: requestId,
        afterData: {
          type: request.type,
          days,
          balanceAtDecision: balance,
          approvedIntoNegativeBalance: approvedIntoNegative,
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return approved
  })
}

/**
 * An APPROVED request can be cancelled only before its first day (decided
 * 2026-10-10). Once that day has arrived in the organisation timezone the
 * absence is being taken or already was, and cancelling would refund Casual
 * Leave for days actually spent away and strip the days from the register.
 *
 * A PENDING request stays cancellable whatever its dates: nothing was charged
 * or written for it, so withdrawing it changes nothing but its status.
 *
 * Shared by leave, permission and WFH so the three cannot drift apart.
 */
export const assertNotStarted = (status: string, firstDay: Date, now = new Date()) => {
  if (status === 'APPROVED' && firstDay.getTime() <= businessDate(now).getTime()) {
    throw conflict(
      'REQUEST_ALREADY_STARTED',
      'This request has already started, so it can no longer be cancelled. Contact HR if it needs correcting.',
    )
  }
}

/**
 * Cancels the WHOLE request (PRD §64, §65).
 *
 * There is deliberately no partial-edit endpoint: shortening means cancel then
 * re-apply. Cancelling an approved Casual Leave writes a compensating REVERSAL
 * rather than deleting the consumption row — the ledger is append-only.
 */
export const cancelLeaveRequest = async (employeeId: string, requestId: string) => {
  const request = await prisma.leaveRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('LEAVE_NOT_FOUND', 'Leave request not found.')
  if (request.employeeId !== employeeId) throw forbidden()
  if (request.status === 'CANCELLED') {
    throw conflict('ALREADY_CANCELLED', 'This request is already cancelled.')
  }
  if (request.status === 'REJECTED') {
    throw conflict('CANNOT_CANCEL_REJECTED', 'A rejected request cannot be cancelled.')
  }
  assertNotStarted(request.status, request.fromDate)

  const now = new Date()

  return prisma.$transaction(async (tx) => {
    const cancelled = await tx.leaveRequest.update({
      where: { id: requestId },
      data: { status: 'CANCELLED', cancelledAt: now },
    })

    // Refund what the ledger actually charged for this request, not `days`.
    // Since D68 only the paid portion is consumed, so reversing `days` handed
    // the unpaid days back as paid balance. Reading the ledger also covers an
    // admin paying the whole absence into a negative balance (D22), and writes
    // nothing for a wholly unpaid leave that was never charged.
    const charged = await tx.leaveLedgerEntry.findMany({
      where: { leaveRequestId: requestId, entryType: 'CONSUMPTION' },
      select: { amount: true, type: true },
    })
    const refund = -charged.reduce((total, row) => total + Number(row.amount), 0)
    // Refunded to the pool it came out of, which for an intern's sick leave is
    // their single pool rather than a sick one they do not have.
    const refundTo = charged[0]?.type ?? 'CASUAL'

    if (request.status === 'APPROVED' && refund > 0) {
      await tx.leaveLedgerEntry.create({
        data: {
          employeeId,
          type: refundTo,
          entryType: 'REVERSAL',
          amount: refund,
          leaveRequestId: requestId,
          note: 'Cancelled after approval',
        },
      })
    }
    if (request.status === 'APPROVED') {
      await clearAbsenceAttendance(tx, employeeId, request.fromDate, request.toDate)
    }
    return cancelled
  })
}

// --------------------------------------------------------------- queries ---

const scopeWhere = (subject: AuthSubject, departmentId?: string) => {
  if (isOrgWide(subject)) {
    return departmentId
      ? { employee: { departmentHistory: { some: { departmentId, effectiveTo: null } } } }
      : {}
  }
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return {
      employee: {
        departmentHistory: { some: { departmentId: subject.departmentId, effectiveTo: null } },
      },
    }
  }
  return { employeeId: subject.id }
}

export const listLeaveRequests = async (
  subject: AuthSubject,
  query: {
    page: number; pageSize: number; status?: string; type?: string
    employeeId?: string; departmentId?: string
  },
) => {
  const where: Prisma.LeaveRequestWhereInput = {
    ...(scopeWhere(subject, query.departmentId) as Prisma.LeaveRequestWhereInput),
    ...(query.status ? { status: query.status as never } : {}),
    ...(query.type ? { type: query.type as never } : {}),
    ...(subject.type === 'ADMIN' && query.employeeId ? { employeeId: query.employeeId } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.leaveRequest.findMany({
      where, orderBy: { createdAt: 'desc' }, include: requesterSelect,
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.leaveRequest.count({ where }),
  ])
  return paginate(rows.map(withRequester), total, query.page, query.pageSize)
}
