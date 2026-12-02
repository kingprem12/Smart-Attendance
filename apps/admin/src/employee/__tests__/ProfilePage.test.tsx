import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The employee's profile on the website (2026-10-12).
 *
 * PRD §13 and §14 split this in two: four fields plus a blood group and
 * picture are the employee's, and everything else is HR's. The server's schema
 * is strict, so sending an admin-controlled field is REFUSED rather than
 * dropped — which makes "what the form sends" the thing worth asserting, and
 * an editable-looking box for an HR field a box whose save always fails.
 */

const profile = vi.fn()
const updateProfile = vi.fn()
const uploadFile = vi.fn()
const bankDetail = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyProfileQuery: () => profile(),
  useUpdateMyProfileMutation: () => [updateProfile, { isLoading: false }],
  useUploadFileMutation: () => [uploadFile, { isLoading: false }],
  useMyBankDetailQuery: () => bankDetail(),
  useSubmitMyBankDetailMutation: () => [vi.fn(), { isLoading: false }],
}))

const { ProfilePage } = await import('../pages/ProfilePage')

const ME = {
  id: 'e1', employeeCode: 'DEN-0001', firstName: 'Asha', lastName: 'Nair',
  email: 'asha@dendo.local', type: 'EMPLOYEE', status: 'ACTIVE', designation: 'Engineer',
  joiningDate: '2026-01-15', mobileNumber: '9000000000', profileImageId: null,
  profileImageUrl: null, bloodGroup: 'O+', emergencyName: 'Ravi Nair',
  emergencyRelation: 'Brother', emergencyMobile: '9111111111',
  currentDepartment: { id: 'd1', name: 'Tech' },
}

beforeEach(() => {
  vi.clearAllMocks()
  profile.mockReturnValue({ data: ME, isLoading: false, isError: false, refetch: vi.fn() })
  bankDetail.mockReturnValue({ data: null, isLoading: false })
  updateProfile.mockReturnValue({ unwrap: async () => ME })
  uploadFile.mockReturnValue({ unwrap: async () => ({ id: 'file-1' }) })
})

describe('ProfilePage — what the employee may change', () => {
  it('sends only the fields PRD §13 makes theirs', async () => {
    const user = userEvent.setup()
    render(<ProfilePage />)

    const mobile = screen.getByLabelText('Mobile number')
    await user.clear(mobile)
    await user.type(mobile, '9222222222')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1))
    const sent = updateProfile.mock.calls[0]![0] as Record<string, unknown>
    expect(sent).toEqual({
      mobileNumber: '9222222222',
      bloodGroup: 'O+',
      emergencyName: 'Ravi Nair',
      emergencyRelation: 'Brother',
      emergencyMobile: '9111111111',
    })
    // The strict schema refuses these outright, so they must never be sent.
    for (const forbidden of ['email', 'password', 'departmentId', 'designation', 'joiningDate']) {
      expect(sent).not.toHaveProperty(forbidden)
    }
  })

  it('offers no control for anything HR owns', () => {
    render(<ProfilePage />)
    expect(screen.getByText('asha@dendo.local')).toBeInTheDocument()
    // Shown as text, with no box to type in and no password field anywhere.
    expect(screen.queryByLabelText(/sign-in email/i)).toBeNull()
    expect(screen.queryByLabelText(/password/i)).toBeNull()
    expect(screen.queryByLabelText(/department/i)).toBeNull()
  })

  it('clears the blood group as null rather than an empty string', async () => {
    const user = userEvent.setup()
    render(<ProfilePage />)

    await user.selectOptions(screen.getByLabelText('Blood group'), '')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ bloodGroup: null }),
    ))
  })

  it('offers only the eight blood groups', () => {
    render(<ProfilePage />)
    const options = Array.from(screen.getByLabelText('Blood group').querySelectorAll('option'))
      .map((option) => option.textContent)
    expect(options).toEqual(['Not set', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
  })

  it('saves the emergency contact', async () => {
    const user = userEvent.setup()
    render(<ProfilePage />)

    const name = screen.getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'Meera Nair')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ emergencyName: 'Meera Nair' }),
    ))
  })

  it('shows the server’s reason when a save is refused', async () => {
    updateProfile.mockReturnValue({
      unwrap: async () => { throw { status: 422, data: { code: 'VALIDATION_FAILED', message: 'Mobile number is too long.' } } },
    })
    const user = userEvent.setup()
    render(<ProfilePage />)

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Mobile number is too long.')).toBeInTheDocument()
  })
})

/**
 * Two calls, not one: the file is stored, then its id attaches it. The server
 * re-checks ownership and type on the second, so nobody can set someone
 * else's picture or point an avatar at a medical certificate.
 */
describe('ProfilePage — the picture', () => {
  it('uploads with the PROFILE_IMAGE purpose, then attaches the id', async () => {
    const user = userEvent.setup()
    render(<ProfilePage />)

    await user.upload(
      screen.getByLabelText('Change photo'),
      new File(['x'], 'me.png', { type: 'image/png' }),
    )

    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1))
    expect(uploadFile.mock.calls[0]![0]).toMatchObject({ purpose: 'PROFILE_IMAGE' })
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ profileImageId: 'file-1' }))
  })

  it('does not attach anything when the upload is refused', async () => {
    uploadFile.mockReturnValue({
      unwrap: async () => { throw { status: 422, data: { code: 'FILE_TOO_LARGE', message: 'That image is larger than the 15 MB limit.' } } },
    })
    const user = userEvent.setup()
    render(<ProfilePage />)

    await user.upload(
      screen.getByLabelText('Change photo'),
      new File(['x'], 'me.png', { type: 'image/png' }),
    )

    expect(await screen.findByText(/larger than the 15 MB limit/)).toBeInTheDocument()
    // Attaching an id the upload never returned would point the avatar at
    // nothing.
    expect(updateProfile).not.toHaveBeenCalled()
  })

  // The file box accepts only PNG and JPEG, so the browser filters the rest
  // before anything is sent.
  it('does not even send a file type it will not take', async () => {
    const user = userEvent.setup()
    render(<ProfilePage />)

    await user.upload(
      screen.getByLabelText('Change photo'),
      new File(['x'], 'me.gif', { type: 'image/gif' }),
    )

    expect(uploadFile).not.toHaveBeenCalled()
  })
})
