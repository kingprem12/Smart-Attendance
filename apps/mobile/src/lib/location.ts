import { Platform } from 'react-native'
import Geolocation from 'react-native-geolocation-service'
import { PERMISSIONS, RESULTS, check, request } from 'react-native-permissions'

export interface Position {
  latitude: number
  longitude: number
  /** Absent when the phone gave no usable accuracy — see `accuracyOf`. */
  accuracyMeters?: number
}

/**
 * Whole metres, or undefined when the phone gave nothing usable.
 *
 * The server flags an accuracy of zero or less as SUSPICIOUS_LOCATION, because
 * no real fix reports one. So "unknown" must never be sent as 0: a missing
 * value, or iOS's negative "invalid" marker, is left out, and a genuine
 * sub-half-metre reading rounds up to 1 rather than down to 0.
 */
const accuracyOf = (accuracy: number | undefined): number | undefined =>
  accuracy !== undefined && Number.isFinite(accuracy) && accuracy > 0
    ? Math.max(1, Math.round(accuracy))
    : undefined

export class LocationError extends Error {
  constructor(
    readonly kind: 'DENIED' | 'BLOCKED' | 'UNAVAILABLE' | 'TIMEOUT',
    message: string,
  ) {
    super(message)
  }
}

const PERMISSION = Platform.select({
  ios: PERMISSIONS.IOS.LOCATION_WHEN_IN_USE,
  android: PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION,
})!

/**
 * Asks for location permission, explaining nothing itself — the caller shows
 * the reason first (PRD requires the app to say why a permission is needed).
 *
 * BLOCKED is separated from DENIED because they need different responses: a
 * denied prompt can be asked again, a blocked one only changes in Settings.
 */
export const ensureLocationPermission = async () => {
  const current = await check(PERMISSION)
  if (current === RESULTS.GRANTED || current === RESULTS.LIMITED) return

  if (current === RESULTS.BLOCKED) {
    throw new LocationError(
      'BLOCKED',
      'Location access is turned off for this app. Enable it in Settings to record attendance.',
    )
  }
  if (current === RESULTS.UNAVAILABLE) {
    throw new LocationError('UNAVAILABLE', 'This device cannot provide a location.')
  }

  const result = await request(PERMISSION)
  if (result !== RESULTS.GRANTED && result !== RESULTS.LIMITED) {
    throw new LocationError(
      'DENIED',
      'Attendance needs your location to confirm you are at the office.',
    )
  }
}

/**
 * A single high-accuracy fix.
 *
 * High accuracy on purpose: the office geofence is a couple of hundred metres,
 * and a coarse network fix can be off by more than that — which would reject
 * someone standing inside the building.
 */
export const getCurrentPosition = (): Promise<Position> =>
  new Promise((resolve, reject) => {
    Geolocation.getCurrentPosition(
      (position) => {
        const accuracyMeters = accuracyOf(position.coords.accuracy)
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          // Omitted rather than set to undefined, so the key never reaches
          // the request body at all.
          ...(accuracyMeters !== undefined && { accuracyMeters }),
        })
      },
      (error) =>
        reject(
          new LocationError(
            error.code === 3 ? 'TIMEOUT' : 'UNAVAILABLE',
            error.code === 3
              ? 'Could not get a location in time. Move somewhere with a clearer view of the sky and try again.'
              : 'Could not get your location. Check that location services are on.',
          ),
        ),
      // maximumAge stays 0 deliberately. Reusing a recent fix would cut the
      // wait, but a fix seconds old is hundreds of metres stale at driving
      // speed — enough to punch from a car passing the office. The wait is
      // answered by telling the employee what it is for, not by trusting an
      // older position.
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    )
  })
