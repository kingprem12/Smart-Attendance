import type { Prisma, Shift } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { addDays, businessDateString, dateOnlyString } from '../common/time.js'

const view = (shift: Shift) => ({
  id: shift.id,
  name: shift.name,
  startMinute: shift.startMinute,
  endMinute: shift.endMinute,
  isOvernight: shift.isOvernight,
  breakType: shift.breakType,
  breakDurationMinutes: shift.breakDurationMinutes,
  graceMinutes: shift.graceMinutes,
  isActive: shift.isActive,
})

/**
 * A shift is overnight when it ends at or before it starts — 22:00→06:00.
 *
 * Derived server-side and never accepted from the client: attendance uses it to
 * decide which business date a punch belongs to (D4), so a client able to set it
 * could place attendance on the wrong day.
 */
const derivesOvernight = (startMinute: number, endMinute: number) => endMinute <= startMinute

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`)

export const listShifts = async (isActive?: boolean) => {
  const shifts = await prisma.shift.findMany({
    // A deleted shift is gone from every list and picker; only the roster and
    // attendance history still name it.
    where: { deletedAt: null, ...(isActive === undefined ? {} : { isActive }) },
    orderBy: { startMinute: 'asc' },
  })
  return shifts.map(view)
}

export const createShift = async (
  subject: AuthSubject,
  input: {
    name: string; startMinute: number; endMinute: number
    breakType: 'LUNCH' | 'DINNER'; breakDurationMinutes: number
    graceMinutes: number; isActive: boolean
  },
) => {
  const existing = await prisma.shift.findFirst({ where: { name: input.name, deletedAt: null } })
  if (existing) throw conflict('SHIFT_NAME_TAKEN', 'A shift with this name already exists.')

  return prisma.$transaction(async (tx) => {
    const created = await tx.shift.create({
      data: { ...input, isOvernight: derivesOvernight(input.startMinute, input.endMinute) },
    })
    await recordAudit(
      subject,
      { action: 'shift.create', entityType: 'Shift', entityId: created.id, afterData: view(created) },
      tx,
    )
    return view(created)
  })
}

/**
 * Editing a shift does NOT change how past attendance was evaluated: every
 * Attendance row carries its own snapshot of the shift's times and grace period
 * (PRD §98). Changes apply to attendance recorded from now on.
 */
export const updateShift = async (
  subject: AuthSubject,
  shiftId: string,
  input: Partial<{
    name: string; startMinute: number; endMinute: number
    breakType: 'LUNCH' | 'DINNER'; breakDurationMinutes: number
    graceMinutes: number; isActive: boolean
  }>,
) => {
  const before = await prisma.shift.findFirst({ where: { id: shiftId, deletedAt: null } })
  if (!before) throw notFound('SHIFT_NOT_FOUND', 'Shift not found.')

  if (input.name && input.name !== before.name) {
    const clash = await prisma.shift.findFirst({ where: { name: input.name, deletedAt: null } })
    if (clash) throw conflict('SHIFT_NAME_TAKEN', 'A shift with this name already exists.')
  }

  // OQ-14 (2026-08-22): deactivating a shift is refused while active employees
  // are still rostered to it now or in future — the same shape as the
  // department rule (PRD §19). PAST assignments never block it, because they
  // are history.
  //
  // This matters because attendance resolves a shift through the ASSIGNMENT,
  // not the shift's isActive flag: without the guard, HR could retire a shift
  // while people kept checking in against it, believing it was gone.
  if (input.isActive === false && before.isActive) {
    const today = new Date(new Date().toISOString().slice(0, 10))
    const stillRostered = await prisma.shiftAssignment.count({
      where: {
        shiftId,
        employee: { status: 'ACTIVE' },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
      },
    })
    if (stillRostered > 0) {
      throw conflict(
        'SHIFT_HAS_ACTIVE_ASSIGNMENTS',
        `${stillRostered} active employee(s) are still assigned to this shift now or in future. ` +
          'Reassign them before deactivating it.',
      )
    }
  }

  const startMinute = input.startMinute ?? before.startMinute
  const endMinute = input.endMinute ?? before.endMinute

  return prisma.$transaction(async (tx) => {
    const updated = await tx.shift.update({
      where: { id: shiftId },
      data: { ...input, isOvernight: derivesOvernight(startMinute, endMinute) },
    })
    await recordAudit(
      subject,
      {
        action: 'shift.update',
        entityType: 'Shift',
        entityId: shiftId,
        beforeData: view(before) as unknown as Prisma.InputJsonValue,
        afterData: view(updated) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(updated)
  })
}

/**
 * Deletes a deactivated shift (decided 2026-10-10).
 *
 * The row is kept and stamped `deletedAt`: past ShiftAssignment rows point at
 * it, and PRD §49 forbids overwriting historical assignments. The shift leaves
 * every list and picker and its name becomes free to reuse, while the roster
 * and attendance history go on naming the shift that applied.
 *
 * Only an inactive shift can be deleted. Deactivation is where the "nobody is
 * still rostered to it" guard lives (OQ-14), so requiring it first means a
 * shift people are checking in against cannot be deleted from under them.
 */
export const deleteShift = async (subject: AuthSubject, shiftId: string) => {
  const before = await prisma.shift.findFirst({ where: { id: shiftId, deletedAt: null } })
  if (!before) throw notFound('SHIFT_NOT_FOUND', 'Shift not found.')
  if (before.isActive) {
    throw conflict('SHIFT_STILL_ACTIVE', 'Deactivate this shift before deleting it.')
  }

  return prisma.$transaction(async (tx) => {
    await tx.shift.update({ where: { id: shiftId }, data: { deletedAt: new Date() } })
    await recordAudit(
      subject,
      {
        action: 'shift.delete',
        entityType: 'Shift',
        entityId: shiftId,
        beforeData: view(before) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return { id: shiftId, deleted: true }
  })
}

const assignmentView = (
  row: Prisma.ShiftAssignmentGetPayload<{ include: { shift: true; employee: true } }>,
) => ({
  id: row.id,
  employeeId: row.employeeId,
  employeeCode: row.employee.employeeCode,
  // The code identifies the row; the name is what an admin scanning the
  // roster actually recognises. Sent together so the table needs no second
  // request to put a face to DEN-0007.
  employeeName: `${row.employee.firstName} ${row.employee.lastName}`,
  shiftId: row.shiftId,
  shiftName: row.shift.name,
  effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
  effectiveTo: row.effectiveTo ? row.effectiveTo.toISOString().slice(0, 10) : null,
})

export const listAssignments = async (query: {
  employeeId?: string; shiftId?: string; from?: string; to?: string
}) => {
  const where: Prisma.ShiftAssignmentWhereInput = {
    ...(query.employeeId ? { employeeId: query.employeeId } : {}),
    ...(query.shiftId ? { shiftId: query.shiftId } : {}),
    // An assignment is "in range" when it overlaps the window, not when it is
    // contained by it — an open-ended assignment starting last year still
    // applies to next week.
    ...(query.to ? { effectiveFrom: { lte: toDate(query.to) } } : {}),
    ...(query.from
      ? { OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(query.from) } }] }
      : {}),
  }
  const rows = await prisma.shiftAssignment.findMany({
    where,
    include: { shift: true, employee: true },
    // Grouped by employee, then chronological within each. Ordering by date
    // alone scattered one person's rotation across the whole table, which is
    // the opposite of what the table is read for: checking that somebody's
    // consecutive assignments actually hand over to each other.
    orderBy: [{ employee: { employeeCode: 'asc' } }, { effectiveFrom: 'asc' }],
  })
  return rows.map(assignmentView)
}

/**
 * Assigns one shift to many employees for a date range (PRD §48–§50).
 *
 * Overlapping ranges for the same employee are refused: attendance resolves
 * "the shift applicable to this work date" and two candidates would make that
 * ambiguous, which would in turn make late/early evaluation non-deterministic.
 */
export const createAssignments = async (
  subject: AuthSubject,
  input: {
    employeeIds: string[]
    shiftId: string
    effectiveFrom: string
    effectiveTo?: string | null
    supersede?: boolean
  },
) => {
  const shift = await prisma.shift.findFirst({ where: { id: input.shiftId, deletedAt: null } })
  if (!shift) throw unprocessable('SHIFT_NOT_FOUND', 'The selected shift does not exist.')
  if (!shift.isActive) throw unprocessable('SHIFT_INACTIVE', 'This shift is not active.')

  const employees = await prisma.employee.findMany({
    where: { id: { in: input.employeeIds } },
    select: { id: true, status: true, employeeCode: true },
  })
  if (employees.length !== input.employeeIds.length) {
    throw unprocessable('EMPLOYEE_NOT_FOUND', 'One or more selected employees do not exist.')
  }
  const terminated = employees.filter((e) => e.status === 'TERMINATED')
  if (terminated.length > 0) {
    throw unprocessable(
      'EMPLOYEE_TERMINATED',
      `Cannot assign a shift to terminated employee(s): ${terminated.map((e) => e.employeeCode).join(', ')}.`,
    )
  }

  const from = toDate(input.effectiveFrom)
  const to = input.effectiveTo ? toDate(input.effectiveTo) : null

  // Two ranges overlap when each starts before the other ends. A null end date
  // means "open ended", which is treated as infinitely far in the future.
  const clashes = await prisma.shiftAssignment.findMany({
    where: {
      employeeId: { in: input.employeeIds },
      ...(to ? { effectiveFrom: { lte: to } } : {}),
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
    },
    include: { employee: { select: { employeeCode: true } }, shift: { select: { name: true } } },
  })
  if (clashes.length > 0 && !input.supersede) {
    const detail = clashes
      .map((c) => `${c.employee.employeeCode} (${c.shift.name} from ${c.effectiveFrom.toISOString().slice(0, 10)})`)
      .join(', ')
    throw conflict(
      'SHIFT_ASSIGNMENT_OVERLAP',
      `An overlapping shift assignment already exists for: ${detail}. ` +
        'Assign again with "replace the current shift" to close it automatically.',
    )
  }

  // The day before the new one starts. Ranges are inclusive at both ends, so
  // this is what makes the handover seamless rather than overlapping.
  const dayBefore = addDays(from, -1)

  return prisma.$transaction(async (tx) => {
    if (input.supersede) {
      for (const clash of clashes) {
        if (clash.effectiveFrom >= from) {
          // It would cover nothing once the new assignment starts, and an
          // assignment covering no dates is noise in the history rather than a
          // record of what anyone ever worked.
          await tx.shiftAssignment.delete({ where: { id: clash.id } })
        } else {
          await tx.shiftAssignment.update({
            where: { id: clash.id },
            data: { effectiveTo: dayBefore },
          })
        }
      }
    }

    const created = await Promise.all(
      input.employeeIds.map((employeeId) =>
        tx.shiftAssignment.create({
          data: {
            employeeId,
            shiftId: input.shiftId,
            effectiveFrom: from,
            effectiveTo: to,
            assignedByAdminId: subject.type === 'ADMIN' ? subject.id : null,
          },
          include: { shift: true, employee: true },
        }),
      ),
    )
    // Shift changes are an audited operation (PRD §97).
    await recordAudit(
      subject,
      {
        action: 'shift.assign',
        entityType: 'ShiftAssignment',
        entityId: null,
        afterData: {
          shiftId: input.shiftId,
          shiftName: shift.name,
          employeeIds: input.employeeIds,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo ?? null,
          // What was closed to make room, so the history explains itself
          // without joining back to the assignments that changed.
          superseded: input.supersede
            ? clashes.map((c) => ({
                id: c.id,
                shiftName: c.shift.name,
                employeeCode: c.employee.employeeCode,
                effectiveFrom: dateOnlyString(c.effectiveFrom),
                endedOn: c.effectiveFrom >= from ? null : dateOnlyString(dayBefore),
              }))
            : [],
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return created.map(assignmentView)
  })
}

const assignmentWithRelations = async (assignmentId: string) => {
  const row = await prisma.shiftAssignment.findUnique({
    where: { id: assignmentId },
    include: { shift: true, employee: true },
  })
  if (!row) {
    throw notFound('SHIFT_ASSIGNMENT_NOT_FOUND', 'That shift assignment does not exist.')
  }
  return row
}

/**
 * Ends an assignment so a different one can follow it.
 *
 * Rotation (PRD §50) is successive assignments, and overlapping ranges are
 * refused so shift resolution stays unambiguous. Without a way to close an
 * open-ended assignment there is no way to rotate anyone off it — the two rules
 * together would otherwise make every open-ended assignment permanent.
 *
 * Only the end date moves. Changing the shift or the start date would alter
 * what applied on dates already past, which PRD §49 forbids; that is expressed
 * as a new assignment instead.
 */
export const endAssignment = async (
  subject: AuthSubject,
  assignmentId: string,
  input: { effectiveTo: string },
) => {
  const existing = await assignmentWithRelations(assignmentId)

  // Today in the organisation's timezone, not the server's — the boundary an
  // administrator sees is the business day (D4).
  const today = businessDateString(new Date())
  if (input.effectiveTo < today) {
    // Not because recorded attendance would be re-judged — it would not.
    // Every Attendance row keeps its own shift snapshot and computes isLate
    // once at write time, so no assignment change can reach back into it.
    // Back-dating instead rewrites what the roster says applied on days
    // already worked, which is a correction to make deliberately rather than
    // a side effect of rotating someone forward.
    throw unprocessable(
      'END_DATE_IN_PAST',
      'An assignment can only be ended today or later.',
    )
  }

  const from = dateOnlyString(existing.effectiveFrom)
  if (input.effectiveTo < from) {
    throw unprocessable(
      'END_BEFORE_START',
      'The end date must not precede the assignment start date.',
    )
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.shiftAssignment.update({
      where: { id: assignmentId },
      data: { effectiveTo: toDate(input.effectiveTo) },
      include: { shift: true, employee: true },
    })
    // Shift changes are an audited operation (PRD §97).
    await recordAudit(
      subject,
      {
        action: 'shift.assignment.end',
        entityType: 'ShiftAssignment',
        entityId: assignmentId,
        beforeData: {
          effectiveTo: existing.effectiveTo ? dateOnlyString(existing.effectiveTo) : null,
        } as Prisma.InputJsonValue,
        afterData: { effectiveTo: input.effectiveTo } as Prisma.InputJsonValue,
      },
      tx,
    )
    return assignmentView(updated)
  })
}

/**
 * Removes an assignment created in error.
 *
 * Refused once attendance exists inside its range: those records were evaluated
 * against this assignment, and deleting it would leave no explanation of why
 * that shift applied. Ending it keeps the history and is what the error says to
 * do instead.
 */
export const deleteAssignment = async (subject: AuthSubject, assignmentId: string) => {
  const existing = await assignmentWithRelations(assignmentId)

  const attendanceCount = await prisma.attendance.count({
    where: {
      employeeId: existing.employeeId,
      workDate: {
        gte: existing.effectiveFrom,
        ...(existing.effectiveTo ? { lte: existing.effectiveTo } : {}),
      },
    },
  })
  if (attendanceCount > 0) {
    throw conflict(
      'SHIFT_ASSIGNMENT_HAS_ATTENDANCE',
      `Attendance has already been recorded during this assignment (${attendanceCount} record(s)). End it instead of deleting it.`,
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.shiftAssignment.delete({ where: { id: assignmentId } })
    await recordAudit(
      subject,
      {
        action: 'shift.assignment.delete',
        entityType: 'ShiftAssignment',
        entityId: assignmentId,
        beforeData: {
          employeeId: existing.employeeId,
          employeeCode: existing.employee.employeeCode,
          shiftId: existing.shiftId,
          shiftName: existing.shift.name,
          effectiveFrom: dateOnlyString(existing.effectiveFrom),
          effectiveTo: existing.effectiveTo ? dateOnlyString(existing.effectiveTo) : null,
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return { id: assignmentId, deleted: true }
  })
}

/**
 * Resolves the shift applicable to a given business date — the query attendance
 * will depend on. Kept here so there is exactly one implementation of it.
 */
export const resolveShiftForDate = async (employeeId: string, workDate: Date) => {
  const assignment = await prisma.shiftAssignment.findFirst({
    where: {
      employeeId,
      effectiveFrom: { lte: workDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: workDate } }],
    },
    include: { shift: true },
    orderBy: { effectiveFrom: 'desc' },
  })
  return assignment?.shift ?? null
}
