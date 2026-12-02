/**
 * Files (PRD §58, §72, §103; D28).
 *
 * Medical certificates are the most sensitive data in the system, so the tests
 * concentrate on who can read them and on the retention purge — the only
 * scheduled job that destroys data.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'
import { ensureBucket } from '../src/files/storage.js'
import { purgeExpiredCertificates } from '../src/files/file.service.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let ownerId = ''
let ownerToken = ''
let otherToken = ''
let hrToken = ''
let deptToken = ''

const PDF = Buffer.from('%PDF-1.4 fake certificate')

const login = async (kind: 'admin' | 'employee', email: string) =>
  (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
    .body.accessToken as string

beforeAll(async () => {
  await resetDatabase()
  await ensureBucket()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  const dept = await prisma.department.create({ data: { name: 'Tech' } })

  await prisma.admin.createMany({
    data: [
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
      { name: 'DA', email: 'da@test.local', passwordHash, role: 'DEPARTMENT_ADMIN', departmentId: dept.id },
    ],
  })
  for (let d = 0; d <= 6; d++) {
    await prisma.workWeekRule.create({
      data: { dayOfWeek: d, isWorkingDay: d !== 0, effectiveFrom: new Date('2026-01-01') },
    })
  }

  const mk = async (email: string) =>
    (await prisma.employee.create({
      data: {
        employeeCode: await nextEmployeeCode(),
        firstName: 'E', lastName: 'X', email, passwordHash,
        joiningDate: new Date('2026-01-01'),
        departmentHistory: { create: { departmentId: dept.id, effectiveFrom: new Date('2026-01-01') } },
      },
    })).id

  ownerId = await mk('owner@test.local')
  await mk('other@test.local')

  ownerToken = await login('employee', 'owner@test.local')
  otherToken = await login('employee', 'other@test.local')
  hrToken = await login('admin', 'hr@test.local')
  deptToken = await login('admin', 'da@test.local')
})

afterAll(async () => {
  await prisma.$disconnect()
})

const uploadCert = (token: string, buffer = PDF, filename = 'certificate.pdf', type = 'application/pdf') =>
  request(app).post(`${api}/files`).set(auth(token))
    .field('purpose', 'MEDICAL_CERTIFICATE')
    .attach('file', buffer, { filename, contentType: type })

describe('Upload', () => {
  it('accepts a PDF certificate and returns metadata only', async () => {
    const res = await uploadCert(ownerToken)
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ originalName: 'certificate.pdf', mimeType: 'application/pdf' })
    // The storage key never leaves the server — it is an internal locator.
    expect(res.body.storageKey).toBeUndefined()
  })

  it('rejects a disallowed type (D28)', async () => {
    const res = await request(app).post(`${api}/files`).set(auth(ownerToken))
      .field('purpose', 'MEDICAL_CERTIFICATE')
      .attach('file', Buffer.from('#!/bin/sh'), { filename: 'x.sh', contentType: 'application/x-sh' })
    expect(res.status).toBe(415)
    expect(res.body.code).toBe('UNSUPPORTED_FILE_TYPE')
  })

  it('rejects an oversized file', async () => {
    const big = Buffer.alloc(11 * 1024 * 1024, 1)
    const res = await uploadCert(ownerToken, big, 'big.pdf')
    expect(res.status).toBe(413)
  })

  it('requires a recognised purpose', async () => {
    const res = await request(app).post(`${api}/files`).set(auth(ownerToken))
      .field('purpose', 'WHATEVER')
      .attach('file', PDF, { filename: 'c.pdf', contentType: 'application/pdf' })
    expect(res.status).toBe(422)
  })

  it('stores an unguessable key rather than the original filename', async () => {
    const res = await uploadCert(ownerToken, PDF, 'mri-report-2026.pdf')
    const stored = await prisma.fileObject.findUniqueOrThrow({ where: { id: res.body.id } })
    // The filename itself can be sensitive, and keys leak through logs.
    expect(stored.storageKey).not.toContain('mri-report')
    expect(stored.storageKey).toMatch(/^medical_certificate\/[0-9a-f-]{36}\.pdf$/)
  })
})

describe('Download authorization (PRD §72)', () => {
  let fileId = ''
  beforeAll(async () => {
    fileId = (await uploadCert(ownerToken)).body.id
  })

  const url = (token: string) =>
    request(app).get(`${api}/files/${fileId}/download-url`).set(auth(token))

  it('lets the owning employee read their own certificate', async () => {
    const res = await url(ownerToken)
    expect(res.status).toBe(200)
    expect(res.body.url).toContain('X-Amz-Signature')
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now())
  })

  it('lets HR read it, since HR reviews the leave request', async () => {
    expect((await url(hrToken)).status).toBe(200)
  })

  it('REFUSES another employee', async () => {
    const res = await url(otherToken)
    expect(res.status).toBe(403)
  })

  it('REFUSES a Department Admin, who cannot approve leave anyway (D30)', async () => {
    const res = await url(deptToken)
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('CONFIDENTIAL_DOCUMENT')
  })

  it('requires authentication', async () => {
    expect((await request(app).get(`${api}/files/${fileId}/download-url`)).status).toBe(401)
  })

  it('audits every read of a private document', async () => {
    await url(hrToken)
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'file.download', entityId: fileId }, orderBy: { createdAt: 'desc' },
    })
    expect(audit).not.toBeNull()
  })
})

describe('Certificates attached to sick leave (PRD §57)', () => {
  const applyLeave = (token: string, body: Record<string, unknown>) =>
    request(app).post(`${api}/leaves`).set(auth(token)).send(body)

  afterEach(() => prisma.leaveRequest.deleteMany({}))

  it('accepts a certificate the employee uploaded', async () => {
    const cert = await uploadCert(ownerToken)
    const res = await applyLeave(ownerToken, {
      type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-07',
      reason: 'flu', medicalCertificateFileId: cert.body.id,
    })
    expect(res.status).toBe(201)
  })

  it('REFUSES a certificate belonging to another employee', async () => {
    // The gap this module closed: previously any well-formed UUID passed.
    const cert = await uploadCert(otherToken)
    const res = await applyLeave(ownerToken, {
      type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-07',
      reason: 'flu', medicalCertificateFileId: cert.body.id,
    })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('CERTIFICATE_NOT_YOURS')
  })

  it('REFUSES an id that points at nothing', async () => {
    const res = await applyLeave(ownerToken, {
      type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-07',
      reason: 'flu', medicalCertificateFileId: '11111111-1111-4111-8111-111111111111',
    })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('CERTIFICATE_NOT_FOUND')
  })

  it('REFUSES reusing a certificate already attached to another request', async () => {
    const cert = await uploadCert(ownerToken)
    await applyLeave(ownerToken, {
      type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-07',
      reason: 'flu', medicalCertificateFileId: cert.body.id,
    })
    const reuse = await applyLeave(ownerToken, {
      type: 'SICK', fromDate: '2026-11-05', toDate: '2026-11-07',
      reason: 'flu again', medicalCertificateFileId: cert.body.id,
    })
    expect(reuse.body.code).toBe('CERTIFICATE_ALREADY_USED')
  })
})

describe('Profile image on the employee profile (PRD §13)', () => {
  const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

  const uploadImage = (token: string) =>
    request(app).post(`${api}/files`).set(auth(token))
      .field('purpose', 'PROFILE_IMAGE')
      .attach('file', PNG, { filename: 'me.png', contentType: 'image/png' })

  it('lets an employee set their own picture and returns a URL to display it', async () => {
    const image = await uploadImage(ownerToken)
    expect(image.status).toBe(201)

    const res = await request(app).patch(`${api}/me/profile`).set(auth(ownerToken))
      .send({ profileImageId: image.body.id })
    expect(res.status).toBe(200)
    expect(res.body.profileImageId).toBe(image.body.id)
    // The mobile profile tab renders this directly.
    expect(res.body.profileImageUrl).toContain('X-Amz-Signature')
  })

  it('returns the picture on subsequent profile reads', async () => {
    const res = await request(app).get(`${api}/me/profile`).set(auth(ownerToken))
    expect(res.body.profileImageUrl).toContain('X-Amz-Signature')
  })

  it('REFUSES an image belonging to another employee', async () => {
    const theirs = await uploadImage(otherToken)
    const res = await request(app).patch(`${api}/me/profile`).set(auth(ownerToken))
      .send({ profileImageId: theirs.body.id })
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('IMAGE_NOT_YOURS')
  })

  it('REFUSES pointing the avatar at a medical certificate', async () => {
    // Both are files the employee uploaded; only the purpose distinguishes
    // them, and confusing the two would publish a medical document as an avatar.
    const cert = await uploadCert(ownerToken)
    const res = await request(app).patch(`${api}/me/profile`).set(auth(ownerToken))
      .send({ profileImageId: cert.body.id })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('NOT_A_PROFILE_IMAGE')
  })

  it('REFUSES an id that points at nothing', async () => {
    const res = await request(app).patch(`${api}/me/profile`).set(auth(ownerToken))
      .send({ profileImageId: '11111111-1111-4111-8111-111111111111' })
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('IMAGE_NOT_FOUND')
  })

  it('lets the employee clear their picture', async () => {
    const res = await request(app).patch(`${api}/me/profile`).set(auth(ownerToken))
      .send({ profileImageId: null })
    expect(res.status).toBe(200)
    expect(res.body.profileImageUrl).toBeNull()
  })
})

describe('Retention purge (D28)', () => {
  const age = (fileId: string, days: number) =>
    prisma.fileObject.update({
      where: { id: fileId },
      data: { createdAt: new Date(Date.now() - days * 86_400_000) },
    })

  it('leaves recent certificates alone', async () => {
    const cert = await uploadCert(ownerToken)
    const result = await purgeExpiredCertificates()
    const stored = await prisma.fileObject.findUniqueOrThrow({ where: { id: cert.body.id } })
    expect(stored.purgedAt).toBeNull()
    expect(result.purged).toBe(0)
  })

  it('reports without deleting in dry-run mode', async () => {
    const cert = await uploadCert(ownerToken)
    await age(cert.body.id, 400)
    const dry = await purgeExpiredCertificates({ dryRun: true })
    expect(dry.wouldPurge).toBeGreaterThan(0)
    expect(dry.purged).toBe(0)
    const stored = await prisma.fileObject.findUniqueOrThrow({ where: { id: cert.body.id } })
    expect(stored.purgedAt).toBeNull()
  })

  it('purges the bytes but keeps the record (PRD §98)', async () => {
    const cert = await uploadCert(ownerToken)
    await age(cert.body.id, 400)
    await purgeExpiredCertificates()

    const stored = await prisma.fileObject.findUniqueOrThrow({ where: { id: cert.body.id } })
    // The row survives, so an approved leave still shows a certificate was
    // supplied and has since expired.
    expect(stored.purgedAt).not.toBeNull()
    expect(stored.originalName).toBe('certificate.pdf')

    const res = await request(app).get(`${api}/files/${cert.body.id}/download-url`).set(auth(ownerToken))
    expect(res.status).toBe(410)
    expect(res.body.code).toBe('FILE_PURGED')
  })

  it('NEVER purges a certificate on a request still awaiting review', async () => {
    const cert = await uploadCert(ownerToken)
    await request(app).post(`${api}/leaves`).set(auth(ownerToken)).send({
      type: 'SICK', fromDate: '2026-10-05', toDate: '2026-10-07',
      reason: 'flu', medicalCertificateFileId: cert.body.id,
    }).expect(201)
    await age(cert.body.id, 400)

    await purgeExpiredCertificates()
    const stored = await prisma.fileObject.findUniqueOrThrow({ where: { id: cert.body.id } })
    expect(stored.purgedAt).toBeNull()
    await prisma.leaveRequest.deleteMany({})
  })

  it('records each deletion in the audit trail (PRD §97)', async () => {
    const cert = await uploadCert(ownerToken)
    await age(cert.body.id, 400)
    await purgeExpiredCertificates()
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'file.purge', entityId: cert.body.id },
    })
    expect(audit?.actorType).toBe('SYSTEM')
  })
})

describe('Bank details (salary / stipend)', () => {
  const uploadProof = (token: string) =>
    request(app).post(`${api}/files`).set(auth(token))
      .field('purpose', 'BANK_PROOF')
      .attach('file', PDF, { filename: 'passbook.pdf', contentType: 'application/pdf' })

  const valid = (proofFileId: string) => ({
    accountHolderName: 'Asha Nair',
    bankName: 'HDFC Bank',
    branchName: 'Koramangala',
    accountNumber: '501000123456',
    confirmAccountNumber: '501000123456',
    ifscCode: 'hdfc0001234',
    accountType: 'SAVINGS',
    proofFileId,
  })

  const submit = async (token: string, overrides: Record<string, unknown> = {}) => {
    const proof = await uploadProof(token)
    return request(app).post(`${api}/me/bank-detail`).set(auth(token))
      .send({ ...valid(proof.body.id), ...overrides })
  }

  afterEach(async () => {
    await prisma.bankDetail.deleteMany({})
  })

  it('stores a passbook page privately, like a medical certificate', async () => {
    const proof = await uploadProof(ownerToken)
    expect(proof.status).toBe(201)
    const stored = await prisma.fileObject.findUniqueOrThrow({ where: { id: proof.body.id } })
    // A Department Admin can see their department's people but not where a
    // salary goes, and PRIVATE is what draws that line.
    expect(stored.visibility).toBe('PRIVATE')
  })

  it('accepts a submission and normalises the IFSC to upper case', async () => {
    const res = await submit(ownerToken)
    expect(res.status).toBe(201)
    // Typed either way by people; stored one way so comparisons are honest.
    expect(res.body.ifscCode).toBe('HDFC0001234')
  })

  // Masked back to the employee until 2026-10-23. DENDO decided it should
  // read in full, to match the payslip (D124).
  it('shows the employee their own account number in full', async () => {
    const res = await submit(ownerToken)
    expect(res.body.accountNumber).toBe('501000123456')
    expect(res.body.accountNumber).not.toContain('•')
  })

  it('refuses a mistyped confirmation', async () => {
    const res = await submit(ownerToken, { confirmAccountNumber: '501000123457' })
    expect(res.status).toBe(422)
    // Nothing later in payroll would catch this, which is why it is typed twice.
    expect(res.body.code).toBe('VALIDATION_FAILED')
  })

  it('refuses a malformed IFSC', async () => {
    const res = await submit(ownerToken, { ifscCode: 'HDFC1234' })
    expect(res.status).toBe(422)
  })

  it('refuses an account number that is not 9 to 18 digits', async () => {
    const short = await submit(ownerToken, { accountNumber: '12345', confirmAccountNumber: '12345' })
    expect(short.status).toBe(422)
  })

  it('is a one-time submission — a second attempt points at HR', async () => {
    await submit(ownerToken)
    const again = await submit(ownerToken)
    expect(again.status).toBe(409)
    expect(again.body.code).toBe('BANK_DETAILS_ALREADY_SUBMITTED')
    expect(again.body.message).toContain('HR')
  })

  it('refuses a proof uploaded by somebody else', async () => {
    const theirs = await uploadProof(otherToken)
    const res = await request(app).post(`${api}/me/bank-detail`).set(auth(ownerToken))
      .send(valid(theirs.body.id))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('FILE_NOT_YOURS')
  })

  it('lets HR read the number in full, because payroll has to use it', async () => {
    await submit(ownerToken)
    const res = await request(app)
      .get(`${api}/employees/${ownerId}/bank-detail`).set(auth(hrToken))
    expect(res.status).toBe(200)
    expect(res.body.accountNumber).toBe('501000123456')
  })

  it('keeps a Department Admin out of it entirely (D30)', async () => {
    await submit(ownerToken)
    const res = await request(app)
      .get(`${api}/employees/${ownerId}/bank-detail`).set(auth(deptToken))
    expect(res.status).toBe(403)
  })

  it('lets HR amend what is on record, and audits it', async () => {
    await submit(ownerToken)
    const res = await request(app)
      .patch(`${api}/employees/${ownerId}/bank-detail`).set(auth(hrToken))
      .send({ accountNumber: '900011112222', confirmAccountNumber: '900011112222' })
    expect(res.status).toBe(200)
    expect(res.body.accountNumber).toBe('900011112222')

    const entry = await prisma.auditLog.findFirst({ where: { action: 'bank_detail.update' } })
    expect(entry).not.toBeNull()
    // The number itself never reaches the audit table: repeating it into a
    // second place widens the blast radius of a leak for no gain.
    expect(JSON.stringify(entry!.afterData)).not.toContain('900011112222')
    expect(JSON.stringify(entry!.afterData)).toContain('2222')
  })

  it('refuses an amendment whose confirmation does not match', async () => {
    await submit(ownerToken)
    const res = await request(app)
      .patch(`${api}/employees/${ownerId}/bank-detail`).set(auth(hrToken))
      .send({ accountNumber: '900011112222', confirmAccountNumber: '900011113333' })
    expect(res.status).toBe(422)
  })

  it('404s when the employee has nothing on record', async () => {
    const res = await request(app)
      .patch(`${api}/employees/${ownerId}/bank-detail`).set(auth(hrToken))
      .send({ bankName: 'ICICI' })
    expect(res.status).toBe(404)
    expect(res.body.code).toBe('BANK_DETAILS_NOT_FOUND')
  })

  it('returns null, not an error, before anything is submitted', async () => {
    const res = await request(app).get(`${api}/me/bank-detail`).set(auth(ownerToken))
    expect(res.status).toBe(200)
    expect(res.body).toBeNull()
  })
})
