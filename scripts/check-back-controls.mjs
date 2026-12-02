#!/usr/bin/env node
/**
 * Every employee-app screen that can be navigated back from uses BackButton.
 *
 * Converting the back links to an arrow was done by searching for the literal
 * "‹ Back to", which found TaskDetail and QueryDetail and missed Notifications
 * and Queries — they said "‹ Back" with no destination. Two of four screens
 * shipped to a device with the old text, and every suite passed, because each
 * screen's tests assert its content rather than its chrome.
 *
 * Lives here rather than in the Jest suite because reading the source tree
 * needs node:fs, which the app's tsconfig deliberately has no types for — a
 * test importing it compiles under Babel but fails `npm run typecheck`.
 * Mirrors scripts/check-mobile-coverage.mjs.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCREENS = 'apps/mobile/src/screens'

const files = readdirSync(SCREENS).filter((name) => name.endsWith('.tsx'))

// A directory that matched nothing would make every check below vacuously
// pass, which is the failure this script exists to prevent.
if (files.length < 6) {
  console.error(`✘ Expected the screens directory to hold more than 6 files, found ${files.length}.`)
  console.error(`  Has ${SCREENS} moved?`)
  process.exit(1)
}

const problems = []

for (const file of files) {
  const source = readFileSync(join(SCREENS, file), 'utf8')

  if (source.includes('onBack') && !source.includes('<BackButton')) {
    problems.push(`${file} takes an onBack but does not render <BackButton`)
  }
  // The old control, in both the forms it took.
  if (/‹\s*Back/.test(source)) {
    problems.push(`${file} still has a textual back link`)
  }
}

if (problems.length > 0) {
  console.error('✘ Back controls:')
  for (const problem of problems) console.error(`  - ${problem}`)
  console.error('\nUse the shared BackButton from @/components.')
  process.exit(1)
}

const navigable = files.filter((f) => readFileSync(join(SCREENS, f), 'utf8').includes('onBack'))
console.log(`✔ Back controls: ${navigable.length} screens navigate back, all using BackButton`)
