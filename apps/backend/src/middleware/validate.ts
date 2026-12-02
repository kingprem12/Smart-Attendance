import type { NextFunction, Request, Response } from 'express'
import { ZodError, type ZodType } from 'zod'
import { unprocessable } from '../common/errors.js'

type Source = 'body' | 'query' | 'params'

/**
 * Backend validation is authoritative. A client having passed its own Zod
 * checks means nothing here (TECH_STACK §48).
 */
export const validate =
  (schema: ZodType, source: Source = 'body') =>
  (req: Request, _res: Response, next: NextFunction) => {
    try {
      const parsed = schema.parse(req[source])
      // Replacing the source with the PARSED value matters: it strips unknown
      // keys, so a field the schema does not declare can never reach a service
      // and be written by accident.
      if (source === 'body') req.body = parsed
      else Object.defineProperty(req, source, { value: parsed, writable: true })
      next()
    } catch (error) {
      if (error instanceof ZodError) {
        next(
          unprocessable(
            'VALIDATION_FAILED',
            'The request could not be processed.',
            error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
          ),
        )
        return
      }
      next(error)
    }
  }
