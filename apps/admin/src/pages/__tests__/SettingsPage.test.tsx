import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, beforeEach } from 'vitest'

/**
 * Same lesson as AttendanceFlagsPage: assert what the form SENDS.
 *
 * These settings decide whether attendance is enforced at all, and the failure
 * mode is silent in both directions — a checkbox read wrongly leaves a control
 * off that an admin believes is on, and a mis-split range list locks the
 * office out. Neither shows up in a render assertion.
 */

const updateSettings = vi.fn()
const settingsQuery = vi.fn()
const uploadLogo = vi.fn()
const clearLogo = vi.fn()

vi.mock('@/features/settings/settingsApi', async () => ({
  ...(await vi.importActual<object>('@/features/settings/settingsApi')),
  useSettingsQuery: () => settingsQuery(),
  useUpdateSettingsMutation: () => [updateSettings, { isLoading: false }],
}))

vi.mock('@/features/auth/useRole', () => ({ useRole: () => ({ isSuperAdmin: true }) }))

// The shared setup mocks branding for every file; this one needs its own
// handles on the two mutations.
vi.mock('@/features/branding/brandingApi', async () => ({
  ...(await vi.importActual<object>('@/features/branding/brandingApi')),
  useBrandingQuery: () => ({ data: { logoUrl: null }, isLoading: false }),
  useUploadLogoMutation: () => [uploadLogo, { isLoading: false }],
  useClearLogoMutation: () => [clearLogo, { isLoading: false }],
}))

const { SettingsPage } = await import('@/pages/SettingsPage')

const SETTINGS = {
  organizationTimezone: 'Asia/Kolkata',
  forgotCheckoutReminderDelayMinutes: 60,
  casualLeaveMaxRequestDays: 7,
  casualLeaveMonthlyAccrual: 1,
  medicalCertificateMaxSizeMb: 10,
  medicalCertificateAllowedTypes: ['application/pdf'],
  medicalCertificateRetentionDays: 365,
  attendanceGeofenceEnabled: true,
  attendanceIpCheckEnabled: false,
  attendanceAllowedIpRanges: [] as string[],
  loginMaxFailuresPerAddress: 10,
  loginAddressWindowMinutes: 15,
  loginMaxFailuresPerAccount: 5,
  loginAccountLockMinutes: 15,
  payslipCompanyName: 'DENDO',
  payslipCompanyAddress: '',
  payslipFooterNote: '',
  reimbursementReceiptRequiredAbove: 100,
}

beforeEach(() => {
  vi.clearAllMocks()
  updateSettings.mockReturnValue({ unwrap: async () => SETTINGS })
  uploadLogo.mockReturnValue({ unwrap: async () => ({ logoUrl: '/api/v1/branding/logo/x', fileName: 'dendo.png' }) })
  clearLogo.mockReturnValue({ unwrap: async () => ({ logoUrl: null }) })
  settingsQuery.mockReturnValue({
    data: SETTINGS, isLoading: false, isError: false, refetch: vi.fn(),
  })
})

const save = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: /save settings/i }))
  await waitFor(() => expect(updateSettings).toHaveBeenCalled())
  return updateSettings.mock.calls[0]![0] as Record<string, unknown>
}

