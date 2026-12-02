#!/usr/bin/env node
/**
 * Every RTK Query hook the employee app defines must be called from a screen.
 *
 * Two features shipped with a working API slice and no screen — permission
 * requests, then work from home. Both were found by a person using the app and
 * asking where the feature was, which is the worst way to find out. The hook
 * exists, the endpoint works, and nothing fails; the feature is simply
 * unreachable.
 *
 * Mirrors scripts/check-panel-coverage.mjs, which does the same for the admin
 * panel.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MOBILE = 'apps/mobile/src'

/**
 * Hooks with no screen on purpose. Each needs a reason — an unexplained
 * entry here is how an unreachable feature hides in plain sight.
 */
const INTENTIONALLY_UNUSED = new Map([])

const walk = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return entry === '__tests__' ? [] : walk(path)
    return /\.tsx?$/.test(path) ? [path] : []
  })

/**
 * The declaring files are the API slices themselves. Everything else counts as
 * a consumer — including hooks that live beside a slice, like the push
 * registration hook, which is a legitimate caller and not a second definition.
 */
const files = walk(MOBILE)
const featureFiles = files.filter((f) => /Api\.ts$/.test(f))
const consumerFiles = files.filter((f) => !/Api\.ts$/.test(f))

const consumers = consumerFiles.map((f) => readFileSync(f, 'utf8')).join('\n')

const declared = new Set()
for (const file of featureFiles) {
  const source = readFileSync(file, 'utf8')
  // The `export const { ... } = someApi` block at the end of each slice.
  for (const match of source.matchAll(/\buse[A-Z][A-Za-z]*(?:Query|Mutation)\b/g)) {
    if (source.includes(`export const {`) || source.includes(`export const use`)) {
      declared.add(match[0])
    }
  }
}

const unreachable = [...declared]
  .filter((hook) => !new RegExp(`\\b${hook}\\b`).test(consumers))
  .filter((hook) => !INTENTIONALLY_UNUSED.has(hook))
  .sort()

if (unreachable.length) {
  console.error('✖ Employee app: these endpoints have no screen\n')
  for (const hook of unreachable) console.error(`  ${hook}`)
  console.error(
    '\nEither build the screen, or add it to INTENTIONALLY_UNUSED with a reason.',
  )
  process.exit(1)
}

const skipped = [...INTENTIONALLY_UNUSED.keys()].length
console.log(
  `✔ Mobile coverage: every employee endpoint has a screen` +
    (skipped ? ` (${skipped} deliberately deferred)` : ''),
)
