import { Router, type Response } from 'express'
import multer from 'multer'
import { prisma } from '../database/prisma.js'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin } from '../middleware/authorize.js'
import { notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { readSetting } from '../settings/settings.service.js'
import { uploadFile } from '../files/file.service.js'
import { getObject } from '../files/storage.js'

/**
 * The organisation's logo (DENDO, 2026-10-16; PRD §22a).
 *
 * One image, used everywhere: the Admin Panel, the employee website and every
 * payslip. DENDO replaces it from Settings and it changes in all three at
 * once, rather than being three files somebody has to remember to swap.
 *
 * Reading is **unauthenticated**, which is the whole reason this is its own
 * route rather than a signed URL from `/files`: the sign-in page shows the
 * logo, and nobody has a token yet. Only a Super Admin can put a file here, so
 * what is public is one deliberately chosen image — never something an upload
 * can become by accident.
 */
export const brandingRouter = Router()

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
})

/** What the clients ask for on load. No token required. */
brandingRouter.get('/', async (_req, res) => {
  const fileId = await readSetting('brandLogoFileId')
  res.json({
    // A version in the path, not a header: browsers cache images hard, and an
    // admin who replaces the logo should see the new one without being told
    // to clear anything.
    logoUrl: fileId ? `/api/v1/branding/logo/${fileId}` : null,
  })
})

const serveLogo = async (fileId: string, res: Response) => {
  const file = await prisma.fileObject.findUnique({ where: { id: fileId } })
  if (!file || file.visibility !== 'PUBLIC' || file.purgedAt) {
    throw notFound('LOGO_NOT_FOUND', 'No logo is set.')
  }
  const object = await getObject(file.storageKey)
  res.setHeader('Content-Type', object.contentType)
  // The id changes whenever the logo does, so this URL's content never will.
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  res.send(Buffer.from(object.body))
}

brandingRouter.get('/logo/:fileId', async (req, res) => {
  await serveLogo(String(req.params.fileId), res)
})

/** The current logo without knowing its id — what a favicon link can point at. */
brandingRouter.get('/logo', async (_req, res) => {
  const fileId = await readSetting('brandLogoFileId')
  if (!fileId) throw notFound('LOGO_NOT_FOUND', 'No logo is set.')
  await serveLogo(fileId, res)
})

// --- changing it is Super Admin only, and audited.

brandingRouter.put(
  '/logo',
  authenticate,
  requireAdmin('SUPER_ADMIN'),
  upload.single('file'),
  async (req, res) => {
    if (!req.file) throw unprocessable('FILE_REQUIRED', 'Choose an image to upload.')

    const stored = await uploadFile(req.subject!, 'BRAND_LOGO', req.file)
    const previous = await readSetting('brandLogoFileId')

    await prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: 'brandLogoFileId' },
        create: { key: 'brandLogoFileId', value: stored.id },
        update: { value: stored.id },
      })
      await recordAudit(
        req.subject!,
        {
          action: 'branding.logo.update',
          entityType: 'SystemSetting',
          entityId: null,
          beforeData: { brandLogoFileId: previous },
          afterData: { brandLogoFileId: stored.id, originalName: stored.originalName },
        },
        tx,
      )
    })

    // The old file is left in place rather than deleted: a payslip issued
    // while it was current is a record of how the company presented itself,
    // and nothing points at the row once the setting moves on.
    res.json({ logoUrl: `/api/v1/branding/logo/${stored.id}`, fileName: stored.originalName })
  },
)

brandingRouter.delete('/logo', authenticate, requireAdmin('SUPER_ADMIN'), async (req, res) => {
  const previous = await readSetting('brandLogoFileId')

  await prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: 'brandLogoFileId' },
      create: { key: 'brandLogoFileId', value: '' },
      update: { value: '' },
    })
    await recordAudit(
      req.subject!,
      {
        action: 'branding.logo.clear',
        entityType: 'SystemSetting',
        entityId: null,
        beforeData: { brandLogoFileId: previous },
        afterData: { brandLogoFileId: '' },
      },
      tx,
    )
  })

  // Back to the logo that ships with the apps, so there is never no mark.
  res.json({ logoUrl: null })
})