describe('SettingsPage — attendance security', () => {
  it('sends the toggles as booleans, not as the checkbox "on"', async () => {
    const user = userEvent.setup()
    render(<SettingsPage />)

    await user.click(screen.getByRole('checkbox', { name: /inside the office radius/i }))
    await user.click(screen.getByRole('checkbox', { name: /from the office network/i }))

    const body = await save(user)
    expect(body.attendanceGeofenceEnabled).toBe(false)
    expect(body.attendanceIpCheckEnabled).toBe(true)
  })

  it('splits the address list on newlines and commas, and trims', async () => {
    // People paste these out of a router page or an ISP email. The separator
    // they arrive with is not worth a validation error, but a list that keeps
    // the whitespace is a list that matches nothing.
    const user = userEvent.setup()
    render(<SettingsPage />)

    await user.type(
      screen.getByLabelText(/office addresses/i),
      '203.0.113.7, 198.51.100.0/24{enter}  2001:db8::/32  ',
    )

    const body = await save(user)
    expect(body.attendanceAllowedIpRanges).toEqual([
      '203.0.113.7', '198.51.100.0/24', '2001:db8::/32',
    ])
  })

  it('sends an empty list rather than a blank entry when cleared', async () => {
    // [''] would fail validation server-side and read to the admin as a bug in
    // the page rather than as an empty field.
    const user = userEvent.setup()
    render(<SettingsPage />)

    const body = await save(user)
    expect(body.attendanceAllowedIpRanges).toEqual([])
  })

  it('round-trips existing ranges back into the field', async () => {
    settingsQuery.mockReturnValue({
      data: { ...SETTINGS, attendanceAllowedIpRanges: ['203.0.113.0/24', '198.51.100.7'] },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    render(<SettingsPage />)

    expect(screen.getByLabelText(/office addresses/i)).toHaveValue(
      '203.0.113.0/24\n198.51.100.7',
    )
  })
})

describe('SettingsPage — sign-in security', () => {
  it('sends the limits as numbers, changed and unchanged alike', async () => {
    const user = userEvent.setup()
    render(<SettingsPage />)

    const perAddress = screen.getByLabelText('Failed attempts allowed from one address')
    await user.clear(perAddress)
    await user.type(perAddress, '40')

    const sent = await save(user)
    expect(sent.loginMaxFailuresPerAddress).toBe(40)
    expect(sent.loginAddressWindowMinutes).toBe(15)
    expect(sent.loginMaxFailuresPerAccount).toBe(5)
    expect(sent.loginAccountLockMinutes).toBe(15)
  })
})

/**
 * The letterhead (2026-10-16).
 *
 * DENDO's address belongs to DENDO, not to the code, so it is a setting. The
 * failure to guard against is the blank one: an address cleared here must
 * reach the server as an empty string, because that is what tells the payslip
 * to leave the line off rather than print an empty one.
 */
describe('SettingsPage — payslip letterhead', () => {
  it('sends the name, address and closing note as typed', async () => {
    const user = userEvent.setup()
    render(<SettingsPage />)

    await user.type(
      screen.getByLabelText('Registered address'),
      '123 Example Street\nTiruppur, Tamil Nadu 641601',
    )
    await user.type(
      screen.getByLabelText('Closing note'),
      'Raise any query with HR within 7 days.',
    )

    const sent = await save(user)
    expect(sent.payslipCompanyName).toBe('DENDO')
    // Printed exactly as typed, line breaks and all.
    expect(sent.payslipCompanyAddress).toBe('123 Example Street\nTiruppur, Tamil Nadu 641601')
    expect(sent.payslipFooterNote).toBe('Raise any query with HR within 7 days.')
  })

  it('sends an empty string when the address is cleared, not undefined', async () => {
    const user = userEvent.setup()
    settingsQuery.mockReturnValue({
      data: { ...SETTINGS, payslipCompanyAddress: 'Old address' },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    render(<SettingsPage />)

    await user.clear(screen.getByLabelText('Registered address'))
    const sent = await save(user)

    expect(sent).toHaveProperty('payslipCompanyAddress')
    expect(sent.payslipCompanyAddress).toBe('')
  })

  it('trims surrounding whitespace rather than printing it', async () => {
    const user = userEvent.setup()
    render(<SettingsPage />)

    await user.type(screen.getByLabelText('Registered address'), '   Tiruppur   ')
    const sent = await save(user)
    expect(sent.payslipCompanyAddress).toBe('Tiruppur')
  })

  it('sends the bill threshold as a number', async () => {
    const user = userEvent.setup()
    render(<SettingsPage />)

    const field = screen.getByLabelText('A bill is required above (₹)')
    await user.clear(field)
    await user.type(field, '250')

    const sent = await save(user)
    expect(sent.reimbursementReceiptRequiredAbove).toBe(250)
  })

  it('shows the fields read-only to an HR Admin', async () => {
    vi.resetModules()
    vi.doMock('@/features/auth/useRole', () => ({ useRole: () => ({ isSuperAdmin: false }) }))
    const { SettingsPage: ReadOnly } = await import('@/pages/SettingsPage')
    render(<ReadOnly />)

    expect(screen.getByLabelText('Registered address')).toBeDisabled()
    expect(screen.queryByRole('button', { name: /save settings/i })).not.toBeInTheDocument()
    vi.doUnmock('@/features/auth/useRole')
  })
})

/**
 * Uploading the logo (DENDO, 2026-10-16).
 *
 * Its own card with its own buttons, not a field in the big form: it takes
 * effect the moment it is chosen, and it changes the panel, the employee
 * website, every payslip and the browser tab at once.
 */
describe('SettingsPage — logo', () => {
  it('says where the logo is used, so nobody changes it by surprise', () => {
    render(<SettingsPage />)
    expect(
      screen.getByText(/Used in the Admin Panel, on the employee website, on every payslip/),
    ).toBeInTheDocument()
  })

  it('uploads the chosen file straight away', async () => {
    const user = userEvent.setup()
    render(<SettingsPage />)

    const file = new File(['png'], 'dendo.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText('Upload a new logo'), file)

    await waitFor(() => expect(uploadLogo).toHaveBeenCalledWith(file))
    // Not bundled into the settings form — that saves fifteen other values.
    expect(updateSettings).not.toHaveBeenCalled()
  })

  // SVG is refused by the server; the picker should not offer it either.
  it('offers only the formats the server accepts', () => {
    render(<SettingsPage />)
    expect(screen.getByLabelText('Upload a new logo')).toHaveAttribute(
      'accept',
      'image/png,image/jpeg,image/webp',
    )
  })

  it('offers Remove only once something has been uploaded', () => {
    render(<SettingsPage />)
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('shows the server’s reason when an upload is refused', async () => {
    const user = userEvent.setup()
    uploadLogo.mockReturnValue({
      unwrap: async () => {
        throw { status: 415, data: { message: 'Allowed types: image/png, image/jpeg, image/webp.', code: 'UNSUPPORTED_FILE_TYPE' } }
      },
    })
    render(<SettingsPage />)

    await user.upload(
      screen.getByLabelText('Upload a new logo'),
      new File(['x'], 'logo.png', { type: 'image/png' }),
    )
    await waitFor(() =>
      expect(
        screen.getByText('Allowed types: image/png, image/jpeg, image/webp.'),
      ).toBeInTheDocument(),
    )
  })

  it('tells an HR Admin it is not theirs to change', async () => {
    vi.resetModules()
    vi.doMock('@/features/auth/useRole', () => ({ useRole: () => ({ isSuperAdmin: false }) }))
    const { SettingsPage: ReadOnly } = await import('@/pages/SettingsPage')
    render(<ReadOnly />)

    expect(screen.getByText('Only a Super Admin can change the logo.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Upload a new logo')).not.toBeInTheDocument()
    vi.doUnmock('@/features/auth/useRole')
  })
})
