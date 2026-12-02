import bcrypt from 'bcryptjs'
import type { EmployeeStatus, EmployeeType, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { revokeAllSessions } from '../auth/auth.service.js'
import { isOrgWide } from '../middleware/authorize.js'
import type { AuthSubject } from '../middleware/authenticate.js'
import { paginate, skipTake } from '../common/pagination.js'
import { toDateOnly } from '../common/time.js'
import { prisma as db } from '../database/prisma.js'
import { signedDownloadUrl } from '../files/storage.js'

const employeeInclude = {
  departmentHistory: {
    where: { effectiveTo: null },
    include: { department: true },
    take: 1,
  },
} satisfies Prisma.EmployeeInclude

type EmployeeWithDept = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>

/** passwordHash is never serialised — this is the only shape that leaves the module. */
export const employeeView = (employee: EmployeeWithDept) => {
  const current = employee.departmentHistory[0]
  return {
    id: employee.id,
    employeeCode: employee.employeeCode,
    firstName: employee.firstName,
    lastName: employee.lastName,
    email: employee.email,
    type: employee.type,
    status: employee.status,
    designation: employee.designation,
    joiningDate: employee.joiningDate.toISOString().slice(0, 10),
    mobileNumber: employee.mobileNumber,
    bloodGroup: employee.bloodGroup,
    emergencyName: employee.emergencyName,
    emergencyRelation: employee.emergencyRelation,
    emergencyMobile: employee.emergencyMobile,
    profileImageId: employee.profileImageId,
    terminatedAt: employee.terminatedAt,
    heldAt: employee.heldAt,
    holdReason: employee.holdReason,
    expectedReturnOn: employee.expectedReturnOn
      ? employee.expectedReturnOn.toISOString().slice(0, 10)
      : null,
    currentDepartment: current
      ? { id: current.department.id, name: current.department.name, status: current.department.status }
      : null,
  }
}

/**
 * Department scope is applied as a WHERE clause, so an out-of-scope employee is
 * never loaded (PRD §107). A Department Admin passing another department's id
 * gets their own scope, not the requested one.
 */
const scopeWhere = (subject: AuthSubject, requestedDepartmentId?: string): Prisma.EmployeeWhereInput => {
  if (isOrgWide(subject)) {
    return requestedDepartmentId
      ? { departmentHistory: { some: { departmentId: requestedDepartmentId, effectiveTo: null } } }
      : {}
  }
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return { departmentHistory: { some: { departmentId: subject.departmentId, effectiveTo: null } } }
  }
  throw forbidden()
}

