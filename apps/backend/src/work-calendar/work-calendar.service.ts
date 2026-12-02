import type { Prisma, WorkingDayExceptionType } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { addDays, businessDateString, dateOnlyString, toDateOnly } from '../common/time.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * The working calendar (D13, D14, D19).
 *
 * DENDO works six days with Sunday normally off. Which Saturdays are
 * non-working is set per month by HR as explicit dates — never an ordinal rule
 * like "2nd and 4th", which would silently assume every month has the same
 * shape and break on a five-Saturday month.
 *
 * This is the ONLY source of truth for "was this a working day". CalendarEvent
 * is informational; two sources would eventually disagree, and attendance and
 * leave arithmetic both depend on the answer.
 */

const SATURDAY = 6

/** dayOfWeek in the organisation timezone: 0 = Sunday .. 6 = Saturday. */
const dayOfWeek = (date: Date) => date.getUTCDay()

/**
 * Replaces the recurring baseline week.
 *
 * Opens a NEW ruleset rather than editing the current one: closing the old rows
 * at the changeover means a report over last year still evaluates against the
 * week that applied then (PRD §98). Editing in place would silently rewrite
 * every historical working-day calculation.
 */
export const replaceWorkWeek = async (
  subject: AuthSubject,
  input: { effectiveFrom: string; days: { dayOfWeek: number; isWorkingDay: boolean }[] },
) => {
  const effectiveFrom = toDateOnly(input.effectiveFrom)
  const seen = new Set(input.days.map((d) => d.dayOfWeek))
  if (seen.size !== 7) {
    throw unprocessable('INCOMPLETE_WEEK', 'Provide all seven days, 0 (Sunday) through 6 (Saturday).')
  }

  const previousEnd = new Date(effectiveFrom)
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 1)

  await prisma.$transaction(async (tx) => {
    await tx.workWeekRule.updateMany({
      where: { effectiveTo: null },
      data: { effectiveTo: previousEnd },
    })
    await tx.workWeekRule.createMany({
      data: input.days.map((d) => ({
        dayOfWeek: d.dayOfWeek,
        isWorkingDay: d.isWorkingDay,
        effectiveFrom,
      })),
    })
    await recordAudit(
      subject,
      {
        action: 'work_calendar.replace_week',
        entityType: 'WorkWeekRule',
        entityId: null,
        afterData: { effectiveFrom: input.effectiveFrom, days: input.days } as Prisma.InputJsonValue,
      },
      tx,
    )
  })
  return getWorkWeekRules()
}

export const getWorkWeekRules = () =>
  prisma.workWeekRule.findMany({ where: { effectiveTo: null }, orderBy: { dayOfWeek: 'asc' } })

/**
 * Resolves working-day status for a whole range in ONE pair of queries.
 *
 * Doing it per-date would issue a query per day — for a month-long leave
 * request that is 30 round-trips to answer a question two lookups can settle.
 */
/**
 * `EMPLOYEE_DAY_OFF` is not a `WorkingDayExceptionType`: that enum describes
 * rows in the organisation-wide table, and a value that never appears there
 * would be a lie about the data. It is a separate marker on the way out.
 */
export type ResolvedDayReason = WorkingDayExceptionType | 'EMPLOYEE_DAY_OFF'

export type ResolvedDays = Map<
  string,
  { isWorkingDay: boolean; exceptionType: ResolvedDayReason | null }
>

/**
 * Which dates in a range are working days.
 *
 * Pass `employeeId` to get the answer **for that person**: their own days off
 * (comp-off, 2026-10-15) are laid over the organisation's calendar. Without it
 * the answer is the organisation's, which is what the month view and the
 * absence job want.
 *
 * Anything that charges or marks an employee's days must pass the id, or a
 * comp-off would be charged as leave and marked absent — the person's calendar
 * and the company's are no longer the same thing.
 */
