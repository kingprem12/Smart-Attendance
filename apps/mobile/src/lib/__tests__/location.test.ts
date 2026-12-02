import { check, request, RESULTS } from 'react-native-permissions'
import Geolocation from 'react-native-geolocation-service'
import { LocationError, ensureLocationPermission, getCurrentPosition } from '@/lib/location'

const checkMock = check as jest.Mock
const requestMock = request as jest.Mock
const getCurrentPositionMock = Geolocation.getCurrentPosition as jest.Mock

beforeEach(() => jest.clearAllMocks())

describe('ensureLocationPermission', () => {
  it('does not prompt again when permission is already granted', async () => {
    checkMock.mockResolvedValue(RESULTS.GRANTED)
    await expect(ensureLocationPermission()).resolves.toBeUndefined()
    expect(requestMock).not.toHaveBeenCalled()
  })

  it('accepts LIMITED, which iOS returns for approximate location', async () => {
    checkMock.mockResolvedValue(RESULTS.LIMITED)
    await expect(ensureLocationPermission()).resolves.toBeUndefined()
    expect(requestMock).not.toHaveBeenCalled()
  })

  // BLOCKED and DENIED must stay distinct: re-prompting a blocked permission
  // silently does nothing, so the employee would tap check-in forever.
  it('reports BLOCKED without prompting, and points at Settings', async () => {
    checkMock.mockResolvedValue(RESULTS.BLOCKED)
    await expect(ensureLocationPermission()).rejects.toMatchObject({
      kind: 'BLOCKED',
      message: expect.stringContaining('Settings'),
    })
    expect(requestMock).not.toHaveBeenCalled()
  })

  it('prompts when denied, and succeeds if the employee then allows it', async () => {
    checkMock.mockResolvedValue(RESULTS.DENIED)
    requestMock.mockResolvedValue(RESULTS.GRANTED)
    await expect(ensureLocationPermission()).resolves.toBeUndefined()
    expect(requestMock).toHaveBeenCalledTimes(1)
  })

  it('reports DENIED when the employee refuses the prompt', async () => {
    checkMock.mockResolvedValue(RESULTS.DENIED)
    requestMock.mockResolvedValue(RESULTS.DENIED)
    await expect(ensureLocationPermission()).rejects.toMatchObject({ kind: 'DENIED' })
  })

  it('reports UNAVAILABLE on a device with no location hardware', async () => {
    checkMock.mockResolvedValue(RESULTS.UNAVAILABLE)
    await expect(ensureLocationPermission()).rejects.toMatchObject({ kind: 'UNAVAILABLE' })
    expect(requestMock).not.toHaveBeenCalled()
  })
})

describe('getCurrentPosition', () => {
  it('asks for a high-accuracy fix with no cached position', async () => {
    getCurrentPositionMock.mockImplementation((onSuccess: (p: unknown) => void) =>
      onSuccess({ coords: { latitude: 12.9158, longitude: 77.6165, accuracy: 8.4 } }),
    )
    await getCurrentPosition()
    // A coarse or cached fix can be further out than the office radius, which
    // would reject someone standing inside the building.
    expect(getCurrentPositionMock).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ enableHighAccuracy: true, maximumAge: 0 }),
    )
  })

  it('rounds accuracy to whole metres', async () => {
    getCurrentPositionMock.mockImplementation((onSuccess: (p: unknown) => void) =>
      onSuccess({ coords: { latitude: 12.9158, longitude: 77.6165, accuracy: 8.4 } }),
    )
    await expect(getCurrentPosition()).resolves.toEqual({
      latitude: 12.9158, longitude: 77.6165, accuracyMeters: 8,
    })
  })

  // The server flags an accuracy of zero or less as SUSPICIOUS_LOCATION, since
  // no real fix reports it. Sending 0 for "the phone didn't say" turned honest
  // punches into fraud flags, so an unknown accuracy is left out entirely.
  const fixWith = (accuracy?: number) =>
    getCurrentPositionMock.mockImplementation((onSuccess: (p: unknown) => void) =>
      onSuccess({ coords: { latitude: 12.9158, longitude: 77.6165, accuracy } }),
    )

  it('leaves accuracy out when the phone does not report one', async () => {
    fixWith(undefined)
    const position = await getCurrentPosition()
    expect(position).not.toHaveProperty('accuracyMeters')
    expect(JSON.stringify(position)).not.toContain('accuracyMeters')
  })

  it('leaves accuracy out when it is negative, which iOS uses for "invalid"', async () => {
    fixWith(-1)
    expect(await getCurrentPosition()).not.toHaveProperty('accuracyMeters')
  })

  it('rounds a sub-half-metre accuracy up to 1, never down to 0', async () => {
    fixWith(0.3)
    expect(await getCurrentPosition()).toMatchObject({ accuracyMeters: 1 })
  })

  // Code 3 is the timeout; anything else is treated as the service being off,
  // which is the message the Android emulator produced when Location Accuracy
  // was declined.
  it('distinguishes a timeout from an unavailable service', async () => {
    getCurrentPositionMock.mockImplementation(
      (_ok: unknown, onError: (e: unknown) => void) => onError({ code: 3 }),
    )
    await expect(getCurrentPosition()).rejects.toMatchObject({ kind: 'TIMEOUT' })

    getCurrentPositionMock.mockImplementation(
      (_ok: unknown, onError: (e: unknown) => void) => onError({ code: 2 }),
    )
    await expect(getCurrentPosition()).rejects.toMatchObject({ kind: 'UNAVAILABLE' })
  })

  it('rejects with a LocationError, so callers can branch on kind', async () => {
    getCurrentPositionMock.mockImplementation(
      (_ok: unknown, onError: (e: unknown) => void) => onError({ code: 1 }),
    )
    await expect(getCurrentPosition()).rejects.toBeInstanceOf(LocationError)
  })
})
