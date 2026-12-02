/**
 * The leave balance of every active person, as it stands right now.
 *
 *   npm run leave:report                 # print it
 *   npm run leave:report -- --csv        # also write a CSV beside it
 *
 * Built for the 2026-10-20 policy change (PRD §53): run it BEFORE the rebase
 * to keep a record of what everybody had, and again AFTER to see what moved.
 * Anything you disagree with is then corrected from the employee's profile.
 *
 * Read-only. It writes nothing to the database.
 */
import { writeFileSync } from 'node:fs'
import { prisma } from '../database/prisma.js'
import { bucketsFor, poolLabel } from '../leave/policy.js'

const wantsCsv = process.argv.includes('--csv')

const main = async () => {
  const employees = await prisma.employee.findMany({
    where: { status: { not: 'TERMINATED' } },
    select: {
      id: true, employeeCode: true, firstName: true, lastName: true,
      type: true, status: true, joiningDate: true,
    },
    orderBy: { employeeCode: 'asc' },
  })

  const rows: {
    code: string; name: string; kind: string; status: string
    pool: string; accrued: number; used: number; balance: number
  }[] = []

  for (const employee of employees) {
    // Every pool the person has — two for a full-timer, one for an intern.
    for (const bucket of bucketsFor(employee.type)) {
      const entries = await prisma.leaveLedgerEntry.findMany({
        where: { employeeId: employee.id, type: bucket },
        select: { entryType: true, amount: true },
      })
      const sum = (predicate: (t: string) => boolean) =>
        Number(
          entries
            .filter((e) => predicate(e.entryType))
            .reduce((total, e) => total + Number(e.amount), 0)
            .toFixed(2),
        )

      rows.push({
        code: employee.employeeCode,
        name: `${employee.firstName} ${employee.lastName}`,
        kind: employee.type === 'INTERN' ? 'Intern' : 'Employee',
        status: employee.status,
        pool: poolLabel(employee.type, bucket),
        accrued: sum((t) => t === 'ACCRUAL'),
        // CONSUMPTION is negative and REVERSAL positive, so adding them nets a
        // cancelled leave off before the sign is flipped for reading.
        used: Math.abs(sum((t) => t === 'CONSUMPTION' || t === 'REVERSAL')),
        balance: sum(() => true),
      })
    }
  }

  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  console.log(`\nLeave balances — ${stamp}\n`)
  console.log(
    ['CODE', 'NAME', 'KIND', 'POOL', 'ACCRUED', 'USED', 'BALANCE']
      .map((h, i) => h.padEnd([10, 22, 10, 14, 9, 7, 8][i]!))
      .join(''),
  )
  console.log('-'.repeat(80))
  for (const row of rows) {
    console.log(
      row.code.padEnd(10) +
        row.name.slice(0, 20).padEnd(22) +
        row.kind.padEnd(10) +
        row.pool.padEnd(14) +
        String(row.accrued).padEnd(9) +
        String(row.used).padEnd(7) +
        String(row.balance),
    )
  }
  console.log(
    `\n${employees.length} active people, ${rows.length} pools.`,
  )

  if (wantsCsv) {
    const file = `leave-balances-${new Date().toISOString().slice(0, 10)}.csv`
    const csv = [
      'employee_code,name,kind,status,pool,accrued,used,balance',
      ...rows.map((r) =>
        [r.code, `"${r.name}"`, r.kind, r.status, `"${r.pool}"`, r.accrued, r.used, r.balance]
          .join(','),
      ),
    ].join('\n')
    writeFileSync(file, `${csv}\n`)
    console.log(`Written to ${file}\n`)
  } else {
    console.log('Add --csv to keep a copy as a file.\n')
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