export const resolveWorkingDays = async (
  from: Date,
  to: Date,
  employeeId?: string,
): Promise<ResolvedDays> => {
  const [rules, exceptions, dayOffs] = await Promise.all([
    // Every ruleset OVERLAPPING the range, not just the current one.
    //
    // Using only the open ruleset would apply today's week to past dates — so
    // moving to a five-day week would retroactively turn every historical
    // Saturday into a day off, silently rewriting leave arithmetic already
    // agreed with employees (PRD §98). A range may also straddle a changeover,
    // which is why the rule is chosen per date below.
    prisma.workWeekRule.findMany({
      where: {
        effectiveFrom: { lte: to },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
      },
      orderBy: { effectiveFrom: 'asc' },
    }),
    prisma.workingDayException.findMany({ where: { date: { gte: from, lte: to } } }),
    // Only when asked about a person. The organisation-wide answer must not
    // depend on anybody's individual days off.
    employeeId
      ? prisma.employeeDayOff.findMany({
          where: { employeeId, date: { gte: from, lte: to } },
          select: { date: true },
        })
      : Promise.resolve([]),
  ])

  const overrides = new Map(exceptions.map((e) => [dateOnlyString(e.date), e]))
  const personalOff = new Set(dayOffs.map((d) => dateOnlyString(d.date)))

  /** The rule in force for this weekday on this date — latest one that applies. */
  const baselineFor = (date: Date) => {
    const weekday = dayOfWeek(date)
    let chosen: (typeof rules)[number] | undefined
    for (const rule of rules) {
      if (rule.dayOfWeek !== weekday) continue
      if (rule.effectiveFrom > date) continue
      if (rule.effectiveTo && rule.effectiveTo < date) continue
      if (!chosen || rule.effectiveFrom > chosen.effectiveFrom) chosen = rule
    }
    // No rule means unconfigured; treat as working rather than silently
    // swallowing days, and surface it through the month view.
    return chosen?.isWorkingDay ?? true
  }

  const result: ResolvedDays = new Map()
  for (let cursor = new Date(from); cursor <= to; cursor = addDays(cursor, 1)) {
    const key = dateOnlyString(cursor)
    const override = overrides.get(key)
    // The person's own day off wins over the company calendar. It is only ever
    // granted on a day they would otherwise work, so this never turns a
    // holiday back into a working day.
    if (personalOff.has(key)) {
      result.set(key, { isWorkingDay: false, exceptionType: 'EMPLOYEE_DAY_OFF' })
    } else if (override) {
      result.set(key, { isWorkingDay: override.isWorkingDay, exceptionType: override.type })
    } else {
      result.set(key, { isWorkingDay: baselineFor(cursor), exceptionType: null })
    }
  }
  return result
}

/** Working days in an inclusive range — the basis of leave charging (D20). */
export const countWorkingDays = async (
  from: Date,
  to: Date,
  employeeId?: string,
): Promise<number> => {
  const resolved = await resolveWorkingDays(from, to, employeeId)
  return [...resolved.values()].filter((d) => d.isWorkingDay).length
}

export const workingDatesBetween = async (
  from: Date,
  to: Date,
  employeeId?: string,
): Promise<Date[]> => {
  const resolved = await resolveWorkingDays(from, to, employeeId)
  return [...resolved.entries()].filter(([, v]) => v.isWorkingDay).map(([k]) => toDateOnly(k))
}

const monthBounds = (month: string) => {
  const [year, mon] = month.split('-').map(Number)
  if (!year || !mon || mon < 1 || mon > 12) {
    throw unprocessable('INVALID_MONTH', 'Expected a month in YYYY-MM form.')
  }
  const first = new Date(Date.UTC(year, mon - 1, 1))
  const last = new Date(Date.UTC(year, mon, 0))
  return { first, last }
}

export const getMonthCalendar = async (month: string) => {
  const { first, last } = monthBounds(month)
  const [resolved, config] = await Promise.all([
    resolveWorkingDays(first, last),
    prisma.monthCalendarConfig.findUnique({ where: { month: first } }),
  ])

  const days = [...resolved.entries()].map(([date, v]) => ({
    date,
    isWorkingDay: v.isWorkingDay,
    source: v.exceptionType ? ('EXCEPTION' as const) : ('BASELINE' as const),
    exceptionType: v.exceptionType,
  }))

  return {
    month,
    timezone: 'Asia/Kolkata',
    // False means nobody has set this month up. Every Saturday is then working
    // (D25) — never silently wrong, and surfaced so the dashboard can warn.
    isConfigured: Boolean(config),
    saturdays: days
      .filter((d) => dayOfWeek(toDateOnly(d.date)) === SATURDAY)
      .map((d) => ({ date: d.date, isWorkingDay: d.isWorkingDay })),
    days,
  }
}

/**
 * Declarative replace: the supplied dates become the month's non-working
 * Saturdays, and any previously configured Saturday off in that month which is
 * absent from the list is removed.
 *
 * Replace rather than append so the admin screen is "tick the Saturdays that
 * are off, save", with no separate delete flow, and so the operation is safely
 * repeatable.
 */
