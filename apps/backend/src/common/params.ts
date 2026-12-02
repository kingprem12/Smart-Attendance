import type { Request } from 'express'
import { unprocessable } from './errors.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-9a-f][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Express types a route param as `string | string[]`. Reading it through this
 * helper keeps the narrowing in one place and rejects the array form outright
 * rather than silently using the first element.
 */
export const pathParam = (req: Request, name: string): string => {
  const value = req.params[name]
  if (typeof value !== 'string' || value.length === 0) {
    throw unprocessable('INVALID_PATH_PARAMETER', `Missing or invalid path parameter: ${name}`)
  }
  return value
}

/**
 * Same, but validates the UUID shape.
 *
 * Without this a malformed id reaches Prisma, which throws a driver error that
 * surfaces as a 500 — an input mistake reported as a server fault, and one that
 * leaks a database-layer message into the logs for what is really a bad request.
 */
export const uuidParam = (req: Request, name: string): string => {
  const value = pathParam(req, name)
  if (!UUID.test(value)) {
    throw unprocessable('INVALID_PATH_PARAMETER', `${name} must be a valid identifier.`)
  }
  return value
}
