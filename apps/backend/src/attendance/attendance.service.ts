import type { AttendanceFlagType, Prisma, Shift } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { distanceMetres } from '../common/geo.js'
import {
  addDays,
  businessDate,
  dateOnlyString,
  minutesOfDay,
  toDateOnly,
} from '../common/time.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { notifyEmployee } from '../notifications/notification.service.js'
import { readAttendancePolicy } from '../settings/settings.service.js'
import { isOnAllowedNetwork } from './network.js'

// ---------------------------------------------------------------- helpers ---

const attendanceInclude = {
  breaks: true,
  flags: { orderBy: { createdAt: 'asc' } },
  // The register is an organisation-wide view; without the name it lists
  // absences nobody can attribute to a person.
  employee: { select: { employeeCode: true, firstName: true, lastName: true } },
} satisfies Prisma.AttendanceInclude

type AttendanceRow = Prisma.AttendanceGetPayload<{ include: typeof attendanceInclude }>

const view = (a: AttendanceRow) => ({
  id: a.id,
  employeeId: a.employeeId,
  employeeCode: a.employee.employeeCode,
  employeeName: `${a.employee.firstName} ${a.employee.lastName}`,
  workDate: dateOnlyString(a.workDate),
  status: a.status,
  checkInAt: a.checkInAt,
  checkOutAt: a.checkOutAt,
  shiftNameSnapshot: a.shiftNameSnapshot,
  isLate: a.isLate,
  lateByMinutes: a.lateByMinutes,
  isEarlyCheckOut: a.isEarlyCheckOut,
  earlyByMinutes: a.earlyByMinutes,
  workedMinutes: a.workedMinutes,
  totalBreakMinutes: a.totalBreakMinutes,
  isManualEntry: a.isManualEntry,
  checkInDistanceMeters: a.checkInDistanceMeters,
  checkOutDistanceMeters: a.checkOutDistanceMeters,
  breaks: a.breaks.map((b) => ({
    id: b.id,
    type: b.type,
    breakOutAt: b.breakOutAt,
    breakInAt: b.breakInAt,
    durationMinutes: b.durationMinutes,
  })),
  flags: a.flags.map((f) => ({ id: f.id, type: f.type, detail: f.detail, createdAt: f.createdAt })),
})

const resolveShiftForDate = (employeeId: string, workDate: Date) =>
  prisma.shiftAssignment
    .findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: workDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: workDate } }],
      },
      include: { shift: true },
      orderBy: { effectiveFrom: 'desc' },
    })
    .then((a) => a?.shift ?? null)

/**
 * Which business date does a punch made *now* belong to? (D4, D24)
 *
 * Not simply today's calendar date. A 22:00–06:00 shift starting on the 5th is
 * ONE attendance record with workDate = the 5th, even though the checkout lands
 * on the 6th. Without this, an overnight worker would produce two half-records
 * and every duration would be wrong.
 *
 * Rule: if yesterday's shift is overnight and the current time is still within
 * it, the punch belongs to yesterday. Where both yesterday's night shift and
 * today's shift could claim the moment, the still-open earlier shift wins
 * (D24) — in practice such a punch is the night worker checking out.
 */
export const resolveWorkDate = async (
  employeeId: string,
  now: Date,
): Promise<{ workDate: Date; shift: Shift | null }> => {
  const today = businessDate(now)
  const yesterday = addDays(today, -1)
  const nowMinute = minutesOfDay(now)

  const yesterdayShift = await resolveShiftForDate(employeeId, yesterday)
  if (yesterdayShift?.isOvernight && nowMinute <= yesterdayShift.endMinute) {
    return { workDate: yesterday, shift: yesterdayShift }
  }
  return { workDate: today, shift: await resolveShiftForDate(employeeId, today) }
}

/**
 * How far the punch was from the active office, without judging it.
 *
 * Returns null when no office is configured. Check-in treats that as fatal;
 * check-out does not, because by then the employee has already proved they
 * were on site.
 */
const measureFromOffice = async (point: { latitude: number; longitude: number }) => {
  const office = await prisma.officeLocation.findFirst({ where: { isActive: true } })
  if (!office) return null
  const centre = { latitude: Number(office.latitude), longitude: Number(office.longitude) }
  const distance = distanceMetres(point, centre)
  return { office, distance, inside: distance <= office.radiusMeters }
}

/**
 * Server-authoritative geofence check (TECH_STACK §56). Check-in only.
 *
 * Server-authoritative is not the same as trustworthy. The distance is
 * computed here rather than on the phone, but it is computed from coordinates
 * the phone supplied, and anything the phone supplies can be edited in transit
 * — which a penetration test demonstrated with an intercepting proxy on
 * 22 September 2026. Treat this as one signal among several, not as proof of
 * where somebody was; `assertOnOfficeNetwork` below is the control that does
 * not depend on the client's word.
 *
 * When the geofence is switched off the distance is still measured and stored.
 * An admin turning it back on then has real punches to set the radius against,
 * instead of guessing and locking people out.
 */
