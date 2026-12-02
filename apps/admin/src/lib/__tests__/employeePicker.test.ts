/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMPLOYEE_PAGE_SIZE, employeePickerNote } from '../employeePicker'

/**
 * Every employee picker must ask for a page size the server accepts (2026-10-16).
 *
 * The server caps `pageSize` at 100 and REJECTS a larger one with a 422 rather
 * than clamping it, so a picker asking for 200 renders empty — no error on the
 * page, no failing test, just nobody in the list. Four screens shipped that
 * way: the payslip generator, the salary picker, the claims filter and the
 * comp-off picker. Raj found it by opening the page.
 *
 * The page tests could not catch it because they mock `useEmployeesQuery`, so
 * this reads the sources instead. It is the only check that sees the real
 * parameters.
 */
const SRC = join(__dirname, '..', '..')
const SERVER_MAX_PAGE_SIZE = 100

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })

const sources = walk(SRC).filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'))

describe('employee pickers', () => {
  it('has sources to check', () => {
    expect(sources.length).toBeGreaterThan(20)
  })

  it('never asks the server for a page size it refuses', () => {
    const offenders: string[] = []
    for (const file of sources) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/pageSize:\s*(\d+)/g)) {
        const size = Number(match[1])
        if (size > SERVER_MAX_PAGE_SIZE) {
          offenders.push(`${file.slice(SRC.length + 1)} asks for pageSize ${size}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('keeps the shared size within what the server allows', () => {
    expect(EMPLOYEE_PAGE_SIZE).toBeLessThanOrEqual(SERVER_MAX_PAGE_SIZE)
    expect(EMPLOYEE_PAGE_SIZE).toBeGreaterThan(0)
  })
})

describe('employeePickerNote', () => {
  it('says nothing while the picker holds everyone', () => {
    expect(employeePickerNote(5, 5)).toBeNull()
  })

  // Silently listing 100 of 130 people is how somebody gets left out of a
  // payslip run without anyone noticing.
  it('says so when people are missing from the list', () => {
    expect(employeePickerNote(100, 130)).toBe(
      'Showing the first 100 of 130. Use the Employees page if someone is missing.',
    )
  })

  it('says nothing before the data has arrived', () => {
    expect(employeePickerNote(undefined, undefined)).toBeNull()
    expect(employeePickerNote(undefined, 130)).toBeNull()
  })
})
