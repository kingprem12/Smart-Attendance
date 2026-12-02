/**
 * Asset management (DENDO, 2026-10-15/16; PRD §117c).
 *
 * Physical items and digital accounts in one register: laptops, phones, SIMs
 * and keys beside tool logins and mailboxes. DENDO registers an asset, assigns
 * it to a person, and records its return — and the register remembers who held
 * what, and when.
 *
 * Two rules shape it:
 *
 *  - **An assignment is closed, never deleted.** Returning an asset stamps the
 *    row; the history of who held it survives (PRD §98), the same shape as the
 *    department and shift assignments.
 *  - **The employee acknowledges what they were given.** That record is the
 *    whole value of the module on the day something cannot be found.
 */
import type { AssetCondition, AssetKind, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString, toDateOnly } from '../common/time.js'
import { paginate, skipTake } from '../common/pagination.js'
import { isOrgWide } from '../middleware/authorize.js'
import { notifyEmployee } from '../notifications/notification.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

const assetInclude = {
  assignments: {
    where: { returnedOn: null },
    include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
    take: 1,
  },
} satisfies Prisma.AssetInclude

type AssetRow = Prisma.AssetGetPayload<{ include: typeof assetInclude }>

/** Derived, not stored: the open assignment is what makes an asset assigned. */
const statusOf = (asset: AssetRow) =>
  asset.retiredAt ? 'RETIRED' : asset.assignments.length > 0 ? 'ASSIGNED' : 'AVAILABLE'

const assetView = (asset: AssetRow) => {
  const open = asset.assignments[0]
  return {
    id: asset.id,
    tag: asset.tag,
    name: asset.name,
    kind: asset.kind,
    identifier: asset.identifier,
    category: asset.category,
    purchaseDate: asset.purchaseDate ? dateOnlyString(asset.purchaseDate) : null,
    purchaseCost: asset.purchaseCost === null ? null : Number(asset.purchaseCost),
    condition: asset.condition,
    notes: asset.notes,
    status: statusOf(asset),
    retiredAt: asset.retiredAt,
    retiredReason: asset.retiredReason,
    holder: open
      ? {
          assignmentId: open.id,
          employeeId: open.employeeId,
          employeeCode: open.employee.employeeCode,
          employeeName: `${open.employee.firstName} ${open.employee.lastName}`,
          assignedOn: dateOnlyString(open.assignedOn),
          acknowledgedAt: open.acknowledgedAt,
        }
      : null,
    createdAt: asset.createdAt,
  }
}

/**
 * What a Department Admin may see.
 *
 * Read-only, and only assets their own team currently holds (DENDO,
 * 2026-10-16). Unlike pay, an asset is not sensitive in itself — but the pool
 * of unassigned equipment is not their business either, so the scope is "what
 * my people hold", not "everything".
 */
const scopeWhere = (subject: AuthSubject): Prisma.AssetWhereInput => {
  if (isOrgWide(subject)) return {}
  if (subject.type === 'ADMIN' && subject.role === 'DEPARTMENT_ADMIN') {
    if (!subject.departmentId) throw forbidden('NO_DEPARTMENT_SCOPE', 'No department assigned.')
    return {
      assignments: {
        some: {
          returnedOn: null,
          employee: {
            departmentHistory: {
              some: { departmentId: subject.departmentId, effectiveTo: null },
            },
          },
        },
      },
    }
  }
  throw forbidden()
}

const assertCanManage = (subject: AuthSubject) => {
  if (!isOrgWide(subject)) throw forbidden()
}

// ------------------------------------------------------------- register ----

export const createAsset = async (
  subject: AuthSubject,
  input: {
    tag: string; name: string; kind: AssetKind; identifier?: string; category?: string
    purchaseDate?: string; purchaseCost?: number; condition: AssetCondition; notes?: string
  },
) => {
  assertCanManage(subject)
  const clash = await prisma.asset.findUnique({ where: { tag: input.tag } })
  if (clash) throw conflict('ASSET_TAG_TAKEN', `Tag ${input.tag} is already in use.`)

  return prisma.$transaction(async (tx) => {
    const created = await tx.asset.create({
      data: {
        ...input,
        purchaseDate: input.purchaseDate ? toDateOnly(input.purchaseDate) : null,
        purchaseCost: input.purchaseCost ?? null,
      },
      include: assetInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'asset.create',
        entityType: 'Asset',
        entityId: created.id,
        afterData: { tag: created.tag, name: created.name, kind: created.kind },
      },
      tx,
    )
    return assetView(created)
  })
}