const assertInsideGeofence = async (
  point: { latitude: number; longitude: number },
  enforced: boolean,
) => {
  const measured = await measureFromOffice(point)
  if (!measured) {
    if (!enforced) return { office: null, distance: null }
    throw unprocessable(
      'NO_ACTIVE_OFFICE_LOCATION',
      'No active office location is configured. Contact your administrator.',
    )
  }
  if (!measured.inside && enforced) {
    throw unprocessable(
      'OUTSIDE_GEOFENCE',
      'You are outside the permitted attendance location.',
    )
  }
  return { office: measured.office, distance: measured.distance }
}

/** What a punch may carry. Coordinates are absent when the geofence is off. */
type PunchPoint = { latitude?: number; longitude?: number; accuracyMeters?: number }

/**
 * The coordinates of a punch, or null when the client sent none.
 *
 * With the geofence on they are mandatory — otherwise leaving them out would
 * be the easy way round it. With it off (decided 2026-10-10) the clients do
 * not ask the device for a location at all: the office-network check is what
 * decides the punch, and waiting up to twenty seconds on a GPS fix nobody
 * will judge was the delay employees complained about. An older app that
 * still sends coordinates has them measured and stored as before.
 */
const locatedPoint = (point: PunchPoint, geofenceEnabled: boolean) => {
  if (point.latitude !== undefined && point.longitude !== undefined) {
    return { latitude: point.latitude, longitude: point.longitude, accuracyMeters: point.accuracyMeters }
  }
  if (geofenceEnabled) {
    throw unprocessable(
      'LOCATION_REQUIRED',
      'Your location is needed to record attendance. Allow location access and try again.',
    )
  }
  return null
}

const addFlag = (
  tx: Prisma.TransactionClient,
  attendanceId: string,
  type: AttendanceFlagType,
  detail: string,
) => tx.attendanceFlag.create({ data: { attendanceId, type, detail } })

/**
 * Did this fail because another request wrote the same attendance row first?
 *
 * Prisma's upsert is a read followed by a write, not one atomic statement. Two
 * check-ins arriving together both see no row, both take the create branch, and
 * the loser violates the unique index on (employeeId, workDate) — surfacing as
 * a 500 rather than as what it is.
 *
 * Which is exactly what a double tap produced: the employee app leaves its
 * button live for up to twenty seconds while it acquires a GPS fix, so the
 * first press looks like it did nothing and people press again.
 */
const isDuplicateAttendance = (error: unknown) => {
  // Matched on shape, not with `instanceof`: the Prisma runtime class is not
  // reliably the same object across module resolution, and an identity check
  // that silently fails would turn this back into a 500.
  const candidate = error as { code?: unknown; meta?: { target?: unknown } }
  if (candidate?.code !== 'P2002') return false
  const target = candidate.meta?.target
  return Array.isArray(target) && target.includes('workDate')
}

/**
 * The office network check.
 *
 * This is the only attendance control that does not rest on something the
 * phone said. Coordinates arrive in the request body and can be rewritten in
 * transit; the address the connection came from cannot be, short of actually
 * being on that network. It proves the request came from the office link —
 * not who sent it — which is the part GPS cannot establish at all.
 *
 * Depends on `app.set('trust proxy', 1)`: behind Nginx, `req.ip` is otherwise
 * the loopback address of the proxy and every punch would look off-network.
 */
const assertOnOfficeNetwork = (
  ipAddress: string | undefined,
  policy: { ipCheckEnabled: boolean; allowedIpRanges: readonly string[] },
) => {
  if (!policy.ipCheckEnabled) return
  // An empty list means "not configured yet", so the check stands down rather
  // than refusing everybody. `isOnAllowedNetwork` returns true for it; this
  // early return only makes that intent obvious at the call site.
  if (policy.allowedIpRanges.length === 0) return
  if (isOnAllowedNetwork(ipAddress, policy.allowedIpRanges)) return
  throw unprocessable(
    'OFF_OFFICE_NETWORK',
    'Attendance can only be recorded on the office network. Connect to office Wi-Fi and try again.',
  )
}

/**
 * The fastest anyone gets between two punches, in km/h.
 *
 * A physical bound rather than a policy: 900 is roughly a commercial airliner,
 * so exceeding it between two punches means the coordinates are wrong, not
 * that somebody travelled unusually fast. Generous on purpose — this raises a
 * flag for a human to read, and a false one wastes an HR person's morning.
 */
const MAX_PLAUSIBLE_SPEED_KMH = 900

/**
 * Reasons a set of coordinates does not look like it came from a real phone.
 *
 * Detective, not preventive. None of these can refuse a punch — each has an
 * innocent explanation often enough that blocking on them would strand real
 * employees — so they are recorded for HR to judge alongside everything else.
 */
