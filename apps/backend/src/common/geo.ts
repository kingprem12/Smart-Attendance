/**
 * Great-circle distance between two coordinates, in metres.
 *
 * The geofence decision is made here, on the server, never on the device
 * (TECH_STACK §56) — a client that decided its own distance could check in from
 * anywhere.
 *
 * Haversine on a spherical earth is accurate to roughly 0.5% , which at a
 * 200 m radius is about a metre — far inside consumer GPS error, so a more
 * elaborate ellipsoidal formula would add precision the input does not have.
 */
const EARTH_RADIUS_METRES = 6_371_000

const toRadians = (degrees: number) => (degrees * Math.PI) / 180

export const distanceMetres = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number => {
  const dLat = toRadians(to.latitude - from.latitude)
  const dLon = toRadians(to.longitude - from.longitude)
  const lat1 = toRadians(from.latitude)
  const lat2 = toRadians(to.latitude)

  const a =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  return Math.round(2 * EARTH_RADIUS_METRES * Math.asin(Math.sqrt(a)))
}

export const isWithinRadius = (
  point: { latitude: number; longitude: number },
  centre: { latitude: number; longitude: number },
  radiusMetres: number,
) => distanceMetres(point, centre) <= radiusMetres
