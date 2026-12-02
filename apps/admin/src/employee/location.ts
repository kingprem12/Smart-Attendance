import type { Coordinates } from './employeeApi'

/**
 * The browser's position, for a punch — asked for only when the geofence
 * setting is on.
 *
 * The same four failures the mobile app separates, because each needs a
 * different response from the employee.
 */
export class LocationError extends Error {
  readonly kind: 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT'

  constructor(kind: 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT', message: string) {
    super(message)
    this.kind = kind
  }
}

export const getCurrentPosition = (): Promise<Coordinates> =>
  new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new LocationError('UNAVAILABLE', 'This browser cannot provide a location.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const accuracy = position.coords.accuracy
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          // Left out unless the browser reports a usable one: the server flags
          // an accuracy of zero as something no real device produces.
          ...(Number.isFinite(accuracy) && accuracy > 0
            ? { accuracyMeters: Math.max(1, Math.round(accuracy)) }
            : {}),
        })
      },
      (error) => {
        // A browser does not re-prompt once location has been blocked for the
        // site, so the message says where to change it rather than "try again".
        if (error.code === error.PERMISSION_DENIED) {
          reject(new LocationError(
            'DENIED',
            'Location access is blocked for this site. Allow it in your browser’s site settings to record attendance.',
          ))
        } else if (error.code === error.TIMEOUT) {
          reject(new LocationError('TIMEOUT', 'Could not get a location in time. Try again.'))
        } else {
          reject(new LocationError('UNAVAILABLE', 'Could not get your location. Check that location services are on.'))
        }
      },
      // A fresh fix, as in the app: a cached one could be from somewhere else.
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    )
  })