const locationAnomalies = async (
  employeeId: string,
  point: { latitude: number; longitude: number; accuracyMeters?: number },
  at: Date,
) => {
  const reasons: string[] = []

  // A real fix always carries a positive accuracy. Zero or negative is not an
  // unusually good reading, it is a value nobody's GPS produced.
  if (point.accuracyMeters !== undefined && point.accuracyMeters <= 0) {
    reasons.push(`reported an impossible accuracy of ${point.accuracyMeters} m`)
  }

  const previous = await prisma.attendance.findFirst({
    where: { employeeId, checkInAt: { not: null }, checkInLatitude: { not: null } },
    orderBy: { checkInAt: 'desc' },
    select: { checkInAt: true, checkInLatitude: true, checkInLongitude: true },
  })
  if (previous?.checkInAt && previous.checkInLatitude && previous.checkInLongitude) {
    const before = {
      latitude: Number(previous.checkInLatitude),
      longitude: Number(previous.checkInLongitude),
    }
    // Six decimal places is about 10 cm. Two real fixes are never identical to
    // that precision; a replayed or hand-edited body is.
    if (before.latitude === point.latitude && before.longitude === point.longitude) {
      reasons.push('used coordinates identical to the previous check-in')
    } else {
      const metres = distanceMetres(point, before)
      const hours = (at.getTime() - previous.checkInAt.getTime()) / 3_600_000
      if (hours > 0) {
        const kmh = metres / 1000 / hours
        if (kmh > MAX_PLAUSIBLE_SPEED_KMH) {
          reasons.push(
            `moved ${Math.round(metres / 1000)} km from the previous check-in in ` +
              `${hours.toFixed(1)} h (${Math.round(kmh)} km/h)`,
          )
        }
      }
    }
  }

  return reasons
}

// ------------------------------------------------------------- check in ----

export const checkIn = async (
  employeeId: string,
  point: PunchPoint,
  now = new Date(),
  ipAddress?: string,
) => {
  const policy = await readAttendancePolicy()
  // Before the geofence on purpose: it is the cheaper check, it does not
  // depend on the coordinates at all, and when both would fail "you are not on
  // the office network" is the accurate thing to tell someone.
  assertOnOfficeNetwork(ipAddress, policy)

  const { workDate, shift } = await resolveWorkDate(employeeId, now)
  if (!shift) {
    throw unprocessable(
      'NO_SHIFT_ASSIGNED',
      'No shift is assigned for this date. Contact your administrator.',
    )
  }

  const existing = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
  })
  if (existing?.checkInAt) {
    throw conflict('ALREADY_CHECKED_IN', 'You have already checked in for this shift.')
  }

  const located = locatedPoint(point, policy.geofenceEnabled)
  const { office, distance } = located
    ? await assertInsideGeofence(located, policy.geofenceEnabled)
    : { office: null, distance: null }
  // Nothing to judge when no coordinates were sent.
  const anomalies = located ? await locationAnomalies(employeeId, located, now) : []

  // Late is measured against the shift start plus its grace period (PRD §34,
  // §35). The actual check-in time is stored unchanged either way.
  const nowMinute = minutesOfDay(now)
  const minutesAfterStart = nowMinute - shift.startMinute
  const isLate = minutesAfterStart > shift.graceMinutes
  const lateByMinutes = isLate ? minutesAfterStart : null

  return prisma.$transaction(async (tx) => {
    /**
     * The punch fields, shared by both paths below.
     *
     * A row may already exist without a check-in — the daily job marks an
     * unattended day ABSENT, and approved leave writes LEAVE — so arriving at
     * an existing row is ordinary, not a duplicate.
     */
    const punch = {
      status: 'INCOMPLETE' as const,
      shiftId: shift.id,
      shiftNameSnapshot: shift.name,
      shiftStartMinuteSnapshot: shift.startMinute,
      shiftEndMinuteSnapshot: shift.endMinute,
      graceMinutesSnapshot: shift.graceMinutes,
      checkInAt: now,
      checkInLatitude: located?.latitude ?? null,
      checkInLongitude: located?.longitude ?? null,
      checkInAccuracyMeters: located?.accuracyMeters ?? null,
      checkInDistanceMeters: distance,
      checkInIpAddress: ipAddress ?? null,
      // Null only when the geofence is off and either no coordinates were sent
      // or no office location is set — with it on, the punch has already been
      // refused in both cases.
      officeLocationId: office?.id ?? null,
      officeLatSnapshot: office?.latitude ?? null,
      officeLngSnapshot: office?.longitude ?? null,
      officeRadiusSnapshot: office?.radiusMeters ?? null,
      isLate,
      lateByMinutes,
    }

    /**
     * Fill an existing row first, create only if there is none.
     *
     * This was an upsert, and an upsert cannot express "update only if not
     * already checked in". Two simultaneous punches therefore resolved one of
     * two ways depending on timing: a unique-constraint collision, or — worse
     * and silently — the second taking the update branch and OVERWRITING the
     * recorded check-in with its own time. A double tap seconds later moved
     * the employee's arrival later, which is the difference between on time
     * and late.
     *
     * The order matters. Attempting the create first and falling back on the
     * collision cannot work inside one transaction: a failed insert aborts the
     * Postgres transaction (25P02) and every later statement in it is refused,
     * however the error is handled in JavaScript. Updating first means the
     * only failure path is the create, and that one is terminal — it throws,
     * and the transaction rolls back with nothing further attempted.
     */
    const filled = await tx.attendance.updateMany({
      where: { employeeId, workDate, checkInAt: null },
      data: punch,
    })

    if (filled.count === 0) {
      // Either no row exists yet, or one exists that is already checked in.
      // The unique index decides which, and a collision here means the latter.
      await tx.attendance
        .create({ data: { employeeId, workDate, ...punch } })
        .catch((error: unknown) => {
          if (isDuplicateAttendance(error)) {
            throw conflict('ALREADY_CHECKED_IN', 'You have already checked in for this shift.')
          }
          throw error
        })
    }

    const attendance = await tx.attendance.findUniqueOrThrow({
      where: { employeeId_workDate: { employeeId, workDate } },
      include: attendanceInclude,
    })

    if (isLate) {
      await addFlag(
        tx,
        attendance.id,
        'LATE_CHECK_IN',
        `Checked in ${lateByMinutes} minutes after shift start (grace ${shift.graceMinutes} minutes).`,
      )
    }
    if (anomalies.length > 0) {
      await addFlag(
        tx,
        attendance.id,
        'SUSPICIOUS_LOCATION',
        `The check-in ${anomalies.join(', and ')}.`,
      )
    }
    return view(
      await tx.attendance.findUniqueOrThrow({ where: { id: attendance.id }, include: attendanceInclude }),
    )
  })
}