export const updateAsset = async (
  subject: AuthSubject,
  assetId: string,
  input: Record<string, unknown>,
) => {
  assertCanManage(subject)
  const existing = await prisma.asset.findUnique({ where: { id: assetId } })
  if (!existing) throw notFound('ASSET_NOT_FOUND', 'That asset does not exist.')

  if (typeof input.tag === 'string' && input.tag !== existing.tag) {
    const clash = await prisma.asset.findUnique({ where: { tag: input.tag } })
    if (clash) throw conflict('ASSET_TAG_TAKEN', `Tag ${input.tag} is already in use.`)
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.asset.update({
      where: { id: assetId },
      data: {
        ...input,
        ...(input.purchaseDate !== undefined
          ? { purchaseDate: input.purchaseDate ? toDateOnly(String(input.purchaseDate)) : null }
          : {}),
      } as Prisma.AssetUpdateInput,
      include: assetInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'asset.update',
        entityType: 'Asset',
        entityId: assetId,
        beforeData: { tag: existing.tag, name: existing.name, condition: existing.condition },
        afterData: input as Prisma.InputJsonValue,
      },
      tx,
    )
    return assetView(updated)
  })
}

/**
 * Takes an asset out of service.
 *
 * Not a deletion: the assignment history is a record of who held it, and that
 * outlives the laptop. Same reasoning as a deactivated shift (D71) and a
 * retired pay component. An asset somebody is still holding cannot be retired
 * — take it back first, or the register would show nobody responsible for
 * something that is still out there.
 */
export const retireAsset = async (
  subject: AuthSubject,
  assetId: string,
  input: { retiredReason: string },
) => {
  assertCanManage(subject)
  const asset = await prisma.asset.findUnique({ where: { id: assetId }, include: assetInclude })
  if (!asset) throw notFound('ASSET_NOT_FOUND', 'That asset does not exist.')
  if (asset.retiredAt) throw conflict('ALREADY_RETIRED', 'This asset is already retired.')
  if (asset.assignments.length > 0) {
    throw conflict(
      'ASSET_STILL_ASSIGNED',
      `${asset.assignments[0]!.employee.firstName} still holds this asset. Record its return first.`,
    )
  }

  return prisma.$transaction(async (tx) => {
    const retired = await tx.asset.update({
      where: { id: assetId },
      data: { retiredAt: new Date(), retiredReason: input.retiredReason },
      include: assetInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'asset.retire',
        entityType: 'Asset',
        entityId: assetId,
        afterData: { tag: asset.tag, reason: input.retiredReason },
      },
      tx,
    )
    return assetView(retired)
  })
}

/** Only an asset nobody has ever held. Anything with history is retired instead. */
export const deleteAsset = async (subject: AuthSubject, assetId: string) => {
  assertCanManage(subject)
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: { assignments: { take: 1 } },
  })
  if (!asset) throw notFound('ASSET_NOT_FOUND', 'That asset does not exist.')
  if (asset.assignments.length > 0) {
    throw conflict(
      'ASSET_HAS_HISTORY',
      'Somebody has held this asset, so its history would go with it. Retire it instead.',
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.asset.delete({ where: { id: assetId } })
    await recordAudit(
      subject,
      {
        action: 'asset.delete',
        entityType: 'Asset',
        entityId: assetId,
        beforeData: { tag: asset.tag, name: asset.name },
      },
      tx,
    )
    return { id: assetId, deleted: true }
  })
}

// --------------------------------------------------------------- handing ---

