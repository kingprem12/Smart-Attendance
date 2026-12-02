import { z } from 'zod'
import { paginationSchema } from '../common/pagination.js'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
const monthString = z.string().regex(/^\d{4}-\d{2}$/, 'Expected a month in YYYY-MM form')

/**
 * Money, as a number with at most two decimal places.
 *
 * Non-negative: a negative earning or deduction would make the totals read as
 * their opposite, and "a deduction of minus 500" is a way of writing an
 * earning that nobody would spot on a payslip.
 */
const money = z
  .number()
  .min(0, 'Amounts cannot be negative.')
  .max(99_999_999.99)
  .refine((v) => Number.isFinite(v) && Math.round(v * 100) === Number((v * 100).toFixed(0)), {
    message: 'Amounts can have at most two decimal places.',
  })

/**
 * Why create and update schemas are built from a shared shape rather than
 * with `.partial()` on the create one (found 2026-10-22).
 *
 * Zod 4's `.partial()` makes a field optional but KEEPS its `.default()`. So
 * `payComponentSchema.partial()` parsed `{ name: 'x' }` into a body that also
 * carried calculation FIXED, appliesTo ALL, defaultValue 0, isActive true and
 * displayOrder 0 — and a PATCH meant to rename a component quietly reset five
 * other fields with it. Every update schema here therefore takes the shape
 * WITHOUT defaults; only the create schema applies them.
 */
const payComponentShape = {
  name: z.string().trim().min(1).max(80),
  type: z.enum(['EARNING', 'DEDUCTION']),
  calculation: z.enum(['FIXED', 'PERCENT_OF_GROSS']),
  appliesTo: z.enum(['ALL', 'EMPLOYEE', 'INTERN']),
  defaultValue: money,
  isActive: z.boolean(),
  displayOrder: z.number().int().min(0).max(999),
  accountId: z.string().uuid().nullable(),
}

/** A count of days, to the half day, as every block on a payslip uses. */
const days = z.number().min(0).max(366).refine(
  (v) => Math.round(v * 100) === Number((v * 100).toFixed(0)),
  { message: 'Days can have at most two decimal places.' },
)

export const payComponentSchema = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(['EARNING', 'DEDUCTION']),
  calculation: z.enum(['FIXED', 'PERCENT_OF_GROSS']).default('FIXED'),
  /**
   * Who the component is offered to (DENDO, 2026-10-21).
   *
   * A full-time employee has a Basic Salary and no stipend; an intern has the
   * reverse. A property beats matching on the name, which breaks the moment
   * somebody renames one.
   */
  appliesTo: z.enum(['ALL', 'EMPLOYEE', 'INTERN']).default('ALL'),
  defaultValue: money.default(0),
  isActive: z.boolean().default(true),
  displayOrder: z.number().int().min(0).max(999).default(0),
  /**
   * The ledger account it posts to in the journal entry (DENDO, 2026-10-22).
   * Optional: an unmapped component appears in the entry under an unmapped
   * heading, which is a visible gap rather than a guessed account name.
   */
  accountId: z.string().uuid().nullable().optional(),
})

export const updatePayComponentSchema = z
  .object(payComponentShape)
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one field to update.',
  })

/**
 * One component in a structure or in a person's own breakdown.
 *
 * `calculation` is optional: left out, the component's own setting is used,
 * which is the common case — a structure usually accepts what the library
 * says and only sometimes overrides it.
 */
const structureLineSchema = z.object({
  componentId: z.string().uuid(),
  calculation: z.enum(['FIXED', 'PERCENT_OF_GROSS']).optional(),
  value: money,
  displayOrder: z.number().int().min(0).max(999).optional(),
})

export const salaryStructureSchema = z.object({
  name: z.string().trim().min(1).max(80),
  appliesTo: z.enum(['ALL', 'EMPLOYEE', 'INTERN']).default('ALL'),
  note: z.string().trim().max(300).optional(),
  isActive: z.boolean().default(true),
  lines: z.array(structureLineSchema).max(40).default([]),
})

