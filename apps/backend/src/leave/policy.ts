/**
 * DENDO's leave policy (DENDO, 2026-10-20; PRD §53a).
 *
 * The rules in one place, because they are the kind that get restated slightly
 * differently in three files and then disagree:
 *
 *  - **A full-time employee** is credited 1 Casual and 1 Sick leave a month,
 *    each capped at 12 for the leave year.
 *  - **An intern has a single pool**, credited 1 a month and capped at 12,
 *    which they spend as casual OR sick as they choose.
 *  - **The leave year runs April to March**, and everything resets to zero on
 *    1 April — unused leave is not carried over.
 *  - **Beyond the balance is unpaid**, never refused. That was already true of
 *    casual leave and now applies to sick leave too.
 *
 * Before this, sick leave had no allowance at all and was simply requested
 * (D3, D31). That changed on Raj's instruction, and the ledger — which was
 * already typed per leave type — carries both pools without a schema change.
 */
import type { EmployeeType, LeaveType } from '@prisma/client'

/** The month the leave year begins, zero-based: 3 is April. */
const LEAVE_YEAR_START_MONTH = 3

/**
 * The 1 April that the given date's leave year began on.
 *
 * January to March belong to the year that started the previous April, which
 * is the part everyone gets wrong when they write this inline.
 */
export const leaveYearStart = (on: Date) => {
  const year = on.getUTCMonth() < LEAVE_YEAR_START_MONTH
    ? on.getUTCFullYear() - 1
    : on.getUTCFullYear()
  return new Date(Date.UTC(year, LEAVE_YEAR_START_MONTH, 1))
}

/** "April 2026 – March 2027", for a note or a column heading. */
export const leaveYearLabel = (on: Date) => {
  const start = leaveYearStart(on)
  return `April ${start.getUTCFullYear()} – March ${start.getUTCFullYear() + 1}`
}

export const isLeaveYearStart = (on: Date) =>
  on.getUTCMonth() === LEAVE_YEAR_START_MONTH && on.getUTCDate() === 1

/**
 * Which pool a request draws from.
 *
 * An intern's single pool is kept under `CASUAL`: it is one bucket, and giving
 * it a type of its own would leak a third value into `LeaveType`, which is
 * also what an employee picks when applying. So an intern's SICK request
 * charges their CASUAL pool, and the ledger row points at the sick request
 * that spent it — the pool is the bucket, the request says what it was for.
 *
 * Loss of Pay has no pool: it is unpaid by definition.
 */
export const bucketFor = (
  employeeType: EmployeeType,
  requestType: LeaveType,
): LeaveType | null => {
  if (requestType === 'LOSS_OF_PAY') return null
  if (employeeType === 'INTERN') return 'CASUAL'
  return requestType
}

/** Which pools accrue each month, for this kind of employee. */
export const bucketsFor = (employeeType: EmployeeType): LeaveType[] =>
  employeeType === 'INTERN' ? ['CASUAL'] : ['CASUAL', 'SICK']

/**
 * What an intern's pool is called where somebody reads it.
 *
 * "Casual Leave: 7" would be wrong on an intern's payslip — they have leave,
 * not casual leave specifically.
 */
export const poolLabel = (employeeType: EmployeeType, bucket: LeaveType) =>
  employeeType === 'INTERN' ? 'Leave' : bucket === 'SICK' ? 'Sick Leave' : 'Casual Leave'

/**
 * How much of an absence a balance cannot cover.
 *
 * A negative balance covers nothing — somebody already in deficit does not get
 * further credit — so the available amount floors at zero rather than making
 * the shortfall larger than the absence itself.
 */
export const unpaidFor = (days: number, balance: number) =>
  Number(Math.max(0, days - Math.max(0, balance)).toFixed(2))