export const assignAsset = async (
  subject: AuthSubject,
  assetId: string,
  input: { employeeId: string; assignedOn: string; assignNote?: string },
) => {
  assertCanManage(subject)
  const asset = await prisma.asset.findUnique({ where: { id: assetId }, include: assetInclude })
  if (!asset) throw notFound('ASSET_NOT_FOUND', 'That asset does not exist.')
  if (asset.retiredAt) {
    throw conflict('ASSET_RETIRED', 'This asset is retired and cannot be assigned.')
  }
  // One holder at a time: two open rows would mean nobody knows who has it.
  if (asset.assignments.length > 0) {
    throw conflict(
      'ASSET_ALREADY_ASSIGNED',
      'This asset is already with somebody. Record its return first.',
    )
  }

  const employee = await prisma.employee.findUnique({ where: { id: input.employeeId } })
  if (!employee) throw unprocessable('EMPLOYEE_NOT_FOUND', 'That employee does not exist.')
  if (employee.status === 'TERMINATED') {
    throw unprocessable(
      'EMPLOYEE_TERMINATED',
      'That person has left. Assets cannot be handed to a terminated employee.',
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.assetAssignment.create({
      data: {
        assetId,
        employeeId: input.employeeId,
        assignedOn: toDateOnly(input.assignedOn),
        assignedByAdminId: subject.type === 'ADMIN' ? subject.id : null,
        assignNote: input.assignNote ?? null,
      },
    })
    // They are asked to confirm they received it; this is how they find out.
    await notifyEmployee(
      input.employeeId,
      {
        type: 'GENERAL',
        title: 'An asset was assigned to you',
        body: `${asset.name} (${asset.tag}) has been assigned to you. Please confirm you received it.`,
        payload: { entity: 'Asset', id: assetId },
      },
      tx,
    )
    await recordAudit(
      subject,
      {
        action: 'asset.assign',
        entityType: 'Asset',
        entityId: assetId,
        afterData: { tag: asset.tag, employeeId: input.employeeId, assignedOn: input.assignedOn },
      },
      tx,
    )
    const fresh = await tx.asset.findUniqueOrThrow({ where: { id: assetId }, include: assetInclude })
    return assetView(fresh)
  })
}

/**
 * Takes an asset back.
 *
 * Closes the open assignment rather than deleting it, and the condition that
 * comes back becomes the asset's own — so a laptop returned damaged reads as
 * damaged from then on, without anybody having to remember to edit it.
 */
export const returnAsset = async (
  subject: AuthSubject,
  assetId: string,
  input: { returnedOn: string; returnCondition: AssetCondition; returnNote?: string },
) => {
  assertCanManage(subject)
  const asset = await prisma.asset.findUnique({ where: { id: assetId }, include: assetInclude })
  if (!asset) throw notFound('ASSET_NOT_FOUND', 'That asset does not exist.')

  const open = asset.assignments[0]
  if (!open) throw conflict('ASSET_NOT_ASSIGNED', 'Nobody is holding this asset.')

  const returnedOn = toDateOnly(input.returnedOn)
  if (returnedOn < open.assignedOn) {
    throw unprocessable(
      'RETURNED_BEFORE_ASSIGNED',
      'The return date is before the date it was handed over.',
    )
  }

  return prisma.$transaction(async (tx) => {
    await tx.assetAssignment.update({
      where: { id: open.id },
      data: {
        returnedOn,
        returnCondition: input.returnCondition,
        returnNote: input.returnNote ?? null,
        returnedToAdminId: subject.type === 'ADMIN' ? subject.id : null,
      },
    })
    const updated = await tx.asset.update({
      where: { id: assetId },
      data: { condition: input.returnCondition },
      include: assetInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'asset.return',
        entityType: 'Asset',
        entityId: assetId,
        afterData: {
          tag: asset.tag,
          employeeId: open.employeeId,
          returnedOn: input.returnedOn,
          condition: input.returnCondition,
        },
      },
      tx,
    )
    return assetView(updated)
  })
}

/**
 * The employee confirms they received it.
 *
 * Their own open assignment only. This is the record that matters when
 * something cannot be found later, so it cannot be done on their behalf.
 */
export const acknowledgeAssignment = async (employeeId: string, assignmentId: string) => {
  const assignment = await prisma.assetAssignment.findUnique({
    where: { id: assignmentId },
    include: { asset: true },
  })
  if (!assignment || assignment.employeeId !== employeeId) {
    // 404 rather than 403: a refusal should not confirm somebody else's row.
    throw notFound('ASSIGNMENT_NOT_FOUND', 'That assignment does not exist.')
  }
  if (assignment.returnedOn) {
    throw conflict('ALREADY_RETURNED', 'This asset has already been returned.')
  }
  if (assignment.acknowledgedAt) {
    throw conflict('ALREADY_ACKNOWLEDGED', 'You have already confirmed this one.')
  }

  const acknowledged = await prisma.assetAssignment.update({
    where: { id: assignmentId },
    data: { acknowledgedAt: new Date() },
    include: { asset: true },
  })
  return {
    assignmentId: acknowledged.id,
    assetId: acknowledged.assetId,
    acknowledgedAt: acknowledged.acknowledgedAt,
  }
}

// ----------------------------------------------------------------- reads ---