export const updateSalaryStructureSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    appliesTo: z.enum(['ALL', 'EMPLOYEE', 'INTERN']),
    note: z.string().trim().max(300),
    isActive: z.boolean(),
    /**
     * Sent, it replaces the whole set. Left out, the lines are untouched —
     * which is only true because this shape carries no `.default([])`.
     */
    lines: z.array(structureLineSchema).max(40),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one field to update.',
  })

// ---------------------------------------------------- the payroll run ----

/**
 * Opening a run (DENDO, 2026-10-22).
 *
 * `workingDays` is required and has no default. A default would be a divisor
 * written into the code by another name, and HR deciding the month's working
 * days is exactly what makes the LOP figure defensible.
 */
export const createRunSchema = z.object({
  month: monthString,
  payDate: isoDate,
  workingDays: days.refine((v) => v > 0, 'A month has at least one working day.'),
  note: z.string().trim().max(300).optional(),
  /**
   * Named people instead of everybody — a late joiner's own run, or a
   * correction. Left out, everybody active is included, because leaving
   * somebody out by accident is the failure that matters.
   */
  employeeIds: z.array(z.string().uuid()).max(500).optional(),
})

export const setRunWorkingDaysSchema = z.object({
  workingDays: days.refine((v) => v > 0, 'A month has at least one working day.'),
  payDate: isoDate.optional(),
  note: z.string().trim().max(300).optional(),
})

/**
 * HR correcting one person's line.
 *
 * `reason` is required. Who changed what and when is recoverable from the
 * database anyway; the reason is the only part that is not, and a payroll
 * override without one is what an audit cannot resolve.
 */
export const updateRunLineSchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
    workingDays: days.optional(),
    workedDays: days.optional(),
    paidLeaveDays: days.optional(),
    lopDays: days.optional(),
    absentDays: days.optional(),
    unmarkedDays: days.optional(),
    monthlyGross: money.optional(),
    /** A month's figure for a line, by name. The library default is untouched. */
    components: z
      .array(z.object({ name: z.string().trim().min(1).max(80), amount: money }))
      .max(40)
      .optional(),
    isExcluded: z.boolean().optional(),
    excludeReason: z.string().trim().max(300).optional(),
  })
  .refine(
    (v) => Object.keys(v).some((k) => k !== 'reason' && k !== 'excludeReason'),
    { message: 'Give at least one figure to change, besides the reason.' },
  )

export const cancelRunSchema = z.object({
  reason: z.string().trim().min(3).max(300),
})

export const listRunsSchema = z.object({
  month: monthString.optional(),
  status: z.enum(['DRAFT', 'REVIEWED', 'APPROVED', 'PAID', 'CANCELLED']).optional(),
})

/**
 * EPF Form 11 (DENDO, 2026-10-22).
 *
 * Every field optional and nullable: the form is filled over time, and
 * clearing a field the employee got wrong has to be possible. Nothing is
 * checked against a format — a wrong-looking UAN is the employee's to
 * correct, and refusing it would just mean no record at all.
 */
export const epfForm11Schema = z
  .object({
    wasEpfMember: z.boolean(),
    wasPensionMember: z.boolean(),
    uan: z.string().trim().max(40).nullable(),
    previousPfNumber: z.string().trim().max(60).nullable(),
    previousPensionNumber: z.string().trim().max(60).nullable(),
    dateOfExitPrevious: isoDate.nullable(),
    isInternationalWorker: z.boolean(),
    passportNumber: z.string().trim().max(40).nullable(),
    passportValidFrom: isoDate.nullable(),
    passportValidTo: isoDate.nullable(),
    declaredOn: isoDate.nullable(),
    note: z.string().trim().max(500).nullable(),
    documentFileId: z.string().uuid().nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one field to save.',
  })

export const payrollAccountSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().max(40).optional(),
  note: z.string().trim().max(300).optional(),
  isActive: z.boolean().default(true),
})

