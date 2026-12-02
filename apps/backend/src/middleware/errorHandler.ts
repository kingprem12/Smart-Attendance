import type { NextFunction, Request, Response } from 'express'
import { AppError } from '../common/errors.js'
import { logger } from '../common/logger.js'

/** Consistent error envelope for every failure (TECH_STACK §78). */
export const errorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
) => {
  if (error instanceof AppError) {
    res.status(error.status).json({
      success: false,
      message: error.message,
      code: error.code,
      ...(error.errors ? { errors: error.errors } : {}),
    })
    return
  }

  // Anything unrecognised is a bug. Log it in full, but never leak internals to
  // the client — a stack trace or driver message can disclose schema details.
  logger.error({ err: error }, 'Unhandled error')
  res.status(500).json({
    success: false,
    message: 'An unexpected error occurred.',
    code: 'INTERNAL_ERROR',
  })
}

export const notFoundHandler = (_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: 'Resource not found.',
    code: 'NOT_FOUND',
  })
}
