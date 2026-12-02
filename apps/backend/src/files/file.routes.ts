import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { authenticate } from '../middleware/authenticate.js'
import { uuidParam } from '../common/params.js'
import { unprocessable } from '../common/errors.js'
import * as service from './file.service.js'

// Held in memory rather than written to disk: uploads are small and capped, and
// a temp file containing a medical document is one more place it can leak.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } })

const purposeSchema = z.enum([
  'MEDICAL_CERTIFICATE',
  'PROFILE_IMAGE',
  'BANK_PROOF',
  'REIMBURSEMENT_RECEIPT',
])

export const fileRouter = Router()
fileRouter.use(authenticate)

fileRouter.post('/', upload.single('file'), async (req, res) => {
  if (!req.file) throw unprocessable('FILE_REQUIRED', 'A file is required.')
  const purpose = purposeSchema.safeParse(req.body?.purpose)
  if (!purpose.success) {
    throw unprocessable(
      'INVALID_PURPOSE',
      'purpose must be MEDICAL_CERTIFICATE, PROFILE_IMAGE, BANK_PROOF or REIMBURSEMENT_RECEIPT.',
    )
  }
  res.status(201).json(await service.uploadFile(req.subject!, purpose.data, req.file))
})

fileRouter.get('/:fileId/download-url', async (req, res) => {
  res.json(await service.getDownloadUrl(req.subject!, uuidParam(req, 'fileId')))
})