// ------------------------------------------------------------ check out ----

export const checkOut = async (
  employeeId: string,
  point: PunchPoint,
  now = new Date(),
  ipAddress?: string,
) => {
  const policy = await readAttendancePolicy()
  const { workDate } = await resolveWorkDate(employeeId, now)
  const attendance = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
    include: attendanceInclude,
  })

  if (!attendance?.checkInAt) {
    throw conflict('NOT_CHECKED_IN', 'You have not checked in for this shift.')
  }
  if (attendance.checkOutAt) {
    throw conflict('ALREADY_CHECKED_OUT', 'You have already checked out for this shift.')
  }

  const openBreak = attendance.breaks.find((b) => !b.breakInAt)
  if (openBreak) {
    throw conflict('BREAK_IN_PROGRESS', 'End your break before checking out.')
  }

  // Deliberately measured, not enforced (decided 2026-09-21). Check-in already
  // establishes the employee was at the office; a check-out is what closes the
  // record, and refusing it because they are now at home leaves the day with no
  // check-out at all — an absence of data rather than an inaccuracy in it,
  // needing an admin correction for something nobody did wrong. The distance is
  // still stored and flagged below so HR keeps the same information.
  //
  // The coordinates themselves are still required while the geofence is on:
  // being far away is tolerated here, declining to say where you are is not.
  const located = locatedPoint(point, policy.geofenceEnabled)
  const measured = located ? await measureFromOffice(located) : null
  const distance = measured?.distance ?? null
  // Only worth raising when the radius is actually being enforced: with the
  // geofence off, "outside the radius" is not a deviation from anything.
  const outsideGeofence = measured ? !measured.inside && policy.geofenceEnabled : false
  // Same treatment as the geofence, and for the same reason: refusing a
  // check-out because the employee has already left the office Wi-Fi leaves
  // the day with no check-out at all, which is worse data than one recorded
  // from the wrong network.
  const offOfficeNetwork =
    policy.ipCheckEnabled &&
    policy.allowedIpRanges.length > 0 &&
    !isOnAllowedNetwork(ipAddress, policy.allowedIpRanges)

  const totalBreakMinutes = attendance.breaks.reduce((sum, b) => sum + (b.durationMinutes ?? 0), 0)
  const elapsedMinutes = Math.round((now.getTime() - attendance.checkInAt.getTime()) / 60_000)
  const workedMinutes = Math.max(0, elapsedMinutes - totalBreakMinutes)

  // Early checkout is measured against the SNAPSHOTTED shift end, so editing
  // the shift later cannot retroactively make a past day "early" (PRD §98).
  const endMinute = attendance.shiftEndMinuteSnapshot
  let isEarlyCheckOut = false
  let earlyByMinutes: number | null = null
  if (endMinute !== null) {
    const nowMinute = minutesOfDay(now)
    const startMinute = attendance.shiftStartMinuteSnapshot ?? 0
    const overnight = endMinute <= startMinute
    // For an overnight shift the end time belongs to the following day, so
    // compare on a 0–2879 timeline rather than wrapping at midnight.
    const normalisedNow = overnight && nowMinute < startMinute ? nowMinute + 1440 : nowMinute
    const normalisedEnd = overnight ? endMinute + 1440 : endMinute
    if (normalisedNow < normalisedEnd) {
      isEarlyCheckOut = true
      earlyByMinutes = normalisedEnd - normalisedNow
    }
  }

  return prisma.$transaction(async (tx) => {
    await tx.attendance.update({
      where: { id: attendance.id },
      data: {
        checkOutAt: now,
        checkOutLatitude: located?.latitude ?? null,
        checkOutLongitude: located?.longitude ?? null,
        checkOutAccuracyMeters: located?.accuracyMeters ?? null,
        checkOutDistanceMeters: distance,
        checkOutIpAddress: ipAddress ?? null,
        workedMinutes,
        totalBreakMinutes,
        isEarlyCheckOut,
        earlyByMinutes,
        status: 'PRESENT',
      },
    })
    if (isEarlyCheckOut) {
      await addFlag(
        tx,
        attendance.id,
        'EARLY_CHECK_OUT',
        `Checked out ${earlyByMinutes} minutes before the scheduled end of shift.`,
      )
    }
    if (outsideGeofence) {
      await addFlag(
        tx,
        attendance.id,
        'CHECK_OUT_OUTSIDE_GEOFENCE',
        `Checked out ${distance} m from the office, outside the ${measured!.office.radiusMeters} m radius.`,
      )
    }
    if (offOfficeNetwork) {
      await addFlag(
        tx,
        attendance.id,
        'CHECK_OUT_OFF_OFFICE_NETWORK',
        `Checked out from ${ipAddress ?? 'an unknown address'}, which is not on the office network.`,
      )
    }
    return view(
      await tx.attendance.findUniqueOrThrow({ where: { id: attendance.id }, include: attendanceInclude }),
    )
  })
}

