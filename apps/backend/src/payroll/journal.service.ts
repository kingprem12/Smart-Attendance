import { Prisma } from '@prisma/client'
import { prisma } from '../database/prisma.js'
import { conflict, notFound, unprocessable } from '../common/errors.js'
import { recordAudit } from '../audit/audit.service.js'
import { dateOnlyString } from '../common/time.js'
import { readSetting } from '../settings/settings.service.js'
import { LOSS_OF_PAY_LINE } from './calculate.js'
import type { AuthSubject } from '../middleware/authenticate.js'

/**
 * The accounting entry for an approved payroll run (DENDO, 2026-10-22).
 *
 * DENDO has no accounting module and this does not pretend to be one. It is a
 * record to be read, exported and keyed into whatever the accountant uses —
 * which is why every account is a NAME an admin chose, not a node in a chart
 * of accounts the system invented.
 *
 * The shape of the entry:
 *
 *   Dr   each earning, at its account                 gross earnings
 *     Cr   loss of pay recovered                      LOP withheld
 *     Cr   each deduction, at its account             deductions
 *     Cr   salaries payable                           net pay
 *
 * It balances by construction, because gross − LOP − deductions is exactly
 * what net pay is. The totals are stored anyway, so an imbalance would be
 * visible rather than having to be recomputed to be noticed.
 *
 * Generating it pays nobody and advances nothing. The run stays APPROVED
 * until a Super Admin says the money has gone (DENDO, 2026-10-22).
 */

/** An unmapped component is named as such, rather than guessed at. */
const accountFor = (
  componentName: string,
  mapped: { name: string; code: string | null } | null,
) => mapped ?? { name: `Unmapped — ${componentName}`, code: null }

const money = (value: Prisma.Decimal.Value) =>
  new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

const entryInclude = { lines: { orderBy: [{ displayOrder: 'asc' as const }] } }
type EntryRow = Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>

const entryView = (e: EntryRow) => ({
  id: e.id,
  reference: e.reference,
  runId: e.runId,
  entryDate: dateOnlyString(e.entryDate),
  narration: e.narration,
  totalDebit: Number(e.totalDebit),
  totalCredit: Number(e.totalCredit),
  /** Equal by construction; surfaced so the panel can say so out loud. */
  isBalanced: Number(e.totalDebit) === Number(e.totalCredit),
  lines: e.lines.map((l) => ({
    id: l.id,
    accountName: l.accountName,
    accountCode: l.accountCode,
    debit: Number(l.debit),
    credit: Number(l.credit),
    description: l.description,
    displayOrder: l.displayOrder,
  })),
})

const nextEntryReference = async (month: Date, tx: Prisma.TransactionClient) => {
  const stamp = dateOnlyString(month).slice(0, 7)
  const taken = await tx.journalEntry.count({
    where: { reference: { startsWith: `JE-${stamp}-` } },
  })
  return `JE-${stamp}-${String(taken + 1).padStart(3, '0')}`
}

/**
 * The entry for a payroll run — made with the run, and rebuilt as it changes.
 *
 * It used to be a button pressed after approval, which meant a run carried no
 * journal entry number while HR was checking it, and a payslip previewed from
 * that run showed none (Raj, 2026-10-26). It is now made when the run is
 * opened, so the number is there from the start, and REBUILT on every change
 * to the figures — an override, a recalculation, a change to the month's
 * working days — because an entry describing figures that have moved would
 * put the books out of step with the run it explains.
 *
 * Safe to book this early only because the entry follows the run: cancelling
 * the run deletes it, so the books never hold a record of payroll that never
 * happened.
 *
 * A run with every line excluded keeps its entry with nothing on it and zero
 * totals, rather than throwing part way through an exclusion: the number is
 * already printed, and losing it mid-edit would be worse than an empty entry
 * that fills again when somebody is put back.
 */
