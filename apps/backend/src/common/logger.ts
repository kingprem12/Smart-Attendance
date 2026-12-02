import pino from 'pino'
import { env } from '../config/env.js'

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  /**
   * Credentials and tokens must never reach the logs (TECH_STACK §51).
   * Redaction lives here rather than at call sites so it cannot be forgotten.
   */
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.passwordHash',
      '*.refreshToken',
      '*.accessToken',
      '*.tokenHash',
    ],
    censor: '[redacted]',
  },
})
