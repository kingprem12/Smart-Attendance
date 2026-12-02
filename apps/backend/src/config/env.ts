import { z } from 'zod'

/**
 * Environment is validated once, at startup, so a misconfigured deployment
 * fails immediately and loudly rather than at the first request that happens to
 * need the missing value (TECH_STACK §59).
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(1),
  JWT_REFRESH_SECRET: z.string().min(1),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('30d'),
  CORS_ORIGINS: z.string().default(''),
  STORAGE_ENDPOINT: z.string().default('http://localhost:9010'),
  /**
   * The endpoint a CLIENT resolves, which is not always the one the server
   * uses. Presigned URLs are handed to a browser or a phone, so signing them
   * against an internal address gives a phone `localhost` — itself — and the
   * image silently fails to load.
   *
   * Locally this is the developer machine's LAN address; in production it is
   * the public S3 or CDN hostname while the server may still talk to a VPC
   * endpoint. Defaults to STORAGE_ENDPOINT, which is correct for a browser on
   * the same machine.
   */
  STORAGE_PUBLIC_ENDPOINT: z.string().optional(),
  STORAGE_BUCKET: z.string().default('dendo-dev'),
  STORAGE_ACCESS_KEY: z.string().default('dendo'),
  STORAGE_SECRET_KEY: z.string().default('dendo-local-dev'),
  STORAGE_REGION: z.string().default('us-east-1'),
  /**
   * Firebase service account for sending push — the JSON itself, or a path to
   * it. Validated here rather than read straight from `process.env` so a typo
   * is caught at startup like everything else; push is the one subsystem whose
   * failure mode is silence, so it is the last one that should be able to
   * misconfigure itself quietly.
   */
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
})
  /**
   * Production-only checks. Development keeps working with whatever is in
   * `.env`, while a deployment that would be insecure or broken fails at boot
   * rather than at the first request that needs the value.
   */
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== 'production') return

    // A short secret is brute-forceable, and `min(1)` accepted one character.
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      if (value[key].length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: 'must be at least 32 characters in production',
        })
      }
    }

    // Every one of these has a development default that would otherwise ship.
    const devDefaults: [keyof typeof value, string][] = [
      ['STORAGE_SECRET_KEY', 'dendo-local-dev'],
      ['STORAGE_ACCESS_KEY', 'dendo'],
      ['STORAGE_BUCKET', 'dendo-dev'],
    ]
    for (const [key, devValue] of devDefaults) {
      if (value[key] === devValue) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: 'is still the development default',
        })
      }
    }

    if (value.STORAGE_ENDPOINT.includes('localhost')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STORAGE_ENDPOINT'],
        message: 'points at localhost',
      })
    }

    const origins = value.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    if (origins.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGINS'],
        message: 'must list the panel origin; an empty list blocks every browser request',
      })
    }
  })

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ')
  throw new Error(`Invalid environment configuration:\n  ${detail}`)
}

export const env = {
  ...parsed.data,
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
  isProduction: parsed.data.NODE_ENV === 'production',
}
