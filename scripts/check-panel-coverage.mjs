#!/usr/bin/env node
/**
 * Fails if an admin-facing API endpoint has no caller in the admin panel.
 *
 * This check exists because several were missed: the whole performance module,
 * office location configuration (without which nobody can check in at all),
 * notifications, company events, and opening a medical certificate. Each was
 * fully built in the backend and simply unreachable from the UI — the kind of
 * gap that no test catches, because both halves work in isolation.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// fileURLToPath, not .pathname: on Windows the latter yields '/D:/repo', which
// join() then resolves against the cwd into 'D:\D:\repo' and every read fails.
const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Employee-facing endpoints. These belong in the mobile app, not the panel. */
const EMPLOYEE_ONLY = new Set([
  '/attendance/break/in', '/attendance/break/out', '/attendance/check-in',
  '/attendance/check-out', '/attendance/me', '/auth/employee/login',
  '/dashboard/me', '/me/profile', '/files',
  '/leaves/{requestId}/cancel', '/permissions/{requestId}/cancel',
  '/wfh/{requestId}/cancel', '/queries/{queryId}/reopen-requests',
  '/tasks/{taskId}/subtasks', '/tasks/{taskId}/time-entries',
  '/tasks/{taskId}/subtasks/{subtaskId}', '/notifications/device-tokens',
  // The employee submits their own bank details from the app. HR reads and
  // amends them from /employees/{employeeId}/bank-detail, which is NOT listed
  // here — that one must have an admin screen.
  '/me/bank-detail',
  // Superseded by POST /auth/login, which the one login page uses for admins
  // and employees alike (2026-10-12). Kept on the server so a panel tab that
  // was open across the deploy can still sign in with the page it already has;
  // it shares the same failed-attempt limits. Remove it from the API and from
  // here together, once no such tab can still exist.
  '/auth/admin/login',
])

/**
 * Endpoints the panel reaches without fetching them.
 *
 * The logo is rendered as an `<img src>` built from what `GET /branding`
 * returned, so there is no `url:` or `fetch(` anywhere for this scanner to
 * find — it is used on nearly every screen and would still look unreachable
 * (2026-10-16). Listed separately from EMPLOYEE_ONLY, which means something
 * quite different.
 */
const REACHED_AS_ASSET = new Set([
  '/branding/logo/{fileId}',
  '/branding/logo',
  // The journal entry's CSV is a download link on the payroll run page: the
  // panel points the browser at the URL rather than fetching it, so no RTK
  // Query endpoint mentions it (2026-10-22).
  '/payroll/runs/{runId}/journal-entry.csv',
])

const spec = new Set()
let currentPath = null
for (const line of readFileSync(join(ROOT, 'docs/openapi.yaml'), 'utf8').split('\n')) {
  const p = line.match(/^ {2}(\/[^:]*):\s*$/)
  if (p) { currentPath = p[1]; continue }
  const m = line.match(/^ {4}(get|post|patch|put|delete):\s*$/)
  if (m && currentPath) spec.add(`${m[1].toUpperCase()} ${currentPath}`)
}

const walk = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })

const used = new Set()
for (const file of walk(join(ROOT, 'apps/admin/src'))) {
  if (!/\.tsx?$/.test(file)) continue
  const src = readFileSync(file, 'utf8')
  for (const m of src.matchAll(/url:\s*[`'"]([^`'"]+)[`'"]/g)) used.add(m[1])
  for (const m of src.matchAll(/query:\s*\([^)]*\)\s*=>\s*[`'"](\/[^`'"]+)[`'"]/g)) used.add(m[1])
  for (const m of src.matchAll(/fetch\('\/api\/v1([^']+)'/g)) used.add(m[1])
}
const normalise = (u) => u.replace(/\$\{[^}]+\}/g, '{id}').replace(/\/$/, '')
const usedNormalised = new Set([...used].map(normalise))

const missing = [...spec].filter((entry) => {
  const path = entry.slice(entry.indexOf(' ') + 1)
  if (EMPLOYEE_ONLY.has(path) || REACHED_AS_ASSET.has(path)) return false
  const generic = path.replace(/\{[^}]+\}/g, '{id}')
  return !usedNormalised.has(generic) && !usedNormalised.has(path)
}).sort()

if (missing.length === 0) {
  console.log(`✔ Panel coverage: every admin-facing endpoint has a caller`)
  process.exit(0)
}

console.error('These admin-facing endpoints are unreachable from the admin panel:\n')
for (const entry of missing) console.error(`  ${entry}`)
console.error(
  '\nBuild a screen for them, add them to EMPLOYEE_ONLY if they belong to the mobile\n' +
  'app, or to REACHED_AS_ASSET if the panel uses the URL without fetching it.',
)
process.exit(1)
