import type { PayComponentType, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * Salary structures (DENDO, 2026-10-22).
 *
 * A structure is a reusable breakdown — "DENDO Full-time 2026", "DENDO
 * Intern" — so an intern's stipend and an employee's salary no longer have to
 * share one shape. HR assigns one to a person with a date it takes effect
 * from, and the person's own breakdown is COPIED from it at that moment.
 *
 * The copy is the point (D110). Edit a structure six months later and the
 * people already on it are untouched; what changes is who is assigned it
 * next. And because the copy lives on the salary record, a per-person
 * adjustment — one allowance raised for one person — is an edit to their own
 * lines, not a new structure for everybody.
 */

type LineInput = {
  componentId: string
  calculation?: 'FIXED' | 'PERCENT_OF_GROSS'
  value: number
  displayOrder?: number
}

const assertPercentInRange = (calculation: string, value: number, where: string) => {
  if (calculation === 'PERCENT_OF_GROSS' && value > 100) {
    throw unprocessable(
      'PERCENT_OUT_OF_RANGE',
      `A percentage of gross cannot exceed 100 (${where}).`,
    )
  }
}

const structureView = (s: {
  id: string; name: string; appliesTo: string; note: string | null; isActive: boolean
  lines?: {
    id: string; componentId: string; calculation: string; value: Prisma.Decimal
    displayOrder: number
    component?: { name: string; type: PayComponentType; isActive: boolean } | null
  }[]
}) => ({
  id: s.id,
  name: s.name,
  appliesTo: s.appliesTo,
  note: s.note,
  isActive: s.isActive,
  lines: (s.lines ?? []).map((l) => ({
    id: l.id,
    componentId: l.componentId,
    name: l.component?.name ?? '',
    type: l.component?.type ?? 'EARNING',
    componentIsActive: l.component?.isActive ?? true,
    calculation: l.calculation,
    value: Number(l.value),
    displayOrder: l.displayOrder,
  })),
})

const structureInclude = {
  lines: {
    orderBy: [{ displayOrder: 'asc' as const }],
    include: { component: { select: { name: true, type: true, isActive: true } } },
  },
}

/**
 * Checks every line names a real component, and that no component is listed
 * twice — which the unique index would catch, but with a message nobody could
 * act on.
 */
const resolveLines = async (lines: LineInput[]) => {
  const ids = lines.map((l) => l.componentId)
  if (new Set(ids).size !== ids.length) {
    throw unprocessable('DUPLICATE_COMPONENT', 'A component may appear only once in a structure.')
  }
  const components = await prisma.payComponent.findMany({ where: { id: { in: ids } } })
  if (components.length !== ids.length) {
    throw unprocessable('COMPONENT_NOT_FOUND', 'One of those pay components does not exist.')
  }
  const byId = new Map(components.map((c) => [c.id, c]))
  return lines.map((l, index) => {
    const component = byId.get(l.componentId)!
    const calculation = l.calculation ?? component.calculation
    assertPercentInRange(calculation, l.value, component.name)
    return {
      componentId: l.componentId,
      calculation,
      value: l.value,
      displayOrder: l.displayOrder ?? component.displayOrder ?? index,
      component,
    }
  })
}

export const listSalaryStructures = async () => {
  const rows = await prisma.salaryStructure.findMany({
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    include: structureInclude,
  })
  return rows.map(structureView)
}

export const getSalaryStructure = async (structureId: string) => {
  const row = await prisma.salaryStructure.findUnique({
    where: { id: structureId },
    include: structureInclude,
  })
  if (!row) throw notFound('STRUCTURE_NOT_FOUND', 'That salary structure does not exist.')
  return structureView(row)
}

export const createSalaryStructure = async (
  subject: AuthSubject,
  input: {
    name: string
    appliesTo: 'ALL' | 'EMPLOYEE' | 'INTERN'
    note?: string
    isActive: boolean
    lines: LineInput[]
  },
) => {
  const clash = await prisma.salaryStructure.findUnique({ where: { name: input.name } })
  if (clash) throw conflict('STRUCTURE_NAME_TAKEN', 'A structure with this name already exists.')
  const lines = await resolveLines(input.lines)

  return prisma.$transaction(async (tx) => {
    const created = await tx.salaryStructure.create({
      data: {
        name: input.name,
        appliesTo: input.appliesTo,
        note: input.note ?? null,
        isActive: input.isActive,
        createdByAdminId: subject.type === 'ADMIN' ? subject.id : null,
        lines: {
          create: lines.map((l) => ({
            componentId: l.componentId,
            calculation: l.calculation,
            value: l.value,
            displayOrder: l.displayOrder,
          })),
        },
      },
      include: structureInclude,
    })
    const view = structureView(created)
    await recordAudit(
      subject,
      {
        action: 'payroll.structure.create',
        entityType: 'SalaryStructure',
        entityId: created.id,
        afterData: view as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view
  })
}

/**
 * Edits a structure.
 *
 * Sending `lines` replaces the whole set — a structure is a shape, and a
 * partial patch of a shape invites a half-applied one. Nobody already
 * assigned this structure is affected, because their breakdown was copied
 * when it was assigned (D110).
 */
export const updateSalaryStructure = async (
  subject: AuthSubject,
  structureId: string,
  input: Partial<{
    name: string
    appliesTo: 'ALL' | 'EMPLOYEE' | 'INTERN'
    note: string
    isActive: boolean
    lines: LineInput[]
  }>,
) => {
  const before = await prisma.salaryStructure.findUnique({
    where: { id: structureId },
    include: structureInclude,
  })
  if (!before) throw notFound('STRUCTURE_NOT_FOUND', 'That salary structure does not exist.')
  if (input.name && input.name !== before.name) {
    const clash = await prisma.salaryStructure.findUnique({ where: { name: input.name } })
    if (clash) throw conflict('STRUCTURE_NAME_TAKEN', 'A structure with this name already exists.')
  }
  const lines = input.lines ? await resolveLines(input.lines) : null

  return prisma.$transaction(async (tx) => {
    if (lines) {
      await tx.salaryStructureLine.deleteMany({ where: { structureId } })
    }
    const updated = await tx.salaryStructure.update({
      where: { id: structureId },
      data: {
        name: input.name,
        appliesTo: input.appliesTo,
        note: input.note,
        isActive: input.isActive,
        ...(lines
          ? {
              lines: {
                create: lines.map((l) => ({
                  componentId: l.componentId,
                  calculation: l.calculation,
                  value: l.value,
                  displayOrder: l.displayOrder,
                })),
              },
            }
          : {}),
      },
      include: structureInclude,
    })
    const view = structureView(updated)
    await recordAudit(
      subject,
      {
        action: 'payroll.structure.update',
        entityType: 'SalaryStructure',
        entityId: structureId,
        beforeData: structureView(before) as unknown as Prisma.InputJsonValue,
        afterData: view as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view
  })
}

/**
 * Removes a structure.
 *
 * Refused while anybody's salary record still points at it: the reference is
 * how HR knows where a breakdown came from, and nulling it silently would
 * lose that. Retiring it (`isActive: false`) is the usual answer — it stops
 * being offered and nothing is lost.
 */
export const deleteSalaryStructure = async (subject: AuthSubject, structureId: string) => {
  const before = await prisma.salaryStructure.findUnique({
    where: { id: structureId },
    include: structureInclude,
  })
  if (!before) throw notFound('STRUCTURE_NOT_FOUND', 'That salary structure does not exist.')

  const inUse = await prisma.employeeSalary.count({ where: { structureId } })
  if (inUse > 0) {
    throw conflict(
      'STRUCTURE_IN_USE',
      `${inUse} salary record${inUse === 1 ? '' : 's'} came from this structure. ` +
        'Retire it instead — it then stops being offered and nothing is lost.',
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.salaryStructure.delete({ where: { id: structureId } })
    await recordAudit(
      subject,
      {
        action: 'payroll.structure.delete',
        entityType: 'SalaryStructure',
        entityId: structureId,
        beforeData: structureView(before) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return { id: structureId, deleted: true }
  })
}

// ------------------------------------------------- a person's own breakdown --

/**
 * The lines to write onto a salary record.
 *
 * `lines` given → exactly those, which is the per-person edit.
 * `structureId` alone → a copy of that structure.
 * neither → no lines, which is the pre-structure behaviour and still valid:
 * HR can record a monthly gross and build the breakdown on the payslip.
 */
export const breakdownFor = async (input: {
  structureId?: string | null
  lines?: LineInput[]
}): Promise<{
  componentId: string
  name: string
  type: PayComponentType
  calculation: 'FIXED' | 'PERCENT_OF_GROSS'
  value: number
  displayOrder: number
}[]> => {
  if (input.lines) {
    const resolved = await resolveLines(input.lines)
    return resolved.map((l) => ({
      componentId: l.componentId,
      name: l.component.name,
      type: l.component.type,
      calculation: l.calculation as 'FIXED' | 'PERCENT_OF_GROSS',
      value: l.value,
      displayOrder: l.displayOrder,
    }))
  }
  if (!input.structureId) return []

  const structure = await prisma.salaryStructure.findUnique({
    where: { id: input.structureId },
    include: structureInclude,
  })
  if (!structure) throw notFound('STRUCTURE_NOT_FOUND', 'That salary structure does not exist.')
  return structure.lines.map((l) => ({
    componentId: l.componentId,
    name: l.component?.name ?? '',
    type: l.component?.type ?? ('EARNING' as PayComponentType),
    calculation: l.calculation as 'FIXED' | 'PERCENT_OF_GROSS',
    value: Number(l.value),
    displayOrder: l.displayOrder,
  }))
}
