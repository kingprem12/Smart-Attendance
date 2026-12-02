/**
 * Development seed data (D36).
 *
 * Local development ONLY. Every value here is a starting point that an
 * administrator changes through the Admin Panel — nothing in the application
 * reads these constants at runtime. The office location in particular is a
 * database row managed via /office-locations, not a value baked into code, so
 * moving office is an Admin Panel action and never a code change (PRD §31–§33).
 *
 * Safe to re-run: every write is an upsert keyed on a natural unique column.
 */
import { PrismaClient, AdminRole, EmployeeType, BreakType } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

/** Organisation timezone (D15). Dates below are business dates in this zone. */
const TZ = 'Asia/Kolkata'

/** Local-only password for every seeded account. */
const SEED_PASSWORD = process.env.SEED_PASSWORD ?? 'DendoDev@123'

/** Initial office location. Changed thereafter from the Admin Panel. */
const OFFICE = {
  name: 'DENDO Head Office',
  latitude: 12.9158,
  longitude: 77.6165,
  radiusMeters: 200,
}

const hhmm = (h: number, m = 0) => h * 60 + m

async function main() {
  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10)

  // --- Global settings (PRD §22) -----------------------------------------
  const settings: Record<string, unknown> = {
    organizationTimezone: TZ,
    forgotCheckoutReminderDelayMinutes: 60,
    casualLeaveMaxRequestDays: 7,
    casualLeaveMonthlyAccrual: 1,
    medicalCertificateMaxSizeMb: 10,
    medicalCertificateAllowedTypes: ['application/pdf', 'image/jpeg', 'image/png'],
    medicalCertificateRetentionDays: 365,
  }
  for (const [key, value] of Object.entries(settings)) {
    await prisma.systemSetting.upsert({
      where: { key },
      update: { value: value as never },
      create: { key, value: value as never },
    })
  }

  // --- Working week (D13): six days, Sunday off --------------------------
  // 0 = Sunday .. 6 = Saturday. Non-working Saturdays are NOT set here —
  // HR configures them per month from the Admin Panel (D14).
  const weekStart = new Date('2026-01-01')
  for (let dayOfWeek = 0; dayOfWeek <= 6; dayOfWeek++) {
    const existing = await prisma.workWeekRule.findFirst({
      where: { dayOfWeek, effectiveTo: null },
    })
    if (!existing) {
      await prisma.workWeekRule.create({
        data: { dayOfWeek, isWorkingDay: dayOfWeek !== 0, effectiveFrom: weekStart },
      })
    }
  }

  // --- Departments (PRD §16 examples; renameable from the Admin Panel) ---
  const departments = await Promise.all(
    ['HR', 'Tech', 'Marketing'].map((name) =>
      prisma.department.upsert({ where: { name }, update: {}, create: { name } }),
    ),
  )
  const byName = new Map(departments.map((d) => [d.name, d]))
  const hrDept = byName.get('HR')!
  const techDept = byName.get('Tech')!
  const marketingDept = byName.get('Marketing')!

  // --- Office location ---------------------------------------------------
  const existingOffice = await prisma.officeLocation.findFirst({ where: { name: OFFICE.name } })
  if (!existingOffice) {
    await prisma.officeLocation.create({ data: { ...OFFICE, isActive: true } })
  }

  // --- Shifts. Overnight shift exists so workDate logic is testable (D4) --
  const shiftSpecs = [
    { name: 'Morning', startMinute: hhmm(9), endMinute: hhmm(18), breakType: BreakType.LUNCH },
    { name: 'Night', startMinute: hhmm(22), endMinute: hhmm(6), breakType: BreakType.DINNER },
  ]
  // Not an upsert: a shift name is unique only among shifts that have not been
  // deleted, which Prisma cannot use as an upsert key.
  const shifts = await Promise.all(
    shiftSpecs.map(
      async (spec) =>
        (await prisma.shift.findFirst({ where: { name: spec.name, deletedAt: null } })) ??
        prisma.shift.create({
          data: {
            ...spec,
            isOvernight: spec.endMinute <= spec.startMinute,
            breakDurationMinutes: 60,
            graceMinutes: 10,
          },
        }),
    ),
  )
  const shiftByName = new Map(shifts.map((s) => [s.name, s]))
  const morningShift = shiftByName.get('Morning')!
  const nightShift = shiftByName.get('Night')!

  // --- Admins (PRD §93) --------------------------------------------------
  const adminSpecs = [
    { name: 'Super Admin', email: 'super@dendo.local', role: AdminRole.SUPER_ADMIN, departmentId: null },
    // Second Super Admin (OQ-13). The last active Super Admin cannot be removed
    // or demoted (D41), and no role can reset the sole Super Admin's password —
    // so a single account is one forgotten password away from needing direct
    // database access. This is the break-glass account: credentials held
    // securely, not used day to day.
    { name: 'Backup Super Admin', email: 'super.backup@dendo.local', role: AdminRole.SUPER_ADMIN, departmentId: null },
    { name: 'HR Admin', email: 'hr@dendo.local', role: AdminRole.HR_ADMIN, departmentId: null },
    { name: 'Tech Dept Admin', email: 'techadmin@dendo.local', role: AdminRole.DEPARTMENT_ADMIN, departmentId: techDept.id },
  ]
  for (const spec of adminSpecs) {
    // findFirst rather than upsert-by-email: email is unique only among
    // non-removed admins (OQ-12), so it is no longer a unique key.
    const existing = await prisma.admin.findFirst({ where: { email: spec.email } })
    if (!existing) await prisma.admin.create({ data: { ...spec, passwordHash } })
  }

  // --- Employees ---------------------------------------------------------
  // employeeCode comes from the Postgres sequence so codes are never reused
  // after a permanent deletion (D27).
  const employeeSpecs = [
    { firstName: 'Asha', lastName: 'Nair', email: 'asha@dendo.local', dept: techDept, shift: morningShift, type: EmployeeType.EMPLOYEE, joiningDate: '2026-01-15' },
    { firstName: 'Vikram', lastName: 'Rao', email: 'vikram@dendo.local', dept: techDept, shift: nightShift, type: EmployeeType.EMPLOYEE, joiningDate: '2026-02-01' },
    { firstName: 'Meera', lastName: 'Iyer', email: 'meera@dendo.local', dept: marketingDept, shift: morningShift, type: EmployeeType.EMPLOYEE, joiningDate: '2026-03-10' },
    { firstName: 'Rohit', lastName: 'Sharma', email: 'rohit@dendo.local', dept: hrDept, shift: morningShift, type: EmployeeType.EMPLOYEE, joiningDate: '2026-04-01' },
    // Interns accrue Casual Leave exactly as employees do (D31).
    { firstName: 'Priya', lastName: 'Menon', email: 'priya@dendo.local', dept: techDept, shift: morningShift, type: EmployeeType.INTERN, joiningDate: '2026-06-01' },
  ]

  for (const spec of employeeSpecs) {
    const existing = await prisma.employee.findFirst({ where: { email: spec.email } })
    if (existing) continue

    const rows = await prisma.$queryRaw<{ code: string }[]>`
      SELECT 'DEN-' || lpad(nextval('employee_code_seq')::text, 4, '0') AS code`
    const code = rows[0]!.code

    const joiningDate = new Date(spec.joiningDate)
    const employee = await prisma.employee.create({
      data: {
        employeeCode: code,
        firstName: spec.firstName,
        lastName: spec.lastName,
        email: spec.email,
        passwordHash,
        type: spec.type,
        joiningDate,
        departmentHistory: {
          create: { departmentId: spec.dept.id, effectiveFrom: joiningDate },
        },
        shiftAssignments: {
          create: { shiftId: spec.shift.id, effectiveFrom: joiningDate },
        },
      },
    })

    // Casual Leave accrues 1.00 per month from the JOINING month, never
    // prorated (D3). Written as ledger rows rather than a balance column, so
    // the balance is always the sum of its history (D11).
    const accrualMonths: Date[] = []
    const cursor = new Date(Date.UTC(joiningDate.getUTCFullYear(), joiningDate.getUTCMonth(), 1))
    const today = new Date()
    const lastMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    while (cursor <= lastMonth) {
      accrualMonths.push(new Date(cursor))
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }

    await prisma.leaveLedgerEntry.createMany({
      data: accrualMonths.map((periodMonth) => ({
        employeeId: employee.id,
        entryType: 'ACCRUAL' as const,
        amount: 1,
        periodMonth,
        note: 'Monthly Casual Leave accrual',
      })),
      skipDuplicates: true,
    })
  }

  // --- Pay components, from DENDO's payslip design (2026-10-15) ----------
  //
  // Earnings follow the Canva layout. Deductions use the Indian terms the
  // accountant and the employee expect, not the US ones the template carried.
  // Everything starts at zero except Basic, which is half of gross — and all
  // of it is editable from the panel, which is the point: HR creates and
  // removes components, then picks which apply to each payslip.
  const payComponents = [
    // A full-timer has a salary and no stipend; an intern has the reverse
    // (DENDO, 2026-10-21). Everything else suits both.
    { name: 'Basic Salary', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', defaultValue: 50, displayOrder: 1, appliesTo: 'EMPLOYEE' },
    { name: 'Basic Stipend', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', defaultValue: 50, displayOrder: 2, appliesTo: 'INTERN' },
    { name: 'Housing Allowance', type: 'EARNING', calculation: 'FIXED', defaultValue: 0, displayOrder: 3 },
    { name: 'Transportation', type: 'EARNING', calculation: 'FIXED', defaultValue: 0, displayOrder: 4 },
    { name: 'Performance Bonus', type: 'EARNING', calculation: 'FIXED', defaultValue: 0, displayOrder: 5 },
    { name: 'TDS', type: 'DEDUCTION', calculation: 'FIXED', defaultValue: 0, displayOrder: 6 },
    { name: 'Professional Tax', type: 'DEDUCTION', calculation: 'FIXED', defaultValue: 0, displayOrder: 7 },
    { name: 'PF (Employee)', type: 'DEDUCTION', calculation: 'FIXED', defaultValue: 0, displayOrder: 8 },
    { name: 'ESI (Employee)', type: 'DEDUCTION', calculation: 'FIXED', defaultValue: 0, displayOrder: 9 },
  ]
  for (const component of payComponents) {
    await prisma.payComponent.upsert({
      where: { name: component.name },
      update: {},
      create: component as never,
    })
  }

  /**
   * Two starting salary structures (DENDO, 2026-10-22).
   *
   * One for full-time employees and one for interns, which is the whole point
   * of structures: an intern's stipend and an employee's salary no longer have
   * to share one shape. Assigning one to somebody COPIES it onto them, so
   * editing these later changes who is assigned them next and nobody already
   * on them (D110).
   *
   * Every figure here is a starting point HR changes from the panel. Nothing
   * statutory is seeded with a rate: the PF and ESI components above exist at
   * ZERO, because DENDO deducts neither today and a rate in the seed is a rate
   * nobody reviewed (DENDO, 2026-10-22).
   */
  const componentIdByName = new Map(
    (await prisma.payComponent.findMany({ select: { id: true, name: true } }))
      .map((component) => [component.name, component.id] as const),
  )

  const structures = [
    {
      name: 'DENDO Full-time',
      appliesTo: 'EMPLOYEE' as const,
      note: 'The starting breakdown for a full-time employee.',
      lines: [
        { name: 'Basic Salary', calculation: 'PERCENT_OF_GROSS' as const, value: 50 },
        { name: 'Housing Allowance', calculation: 'FIXED' as const, value: 0 },
        { name: 'Transportation', calculation: 'FIXED' as const, value: 0 },
      ],
    },
    {
      name: 'DENDO Intern',
      appliesTo: 'INTERN' as const,
      note: 'The starting breakdown for an intern. No salary line, by design.',
      lines: [
        { name: 'Basic Stipend', calculation: 'PERCENT_OF_GROSS' as const, value: 100 },
      ],
    },
  ]

  for (const structure of structures) {
    const existing = await prisma.salaryStructure.findUnique({
      where: { name: structure.name },
    })
    // Created, never updated: editing a seeded structure is HR's to do, and a
    // re-seed should not undo it.
    if (existing) continue
    await prisma.salaryStructure.create({
      data: {
        name: structure.name,
        appliesTo: structure.appliesTo,
        note: structure.note,
        lines: {
          create: structure.lines
            .filter((line) => componentIdByName.has(line.name))
            .map((line, index) => ({
              componentId: componentIdByName.get(line.name)!,
              calculation: line.calculation,
              value: line.value,
              displayOrder: index,
            })),
        },
      },
    })
  }

  /**
   * NO ledger accounts are seeded, deliberately (DENDO, 2026-10-22).
   *
   * A chart of accounts is the accountant's to decide and ours to record.
   * Inventing account names here would put them in the journal entry, where
   * somebody would key them into real books. The Accounts tab starts empty and
   * says so.
   */

  // Starting expense categories. Like the pay components, these are only a
  // starting point — HR adds and removes them from the panel, and a claim
  // keeps its own copy of the name it was filed under.
  const expenseCategories = [
    { name: 'Travel', displayOrder: 1 },
    { name: 'Food', displayOrder: 2 },
    { name: 'Accommodation', displayOrder: 3 },
    { name: 'Equipment', displayOrder: 4 },
    { name: 'Internet & Phone', displayOrder: 5 },
    { name: 'Office Supplies', displayOrder: 6 },
    { name: 'Other', displayOrder: 7 },
  ]
  for (const category of expenseCategories) {
    await prisma.expenseCategory.upsert({
      where: { name: category.name },
      update: {},
      create: category,
    })
  }

  // --- Summary -----------------------------------------------------------
  const counts = {
    departments: await prisma.department.count(),
    shifts: await prisma.shift.count(),
    officeLocations: await prisma.officeLocation.count(),
    admins: await prisma.admin.count(),
    employees: await prisma.employee.count(),
    workWeekRules: await prisma.workWeekRule.count(),
    ledgerEntries: await prisma.leaveLedgerEntry.count(),
    payComponents: await prisma.payComponent.count(),
    salaryStructures: await prisma.salaryStructure.count(),
    payrollAccounts: await prisma.payrollAccount.count(),
    expenseCategories: await prisma.expenseCategory.count(),
  }
  console.table(counts)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
