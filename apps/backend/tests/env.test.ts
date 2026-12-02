/**
 * Production configuration guards.
 *
 * Every value here has a development default that works, which is exactly what
 * makes it dangerous: a deployment that forgets one starts cleanly and fails
 * later, in production, on whichever request first needs it. These turn that
 * into a refusal at boot.
 *
 * The schema is re-imported per case because it reads process.env once, at
 * module load, on purpose.
 */
import { jest } from '@jest/globals'

const loadEnv = async (overrides: Record<string, string>) => {
  jest.resetModules()
  const original = { ...process.env }
  Object.assign(process.env, overrides)
  try {
    await import('../src/config/env.js')
    return null
  } catch (error) {
    return (error as Error).message
  } finally {
    process.env = original
  }
}

const PRODUCTION = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://user:pass@db:5432/dendo',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  STORAGE_ENDPOINT: 'https://s3.ap-south-1.amazonaws.com',
  STORAGE_BUCKET: 'dendo-prod',
  STORAGE_ACCESS_KEY: 'AKIAREAL',
  STORAGE_SECRET_KEY: 'a-real-secret',
  CORS_ORIGINS: 'https://people.dendo.example',
}

it('accepts a fully configured production environment', async () => {
  expect(await loadEnv(PRODUCTION)).toBeNull()
})

// min(1) accepted a single character, which is brute-forceable.
it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'])('refuses a short %s', async (key) => {
  const message = await loadEnv({ ...PRODUCTION, [key]: 'short' })
  expect(message).toContain('at least 32 characters')
})

it.each([
  ['STORAGE_SECRET_KEY', 'dendo-local-dev'],
  ['STORAGE_ACCESS_KEY', 'dendo'],
  ['STORAGE_BUCKET', 'dendo-dev'],
])('refuses %s left at its development default', async (key, devValue) => {
  const message = await loadEnv({ ...PRODUCTION, [key]: devValue })
  expect(message).toContain('development default')
})

// A presigned URL embeds the endpoint it was signed against, so a localhost
// value hands every client its own machine.
it('refuses storage pointed at localhost', async () => {
  const message = await loadEnv({ ...PRODUCTION, STORAGE_ENDPOINT: 'http://localhost:9010' })
  expect(message).toContain('localhost')
})

it('refuses an empty CORS list, which would block every browser request', async () => {
  const message = await loadEnv({ ...PRODUCTION, CORS_ORIGINS: '' })
  expect(message).toContain('CORS_ORIGINS')
})

it('names every problem at once rather than one per deploy attempt', async () => {
  const message = await loadEnv({
    ...PRODUCTION, JWT_ACCESS_SECRET: 'short', STORAGE_BUCKET: 'dendo-dev', CORS_ORIGINS: '',
  })
  expect(message).toContain('JWT_ACCESS_SECRET')
  expect(message).toContain('STORAGE_BUCKET')
  expect(message).toContain('CORS_ORIGINS')
})

/**
 * Development keeps working with whatever is in .env — the guards would
 * otherwise be a daily obstruction rather than a deployment check.
 */
it('leaves development alone', async () => {
  expect(await loadEnv({
    NODE_ENV: 'development', DATABASE_URL: 'postgresql://localhost/dev',
    JWT_ACCESS_SECRET: 'short', JWT_REFRESH_SECRET: 'short', CORS_ORIGINS: '',
  })).toBeNull()
})