export const upsertRunJournalEntry = async (
  subject: AuthSubject,
  runId: string,
  tx: Prisma.TransactionClient = prisma,
) => {
  const run = await tx.payrollRun.findUnique({
    where: { id: runId },
    include: {
      journalEntry: { select: { id: true, reference: true } },
      lines: {
        where: { isExcluded: false },
        include: { components: true },
      },
    },
  })
  if (!run) throw notFound('RUN_NOT_FOUND', 'That payroll run does not exist.')

  // The accounts each component posts to, looked up by name — a payroll line
  // carries the name it was given, which is what survives a rename.
  const componentNames = [
    ...new Set(run.lines.flatMap((l) => l.components.map((c) => c.name))),
  ]
  const components = await tx.payComponent.findMany({
    where: { name: { in: componentNames } },
    select: { name: true, account: { select: { name: true, code: true } } },
  })
  const accountByComponent = new Map(components.map((c) => [c.name, c.account]))

  const [netPayableAccount, lopAccount] = await Promise.all([
    readSetting('payrollNetPayableAccount'),
    readSetting('payrollLopAccount'),
  ])

  /** account name → running debit/credit, so one account is one line. */
  const debits = new Map<string, { code: string | null; amount: Prisma.Decimal }>()
  const credits = new Map<string, { code: string | null; amount: Prisma.Decimal }>()
  const add = (
    into: typeof debits,
    account: { name: string; code: string | null },
    amount: Prisma.Decimal.Value,
  ) => {
    const existing = into.get(account.name)
    into.set(account.name, {
      code: existing?.code ?? account.code,
      amount: (existing?.amount ?? new Prisma.Decimal(0)).add(amount),
    })
  }

  for (const line of run.lines) {
    for (const component of line.components) {
      const account = accountFor(component.name, accountByComponent.get(component.name) ?? null)
      add(component.type === 'EARNING' ? debits : credits, account, component.amount)
    }
    if (Number(line.lopAmount) !== 0) {
      add(credits, { name: lopAccount || 'Loss of Pay Recovered', code: null }, line.lopAmount)
    }
    add(credits, { name: netPayableAccount || 'Salaries Payable', code: null }, line.netPay)
  }

  const entryLines = [
    ...[...debits.entries()].map(([name, v]) => ({
      accountName: name,
      accountCode: v.code,
      debit: money(v.amount),
      credit: new Prisma.Decimal(0),
      description: `${run.reference} — earnings`,
    })),
    ...[...credits.entries()].map(([name, v]) => ({
      accountName: name,
      accountCode: v.code,
      debit: new Prisma.Decimal(0),
      credit: money(v.amount),
      description: `${run.reference} — deductions and net payable`,
    })),
  ].map((l, index) => ({ ...l, displayOrder: index }))

  const totalDebit = money(
    entryLines.reduce((t, l) => t.add(l.debit), new Prisma.Decimal(0)),
  )
  const totalCredit = money(
    entryLines.reduce((t, l) => t.add(l.credit), new Prisma.Decimal(0)),
  )
  // Gross − LOP − deductions is net pay, so these are equal unless a line was
  // built wrongly. Refused rather than stored: an unbalanced entry is worse
  // than none, because somebody would key it in.
  if (!totalDebit.eq(totalCredit)) {
    throw unprocessable(
      'ENTRY_UNBALANCED',
      `The entry does not balance: debits ${totalDebit.toFixed(2)} against credits ` +
        `${totalCredit.toFixed(2)}. This is a bug, not something to correct by hand.`,
    )
  }

  // Rebuilt in place when one already exists, so the JE- number printed on
  // every payslip from this run keeps meaning the same entry.
  if (run.journalEntry) {
    await tx.journalEntryLine.deleteMany({ where: { journalEntryId: run.journalEntry.id } })
    const updated = await tx.journalEntry.update({
      where: { id: run.journalEntry.id },
      data: {
        entryDate: run.payDate,
        totalDebit,
        totalCredit,
        lines: { create: entryLines },
      },
      include: entryInclude,
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.journal.rebuild',
        entityType: 'JournalEntry',
        entityId: updated.id,
        afterData: { reference: updated.reference, run: run.reference, totalDebit: Number(totalDebit) },
      },
      tx,
    )
    return entryView(updated)
  }

  const reference = await nextEntryReference(run.month, tx)
  const entry = await tx.journalEntry.create({
    data: {
      reference,
      runId,
      entryDate: run.payDate,
      narration: `Payroll for ${dateOnlyString(run.month).slice(0, 7)} (${run.reference})`,
      totalDebit,
      totalCredit,
      createdByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      lines: { create: entryLines },
    },
    include: entryInclude,
  })
  await recordAudit(
    subject,
    {
      action: 'payroll.journal.create',
      entityType: 'JournalEntry',
      entityId: entry.id,
      afterData: {
        reference: entry.reference,
        run: run.reference,
        totalDebit: Number(totalDebit),
      },
    },
    tx,
  )
  return entryView(entry)
}

