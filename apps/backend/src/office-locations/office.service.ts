import type { OfficeLocation, Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import type { AuthSubject } from '../middleware/authenticate.js'

const view = (location: OfficeLocation) => ({
  id: location.id,
  name: location.name,
  latitude: Number(location.latitude),
  longitude: Number(location.longitude),
  radiusMeters: location.radiusMeters,
  isActive: location.isActive,
  effectiveFrom: location.effectiveFrom,
})

export const listOfficeLocations = async () => {
  const rows = await prisma.officeLocation.findMany({
    orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
  })
  return rows.map(view)
}

export const getActiveOfficeLocation = async () =>
  prisma.officeLocation.findFirst({ where: { isActive: true } })

export const createOfficeLocation = async (
  subject: AuthSubject,
  input: { name: string; latitude: number; longitude: number; radiusMeters: number },
) => {
  const existingActive = await getActiveOfficeLocation()

  return prisma.$transaction(async (tx) => {
    const created = await tx.officeLocation.create({
      data: {
        ...input,
        // The first location ever created becomes active, since attendance
        // cannot function without one. Later ones are created inactive and
        // activated explicitly.
        isActive: !existingActive,
      },
    })
    await recordAudit(
      subject,
      {
        action: 'office_location.create',
        entityType: 'OfficeLocation',
        entityId: created.id,
        afterData: view(created) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(created)
  })
}

/**
 * Editing a location does NOT recalculate historical attendance: each
 * Attendance row stores the coordinates, radius, and computed distance that
 * applied at punch time (PRD §30, §32, §58).
 */
export const updateOfficeLocation = async (
  subject: AuthSubject,
  locationId: string,
  input: Partial<{ name: string; latitude: number; longitude: number; radiusMeters: number }>,
) => {
  const before = await prisma.officeLocation.findUnique({ where: { id: locationId } })
  if (!before) throw notFound('OFFICE_LOCATION_NOT_FOUND', 'Office location not found.')

  return prisma.$transaction(async (tx) => {
    const updated = await tx.officeLocation.update({ where: { id: locationId }, data: input })
    await recordAudit(
      subject,
      {
        action: 'office_location.update',
        entityType: 'OfficeLocation',
        entityId: locationId,
        beforeData: view(before) as unknown as Prisma.InputJsonValue,
        afterData: view(updated) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(updated)
  })
}

/**
 * Makes one location the active attendance geofence (PRD §31, §32).
 *
 * Deactivation of the previous row and activation of the new one happen in one
 * transaction. The office_location_single_active_idx partial unique index means
 * a bug here fails loudly rather than leaving two active locations, which would
 * make check-in non-deterministic.
 */
export const activateOfficeLocation = async (subject: AuthSubject, locationId: string) => {
  const target = await prisma.officeLocation.findUnique({ where: { id: locationId } })
  if (!target) throw notFound('OFFICE_LOCATION_NOT_FOUND', 'Office location not found.')
  if (target.isActive) throw conflict('ALREADY_ACTIVE', 'This location is already active.')

  return prisma.$transaction(async (tx) => {
    // Deactivate first — doing it in the other order would momentarily violate
    // the single-active index and abort the transaction.
    await tx.officeLocation.updateMany({ where: { isActive: true }, data: { isActive: false } })
    const activated = await tx.officeLocation.update({
      where: { id: locationId },
      data: { isActive: true, effectiveFrom: new Date() },
    })
    await recordAudit(
      subject,
      {
        action: 'office_location.activate',
        entityType: 'OfficeLocation',
        entityId: locationId,
        afterData: view(activated) as unknown as Prisma.InputJsonValue,
      },
      tx,
    )
    return view(activated)
  })
}
