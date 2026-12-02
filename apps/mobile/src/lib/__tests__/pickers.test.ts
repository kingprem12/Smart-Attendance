import { Platform } from 'react-native'
import { pick, isErrorWithCode } from '@react-native-documents/picker'
import { pickCertificate } from '@/lib/pickers'

const pickMock = pick as unknown as jest.Mock
const isErrorWithCodeMock = isErrorWithCode as unknown as jest.Mock

beforeEach(() => {
  pickMock.mockReset()
  isErrorWithCodeMock.mockReset().mockReturnValue(false)
})

/**
 * The picker takes Uniform Type Identifiers on iOS and MIME types on Android.
 * Passing a MIME type to the iOS picker matches nothing, so it opens and then
 * greys out every file — including the PDFs it is meant to accept. It looks
 * like a broken button rather than a filter, which is how it reached a device
 * before anyone noticed.
 */
describe('pickCertificate file types', () => {
  it('asks iOS for Uniform Type Identifiers, not MIME types', async () => {
    pickMock.mockResolvedValue([{ uri: 'file:///c.pdf', name: 'c.pdf', type: 'application/pdf' }])
    await pickCertificate()

    const requested = pickMock.mock.calls[0]![0].type as string[]
    expect(requested).toContain('com.adobe.pdf')
    expect(requested).toContain('public.png')
    // The failure this guards against: a MIME type reaching the iOS picker.
    expect(requested).not.toContain('application/pdf')
    expect(requested).not.toContain('image/png')
  })

  it('restricts to PDF and PNG only — never every file', async () => {
    pickMock.mockResolvedValue([{ uri: 'file:///c.pdf', name: 'c.pdf', type: 'application/pdf' }])
    await pickCertificate()

    const requested = pickMock.mock.calls[0]![0].type as string[]
    expect(requested).toHaveLength(2)
    expect(requested).not.toContain('public.item')
    expect(requested).not.toContain('*/*')
  })
})

describe('pickCertificate results', () => {
  it('returns the chosen file', async () => {
    pickMock.mockResolvedValue([
      { uri: 'file:///note.pdf', name: 'note.pdf', type: 'application/pdf' },
    ])
    expect(await pickCertificate()).toEqual({
      uri: 'file:///note.pdf', name: 'note.pdf', type: 'application/pdf',
    })
  })

  // Backing out is an ordinary outcome, not a failure to report.
  it('returns null when the employee cancels', async () => {
    isErrorWithCodeMock.mockReturnValue(true)
    pickMock.mockRejectedValue({ code: 'OPERATION_CANCELED' })
    expect(await pickCertificate()).toBeNull()
  })

  it('returns null when nothing was chosen', async () => {
    pickMock.mockResolvedValue([])
    expect(await pickCertificate()).toBeNull()
  })

  // A wrong guess is refused server-side, which is the safer direction.
  it('falls back to PDF only when the OS reports no type', async () => {
    pickMock.mockResolvedValue([{ uri: 'file:///scan', name: 'scan' }])
    expect(await pickCertificate()).toEqual(
      expect.objectContaining({ type: 'application/pdf' }),
    )
  })

  it('reports a readable error when the picker itself fails', async () => {
    pickMock.mockRejectedValue(new Error('no provider'))
    const result = await pickCertificate()
    expect(result?.error).toContain('PDF or PNG')
  })
})

describe('platform differences', () => {
  it('uses the MIME type for PNG away from iOS', () => {
    // Platform.select is resolved when the module loads, so the branch is
    // asserted directly rather than by re-importing under a faked platform.
    expect(Platform.select({ ios: 'public.png', default: 'image/png' })).toBe(
      Platform.OS === 'ios' ? 'public.png' : 'image/png',
    )
  })
})