// ---------------------------------------------------------------- breaks ---

/** One break per shift (PRD §46) — the unique index on attendanceId enforces it. */
export const breakOut = async (employeeId: string, now = new Date()) => {
  const { workDate } = await resolveWorkDate(employeeId, now)
  const attendance = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
    include: { breaks: true, shift: true },
  })
  if (!attendance?.checkInAt) throw conflict('NOT_CHECKED_IN', 'You have not checked in for this shift.')
  if (attendance.checkOutAt) throw conflict('ALREADY_CHECKED_OUT', 'This shift is already complete.')
  if (attendance.breaks.length > 0) {
    throw conflict('BREAK_ALREADY_TAKEN', 'Only one break is permitted per shift.')
  }

  const created = await prisma.attendanceBreak.create({
    data: {
      attendanceId: attendance.id,
      // Lunch or dinner depending on the shift (PRD §46).
      type: attendance.shift?.breakType ?? 'LUNCH',
      breakOutAt: now,
    },
  })
  return { id: created.id, type: created.type, breakOutAt: created.breakOutAt, breakInAt: null, durationMinutes: null }
}

export const breakIn = async (employeeId: string, now = new Date()) => {
  const { workDate } = await resolveWorkDate(employeeId, now)
  const attendance = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
    include: { breaks: true, shift: true },
  })
  const open = attendance?.breaks.find((b) => !b.breakInAt)
  if (!attendance || !open) throw conflict('NO_OPEN_BREAK', 'You have no break in progress.')

  const durationMinutes = Math.round((now.getTime() - open.breakOutAt.getTime()) / 60_000)
  const allowed = attendance.shift?.breakDurationMinutes ?? null

  return prisma.$transaction(async (tx) => {
    const updated = await tx.attendanceBreak.update({
      where: { id: open.id },
      data: { breakInAt: now, durationMinutes },
    })
    await tx.attendance.update({ where: { id: attendance.id }, data: { totalBreakMinutes: durationMinutes } })

    if (allowed !== null && durationMinutes > allowed) {
      await addFlag(
        tx,
        attendance.id,
        'EXCESSIVE_BREAK',
        `Break lasted ${durationMinutes} minutes against an allowance of ${allowed}.`,
      )
    }
    return {
      id: updated.id,
      type: updated.type,
      breakOutAt: updated.breakOutAt,
      breakInAt: updated.breakInAt,
      durationMinutes: updated.durationMinutes,
    }
  })
}

// --------------------------------------------------------------- queries ---

