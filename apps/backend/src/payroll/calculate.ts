import { Prisma } from '@prisma/client'
import type { PayComponentType } from '@prisma/client'

/**
 * The payroll arithmetic (DENDO, 2026-10-22).
 *
 * Pure functions over plain numbers: no database, no clock, no request. That
 * is deliberate — this is the part of the module that would be hardest to
 * trust if it could only be exercised through an HTTP call.
 *
 * What it does NOT do is decide anything. Working days, LOP days and every
 * component's figure arrive already settled by HR; this works out what they
 * come to (D109). In particular:
 *
 *  - **No statutory rule is written in.** No provident fund rate, no
 *    professional-tax slab, no income-tax projection. DENDO deducts none of
 *    them today, and a rate in code is a rate nobody reviewed (DENDO,
 *    2026-10-22). A deduction is a component HR configured, and nothing else.
 *  - **No divisor is written in.** Neither 25 nor 30. A day of unpaid leave
 *    costs a day's worth of the month's working days, and HR sets how many
 *    working days the month has.
 *  - **Absences are not deducted.** Only LOP days reduce pay (D106).
 */

/**
 * The name the loss-of-pay deduction is printed under, everywhere.
 *
 * Reserved: a pay component of this name would be indistinguishable from the
 * line the system adds, and the one-off payslip flow finds its own LOP line by
 * name in order to replace it when HR changes the days.
 */
export const LOSS_OF_PAY_LINE = 'Loss of Pay'

/** Rupees, to the paisa, rounded half-up — the way an invoice rounds. */
const money = (value: Prisma.Decimal.Value) =>
  new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

const DAY_PLACES = 2
const days = (value: Prisma.Decimal.Value) =>
  new Prisma.Decimal(value).toDecimalPlaces(DAY_PLACES, Prisma.Decimal.ROUND_HALF_UP)

export interface ComponentInput {
  name: string
  type: PayComponentType
  calculation: 'FIXED' | 'PERCENT_OF_GROSS'
  /** An amount for FIXED, a percentage of monthly gross for PERCENT_OF_GROSS. */
  value: number
  /** An amount HR typed for this month, used instead of working `value` out. */
  overrideAmount?: number | null
  displayOrder?: number
}

/**
 * What a stretch of unpaid days costs.
 *
 * The monthly figure over the month's working days, times the unpaid ones.
 * Exported because the one-off payslip dialog prices loss of pay too, and the
 * two must not drift: a figure that differs between the monthly run and a
 * correction issued by hand is the kind of discrepancy nobody can explain to
 * the person who was paid (DENDO, 2026-10-22).
 *
 * Zero working days is not a divisor. It returns zero rather than Infinity,
 * and the caller is expected to say so — `computeLine` raises
 * WORKING_DAYS_NOT_SET.
 */
export const lossOfPayAmount = (
  monthlyGross: number,
  workingDays: number,
  lopDays: number,
): number => {
  const divisor = days(workingDays)
  if (divisor.lte(0)) return 0
  return money(money(monthlyGross).div(divisor).mul(days(lopDays))).toNumber()
}

/** What a single unpaid day costs, kept so a payslip can show the working. */
export const perDayRateFor = (monthlyGross: number, workingDays: number): number => {
  const divisor = days(workingDays)
  if (divisor.lte(0)) return 0
  return money(money(monthlyGross).div(divisor)).toNumber()
}

export interface ComputeInput {
  monthlyGross: number
  /** The month's working days for this person. Also the LOP divisor. */
  workingDays: number
  /** Unpaid scheduled working days, as settled by HR. */
  lopDays: number
  components: ComponentInput[]
}

export interface ComputedComponent {
  name: string
  type: PayComponentType
  calculation: 'FIXED' | 'PERCENT_OF_GROSS'
  value: number
  amount: number
  isOverridden: boolean
  displayOrder: number
}

export interface ComputedLine {
  components: ComputedComponent[]
  grossEarnings: number
  /** Monthly gross ÷ working days × LOP days. Zero when there is no LOP. */
  lopAmount: number
  /** What a single day of LOP cost, kept so the payslip can show the working. */
  perDayRate: number
  otherDeductions: number
  totalDeductions: number
  netPay: number
  payableDays: number
  /** Why this cannot be paid yet. Empty means it is ready. */
  validationCodes: string[]
}

