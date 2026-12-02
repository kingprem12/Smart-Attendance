#!/usr/bin/env node
/**
 * Fails if the OpenAPI spec and the Express routes disagree.
 *
 * The spec was written before implementation and drifted within weeks — new
 * endpoints appeared, others were renamed. A spec that quietly diverges is
 * worse than none, because two client apps get built against it. This check
 * makes drift a build failure rather than a discovery.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// fileURLToPath, not .pathname: on Windows the latter yields '/D:/repo', which
// join() then resolves against the cwd into 'D:\D:\repo' and every read fails.
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ROUTES_DIR = join(ROOT, 'apps/backend/src')
const SPEC = join(ROOT, 'docs/openapi.yaml')

const app = readFileSync(join(ROUTES_DIR, 'app.ts'), 'utf8')
const mounts = new Map()
for (const m of app.matchAll(/app\.use\('(\/api\/v1\/[^']+)',\s*(\w+)\)/g)) {
  mounts.set(m[2], m[1])
}

const implemented = new Set()
for (const dir of readdirSync(ROUTES_DIR, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue
  for (const file of readdirSync(join(ROUTES_DIR, dir.name))) {
    if (!file.endsWith('.routes.ts')) continue
    const src = readFileSync(join(ROUTES_DIR, dir.name, file), 'utf8')
    for (const [variable, prefix] of mounts) {
      const pattern = new RegExp(`${variable}\\.(get|post|patch|put|delete)\\(\\s*'([^']*)'`, 'g')
      for (const m of src.matchAll(pattern)) {
        const path = `${prefix}${m[2]}`.replace(/\/\//g, '/').replace(/\/$/, '') || prefix
        implemented.add(`${m[1].toUpperCase()} ${path.replace(/:(\w+)/g, '{$1}').replace('/api/v1', '')}`)
      }
    }
  }
}

const spec = new Set()
let currentPath = null
for (const line of readFileSync(SPEC, 'utf8').split('\n')) {
  const pathMatch = line.match(/^ {2}(\/[^:]*):\s*$/)
  if (pathMatch) { currentPath = pathMatch[1]; continue }
  const methodMatch = line.match(/^ {4}(get|post|patch|put|delete):\s*$/)
  if (methodMatch && currentPath) spec.add(`${methodMatch[1].toUpperCase()} ${currentPath}`)
}

const missingFromSpec = [...implemented].filter((r) => !spec.has(r)).sort()
const missingFromCode = [...spec].filter((r) => !implemented.has(r)).sort()

if (missingFromSpec.length === 0 && missingFromCode.length === 0) {
  console.log(`✔ API parity: ${implemented.size} endpoints match docs/openapi.yaml`)
  process.exit(0)
}

console.error('OpenAPI spec and routes disagree.\n')
if (missingFromSpec.length > 0) {
  console.error('Implemented but NOT in the spec:')
  for (const r of missingFromSpec) console.error(`  ${r}`)
}
if (missingFromCode.length > 0) {
  console.error('\nIn the spec but NOT implemented:')
  for (const r of missingFromCode) console.error(`  ${r}`)
}
console.error('\nUpdate docs/openapi.yaml, or remove the endpoint.')
process.exit(1)
