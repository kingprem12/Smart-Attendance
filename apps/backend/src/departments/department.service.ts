import type { DepartmentStatus, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

const view = (d: { id: string; name: string; status: DepartmentStatus }, activeEmployeeCount = 0) => ({
  id: d.id,
  name: d.name,
  status: d.status,
  activeEmployeeCount,
})

export const listDepartments = async (status?: DepartmentStatus) => {
  const departments = await prisma.department.findMany({
    where: status ? { status } : {},
    orderBy: { name: 'asc' },
  })

  // Counted through the OPEN temporal assignment, since an employee's current
  // department is the assignment with no end date — not a column on Employee.
  const counts = await prisma.employeeDepartmentAssignment.groupBy({
    by: ['departmentId'],
    where: { effectiveTo: null, employee: { status: 'ACTIVE' } },
    _count: { _all: true },
  })
  const byDept = new Map(counts.map((c) => [c.departmentId, c._count._all]))
  return departments.map((d) => view(d, byDept.get(d.id) ?? 0))
}

export const createDepartment = async (subject: AuthSubject, name: string) => {
  const existing = await prisma.department.findUnique({ where: { name } })
  if (existing) throw conflict('DEPARTMENT_NAME_TAKEN', 'A department with this name already exists.')

  const department = await prisma.$transaction(async (tx) => {
    const created = await tx.department.create({ data: { name } })
    await recordAudit(
      subject,
      { action: 'department.create', entityType: 'Department', entityId: created.id, afterData: { name } },
      tx,
    )
    return created
  })
  return view(department)
}

/**
 * Rename and/or change status.
 *
 * Renaming is safe for history because every historical record references the
 * department by id, and snapshots carry the name as it stood (PRD §18, §98).
 *
 * Deactivation is refused while any ACTIVE employee is still assigned
 * (PRD §19). Terminated employees do not block it.
 */
export const updateDepartment = async (
  subject: AuthSubject,
  departmentId: string,
  input: { name?: string; status?: DepartmentStatus },
) => {
  const before = await prisma.department.findUnique({ where: { id: departmentId } })
  if (!before) throw notFound('DEPARTMENT_NOT_FOUND', 'Department not found.')

  if (input.name && input.name !== before.name) {
    const clash = await prisma.department.findUnique({ where: { name: input.name } })
    if (clash) throw conflict('DEPARTMENT_NAME_TAKEN', 'A department with this name already exists.')
  }

  if (input.status === 'INACTIVE' && before.status !== 'INACTIVE') {
    const activeCount = await prisma.employeeDepartmentAssignment.count({
      where: { departmentId, effectiveTo: null, employee: { status: 'ACTIVE' } },
    })
    if (activeCount > 0) {
      throw conflict(
        'DEPARTMENT_HAS_ACTIVE_EMPLOYEES',
        `Move the ${activeCount} active employee(s) to another department before deactivating this one.`,
      )
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.department.update({
      where: { id: departmentId },
      data: { ...(input.name ? { name: input.name } : {}), ...(input.status ? { status: input.status } : {}) },
    })
    await recordAudit(
      subject,
      {
        action: 'department.update',
        entityType: 'Department',
        entityId: departmentId,
        beforeData: { name: before.name, status: before.status } as Prisma.InputJsonValue,
        afterData: { name: result.name, status: result.status } as Prisma.InputJsonValue,
      },
      tx,
    )
    return result
  })
  return view(updated)
}
