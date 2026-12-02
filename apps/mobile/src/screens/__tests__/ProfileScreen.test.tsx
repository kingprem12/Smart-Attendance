import React, { type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { launchImageLibrary } from 'react-native-image-picker'
import { ProfileScreen } from '@/screens/ProfileScreen'

const mockMe = jest.fn()
const mockUpload = jest.fn()
const mockUpdate = jest.fn()

jest.mock('@/features/auth/authApi', () => ({
  ...jest.requireActual('@/features/auth/authApi'),
  useMeQuery: () => mockMe(),
  useLogoutMutation: () => [jest.fn(), {}],
}))

jest.mock('@/features/profile/profileApi', () => ({
  ...jest.requireActual('@/features/profile/profileApi'),
  useUploadProfileImageMutation: () => [mockUpload, {}],
  useUpdateProfileMutation: () => [mockUpdate, {}],
}))

const pickerMock = launchImageLibrary as jest.Mock

const profile = (overrides = {}) => ({
  id: 'emp-1', employeeCode: 'DEN-0001', firstName: 'Asha', lastName: 'Nair',
  email: 'asha@dendo.local', type: 'EMPLOYEE', status: 'ACTIVE', designation: null,
  joiningDate: '2026-01-15', mobileNumber: null, profileImageId: null, profileImageUrl: null,
  emergencyName: null, emergencyRelation: null, emergencyMobile: null,
  currentDepartment: { id: 'd1', name: 'Marketing' },
  ...overrides,
})

const renderScreen = () => {
  const { store } = require('@/app/store')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return render(<ProfileScreen onSignedOut={jest.fn()} onOpenQueries={jest.fn()} onOpenBankDetails={jest.fn()} />, { wrapper })
}

const resolves = (value: unknown) => ({ unwrap: () => Promise.resolve(value) })
const rejects = (error: unknown) => ({ unwrap: () => Promise.reject(error) })

beforeEach(() => {
  jest.clearAllMocks()
  mockMe.mockReturnValue({ data: profile() })
  mockUpload.mockReturnValue(resolves({ id: 'file-1' }))
  mockUpdate.mockReturnValue(resolves(profile()))
})

it('shows initials when there is no picture yet', () => {
  renderScreen()
  expect(screen.getByText('AN')).toBeTruthy()
  expect(screen.getByText('Add a picture')).toBeTruthy()
})

it('offers to change and remove once a picture exists', () => {
  mockMe.mockReturnValue({ data: profile({ profileImageUrl: 'https://files/x.jpg' }) })
  renderScreen()
  expect(screen.getByText('Change picture')).toBeTruthy()
  expect(screen.getByText('Remove')).toBeTruthy()
  expect(screen.queryByText('AN')).toBeNull()
})

/**
 * Two steps on purpose: the upload stores the file, and the profile update is
 * what claims it. The server re-checks that the file is an image and belongs
 * to this employee, so a client that skipped the second call would simply
 * leave an orphaned upload.
 */
it('uploads the chosen photo, then attaches it to the profile', async () => {
  pickerMock.mockResolvedValue({
    assets: [{ uri: 'file:///tmp/a.jpg', fileName: 'a.jpg', type: 'image/jpeg' }],
  })
  renderScreen()
  fireEvent.press(screen.getByText('Add a picture'))

  await waitFor(() => expect(mockUpload).toHaveBeenCalledWith({
    uri: 'file:///tmp/a.jpg', name: 'a.jpg', type: 'image/jpeg',
  }))
  await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ profileImageId: 'file-1' }))
})

// A phone photo is several megabytes and this is shown at avatar size.
it('asks the picker to resize before upload', async () => {
  pickerMock.mockResolvedValue({ didCancel: true })
  renderScreen()
  fireEvent.press(screen.getByText('Add a picture'))

  await waitFor(() => expect(pickerMock).toHaveBeenCalledWith(
    expect.objectContaining({ mediaType: 'photo', maxWidth: 1024, maxHeight: 1024 }),
  ))
})

it('treats a cancelled picker as a normal outcome, not an error', async () => {
  pickerMock.mockResolvedValue({ didCancel: true })
  renderScreen()
  fireEvent.press(screen.getByText('Add a picture'))

  await waitFor(() => expect(pickerMock).toHaveBeenCalled())
  expect(mockUpload).not.toHaveBeenCalled()
  expect(screen.queryByText(/Could not/)).toBeNull()
})

// Denied photo access can only be changed in Settings, so saying "try again"
// would send the employee round a loop the OS will never reopen.
it('points at Settings when photo access is refused', async () => {
  pickerMock.mockResolvedValue({ errorCode: 'permission' })
  renderScreen()
  fireEvent.press(screen.getByText('Add a picture'))

  expect(await screen.findByText(/Settings/)).toBeTruthy()
  expect(mockUpload).not.toHaveBeenCalled()
})

it('surfaces the server refusal rather than a generic failure', async () => {
  pickerMock.mockResolvedValue({
    assets: [{ uri: 'file:///tmp/a.jpg', fileName: 'a.jpg', type: 'image/jpeg' }],
  })
  mockUpdate.mockReturnValue(rejects({ data: { message: 'That file was not uploaded as a profile image.' } }))
  renderScreen()
  fireEvent.press(screen.getByText('Add a picture'))

  expect(await screen.findByText('That file was not uploaded as a profile image.')).toBeTruthy()
})

it('sends an explicit null to clear the picture', async () => {
  mockMe.mockReturnValue({ data: profile({ profileImageUrl: 'https://files/x.jpg' }) })
  const { Alert } = require('react-native')
  jest.spyOn(Alert, 'alert').mockImplementation((...args: unknown[]) => {
    const buttons = args[2] as { text: string; onPress?: () => void }[]
    buttons.find((b) => b.text === 'Remove')?.onPress?.()
  })
  mockUpdate.mockReturnValue(resolves(profile()))

  renderScreen()
  fireEvent.press(screen.getByText('Remove'))

  await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ profileImageId: null }))
})