export const setSaturdayOffs = async (
  subject: AuthSubject,
  month: string,
  dates: string[],
  reason?: string,
) => {
  const { first, last } = monthBounds(month)

  for (const iso of dates) {
    const date = toDateOnly(iso)
    if (date < first || date > last) {
      throw unprocessable('DATE_OUTSIDE_MONTH', `${iso} is not in ${month}.`)
    }
    if (dayOfWeek(date) !== SATURDAY) {
      throw unprocessable('NOT_A_SATURDAY', `${iso} is not a Saturday.`)
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.workingDayException.deleteMany({
      where: { date: { gte: first, lte: last }, type: 'SATURDAY_OFF' },
    })
    if (dates.length > 0) {
      await tx.workingDayException.createMany({
        data: dates.map((iso) => ({
          date: toDateOnly(iso),
          type: 'SATURDAY_OFF' as const,
          isWorkingDay: false,
          reason: reason ?? null,
          createdByAdminId: subject.type === 'ADMIN' ? subject.id : null,
        })),
        skipDuplicates: true,
      })
    }
    await tx.monthCalendarConfig.upsert({
      where: { month: first },
      create: { month: first, configuredByAdminId: subject.type === 'ADMIN' ? subject.id : null },
      update: { configuredByAdminId: subject.type === 'ADMIN' ? subject.id : null },
    })
    await recordAudit(
      subject,
      {
        action: 'work_calendar.set_saturday_offs',
        entityType: 'WorkingDayException',
        entityId: null,
        afterData: { month, dates } as Prisma.InputJsonValue,
      },
      tx,
    )
  })

  return getMonthCalendar(month)
}

export const createException = async (
  subject: AuthSubject,
  input: { date: string; type: WorkingDayExceptionType; reason?: string },
) => {
  const date = toDateOnly(input.date)
  const existing = await prisma.workingDayException.findUnique({ where: { date } })
  if (existing) throw conflict('EXCEPTION_EXISTS', 'An exception already exists for this date.')

  // isWorkingDay is derived from the type, never supplied — the database CHECK
  // constraint requires them to agree.
  const isWorkingDay = input.type === 'COMPENSATORY_WORKING_DAY'

  return prisma.$transaction(async (tx) => {
    const created = await tx.workingDayException.create({
      data: {
        date,
        type: input.type,
        isWorkingDay,
        reason: input.reason ?? null,
        createdByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      },
    })
    await recordAudit(
      subject,
      {
        action: 'work_calendar.create_exception',
        entityType: 'WorkingDayException',
        entityId: created.id,
        afterData: { date: input.date, type: input.type, isWorkingDay },
      },
      tx,
    )
    return { ...created, date: dateOnlyString(created.date) }
  })
}

export const deleteException = async (subject: AuthSubject, isoDate: string) => {
  const date = toDateOnly(isoDate)
  const existing = await prisma.workingDayException.findUnique({ where: { date } })
  if (!existing) throw notFound('EXCEPTION_NOT_FOUND', 'No exception exists for this date.')

  await prisma.$transaction(async (tx) => {
    await tx.workingDayException.delete({ where: { date } })
    await recordAudit(
      subject,
      {
        action: 'work_calendar.delete_exception',
        entityType: 'WorkingDayException',
        entityId: existing.id,
        beforeData: { date: isoDate, type: existing.type },
      },
      tx,
    )
  })
}

// ------------------------------------------------- per-employee days off ---

/**
 * A day off for named individuals, while everybody else works it
 * (DENDO, 2026-10-15).
 *
 * Built for comp-off: somebody worked a non-working day and HR decides which
 * day they take instead. Nothing here tracks what was earned and there is no
 * balance — HR's decision is the record.
 *
 * Granted in bulk because that is how it is used: one date, the people it
 * applies to. All or nothing, so a refusal cannot leave half a group with the
 * day off and half without.
 */
