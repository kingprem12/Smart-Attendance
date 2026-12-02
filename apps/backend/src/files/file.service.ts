import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { AppError, forbidden, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { deleteObject, putObject, signedDownloadUrl } from './storage.js'
import type { AuthSubject } from '../middleware/authenticate.js'

export type FilePurpose =
  | 'MEDICAL_CERTIFICATE'
  | 'PROFILE_IMAGE'
  | 'BANK_PROOF'
  | 'REIMBURSEMENT_RECEIPT'
  | 'BRAND_LOGO'

/**
 * D28, revised 2026-08-24: PDF and PNG only, 10 MB. JPEG was dropped at
 * DENDO's request — a certificate is a document, and JPEG's lossy compression
 * can blur the small print on a scan. Settings-backed rather than constants in
 * code, so this is the fallback, not the rule.
 */
const DEFAULTS = {
  medicalCertificateMaxSizeMb: 10,
  medicalCertificateAllowedTypes: ['application/pdf', 'image/png'],
  medicalCertificateRetentionDays: 365,
}

const readSetting = async <K extends keyof typeof DEFAULTS>(key: K): Promise<(typeof DEFAULTS)[K]> => {
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  return (row?.value as (typeof DEFAULTS)[K]) ?? DEFAULTS[key]
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/**
 * A bill (DENDO, 2026-10-16): "image or pdf or any suitable bill format".
 *
 * Wider than a medical certificate on purpose. A certificate excludes JPEG
 * because lossy compression blurs the small print on a scan (D28); a bill is
 * normally a phone photograph of a paper slip, and refusing JPEG would refuse
 * the ordinary case. HEIC is accepted because that is what an iPhone produces
 * by default.
 */
/**
 * The organisation logo (DENDO, 2026-10-16).
 *
 * SVG is deliberately NOT accepted. An SVG is a document that can carry script,
 * and this is the one file served to everyone without a token — including on
 * the sign-in page, where nobody has authenticated yet.
 */
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const LOGO_MAX_BYTES = 2 * 1024 * 1024

const RECEIPT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]

export const uploadFile = async (
  subject: AuthSubject,
  purpose: FilePurpose,
  file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
) => {
  const [maxMb, certTypes] = await Promise.all([
    readSetting('medicalCertificateMaxSizeMb'),
    readSetting('medicalCertificateAllowedTypes'),
  ])
  // A passbook page is photographed or scanned, so it takes the same types a
  // certificate does — an image or a PDF.
  const allowed =
    purpose === 'PROFILE_IMAGE'
      ? IMAGE_TYPES
      : purpose === 'REIMBURSEMENT_RECEIPT'
        ? RECEIPT_TYPES
        : purpose === 'BRAND_LOGO'
          ? LOGO_TYPES
          : certTypes

  if (!allowed.includes(file.mimetype)) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', `Allowed types: ${allowed.join(', ')}.`)
  }
  if (purpose === 'BRAND_LOGO' && file.size > LOGO_MAX_BYTES) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'A logo must be 2 MB or smaller.')
  }
  if (file.size > maxMb * 1024 * 1024) {
    throw new AppError(413, 'FILE_TOO_LARGE', `Files must be ${maxMb} MB or smaller.`)
  }

  // Key is opaque and unguessable: the original filename may itself be
  // sensitive ("mri-report-2026.pdf"), and object keys leak through logs.
  const extension = file.originalname.includes('.') ? file.originalname.split('.').pop() : 'bin'
  const storageKey = `${purpose.toLowerCase()}/${randomUUID()}.${extension}`

  await putObject(storageKey, file.buffer, file.mimetype)

  return prisma.fileObject.create({
    data: {
      storageKey,
      originalName: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      // Only a profile picture is merely internal. A medical certificate and
      // a passbook page are both private: served through short-lived signed
      // links, never readable by a Department Admin.
      visibility:
        purpose === 'BRAND_LOGO'
          ? 'PUBLIC'
          : purpose === 'PROFILE_IMAGE'
            ? 'INTERNAL'
            : 'PRIVATE',
      uploadedByType: subject.type,
      uploadedById: subject.id,
    },
    select: { id: true, originalName: true, mimeType: true, sizeBytes: true, createdAt: true },
  })
}

/**
 * Who may read a file.
 *
 * Authorization happens here, not at the storage layer, because the bucket is
 * private and has no notion of DENDO roles (PRD §72).
 *
 * A medical certificate is readable by the employee it belongs to and by the
 * admins entitled to review that request — Super Admin and HR Admin. A
 * Department Admin cannot approve leave (D30) and so has no reason to read a
 * subordinate's medical documents.
 */