export const listEmployees = async (
  subject: AuthSubject,
  query: {
    page: number; pageSize: number; search?: string; status?: EmployeeStatus
    departmentId?: string; type?: EmployeeType; joinedFrom?: string; joinedTo?: string
  },
) => {
  const where: Prisma.EmployeeWhereInput = {
    ...scopeWhere(subject, query.departmentId),
    // ACTIVE by default until a status filter is supplied (PRD §9, §99).
    status: query.status ?? 'ACTIVE',
    ...(query.type ? { type: query.type } : {}),
    // `joiningDate` is a @db.Date, so both bounds go through toDateOnly: a bare
    // `new Date(iso)` would carry a time component and drop anyone who joined
    // on the closing date itself.
    ...(query.joinedFrom || query.joinedTo
      ? {
          joiningDate: {
            ...(query.joinedFrom ? { gte: toDateOnly(query.joinedFrom) } : {}),
            ...(query.joinedTo ? { lte: toDateOnly(query.joinedTo) } : {}),
          },
        }
      : {}),
    ...(query.search
      ? {
          OR: [
            { firstName: { contains: query.search, mode: 'insensitive' } },
            { lastName: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
            { employeeCode: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  }

  const [rows, total] = await Promise.all([
    prisma.employee.findMany({
      where,
      include: employeeInclude,
      orderBy: { employeeCode: 'asc' },
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.employee.count({ where }),
  ])
  return paginate(rows.map(employeeView), total, query.page, query.pageSize)
}

/**
 * 404s unless this subject may see this employee — the same scope `getEmployee`
 * applies, but without loading the record or minting a signed image URL.
 *
 * Exists so other modules can reuse employee scoping instead of re-deriving it:
 * GET /leaves/balance named an employee but never checked the caller could see
 * them, so a Department Admin could read a balance for another department even
 * though the employee record itself 404s for them (security review,
 * 2026-10-14).
 */
export const assertEmployeeInScope = async (subject: AuthSubject, employeeId: string) => {
  const found = await prisma.employee.findFirst({
    where: { id: employeeId, ...scopeWhere(subject) },
    select: { id: true },
  })
  if (!found) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
}

export const getEmployee = async (subject: AuthSubject, employeeId: string) => {
  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, ...scopeWhere(subject) },
    include: employeeInclude,
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  return withProfileImageUrl(employee)
}

export const createEmployee = async (
  subject: AuthSubject,
  input: {
    firstName: string; lastName: string; email: string; password: string
    type: EmployeeType; designation?: string; joiningDate: string
    departmentId: string; mobileNumber?: string
  },
) => {
  const department = await prisma.department.findUnique({ where: { id: input.departmentId } })
  if (!department) throw unprocessable('DEPARTMENT_NOT_FOUND', 'The selected department does not exist.')
  if (department.status !== 'ACTIVE') {
    throw unprocessable('DEPARTMENT_INACTIVE', 'Employees cannot be assigned to an inactive department.')
  }

  // Unique among non-terminated employees only (D38) — a rehire reuses the
  // same work email on a new record.
  const clash = await prisma.employee.findFirst({
    where: { email: input.email, status: { not: 'TERMINATED' } },
  })
  if (clash) throw conflict('EMAIL_TAKEN', 'An active employee already uses this email.')

  const joiningDate = new Date(`${input.joiningDate}T00:00:00.000Z`)
  const passwordHash = await bcrypt.hash(input.password, 10)

  return prisma.$transaction(async (tx) => {
    // Codes come from a Postgres sequence, which does not roll back — so a
    // permanently deleted employee's number is never reissued (D27).
    const rows = await tx.$queryRaw<{ code: string }[]>`
      SELECT 'DEN-' || lpad(nextval('employee_code_seq')::text, 4, '0') AS code`
    const employeeCode = rows[0]!.code

    const created = await tx.employee.create({
      data: {
        employeeCode,
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        passwordHash,
        type: input.type,
        designation: input.designation ?? null,
        joiningDate,
        mobileNumber: input.mobileNumber ?? null,
        createdByAdminId: subject.type === 'ADMIN' ? subject.id : null,
        departmentHistory: { create: { departmentId: input.departmentId, effectiveFrom: joiningDate } },
      },
      include: employeeInclude,
    })

    // Casual Leave accrues from the JOINING month, full 1.00, never prorated
    // (D3), and interns accrue identically (D31). Written as ledger rows so the
    // balance is always the sum of its history (D11).
    const accruals: { periodMonth: Date }[] = []
    const cursor = new Date(Date.UTC(joiningDate.getUTCFullYear(), joiningDate.getUTCMonth(), 1))
    const now = new Date()
    const currentMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    while (cursor <= currentMonth) {
      accruals.push({ periodMonth: new Date(cursor) })
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
    if (accruals.length > 0) {
      await tx.leaveLedgerEntry.createMany({
        data: accruals.map((a) => ({
          employeeId: created.id,
          entryType: 'ACCRUAL' as const,
          amount: 1,
          periodMonth: a.periodMonth,
          note: 'Monthly Casual Leave accrual',
        })),
        skipDuplicates: true,
      })
    }

    await recordAudit(
      subject,
      {
        action: 'employee.create',
        entityType: 'Employee',
        entityId: created.id,
        afterData: { employeeCode, email: input.email, departmentId: input.departmentId } as Prisma.InputJsonValue,
      },
      tx,
    )
    return employeeView(created)
  })
}

export const updateEmployee = async (
  subject: AuthSubject,
  employeeId: string,
  input: Record<string, unknown>,
) => {
  const before = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!before) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  const data: Prisma.EmployeeUpdateInput = { ...input } as Prisma.EmployeeUpdateInput
  if (typeof input.joiningDate === 'string') {
    data.joiningDate = new Date(`${input.joiningDate}T00:00:00.000Z`)
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.employee.update({
      where: { id: employeeId },
      data,
      include: employeeInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'employee.update',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: { firstName: before.firstName, lastName: before.lastName, designation: before.designation } as Prisma.InputJsonValue,
        afterData: input as Prisma.InputJsonValue,
      },
      tx,
    )
    return employeeView(updated)
  })
}

/** The only route by which employee credentials change (PRD §6.3, §6.4). */
export const updateCredentials = async (
  subject: AuthSubject,
  employeeId: string,
  input: { email?: string; password?: string },
) => {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')

  if (input.email && input.email !== employee.email) {
    const clash = await prisma.employee.findFirst({
      where: { email: input.email, status: { not: 'TERMINATED' }, id: { not: employeeId } },
    })
    if (clash) throw conflict('EMAIL_TAKEN', 'An active employee already uses this email.')
  }

  await prisma.$transaction(async (tx) => {
    await tx.employee.update({
      where: { id: employeeId },
      data: {
        ...(input.email ? { email: input.email } : {}),
        ...(input.password ? { passwordHash: await bcrypt.hash(input.password, 10) } : {}),
      },
    })
    // A credential change invalidates existing sessions: whoever held the old
    // password should not keep a live session after a reset.
    await revokeAllSessions('EMPLOYEE', employeeId, tx)
    await recordAudit(
      subject,
      {
        action: 'employee.credentials_update',
        entityType: 'Employee',
        entityId: employeeId,
        // Never audit the password itself — only that it changed.
        afterData: { emailChanged: Boolean(input.email), passwordChanged: Boolean(input.password) },
      },
      tx,
    )
  })
}

/**
 * Termination (PRD §10). Permanent — there is no reactivation endpoint, and a
 * rehire is a new employee record (D38).
 *
 * Everything happens in ONE transaction so access cannot survive a partial
 * failure: status change, session revocation, closing the department
 * assignment, and cancelling pending requests (D39).
 */
/**
 * Puts an employee or intern on hold (decided 2026-09-21).
 *
 * A temporary suspension, not a departure: an intern sitting semester exams,
 * someone away for two months. Access stops immediately and live sessions die,
 * exactly as for termination — but nothing is closed or cancelled. The
 * department assignment stays open and pending requests stay pending, because
 * the person is coming back and re-creating all of it on their return would be
 * work for nobody's benefit.
 *
 * Accrual and the daily absence job both filter on ACTIVE, so this pauses the
 * monthly Casual Leave credit and stops the register recording absences for
 * someone who is not expected in. They return with the balance they left with.
 */
export const holdEmployee = async (
  subject: AuthSubject,
  employeeId: string,
  input: { reason?: string; expectedReturnOn?: string },
) => {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  if (employee.status === 'TERMINATED') {
    // Termination is permanent (D38). Holding someone who has left would
    // suggest a way back that does not exist — a rehire is a new record.
    throw conflict('EMPLOYEE_TERMINATED', 'A terminated employee cannot be put on hold.')
  }
  if (employee.status === 'INACTIVE') {
    throw conflict('ALREADY_ON_HOLD', 'This employee is already on hold.')
  }

  const heldAt = new Date()

  return prisma.$transaction(async (tx) => {
    const updated = await tx.employee.update({
      where: { id: employeeId },
      data: {
        status: 'INACTIVE',
        heldAt,
        holdReason: input.reason ?? null,
        expectedReturnOn: input.expectedReturnOn ? toDateOnly(input.expectedReturnOn) : null,
      },
      include: employeeInclude,
    })

    // Access stops now, not at the next token expiry (PRD §6.5).
    await revokeAllSessions('EMPLOYEE', employeeId, tx)

    await recordAudit(
      subject,
      {
        action: 'employee.hold',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: { status: employee.status },
        afterData: {
          status: 'INACTIVE',
          reason: input.reason ?? null,
          expectedReturnOn: input.expectedReturnOn ?? null,
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return employeeView(updated)
  })
}

/**
 * Brings someone back from a hold.
 *
 * Deliberately manual. `expectedReturnOn` is informational: coming back early
 * or late is ordinary, and a job that restored access on a date nobody
 * rechecked would hand back an account without anyone deciding to.
 */
export const resumeEmployee = async (subject: AuthSubject, employeeId: string) => {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  if (employee.status !== 'INACTIVE') {
    throw conflict('NOT_ON_HOLD', 'This employee is not on hold.')
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.employee.update({
      where: { id: employeeId },
      data: { status: 'ACTIVE', heldAt: null, holdReason: null, expectedReturnOn: null },
      include: employeeInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'employee.resume',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: {
          status: 'INACTIVE',
          heldAt: employee.heldAt,
          reason: employee.holdReason,
        } as Prisma.InputJsonValue,
        afterData: { status: 'ACTIVE' },
      },
      tx,
    )
    return employeeView(updated)
  })
}

export const terminateEmployee = async (
  subject: AuthSubject,
  employeeId: string,
  reason?: string,
) => {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  if (employee.status === 'TERMINATED') {
    throw conflict('ALREADY_TERMINATED', 'This employee is already terminated.')
  }

  const terminatedAt = new Date()

  return prisma.$transaction(async (tx) => {
    const updated = await tx.employee.update({
      where: { id: employeeId },
      data: { status: 'TERMINATED', terminatedAt, terminationReason: reason ?? null },
      include: employeeInclude,
    })

    // Login stops immediately (PRD §6.5).
    await revokeAllSessions('EMPLOYEE', employeeId, tx)

    // Close the open department assignment. History is preserved — the row is
    // ended, never deleted (PRD §98).
    await tx.employeeDepartmentAssignment.updateMany({
      where: { employeeId, effectiveTo: null },
      data: { effectiveTo: terminatedAt },
    })

    // Pending requests are auto-cancelled so nothing stale sits in an approval
    // queue for someone who has left (D39).
    const cancel = { status: 'CANCELLED' as const, cancelledAt: terminatedAt }
    const [leave, permission, wfh] = await Promise.all([
      tx.leaveRequest.updateMany({ where: { employeeId, status: 'PENDING' }, data: cancel }),
      tx.permissionRequest.updateMany({ where: { employeeId, status: 'PENDING' }, data: cancel }),
      tx.wfhRequest.updateMany({ where: { employeeId, status: 'PENDING' }, data: cancel }),
    ])
    // AttendanceRequest has no cancelledAt column; status alone conveys it.
    const attendance = await tx.attendanceRequest.updateMany({
      where: { employeeId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    })

    await recordAudit(
      subject,
      {
        action: 'employee.terminate',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: { status: employee.status },
        afterData: {
          status: 'TERMINATED',
          reason: reason ?? null,
          cancelledPendingRequests: {
            leave: leave.count,
            permission: permission.count,
            wfh: wfh.count,
            attendance: attendance.count,
          },
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    return employeeView(updated)
  })
}

/** Transfer (PRD §21). Closes the open assignment and opens a new one. */
export const transferDepartment = async (
  subject: AuthSubject,
  employeeId: string,
  input: { departmentId: string; effectiveFrom: string; designation?: string | null },
) => {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  if (employee.status === 'TERMINATED') {
    throw conflict('EMPLOYEE_TERMINATED', 'A terminated employee cannot be transferred.')
  }

  const department = await prisma.department.findUnique({ where: { id: input.departmentId } })
  if (!department) throw unprocessable('DEPARTMENT_NOT_FOUND', 'The selected department does not exist.')
  if (department.status !== 'ACTIVE') {
    throw unprocessable('DEPARTMENT_INACTIVE', 'Employees cannot be moved into an inactive department.')
  }

  const current = await prisma.employeeDepartmentAssignment.findFirst({
    where: { employeeId, effectiveTo: null },
  })
  if (current?.departmentId === input.departmentId) {
    throw conflict('ALREADY_IN_DEPARTMENT', 'The employee is already in this department.')
  }

  const effectiveFrom = new Date(`${input.effectiveFrom}T00:00:00.000Z`)
  if (current && effectiveFrom <= current.effectiveFrom) {
    throw unprocessable(
      'TRANSFER_DATE_BEFORE_CURRENT',
      'The transfer date must be after the start of the current assignment.',
    )
  }

  return prisma.$transaction(async (tx) => {
    if (current) {
      // Ends the day before the new assignment begins, so the two never
      // overlap and the partial unique index stays satisfied.
      const previousEnd = new Date(effectiveFrom)
      previousEnd.setUTCDate(previousEnd.getUTCDate() - 1)
      await tx.employeeDepartmentAssignment.update({
        where: { id: current.id },
        data: { effectiveTo: previousEnd },
      })
    }
    const created = await tx.employeeDepartmentAssignment.create({
      data: { employeeId, departmentId: input.departmentId, effectiveFrom },
      include: { department: true },
    })

    /**
     * A transfer is usually a role change too, so the designation can move
     * with it rather than needing a second edit somebody forgets.
     *
     * `designation` is a plain column on Employee, not a temporal row, so this
     * changes what the CURRENT record says and does not rewrite history. The
     * department assignment carries the dates; the audit entry below is what
     * records the title the employee held before.
     */
    const changesDesignation =
      input.designation !== undefined && input.designation !== employee.designation
    if (changesDesignation) {
      await tx.employee.update({
        where: { id: employeeId },
        data: { designation: input.designation ?? null },
      })
    }

    await recordAudit(
      subject,
      {
        action: 'employee.transfer_department',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: {
          departmentId: current?.departmentId ?? null,
          ...(changesDesignation ? { designation: employee.designation } : {}),
        },
        afterData: {
          departmentId: input.departmentId,
          effectiveFrom: input.effectiveFrom,
          ...(changesDesignation ? { designation: input.designation ?? null } : {}),
        },
      },
      tx,
    )
    return {
      id: created.id,
      departmentId: created.departmentId,
      departmentName: created.department.name,
      effectiveFrom: created.effectiveFrom.toISOString().slice(0, 10),
      effectiveTo: null,
      designation: changesDesignation ? input.designation ?? null : employee.designation,
    }
  })
}

export const departmentHistory = async (subject: AuthSubject, employeeId: string) => {
  await getEmployee(subject, employeeId) // scope check
  const rows = await prisma.employeeDepartmentAssignment.findMany({
    where: { employeeId },
    include: { department: true },
    orderBy: { effectiveFrom: 'asc' },
  })
  return rows.map((r) => ({
    id: r.id,
    departmentId: r.departmentId,
    departmentName: r.department.name,
    effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString().slice(0, 10) : null,
  }))
}

/**
 * Permanent deletion (PRD §11) — destructive, and deliberately distinct from
 * termination. Super Admin only.
 *
 * The audit trail survives because AuditLog holds no foreign key to Employee.
 */
export const deleteEmployee = async (
  subject: AuthSubject,
  employeeId: string,
  confirmEmployeeCode: string,
) => {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  if (employee.employeeCode !== confirmEmployeeCode) {
    throw conflict('CONFIRMATION_MISMATCH', 'The employee code did not match. Nothing was deleted.')
  }

  await prisma.$transaction(async (tx) => {
    await recordAudit(
      subject,
      {
        action: 'employee.permanent_delete',
        entityType: 'Employee',
        entityId: employeeId,
        beforeData: {
          employeeCode: employee.employeeCode,
          email: employee.email,
          firstName: employee.firstName,
          lastName: employee.lastName,
        } as Prisma.InputJsonValue,
      },
      tx,
    )
    await tx.employee.delete({ where: { id: employeeId } })
  })
}

/**
 * A short-lived URL for the employee's profile picture, so the mobile app can
 * render it directly in the profile tab (PRD §13).
 *
 * Added only on SINGLE-record reads. Minting one per row on a paginated
 * employee list would mean an object-storage signature per employee per page.
 */
const withProfileImageUrl = async (employee: EmployeeWithDept) => {
  const view = employeeView(employee)
  if (!employee.profileImageId) return { ...view, profileImageUrl: null }

  const file = await prisma.fileObject.findUnique({
    where: { id: employee.profileImageId },
    select: { storageKey: true, purgedAt: true },
  })
  if (!file || file.purgedAt) return { ...view, profileImageUrl: null }
  return { ...view, profileImageUrl: await signedDownloadUrl(file.storageKey, 900) }
}

/** Employee self-service update, limited to PRD §13 fields. */
export const updateOwnProfile = async (employeeId: string, input: Record<string, unknown>) => {
  // A well-formed UUID proves nothing: check the file exists, was uploaded by
  // THIS employee, and is an image — otherwise one employee could set another's
  // photo, or point their avatar at a medical certificate.
  if (typeof input.profileImageId === 'string') {
    const file = await db.fileObject.findUnique({ where: { id: input.profileImageId } })
    if (!file) throw unprocessable('IMAGE_NOT_FOUND', 'The uploaded image was not found.')
    if (file.uploadedById !== employeeId) {
      throw forbidden('IMAGE_NOT_YOURS', 'That image belongs to another employee.')
    }
    if (file.visibility !== 'INTERNAL' || !file.mimeType.startsWith('image/')) {
      throw unprocessable('NOT_A_PROFILE_IMAGE', 'That file was not uploaded as a profile image.')
    }
  }

  const updated = await prisma.employee.update({
    where: { id: employeeId },
    data: input as Prisma.EmployeeUpdateInput,
    include: employeeInclude,
  })
  return withProfileImageUrl(updated)
}

export const getOwnProfile = async (employeeId: string) => {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: employeeInclude,
  })
  if (!employee) throw notFound('EMPLOYEE_NOT_FOUND', 'Employee not found.')
  return withProfileImageUrl(employee)
}