export const listOwnAttendance = async (
  employeeId: string,
  query: { page: number; pageSize: number; from?: string; to?: string },
) => {
  const where: Prisma.AttendanceWhereInput = {
    employeeId,
    ...(query.from || query.to
      ? {
          workDate: {
            ...(query.from ? { gte: toDateOnly(query.from) } : {}),
            ...(query.to ? { lte: toDateOnly(query.to) } : {}),
          },
        }
      : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.attendance.findMany({
      where, include: attendanceInclude, orderBy: { workDate: 'desc' },
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.attendance.count({ where }),
  ])
  return paginate(rows.map(view), total, query.page, query.pageSize)
}

/** Department scope is applied in the query, never after loading (PRD §107). */
const adminScopeWhere = (subject: AuthSubject, departmentId?: string): Prisma.AttendanceWhereInput => {
  if (isOrgWide(subject)) {
    return departmentId
      ? { employee: { departmentHistory: { some: { departmentId, effectiveTo: null } } } }
      : {}
  }
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return {
      employee: { departmentHistory: { some: { departmentId: subject.departmentId, effectiveTo: null } } },
    }
  }
  throw forbidden()
}

export const listAttendance = async (
  subject: AuthSubject,
  query: {
    page: number; pageSize: number; employeeId?: string; departmentId?: string
    from?: string; to?: string; status?: string; flagType?: string
  },
) => {
  const where: Prisma.AttendanceWhereInput = {
    ...adminScopeWhere(subject, query.departmentId),
    ...(query.employeeId ? { employeeId: query.employeeId } : {}),
    ...(query.status ? { status: query.status as never } : {}),
    ...(query.flagType ? { flags: { some: { type: query.flagType as never } } } : {}),
    ...(query.from || query.to
      ? {
          workDate: {
            ...(query.from ? { gte: toDateOnly(query.from) } : {}),
            ...(query.to ? { lte: toDateOnly(query.to) } : {}),
          },
        }
      : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.attendance.findMany({
      where, include: attendanceInclude, orderBy: [{ workDate: 'desc' }],
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.attendance.count({ where }),
  ])
  return paginate(rows.map(view), total, query.page, query.pageSize)
}

export const listFlags = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; type?: string; resolved: boolean },
) => {
  const where: Prisma.AttendanceFlagWhereInput = {
    attendance: adminScopeWhere(subject),
    ...(query.type ? { type: query.type as never } : {}),
    resolvedAt: query.resolved ? { not: null } : null,
  }
  const [rows, total] = await Promise.all([
    prisma.attendanceFlag.findMany({
      where,
      include: { attendance: { include: { employee: { select: { employeeCode: true } } } } },
      orderBy: { createdAt: 'desc' },
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.attendanceFlag.count({ where }),
  ])
  return paginate(
    rows.map((f) => ({
      id: f.id,
      attendanceId: f.attendanceId,
      employeeCode: f.attendance.employee.employeeCode,
      workDate: dateOnlyString(f.attendance.workDate),
      type: f.type,
      detail: f.detail,
      resolvedAt: f.resolvedAt,
      createdAt: f.createdAt,
    })),
    total,
    query.page,
    query.pageSize,
  )
}

/**
 * Marks an attendance flag as dealt with (PRD §43).
 *
 * Without this the HR queue only ever grows: flags could be listed and filtered
 * but never cleared, so "unresolved" quickly stopped meaning anything.
 *
 * Resolution is HR Admin / Super Admin only. A Department Admin may see their
 * department's flags but cannot clear them — clearing one is an administrative
 * decision about attendance, which PRD §23 places with HR (D30).
 */
export const resolveFlag = async (subject: AuthSubject, flagId: string, note?: string) => {
  const flag = await prisma.attendanceFlag.findUnique({
    where: { id: flagId },
    include: { attendance: { select: { employeeId: true, workDate: true } } },
  })
  if (!flag) throw notFound('FLAG_NOT_FOUND', 'Attendance flag not found.')
  if (flag.resolvedAt) throw conflict('FLAG_ALREADY_RESOLVED', 'This flag is already resolved.')

  return prisma.$transaction(async (tx) => {
    const resolved = await tx.attendanceFlag.update({
      where: { id: flagId },
      data: {
        resolvedAt: new Date(),
        resolvedByAdminId: subject.id,
        // Keep the original detail and append why it was cleared, so the record
        // still explains what happened rather than just that someone closed it.
        detail: note ? `${flag.detail ?? ''}\nResolved: ${note}`.trim() : flag.detail,
      },
    })
    await recordAudit(
      subject,
      {
        action: 'attendance_flag.resolve',
        entityType: 'AttendanceFlag',
        entityId: flagId,
        beforeData: { type: flag.type, resolvedAt: null },
        afterData: {
          resolvedAt: resolved.resolvedAt,
          note: note ?? null,
          employeeId: flag.attendance.employeeId,
          workDate: dateOnlyString(flag.attendance.workDate),
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return {
      id: resolved.id,
      type: resolved.type,
      detail: resolved.detail,
      resolvedAt: resolved.resolvedAt,
    }
  })
}

/**
 * Clears many flags at once (PRD §43).
 *
 * The queue is worked through in batches — a shift's worth of late check-ins
 * that were all the same power cut, say — and doing that one row at a time
 * meant an admin either clicked for several minutes or left the queue alone,
 * which is how "unresolved" stopped meaning anything in the first place.
 *
 * Scoped like the listing: a Department Admin cannot reach another
 * department's flags by sending their ids, because the scope is applied in
 * the WHERE clause rather than trusted from the request. Already-resolved and
 * out-of-scope ids are skipped rather than failing the batch, so one stale id
 * from a list the admin loaded a minute ago does not lose the other 499.
 */
export const resolveFlags = async (
  subject: AuthSubject,
  input: { flagIds?: string[]; all?: true; type?: string; note?: string },
) => {
  const BATCH_LIMIT = 500

  // What is still open in this admin's queue, ignoring which rows this call
  // happened to name. Counting the ids instead would always report zero after
  // resolving a selection, which reads as "queue empty" when it is not.
  const queue: Prisma.AttendanceFlagWhereInput = {
    attendance: adminScopeWhere(subject),
    resolvedAt: null,
    ...(input.type ? { type: input.type as never } : {}),
  }
  const where: Prisma.AttendanceFlagWhereInput = {
    ...queue,
    ...(input.flagIds ? { id: { in: input.flagIds } } : {}),
  }

  const targets = await prisma.attendanceFlag.findMany({
    where,
    select: { id: true, type: true, detail: true, attendance: { select: { employeeId: true, workDate: true } } },
    orderBy: { createdAt: 'asc' },
    take: BATCH_LIMIT,
  })

  if (targets.length === 0) {
    // Not zero: the ids may all have been resolved by someone else a moment
    // ago while the queue behind them is untouched.
    return { resolved: 0, remaining: await prisma.attendanceFlag.count({ where: queue }) }
  }

  const resolvedAt = new Date()
  await prisma.$transaction(
    async (tx) => {
      for (const flag of targets) {
        await tx.attendanceFlag.update({
          where: { id: flag.id },
          data: {
            resolvedAt,
            resolvedByAdminId: subject.id,
            detail: input.note ? `${flag.detail ?? ''}\nResolved: ${input.note}`.trim() : flag.detail,
          },
        })
        // One audit row per flag, the same as resolving singly. A summary entry
        // would make "who cleared this flag and when" answerable only by
        // knowing a batch happened to include it.
        await recordAudit(
          subject,
          {
            action: 'attendance_flag.resolve',
            entityType: 'AttendanceFlag',
            entityId: flag.id,
            beforeData: { type: flag.type, resolvedAt: null },
            afterData: {
              resolvedAt,
              note: input.note ?? null,
              employeeId: flag.attendance.employeeId,
              workDate: dateOnlyString(flag.attendance.workDate),
              bulk: true,
            } as Prisma.InputJsonValue,
          },
          tx,
        )
      }
    },
    // A full batch is 500 updates plus 500 audit inserts, sequentially. On the
    // production database each round trip costs a few milliseconds, which puts
    // the batch past Prisma's 5 s default — and a timeout here rolls the whole
    // thing back, resolving nothing.
    { timeout: 120_000, maxWait: 10_000 },
  )

  // What is left after this batch, so a caller clearing a long queue knows to
  // ask again rather than assuming silence means done.
  const remaining = await prisma.attendanceFlag.count({ where: queue })
  return { resolved: targets.length, remaining }
}

// ------------------------------------------------------------- requests ----

export const createAttendanceRequest = async (
  employeeId: string,
  input: {
    workDate: string; type: 'MANUAL_ATTENDANCE' | 'CORRECTION'; reason: string
    requestedCheckInAt?: string; requestedCheckOutAt?: string
    requestedBreakOutAt?: string; requestedBreakInAt?: string
  },
) => {
  const workDate = toDateOnly(input.workDate)
  if (workDate > businessDate(new Date())) {
    throw unprocessable('FUTURE_DATE', 'An attendance request cannot be for a future date.')
  }

  const attendance = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
  })

  const duplicate = await prisma.attendanceRequest.findFirst({
    where: { employeeId, workDate, status: 'PENDING' },
  })
  if (duplicate) {
    throw conflict('REQUEST_ALREADY_PENDING', 'A request for this date is already awaiting review.')
  }

  const created = await prisma.attendanceRequest.create({
    data: {
      employeeId,
      attendanceId: attendance?.id ?? null,
      workDate,
      type: input.type,
      reason: input.reason,
      requestedCheckInAt: input.requestedCheckInAt ? new Date(input.requestedCheckInAt) : null,
      requestedCheckOutAt: input.requestedCheckOutAt ? new Date(input.requestedCheckOutAt) : null,
      requestedBreakOutAt: input.requestedBreakOutAt ? new Date(input.requestedBreakOutAt) : null,
      requestedBreakInAt: input.requestedBreakInAt ? new Date(input.requestedBreakInAt) : null,
    },
  })

  // The request itself is an HR-visible flag when it relates to an existing
  // record (PRD §43).
  if (attendance) {
    await prisma.attendanceFlag.create({
      data: {
        attendanceId: attendance.id,
        type: input.type === 'CORRECTION' ? 'ATTENDANCE_CORRECTION_REQUEST' : 'MANUAL_ATTENDANCE_REQUEST',
        detail: input.reason.slice(0, 200),
      },
    })
  }
  return created
}

export const listAttendanceRequests = async (
  subject: AuthSubject,
  query: { page: number; pageSize: number; status?: string },
) => {
  const where: Prisma.AttendanceRequestWhereInput =
    subject.type === 'EMPLOYEE'
      ? { employeeId: subject.id, ...(query.status ? { status: query.status as never } : {}) }
      : {
          employee: adminScopeWhere(subject).employee as never,
          ...(query.status ? { status: query.status as never } : {}),
        }

  const [rows, total] = await Promise.all([
    prisma.attendanceRequest.findMany({
      where, orderBy: { createdAt: 'desc' }, ...skipTake(query.page, query.pageSize),
    }),
    prisma.attendanceRequest.count({ where }),
  ])
  return paginate(rows, total, query.page, query.pageSize)
}

/**
 * Decides many correction requests in one action.
 *
 * A shift's worth of missed punches — a failed door reader, a power cut — is
 * one event producing a dozen identical requests, and deciding them one at a
 * time meant HR either clicked through them or left them pending, which is
 * how the queue grows until nobody trusts it.
 *
 * Each request is decided in its own transaction rather than one spanning the
 * batch. Approving writes an attendance record and notifies the employee, so a
 * single bad row must not roll back the twenty good decisions before it — and
 * an approval that has already happened is a fact, not something to undo
 * because a later row clashed. Requests decided by someone else in the
 * meantime are skipped, not treated as failures.
 *
 * Scope comes from the query, so a Department Admin sending ids from another
 * department decides nothing — the same rule the single-request route relies
 * on the guard for.
 */
export const decideAttendanceRequests = async (
  subject: AuthSubject,
  input: {
    requestIds?: string[]
    all?: true
    decision: 'APPROVE' | 'REJECT'
    rejectionReason?: string
  },
) => {
  const BATCH_LIMIT = 200

  // Same reasoning as the flag queue: `remaining` is what is still pending in
  // this admin's scope, not what is left of the ids they sent.
  const queue: Prisma.AttendanceRequestWhereInput = {
    employee: adminScopeWhere(subject).employee as never,
    status: 'PENDING',
  }
  const where: Prisma.AttendanceRequestWhereInput = {
    ...queue,
    ...(input.requestIds ? { id: { in: input.requestIds } } : {}),
  }

  const targets = await prisma.attendanceRequest.findMany({
    where,
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: BATCH_LIMIT,
  })

  let decided = 0
  const skipped: string[] = []
  for (const target of targets) {
    try {
      await decideAttendanceRequest(subject, target.id, {
        decision: input.decision,
        rejectionReason: input.rejectionReason,
      })
      decided += 1
    } catch (error) {
      // Someone else deciding a row between the read above and this write is
      // ordinary concurrency, not a failure of the batch.
      const code = (error as { code?: string }).code
      if (code === 'REQUEST_ALREADY_DECIDED' || code === 'REQUEST_NOT_FOUND') {
        skipped.push(target.id)
        continue
      }
      throw error
    }
  }

  const remaining = await prisma.attendanceRequest.count({ where: queue })
  return { decided, skipped: skipped.length, remaining }
}

/**
 * Approve or reject a manual attendance / correction request (PRD §42).
 *
 * Approval is the ONLY path by which the system writes an attendance time the
 * employee did not punch — and it is an explicit administrative act, which is
 * what PRD §40 requires. The resulting row is stamped isManualEntry.
 */
export const decideAttendanceRequest = async (
  subject: AuthSubject,
  requestId: string,
  input: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
) => {
  const request = await prisma.attendanceRequest.findUnique({ where: { id: requestId } })
  if (!request) throw notFound('REQUEST_NOT_FOUND', 'Request not found.')
  if (request.status !== 'PENDING') {
    throw conflict('REQUEST_ALREADY_DECIDED', 'This request has already been decided.')
  }

  const now = new Date()

  return prisma.$transaction(async (tx) => {
    if (input.decision === 'REJECT') {
      const rejected = await tx.attendanceRequest.update({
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
          type: 'ATTENDANCE_REQUEST_DECISION',
          title: 'Attendance request rejected',
          body: input.rejectionReason ?? 'Your attendance correction request was rejected.',
          payload: { entity: 'AttendanceRequest', id: requestId },
        },
        tx,
      )
      await recordAudit(
        subject,
        {
          action: 'attendance_request.reject',
          entityType: 'AttendanceRequest',
          entityId: requestId,
          afterData: { rejectionReason: input.rejectionReason ?? null },
        },
        tx,
      )
      return rejected
    }

    const shift = await resolveShiftForDate(request.employeeId, request.workDate)
    const attendance = await tx.attendance.upsert({
      where: { employeeId_workDate: { employeeId: request.employeeId, workDate: request.workDate } },
      create: {
        employeeId: request.employeeId,
        workDate: request.workDate,
        status: request.requestedCheckOutAt ? 'PRESENT' : 'INCOMPLETE',
        checkInAt: request.requestedCheckInAt,
        checkOutAt: request.requestedCheckOutAt,
        shiftId: shift?.id ?? null,
        shiftNameSnapshot: shift?.name ?? null,
        shiftStartMinuteSnapshot: shift?.startMinute ?? null,
        shiftEndMinuteSnapshot: shift?.endMinute ?? null,
        graceMinutesSnapshot: shift?.graceMinutes ?? null,
        isManualEntry: true,
      },
      update: {
        ...(request.requestedCheckInAt ? { checkInAt: request.requestedCheckInAt } : {}),
        ...(request.requestedCheckOutAt
          ? { checkOutAt: request.requestedCheckOutAt, status: 'PRESENT' as const }
          : {}),
        isManualEntry: true,
      },
    })

    const approved = await tx.attendanceRequest.update({
      where: { id: requestId },
      data: {
        status: 'APPROVED',
        reviewedByAdminId: subject.id,
        decisionAt: now,
        attendanceId: attendance.id,
      },
    })
    await notifyEmployee(
      request.employeeId,
      {
        type: 'ATTENDANCE_REQUEST_DECISION',
        title: 'Attendance request approved',
        body: 'Your attendance correction was approved and your record updated.',
        payload: { entity: 'AttendanceRequest', id: requestId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: 'attendance_request.approve',
        entityType: 'AttendanceRequest',
        entityId: requestId,
        afterData: {
          attendanceId: attendance.id,
          checkInAt: request.requestedCheckInAt,
          checkOutAt: request.requestedCheckOutAt,
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return approved
  })
}