const assertCanRead = async (subject: AuthSubject, fileId: string) => {
  const file = await prisma.fileObject.findUnique({
    where: { id: fileId },
    include: {
      leaveCertificate: { select: { employeeId: true } },
      employeeProfile: { select: { id: true } },
      expenseReceipt: { select: { employeeId: true } },
    },
  })
  if (!file) throw notFound('FILE_NOT_FOUND', 'File not found.')

  if (file.purgedAt) {
    throw new AppError(
      410,
      'FILE_PURGED',
      'This file has been removed under the document retention policy.',
    )
  }

  // The logo is public by design; nothing about it is worth refusing.
  if (file.visibility === 'PUBLIC') return file

  if (subject.type === 'ADMIN') {
    if (file.visibility === 'PRIVATE' && subject.role === 'DEPARTMENT_ADMIN') {
      throw forbidden('CONFIDENTIAL_DOCUMENT', 'You are not permitted to view this document.')
    }
    return file
  }

  // Employees may read their own uploads and documents attached to their own
  // records — never anyone else's.
  const ownsUpload = file.uploadedById === subject.id && file.uploadedByType === 'EMPLOYEE'
  const ownsLeave = file.leaveCertificate?.employeeId === subject.id
  const ownsProfile = file.employeeProfile?.id === subject.id
  const ownsReceipt = file.expenseReceipt?.employeeId === subject.id
  if (!ownsUpload && !ownsLeave && !ownsProfile && !ownsReceipt) throw forbidden()
  return file
}

export const getDownloadUrl = async (subject: AuthSubject, fileId: string) => {
  const file = await assertCanRead(subject, fileId)
  const expiresInSeconds = 300
  const url = await signedDownloadUrl(file.storageKey, expiresInSeconds)

  // Access to a medical document is auditable (PRD §72).
  if (file.visibility === 'PRIVATE') {
    await recordAudit(subject, {
      action: 'file.download',
      entityType: 'FileObject',
      entityId: fileId,
      afterData: { originalName: file.originalName } as Prisma.InputJsonValue,
    })
  }

  return { url, expiresAt: new Date(Date.now() + expiresInSeconds * 1000) }
}

/**
 * Validates a certificate before a leave request may reference it.
 *
 * Without this the id is only a well-formed UUID — it could point at another
 * employee's document, or at nothing at all.
 */
export const assertUsableCertificate = async (employeeId: string, fileId: string) => {
  const file = await prisma.fileObject.findUnique({
    where: { id: fileId },
    include: { leaveCertificate: { select: { id: true } } },
  })
  if (!file) throw unprocessable('CERTIFICATE_NOT_FOUND', 'The medical certificate was not found.')
  if (file.uploadedById !== employeeId) {
    throw forbidden('CERTIFICATE_NOT_YOURS', 'That certificate belongs to another employee.')
  }
  if (file.visibility !== 'PRIVATE') {
    throw unprocessable('NOT_A_CERTIFICATE', 'That file was not uploaded as a medical certificate.')
  }
  if (file.leaveCertificate) {
    throw unprocessable('CERTIFICATE_ALREADY_USED', 'That certificate is attached to another request.')
  }
  if (file.purgedAt) {
    throw unprocessable('CERTIFICATE_PURGED', 'That certificate has been removed under the retention policy.')
  }
}

/**
 * Validates a bill before a claim may reference it.
 *
 * Same reasoning as `assertUsableCertificate`: the id on its own is just a
 * UUID, and would otherwise accept another employee's upload, a medical
 * certificate, or a bill already attached to a different claim.
 */
export const assertUsableReceipt = async (employeeId: string, fileId: string) => {
  const file = await prisma.fileObject.findUnique({
    where: { id: fileId },
    include: { expenseReceipt: { select: { id: true } }, leaveCertificate: { select: { id: true } } },
  })
  if (!file) throw unprocessable('RECEIPT_NOT_FOUND', 'The bill was not found.')
  if (file.uploadedById !== employeeId || file.uploadedByType !== 'EMPLOYEE') {
    throw forbidden('RECEIPT_NOT_YOURS', 'That bill was uploaded by someone else.')
  }
  if (!file.storageKey.startsWith('reimbursement_receipt/')) {
    throw unprocessable('NOT_A_RECEIPT', 'That file was not uploaded as a bill.')
  }
  if (file.expenseReceipt) {
    throw unprocessable('RECEIPT_ALREADY_USED', 'That bill is attached to another claim.')
  }
  if (file.purgedAt) {
    throw unprocessable('RECEIPT_PURGED', 'That bill has been removed under the retention policy.')
  }
}

/**
 * Retention purge (D28) — the only scheduled job that destroys data.
 *
 * Deletes the BYTES and stamps purgedAt; the row survives so an approved leave
 * record keeps showing that a certificate was supplied and has since expired
 * (PRD §98). Certificates on requests still PENDING are never touched.
 *
 * `dryRun` reports what would go without deleting anything.
 */
export const purgeExpiredCertificates = async (options: { dryRun?: boolean } = {}) => {
  const retentionDays = await readSetting('medicalCertificateRetentionDays')
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000)

  const candidates = await prisma.fileObject.findMany({
    where: {
      visibility: 'PRIVATE',
      purgedAt: null,
      createdAt: { lt: cutoff },
      OR: [{ leaveCertificate: null }, { leaveCertificate: { status: { not: 'PENDING' } } }],
    },
    select: { id: true, storageKey: true, originalName: true },
  })

  if (options.dryRun) return { purged: 0, wouldPurge: candidates.length, cutoff }

  for (const file of candidates) {
    await deleteObject(file.storageKey)
    await prisma.fileObject.update({ where: { id: file.id }, data: { purgedAt: new Date() } })
    await recordAudit({ type: 'SYSTEM' }, {
      action: 'file.purge',
      entityType: 'FileObject',
      entityId: file.id,
      beforeData: { originalName: file.originalName } as Prisma.InputJsonValue,
    })
  }
  return { purged: candidates.length, wouldPurge: candidates.length, cutoff }
}