export const listAssets = async (
  subject: AuthSubject,
  query: {
    page: number; pageSize: number; kind?: string; status?: string
    employeeId?: string; category?: string; search?: string
  },
) => {
  const where: Prisma.AssetWhereInput = {
    ...scopeWhere(subject),
    ...(query.kind ? { kind: query.kind as AssetKind } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.employeeId
      ? { assignments: { some: { returnedOn: null, employeeId: query.employeeId } } }
      : {}),
    ...(query.status === 'RETIRED' ? { retiredAt: { not: null } } : {}),
    ...(query.status === 'ASSIGNED'
      ? { retiredAt: null, assignments: { some: { returnedOn: null } } }
      : {}),
    ...(query.status === 'AVAILABLE'
      ? { retiredAt: null, assignments: { none: { returnedOn: null } } }
      : {}),
    ...(query.search
      ? {
          OR: [
            { tag: { contains: query.search, mode: 'insensitive' } },
            { name: { contains: query.search, mode: 'insensitive' } },
            { identifier: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  }

  const [rows, total] = await Promise.all([
    prisma.asset.findMany({
      where,
      include: assetInclude,
      orderBy: [{ retiredAt: 'asc' }, { tag: 'asc' }],
      ...skipTake(query.page, query.pageSize),
    }),
    prisma.asset.count({ where }),
  ])
  return paginate(rows.map(assetView), total, query.page, query.pageSize)
}

/** One asset, with every hand it has passed through. */
export const getAsset = async (subject: AuthSubject, assetId: string) => {
  const scoped = await prisma.asset.findFirst({
    where: { id: assetId, ...scopeWhere(subject) },
    include: assetInclude,
  })
  if (!scoped) throw notFound('ASSET_NOT_FOUND', 'That asset does not exist.')

  const history = await prisma.assetAssignment.findMany({
    where: { assetId },
    include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
    orderBy: [{ assignedOn: 'desc' }, { createdAt: 'desc' }],
  })

  return {
    ...assetView(scoped),
    history: history.map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee.employeeCode,
      employeeName: `${row.employee.firstName} ${row.employee.lastName}`,
      assignedOn: dateOnlyString(row.assignedOn),
      assignNote: row.assignNote,
      acknowledgedAt: row.acknowledgedAt,
      returnedOn: row.returnedOn ? dateOnlyString(row.returnedOn) : null,
      returnCondition: row.returnCondition,
      returnNote: row.returnNote,
    })),
  }
}

const holdingView = (row: Prisma.AssetAssignmentGetPayload<{ include: { asset: true } }>) => ({
  assignmentId: row.id,
  assetId: row.assetId,
  tag: row.asset.tag,
  name: row.asset.name,
  kind: row.asset.kind,
  identifier: row.asset.identifier,
  category: row.asset.category,
  assignedOn: dateOnlyString(row.assignedOn),
  assignNote: row.assignNote,
  acknowledgedAt: row.acknowledgedAt,
  returnedOn: row.returnedOn ? dateOnlyString(row.returnedOn) : null,
  returnCondition: row.returnCondition,
})

/**
 * What one person holds — and, on request, what they have ever held.
 *
 * This is the leaving checklist (DENDO): on the day somebody goes, the open
 * rows are the list of what has to come back. It is where assets usually go
 * missing, so it is a read HR can get to from the employee's own page.
 */
export const employeeAssets = async (
  subject: AuthSubject,
  employeeId: string,
  options: { includeReturned?: boolean } = {},
) => {
  if (subject.type === 'EMPLOYEE') {
    if (subject.id !== employeeId) throw forbidden()
  } else if (!isOrgWide(subject)) {
    // A Department Admin may read their own team's, and nobody else's.
    const inTeam = await prisma.employee.findFirst({
      where: {
        id: employeeId,
        departmentHistory: {
          some: {
            departmentId: (subject as { departmentId?: string }).departmentId,
            effectiveTo: null,
          },
        },
      },
      select: { id: true },
    })
    if (!inTeam) throw forbidden()
  }

  const rows = await prisma.assetAssignment.findMany({
    where: { employeeId, ...(options.includeReturned ? {} : { returnedOn: null }) },
    include: { asset: true },
    orderBy: [{ returnedOn: 'asc' }, { assignedOn: 'desc' }],
  })
  const holdings = rows.map(holdingView)
  return {
    data: holdings,
    outstanding: holdings.filter((h) => !h.returnedOn).length,
    awaitingConfirmation: holdings.filter((h) => !h.returnedOn && !h.acknowledgedAt).length,
  }
}
