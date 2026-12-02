/**
 * Applies the 2026-10-20 leave policy to employees who already have history.
 *
 *   npm run leave:rebase -- --dry-run    # report what would change
 *   npm run leave:rebase                 # write it
 *
 * Safe to run twice: every row it writes is guarded by the ledger's unique
 * index or by a check for one already there.
 */
import { rebaseLeaveToPolicy } from '../leave/rebase.js'
import { prisma } from '../database/prisma.js'

const dryRun = process.argv.includes('--dry-run')

const main = async () => {
  const result = await rebaseLeaveToPolicy({ dryRun })

  if (result.dryRun) {
    console.log(`\nLeave year starting ${result.leaveYear} — dry run, nothing written\n`)
    console.table({
      employees: result.employees,
      'balances to zero': result.resets,
      'monthly credits': result.accruals,
      'sick leave to charge': result.charges,
    })
    for (const entry of result.plan ?? []) {
      const parts = [
        entry.resets.length ? `${entry.resets.length} reset` : null,
        entry.accruals.length ? `${entry.accruals.length} credits` : null,
        entry.charges.length ? `${entry.charges.length} sick charged` : null,
      ].filter(Boolean)
      console.log(`  ${entry.employeeCode}: ${parts.join(', ')}`)
    }
    console.log('\nRun without --dry-run to apply.\n')
  } else {
    console.log(
      `\nRebased ${result.employees} employee(s) onto the leave year starting ${result.leaveYear}.`,
    )
    console.log(`${result.written} ledger entries written.\n`)
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