/**
 * What one earning or deduction comes to.
 *
 * A percentage is of the MONTHLY GROSS, not of the running total, so the
 * order the components happen to be in cannot change anybody's pay.
 */
const amountFor = (component: ComponentInput, monthlyGross: Prisma.Decimal) => {
  if (component.overrideAmount !== undefined && component.overrideAmount !== null) {
    return { amount: money(component.overrideAmount), isOverridden: true }
  }
  if (component.calculation === 'PERCENT_OF_GROSS') {
    return {
      amount: money(monthlyGross.mul(component.value).div(100)),
      isOverridden: false,
    }
  }
  return { amount: money(component.value), isOverridden: false }
}

/**
 * Works a person's month out.
 *
 * Every figure is rounded to the paisa as it is produced and the totals are
 * summed from those rounded figures, so what is printed adds up to what is
 * printed. Totalling first and rounding afterwards is how a payslip ends up
 * a paisa out from its own lines.
 */
export const computeLine = (input: ComputeInput): ComputedLine => {
  const monthlyGross = money(input.monthlyGross)
  const workingDays = days(input.workingDays)
  const lopDays = days(input.lopDays)
  const validationCodes: string[] = []

  const components: ComputedComponent[] = input.components.map((component, index) => {
    const { amount, isOverridden } = amountFor(component, monthlyGross)
    return {
      name: component.name,
      type: component.type,
      calculation: component.calculation,
      value: component.value,
      amount: amount.toNumber(),
      isOverridden,
      displayOrder: component.displayOrder ?? index,
    }
  })

  const sum = (type: PayComponentType) =>
    components
      .filter((c) => c.type === type)
      .reduce((total, c) => total.add(c.amount), new Prisma.Decimal(0))

  const grossEarnings = money(sum('EARNING'))
  const otherDeductions = money(sum('DEDUCTION'))

  // The divisor is the month's working days. Zero of them is not a divisor,
  // and dividing by it would hand back Infinity as a rupee figure.
  let perDayRate = new Prisma.Decimal(0)
  let lopAmount = new Prisma.Decimal(0)
  if (workingDays.gt(0)) {
    perDayRate = money(perDayRateFor(input.monthlyGross, input.workingDays))
    lopAmount = money(lossOfPayAmount(input.monthlyGross, input.workingDays, input.lopDays))
  } else if (lopDays.gt(0)) {
    validationCodes.push('NO_WORKING_DAYS')
  }

  if (workingDays.lte(0)) validationCodes.push('WORKING_DAYS_NOT_SET')
  if (lopDays.gt(workingDays)) validationCodes.push('LOP_EXCEEDS_WORKING_DAYS')
  if (monthlyGross.lte(0)) validationCodes.push('NO_SALARY')
  if (components.length === 0) validationCodes.push('NO_BREAKDOWN')

  const totalDeductions = money(lopAmount.add(otherDeductions))
  const netPay = money(grossEarnings.sub(totalDeductions))

  // A negative net is almost always a deduction entered against the wrong
  // person. Flagged rather than clamped: silently paying zero would hide it.
  if (netPay.lt(0)) validationCodes.push('NEGATIVE_NET')

  return {
    components: components.sort((a, b) => a.displayOrder - b.displayOrder),
    grossEarnings: grossEarnings.toNumber(),
    lopAmount: lopAmount.toNumber(),
    perDayRate: perDayRate.toNumber(),
    otherDeductions: otherDeductions.toNumber(),
    totalDeductions: totalDeductions.toNumber(),
    netPay: netPay.toNumber(),
    payableDays: days(workingDays.sub(lopDays)).toNumber(),
    validationCodes: [...new Set(validationCodes)],
  }
}

/** The run's totals, summed from the lines that are actually being paid. */
export const totalsFor = (
  lines: { grossEarnings: number; lopAmount: number; totalDeductions: number; netPay: number }[],
) => {
  const add = (pick: (l: (typeof lines)[number]) => number) =>
    money(lines.reduce((total, l) => total.add(pick(l)), new Prisma.Decimal(0))).toNumber()
  return {
    totalGross: add((l) => l.grossEarnings),
    totalLop: add((l) => l.lopAmount),
    totalDeductions: add((l) => l.totalDeductions),
    totalNet: add((l) => l.netPay),
  }
}