export const updatePayrollAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    code: z.string().trim().max(40),
    note: z.string().trim().max(300),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Provide at least one field to update.',
  })

export const setSalarySchema = z.object({
  monthlyGross: money,
  effectiveFrom: isoDate,
  note: z.string().trim().max(200).optional(),
  /**
   * The structure to copy the breakdown from (DENDO, 2026-10-22). Sent as
   * null to detach the record from any structure.
   */
  structureId: z.string().uuid().nullable().optional(),
  /**
   * The breakdown itself, when HR has adjusted it for this person. Sent
   * together with `structureId` it wins — the structure is then only the note
   * of where the breakdown came from.
   */
  lines: z.array(structureLineSchema).max(40).optional(),
})

/**
 * Generating a draft. HR picks the components that apply to this person — one
 * library serves "Basic Salary" and "Basic Stipend" because HR chooses which
 * (DENDO, 2026-10-15).
 */
/**
 * The month worked, and the leave summary (DENDO, 2026-10-20).
 *
 * Every figure is optional and entered by hand; `GET /payroll/payslips/suggest`
 * offers what the records say, and HR takes it or types their own. Omitted
 * entirely means the block is not printed.
 */

export const attendanceBlockSchema = z.object({
  workingDays: days.optional(),
  absentDays: days.optional(),
  paymentDays: days.optional(),
  unmarkedDays: days.optional(),
  lossOfPayDays: days.optional(),
})

export const leaveLinesSchema = z
  .array(
    z.object({
      label: z.string().trim().min(1).max(60),
      allocated: days,
      used: days,
      balance: z.number().min(-366).max(366),
    }),
  )
  .max(10)

export const generatePayslipSchema = z.object({
  employeeId: z.string().uuid(),
  month: monthString,
  payDate: isoDate,
  componentIds: z.array(z.string().uuid()).max(50).optional(),
  /**
   * The breakdown, with this payslip's own figures (DENDO, 2026-10-20).
   *
   * HR used to have to go to the component library to change what a line
   * starts at, which meant editing a default that applies to everybody in
   * order to change one person's month. Each line can now carry its own
   * calculation and value, in the same fixed-or-percentage form the library
   * uses; omitting either falls back to the component's own default.
   *
   * Takes precedence over `componentIds`, which remains the shorthand for
   * "these components, at their defaults".
   */
  components: z
    .array(
      z.object({
        componentId: z.string().uuid(),
        calculation: z.enum(['FIXED', 'PERCENT_OF_GROSS']).optional(),
        value: money.optional(),
      }),
    )
    .max(50)
    .optional(),
  paymentMode: z.string().trim().min(1).max(60).optional(),
  /** The month worked. Omitted means the block is left off the payslip. */
  attendance: attendanceBlockSchema.optional(),
  /** The leave summary. Omitted means no leave table on the payslip. */
  leaveLines: leaveLinesSchema.optional(),
  /** Gross earned so far this year. Omitted means no year-to-date column. */
  grossYearToDate: money.optional(),
  /** Per-line year-to-date figures, matched to the breakdown by name. */
  lineYearToDate: z
    .array(z.object({ name: z.string().trim().min(1).max(80), amount: money }))
    .max(50)
    .optional(),
})

/** Editing a draft: HR sets the final figure on every line by hand. */
export const updatePayslipSchema = z.object({
  payDate: isoDate.optional(),
  paymentMode: z.string().trim().min(1).max(60).optional(),
  lines: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        type: z.enum(['EARNING', 'DEDUCTION']),
        amount: money,
        /** Earned under this line so far this year. */
        yearToDate: money.optional(),
      }),
    )
    .max(50)
    .optional(),
  attendance: attendanceBlockSchema.optional(),
  leaveLines: leaveLinesSchema.optional(),
  grossYearToDate: money.optional(),
})

export const listPayslipsSchema = paginationSchema.extend({
  month: monthString.optional(),
  employeeId: z.string().uuid().optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
})
