/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The employee pages must not pull in admin screens (2026-10-12).
 *
 * An import is all it takes: one admin page imported from `src/employee` and
 * the bundler ships the admin code to every employee's browser. Nothing would
 * fail — the server still refuses their requests — so nothing would say it had
 * happened. This reads the sources and says so.
 */
const ROOT = join(__dirname, '..')

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })

const sources = walk(ROOT).filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))

/** Shared with the admin panel on purpose: the UI kit, helpers, API base, sign-out. */
const ALLOWED = [
  /^@\/components\//,
  /^@\/lib\//,
  /^@\/app\/(api|tokens|types)$/,
  /^@\/features\/auth\/authApi$/,
  // The logo is one image for the whole product, so both sides read it from
  // the same place (2026-10-16). Shared like authApi, not an admin screen.
  /^@\/features\/branding\/brandingApi$/,
]

describe('src/employee', () => {
  it('has sources to check', () => {
    // A directory that matched nothing would make everything below pass.
    expect(sources.length).toBeGreaterThan(3)
  })

  it.each(sources.map((file) => [file.slice(ROOT.length + 1), file]))(
    '%s imports nothing from the admin side',
    (_name, file) => {
      const imports = [...readFileSync(file, 'utf8').matchAll(/from\s+['"](@\/[^'"]+)['"]/g)].map((m) => m[1]!)
      const crossing = imports.filter((path) => !ALLOWED.some((allowed) => allowed.test(path)))
      expect(crossing).toEqual([])
    },
  )
})
