import { PrismaClient } from '@prisma/client'

export const prisma = new PrismaClient()

/**
 * Empties every table between test files.
 *
 * TRUNCATE ... CASCADE rather than per-model deleteMany: it ignores foreign-key
 * ordering, so adding a model never breaks the teardown, and it is far faster.
 * `_prisma_migrations` is preserved — dropping it would make Prisma think the
 * database is unmigrated.
 */
export const resetDatabase = async () => {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`

  if (tables.length === 0) return
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ')

  // TRUNCATE needs an ACCESS EXCLUSIVE lock on every table. Jest gives each
  // test file its own module registry, so each file builds its own Prisma
  // connection pool — and a previous file's pool may not have finished closing
  // when the next file's beforeAll runs. The truncate then blocks behind it and
  // eventually fails, taking the whole file's setup with it and surfacing as a
  // confusing downstream error rather than a lock problem.
  //
  // A short lock_timeout plus a retry turns that from an intermittent failure
  // into a brief wait.
  let lastError: unknown
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await prisma.$transaction([
        prisma.$executeRawUnsafe(`SET LOCAL lock_timeout = '4s'`),
        prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`),
      ])
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, attempt * 250))
    }
  }
  if (lastError) throw lastError

  // employee_code_seq is a standalone sequence, so RESTART IDENTITY does not
  // touch it. Reset it too, or codes drift upward across runs and assertions
  // about specific codes become order-dependent.
  await prisma.$executeRawUnsafe(`ALTER SEQUENCE employee_code_seq RESTART WITH 1`)
}

export const nextEmployeeCode = async () => {
  const rows = await prisma.$queryRaw<{ code: string }[]>`
    SELECT 'DEN-' || lpad(nextval('employee_code_seq')::text, 4, '0') AS code`
  return rows[0]!.code
}
