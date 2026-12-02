process.env.NODE_ENV = 'test'
/**
 * Point every test at the dedicated test database, never the dev one.
 *
 * `connection_limit=8` is not a tuning preference, it is what keeps the suite
 * from exhausting Postgres (found 2026-10-22). Each test file gets its own
 * module registry, so each one builds TWO pools — the helper's client and the
 * app's — and Prisma sizes a pool at (cores × 2 + 1) by default. Across
 * twenty-six files, with pools from finished files not yet collected, that
 * runs past `max_connections` and the suite fails with "sorry, too many
 * clients already" in whichever file happened to be running. It looked like a
 * flake for weeks because the victim changed every run.
 *
 * Eight rather than three: `tests/teardown.ts` now closes both pools when
 * each file ends, so only a file or two is ever live, and too SMALL a pool
 * queues the parallel reads a payroll run makes until Prisma's own pool
 * timeout fires — a different random failure with the same shape.
 */
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL
  ?? 'postgresql://dendo:dendo@localhost:5433/dendo_test?schema=public&connection_limit=8'
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret'
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret'
process.env.JWT_ACCESS_TTL ??= '15m'
process.env.JWT_REFRESH_TTL ??= '30d'