export const getJournalEntry = async (runId: string) => {
  const row = await prisma.journalEntry.findUnique({
    where: { runId },
    include: entryInclude,
  })
  if (!row) {
    throw notFound('ENTRY_NOT_FOUND', 'No journal entry has been made for that run yet.')
  }
  return entryView(row)
}

/**
 * The entry as a CSV the accountant can open.
 *
 * Quoting is deliberate rather than conditional: an account named "Salaries,
 * Wages & Bonus" would otherwise split into three columns in whatever
 * spreadsheet it is opened in.
 */
export const journalEntryCsv = async (runId: string) => {
  const entry = await getJournalEntry(runId)
  const quote = (value: string | null) => `"${(value ?? '').replace(/"/g, '""')}"`
  const rows = [
    ['Entry', 'Date', 'Account', 'Code', 'Debit', 'Credit', 'Narration'].join(','),
    ...entry.lines.map((l) =>
      [
        quote(entry.reference),
        quote(entry.entryDate),
        quote(l.accountName),
        quote(l.accountCode),
        l.debit.toFixed(2),
        l.credit.toFixed(2),
        quote(l.description),
      ].join(','),
    ),
    ['', '', quote('Total'), '', entry.totalDebit.toFixed(2), entry.totalCredit.toFixed(2), '']
      .join(','),
  ]
  return { filename: `${entry.reference}.csv`, csv: `${rows.join('\n')}\n` }
}

/**
 * The accounting entry for ONE payslip issued outside a payroll run
 * (DENDO, 2026-10-26).
 *
 * Until now an entry could only be made from a run, so a payslip generated on
 * its own — a correction, a late joiner — was money paid with no accounting
 * record at all. Its own entry closes that: same accounts, same shape, its own
 * JE- reference, which is then printed on the payslip.
 *
 * Built from the payslip's OWN lines rather than from a salary structure,
 * because the payslip is the record of what was actually paid. The loss-of-pay
 * line is recognised by name and sent to the configured loss-of-pay account,
 * exactly as a run's entry does, instead of being filed as an unmapped
 * deduction.
 *
 * Made when the payslip is CREATED, so its number is on the document from the
 * start (Raj, 2026-10-26), and REBUILT whenever the draft is edited — an entry
 * left behind after HR changed an amount would put the books out of step with
 * the payslip they describe. Rebuilt in place, keeping the same JE- number,
 * because the reference is already printed.
 *
 * Deleting the draft takes the entry with it: the foreign key cascades, so the
 * books never hold a record of pay that never went out. That is the whole
 * reason booking this early is safe.
 */
