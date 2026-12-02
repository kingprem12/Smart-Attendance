/**
 * The organisation logo (DENDO, 2026-10-16; PRD §22a).
 *
 * One image used by the panel, the employee website and every payslip. The
 * things worth pinning: that reading it needs no token (the sign-in page shows
 * it), that only a Super Admin can change what that public image is, and that
 * an SVG cannot be made the one file everybody is served.
 */
import request from 'supertest'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { prisma, resetDatabase, nextEmployeeCode } from './helpers/db.js'

const app = createApp()
const api = '/api/v1'
const PASSWORD = 'TestPass@123'
const auth = (t: string) => ({ Authorization: `Bearer ${t}` })

let superToken = ''
let hrToken = ''
let empToken = ''

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

beforeAll(async () => {
  await resetDatabase()
  const passwordHash = await bcrypt.hash(PASSWORD, 10)
  await prisma.admin.createMany({
    data: [
      { name: 'Super', email: 'super@test.local', passwordHash, role: 'SUPER_ADMIN' },
      { name: 'HR', email: 'hr@test.local', passwordHash, role: 'HR_ADMIN' },
    ],
  })
  await prisma.employee.create({
    data: {
      employeeCode: await nextEmployeeCode(),
      firstName: 'Ragavi', lastName: 'Ravikumar', email: 'emp@test.local', passwordHash,
      joiningDate: new Date('2026-01-01'),
    },
  })
  const login = async (kind: 'admin' | 'employee', email: string) =>
    (await request(app).post(`${api}/auth/${kind}/login`).send({ email, password: PASSWORD }))
      .body.accessToken as string

  superToken = await login('admin', 'super@test.local')
  hrToken = await login('admin', 'hr@test.local')
  empToken = await login('employee', 'emp@test.local')
})

afterAll(async () => { await prisma.$disconnect() })

afterEach(async () => {
  await prisma.systemSetting.deleteMany({ where: { key: 'brandLogoFileId' } })
  await prisma.fileObject.deleteMany({})
})

const putLogo = (token: string, buffer = png, name = 'logo.png', type = 'image/png') =>
  request(app).put(`${api}/branding/logo`).set(auth(token)).attach('file', buffer, {
    filename: name, contentType: type,
  })

describe('Reading the logo', () => {
  // The sign-in page shows it, and nobody has a token there.
  it('says what the logo is without any token at all', async () => {
    const res = await request(app).get(`${api}/branding`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ logoUrl: null })
  })

  it('answers null while none is set, so the apps use the one they ship with', async () => {
    const res = await request(app).get(`${api}/branding`)
    expect(res.body.logoUrl).toBeNull()
  })

  it('serves the image itself to anyone once one is set', async () => {
    const uploaded = await putLogo(superToken)
    expect(uploaded.status).toBe(200)

    const unauthenticated = await request(app).get(uploaded.body.logoUrl.replace('/api/v1', api))
    expect(unauthenticated.status).toBe(200)
    expect(unauthenticated.headers['content-type']).toContain('image/png')
    expect(unauthenticated.body.length).toBeGreaterThan(0)
  })

  it('serves the current one without knowing its id', async () => {
    await putLogo(superToken).expect(200)
    const res = await request(app).get(`${api}/branding/logo`)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('image/png')
  })

  it('404s for the current one while none is set', async () => {
    const res = await request(app).get(`${api}/branding/logo`)
    expect(res.status).toBe(404)
  })

  // The id is part of the URL, so a replaced logo is a different address and
  // no browser serves yesterday's from cache.
  it('gives a new address when the logo is replaced', async () => {
    const first = await putLogo(superToken)
    const second = await putLogo(superToken)
    expect(second.body.logoUrl).not.toBe(first.body.logoUrl)

    const current = await request(app).get(`${api}/branding`)
    expect(current.body.logoUrl).toBe(second.body.logoUrl)
  })

  it('tells the browser to keep it, since that address never changes content', async () => {
    const uploaded = await putLogo(superToken)
    const res = await request(app).get(uploaded.body.logoUrl.replace('/api/v1', api))
    expect(res.headers['cache-control']).toContain('immutable')
  })

  // Nothing else in storage becomes readable just because this route exists.
  it('refuses to serve a file that is not the logo', async () => {
    const certificate = await prisma.fileObject.create({
      data: {
        storageKey: 'medical_certificate/secret.pdf', originalName: 'secret.pdf',
        mimeType: 'application/pdf', sizeBytes: 10, visibility: 'PRIVATE',
        uploadedByType: 'ADMIN',
      },
    })
    const res = await request(app).get(`${api}/branding/logo/${certificate.id}`)
    expect(res.status).toBe(404)
  })
})

describe('Changing the logo', () => {
  it('is Super Admin only', async () => {
    expect((await putLogo(hrToken)).status).toBe(403)
    expect((await putLogo(empToken)).status).toBe(403)
    expect((await request(app).put(`${api}/branding/logo`).attach('file', png, 'logo.png')).status)
      .toBe(401)
  })

  it('refuses an SVG — it would be a scriptable document served to everyone', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const res = await putLogo(superToken, svg, 'logo.svg', 'image/svg+xml')
    expect(res.status).toBe(415)
    expect(res.body.code).toBe('UNSUPPORTED_FILE_TYPE')
  })

  it('refuses a PDF', async () => {
    const res = await putLogo(superToken, Buffer.from('%PDF-1.4'), 'logo.pdf', 'application/pdf')
    expect(res.status).toBe(415)
  })

  it('refuses one larger than 2 MB', async () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1024, 1)
    const res = await putLogo(superToken, big, 'big.png', 'image/png')
    expect([413, 500]).toContain(res.status)
  })

  it('refuses a request with no file', async () => {
    const res = await request(app).put(`${api}/branding/logo`).set(auth(superToken))
    expect(res.status).toBe(422)
    expect(res.body.code).toBe('FILE_REQUIRED')
  })

  it('clears it back to the logo the apps ship with', async () => {
    await putLogo(superToken).expect(200)
    const cleared = await request(app).delete(`${api}/branding/logo`).set(auth(superToken))
    expect(cleared.status).toBe(200)
    expect(cleared.body.logoUrl).toBeNull()

    expect((await request(app).get(`${api}/branding`)).body.logoUrl).toBeNull()
  })

  it('clearing is Super Admin only', async () => {
    expect((await request(app).delete(`${api}/branding/logo`).set(auth(hrToken))).status).toBe(403)
  })

  it('records both the change and the clearing in the audit trail', async () => {
    await putLogo(superToken).expect(200)
    await request(app).delete(`${api}/branding/logo`).set(auth(superToken)).expect(200)

    const actions = (await prisma.auditLog.findMany({
      where: { action: { startsWith: 'branding.' } }, select: { action: true },
    })).map((a) => a.action)
    expect(actions).toContain('branding.logo.update')
    expect(actions).toContain('branding.logo.clear')
  })

  // The old image stays: a payslip issued while it was current is a record of
  // how the company presented itself.
  it('keeps the previous file when a new one replaces it', async () => {
    const first = await putLogo(superToken)
    await putLogo(superToken).expect(200)

    const oldId = first.body.logoUrl.split('/').pop()
    expect(await prisma.fileObject.findUnique({ where: { id: oldId } })).not.toBeNull()
    // And it is still served, so an old link does not break.
    expect((await request(app).get(`${api}/branding/logo/${oldId}`)).status).toBe(200)
  })
})