export const grantEmployeeDaysOff = async (
  subject: AuthSubject,
  input: { employeeIds: string[]; date: string; reason?: string },
) => {
  const date = toDateOnly(input.date)

  const employees = await prisma.employee.findMany({
    where: { id: { in: input.employeeIds } },
    select: { id: true, status: true, employeeCode: true },
  })
  if (employees.length !== input.employeeIds.length) {
    throw unprocessable('EMPLOYEE_NOT_FOUND', 'One or more of the selected employees do not exist.')
  }
  // A day off for somebody who has left means nothing, and a held employee is
  // not expected in either.
  const notActive = employees.filter((e) => e.status !== 'ACTIVE')
  if (notActive.length > 0) {
    throw unprocessable(
      'EMPLOYEE_NOT_ACTIVE',
      `Not active: ${notActive.map((e) => e.employeeCode).join(', ')}.`,
    )
  }

  // A day the organisation already treats as non-working needs no grant, and
  // allowing it would let HR believe they had given something they had not.
  const organisation = await resolveWorkingDays(date, date)
  if (!organisation.get(input.date)?.isWorkingDay) {
    throw unprocessable(
      'ALREADY_NON_WORKING',
      'That date is already a non-working day for everyone, so nobody needs it granted.',
    )
  }

  const existing = await prisma.employeeDayOff.findMany({
    where: { date, employeeId: { in: input.employeeIds } },
    select: { employeeId: true },
  })
  const already = new Set(existing.map((e) => e.employeeId))
  const toGrant = employees.filter((e) => !already.has(e.id))
  if (toGrant.length === 0) {
    throw conflict('ALREADY_GRANTED', 'They all already have that day off.')
  }

  return prisma.$transaction(async (tx) => {
    await tx.employeeDayOff.createMany({
      data: toGrant.map((e) => ({
        employeeId: e.id,
        date,
        reason: input.reason ?? null,
        grantedByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      })),
    })
    await recordAudit(
      subject,
      {
        action: 'work_calendar.employee_day_off.grant',
        entityType: 'EmployeeDayOff',
        entityId: null,
        afterData: {
          date: input.date,
          reason: input.reason ?? null,
          employeeCodes: toGrant.map((e) => e.employeeCode),
          // Named so the trail shows who was skipped and why it is not a bug.
          alreadyHadIt: employees.filter((e) => already.has(e.id)).map((e) => e.employeeCode),
        },
      },
      tx,
    )
    return { date: input.date, granted: toGrant.length, alreadyHadIt: already.size }
  })
}

/**
 * Takes a granted day off back.
 *
 * Only before the day itself: once it has passed, the employee has already
 * taken it and the attendance register has been written on that basis, so
 * removing it would rewrite what happened. Same reasoning as the cancellation
 * cut-off (D70).
 */
export const revokeEmployeeDayOff = async (
  subject: AuthSubject,
  dayOffId: string,
  now = new Date(),
) => {
  const row = await prisma.employeeDayOff.findUnique({
    where: { id: dayOffId },
    include: { employee: { select: { employeeCode: true } } },
  })
  if (!row) throw notFound('DAY_OFF_NOT_FOUND', 'That day off does not exist.')

  if (dateOnlyString(row.date) <= businessDateString(now)) {
    throw conflict(
      'DAY_OFF_ALREADY_STARTED',
      'That day has already arrived, so it can no longer be taken back.',
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.employeeDayOff.delete({ where: { id: dayOffId } })
    await recordAudit(
      subject,
      {
        action: 'work_calendar.employee_day_off.revoke',
        entityType: 'EmployeeDayOff',
        entityId: dayOffId,
        beforeData: {
          date: dateOnlyString(row.date),
          employeeCode: row.employee.employeeCode,
          reason: row.reason,
        },
      },
      tx,
    )
    return { id: dayOffId, revoked: true }
  })
}

/** Days off in a range: an admin's whole organisation, or one employee's own. */
export const listEmployeeDaysOff = async (
  subject: AuthSubject,
  query: { from: string; to: string; employeeId?: string },
) => {
  // An employee only ever sees their own, whatever they ask for.
  const employeeId = subject.type === 'EMPLOYEE' ? subject.id : query.employeeId
  const rows = await prisma.employeeDayOff.findMany({
    where: {
      date: { gte: toDateOnly(query.from), lte: toDateOnly(query.to) },
      ...(employeeId ? { employeeId } : {}),
      // A Department Admin sees their own department and no further.
      ...(subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN'
        ? {
            employee: {
              departmentHistory: {
                some: { departmentId: subject.departmentId!, effectiveTo: null },
              },
            },
          }
        : {}),
    },
    include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  })
  return rows.map((row) => ({
    id: row.id,
    employeeId: row.employeeId,
    employeeCode: row.employee.employeeCode,
    employeeName: `${row.employee.firstName} ${row.employee.lastName}`,
    date: dateOnlyString(row.date),
    reason: row.reason,
  }))
}
