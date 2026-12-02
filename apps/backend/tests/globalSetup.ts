/**
 * Creates and migrates a dedicated test database before the suite runs.
 *
 * Tests previously ran against the development database and cleaned up after
 * themselves with per-run unique emails. That worked, but a failed run left
 * rows behind and it ruled out parallel execution. A separate database makes
 * the suite hermetic: it can be truncated freely without touching dev data.
 */
import { execSync } from 'node:child_process'
import { Client } from 'pg'

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL
  ?? 'postgresql://dendo:dendo@localhost:5433/postgres'
const TEST_DB = process.env.TEST_DATABASE_NAME ?? 'dendo_test'
const TEST_URL = process.env.TEST_DATABASE_URL
  ?? `postgresql://dendo:dendo@localhost:5433/${TEST_DB}?schema=public`

export default async function globalSetup() {
  const client = new Client({ connectionString: ADMIN_URL })
  await client.connect()
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [TEST_DB])
  if (rowCount === 0) {
    // Identifier cannot be parameterised; TEST_DB comes from our own config,
    // never from user input.
    await client.query(`CREATE DATABASE "${TEST_DB}"`)
  }
  await client.end()

  // `migrate deploy`, not `migrate dev`: it applies existing migrations without
  // ever prompting or generating new ones, which is what a test bootstrap wants.
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: TEST_URL },
  })

  process.env.DATABASE_URL = TEST_URL
}
