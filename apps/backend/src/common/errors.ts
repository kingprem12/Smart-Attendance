/**
 * Every failure the API returns deliberately carries a stable `code` that
 * clients branch on, separate from the human-readable message (TECH_STACK §78).
 * Messages are free to change wording; codes are a contract.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors?: { field: string; message: string }[],
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export const unauthorized = (code = 'UNAUTHORIZED', message = 'Authentication required.') =>
  new AppError(401, code, message)

export const forbidden = (code = 'FORBIDDEN', message = 'You are not permitted to perform this action.') =>
  new AppError(403, code, message)

export const notFound = (code = 'NOT_FOUND', message = 'Resource not found.') =>
  new AppError(404, code, message)

export const conflict = (code: string, message: string) => new AppError(409, code, message)

export const tooManyRequests = (code: string, message: string) => new AppError(429, code, message)

export const unprocessable = (
  code: string,
  message: string,
  errors?: { field: string; message: string }[],
) => new AppError(422, code, message, errors)