export const upsertPayslipJournalEntry = async (
  subject: AuthSubject,
  payslipId: string,
  tx: Prisma.TransactionClient,
) => {
  const payslip = await tx.payslip.findUnique({
    where: { id: payslipId },
    include: { lines: true },
  })
  if (!payslip) throw notFound('PAYSLIP_NOT_FOUND', 'That payslip does not exist.')

  const names = payslip.lines.map((l) => l.name)
  const components = await tx.payComponent.findMany({
    where: { name: { in: names } },
    select: { name: true, account: { select: { name: true, code: true } } },
  })
  const accountByComponent = new Map(components.map((c) => [c.name, c.account]))

  const [netPayableAccount, lopAccount] = await Promise.all([
    readSetting('payrollNetPayableAccount'),
    readSetting('payrollLopAccount'),
  ])

  const debits = new Map<string, { code: string | null; amount: Prisma.Decimal }>()
  const credits = new Map<string, { code: string | null; amount: Prisma.Decimal }>()
  const add = (
    into: typeof debits,
    account: { name: string; code: string | null },
    amount: Prisma.Decimal.Value,
  ) => {
    const existing = into.get(account.name)
    into.set(account.name, {
      code: existing?.code ?? account.code,
      amount: (existing?.amount ?? new Prisma.Decimal(0)).add(amount),
    })
  }

  for (const line of payslip.lines) {
    if (line.name === LOSS_OF_PAY_LINE) {
      add(credits, { name: lopAccount || 'Loss of Pay Recovered', code: null }, line.amount)
      continue
    }
    const account = accountFor(line.name, accountByComponent.get(line.name) ?? null)
    add(line.type === 'EARNING' ? debits : credits, account, line.amount)
  }
  add(credits, { name: netPayableAccount || 'Salaries Payable', code: null }, payslip.netPay)

  const entryLines = [
    ...[...debits.entries()].map(([name, v]) => ({
      accountName: name,
      accountCode: v.code,
      debit: money(v.amount),
      credit: new Prisma.Decimal(0),
      description: `${payslip.reference ?? 'Payslip'} — earnings`,
    })),
    ...[...credits.entries()].map(([name, v]) => ({
      accountName: name,
      accountCode: v.code,
      debit: new Prisma.Decimal(0),
      credit: money(v.amount),
      description: `${payslip.reference ?? 'Payslip'} — deductions and net payable`,
    })),
  ].map((l, index) => ({ ...l, displayOrder: index }))

  const totalDebit = money(entryLines.reduce((t, l) => t.add(l.debit), new Prisma.Decimal(0)))
  const totalCredit = money(entryLines.reduce((t, l) => t.add(l.credit), new Prisma.Decimal(0)))
  // Earnings less loss of pay less deductions IS net pay, so these are equal
  // unless a line was built wrongly. Refused rather than stored: an
  // unbalanced entry is worse than none, because somebody would key it in.
  if (!totalDebit.eq(totalCredit)) {
    throw unprocessable(
      'ENTRY_UNBALANCED',
      `The entry does not balance: debits ${totalDebit.toFixed(2)} against credits ` +
        `${totalCredit.toFixed(2)}. This is a bug, not something to correct by hand.`,
    )
  }

  // Rebuilt in place when one already exists, so the JE- number printed on
  // the payslip keeps meaning the same entry.
  const existing = await tx.journalEntry.findUnique({ where: { payslipId } })
  if (existing) {
    await tx.journalEntryLine.deleteMany({ where: { journalEntryId: existing.id } })
    const updated = await tx.journalEntry.update({
      where: { id: existing.id },
      data: {
        entryDate: payslip.payDate,
        totalDebit,
        totalCredit,
        lines: { create: entryLines },
      },
    })
    await recordAudit(
      subject,
      {
        action: 'payroll.journal.rebuild',
        entityType: 'JournalEntry',
        entityId: existing.id,
        afterData: { reference: existing.reference, totalDebit: Number(totalDebit) },
      },
      tx,
    )
    return updated
  }

  const reference = await nextEntryReference(payslip.month, tx)
  const entry = await tx.journalEntry.create({
    data: {
      reference,
      payslipId,
      entryDate: payslip.payDate,
      narration:
        `${payslip.employeeNameSnapshot} — ${dateOnlyString(payslip.month).slice(0, 7)} ` +
        `(${payslip.reference ?? 'issued outside a payroll run'})`,
      totalDebit,
      totalCredit,
      createdByAdminId: subject.type === 'ADMIN' ? subject.id : null,
      lines: { create: entryLines },
    },
  })
  await recordAudit(
    subject,
    {
      action: 'payroll.journal.create',
      entityType: 'JournalEntry',
      entityId: entry.id,
      afterData: {
        reference: entry.reference,
        payslip: payslip.reference,
        totalDebit: Number(totalDebit),
      },
    },
    tx,
  )
  return entry
}
