/**
 * The payroll arithmetic (DENDO, 2026-10-22).
 *
 * Unit tests, not HTTP ones: this is the part of the module where a quiet
 * rounding mistake turns into money, and it is pure, so there is no excuse
 * for testing it through a request.
 */
import { computeLine, totalsFor } from '../src/payroll/calculate.js'

const BASIC = {
  name: 'Basic Salary', type: 'EARNING' as const,
  calculation: 'PERCENT_OF_GROSS' as const, value: 50,
}
const HRA = {
  name: 'House Rent Allowance', type: 'EARNING' as const,
  calculation: 'FIXED' as const, value: 5000,
}
const TDS = {
  name: 'TDS', type: 'DEDUCTION' as const, calculation: 'FIXED' as const, value: 1000,
}

describe('a month with nothing unpaid', () => {
  const result = computeLine({
    monthlyGross: 40000, workingDays: 26, lopDays: 0,
    components: [BASIC, HRA, TDS],
  })

  it('works a percentage out against the monthly gross', () => {
    expect(result.components.find((c) => c.name === 'Basic Salary')!.amount).toBe(20000)
  })

  it('adds the earnings and the deductions separately', () => {
    expect(result.grossEarnings).toBe(25000)
    expect(result.otherDeductions).toBe(1000)
  })

  it('deducts nothing for loss of pay', () => {
    expect(result.lopAmount).toBe(0)
    expect(result.netPay).toBe(24000)
  })

  it('pays every working day', () => {
    expect(result.payableDays).toBe(26)
  })

  it('has nothing to complain about', () => {
    expect(result.validationCodes).toEqual([])
  })
})

describe('loss of pay', () => {
  it('costs the monthly figure divided by the month’s working days', () => {
    const result = computeLine({
      monthlyGross: 26000, workingDays: 26, lopDays: 2,
      components: [{ ...BASIC, value: 100 }],
    })
    expect(result.perDayRate).toBe(1000)
    expect(result.lopAmount).toBe(2000)
    expect(result.netPay).toBe(24000)
    expect(result.payableDays).toBe(24)
  })

  // The divisor is the month's own working days, which is the whole reason
  // neither 25 nor 30 appears anywhere in the engine.
  it('costs more per day in a short month than a long one', () => {
    const short = computeLine({
      monthlyGross: 30000, workingDays: 24, lopDays: 1, components: [{ ...BASIC, value: 100 }],
    })
    const long = computeLine({
      monthlyGross: 30000, workingDays: 27, lopDays: 1, components: [{ ...BASIC, value: 100 }],
    })
    expect(short.perDayRate).toBe(1250)
    expect(long.perDayRate).toBeCloseTo(1111.11, 2)
    expect(short.lopAmount).toBeGreaterThan(long.lopAmount)
  })

  it('handles half a day', () => {
    const result = computeLine({
      monthlyGross: 26000, workingDays: 26, lopDays: 0.5,
      components: [{ ...BASIC, value: 100 }],
    })
    expect(result.lopAmount).toBe(500)
    expect(result.payableDays).toBe(25.5)
  })

  it('says so when LOP exceeds the working days rather than paying a negative', () => {
    const result = computeLine({
      monthlyGross: 26000, workingDays: 26, lopDays: 30,
      components: [{ ...BASIC, value: 100 }],
    })
    expect(result.validationCodes).toContain('LOP_EXCEEDS_WORKING_DAYS')
    expect(result.validationCodes).toContain('NEGATIVE_NET')
  })

  it('does not divide by zero when the working days were never set', () => {
    const result = computeLine({
      monthlyGross: 26000, workingDays: 0, lopDays: 2, components: [BASIC],
    })
    expect(Number.isFinite(result.lopAmount)).toBe(true)
    expect(result.lopAmount).toBe(0)
    expect(result.validationCodes).toContain('WORKING_DAYS_NOT_SET')
    expect(result.validationCodes).toContain('NO_WORKING_DAYS')
  })
})

// D106: being marked absent is a matter for HR to price, not an automatic cut.
// There is deliberately no absentDays input here at all — the engine cannot
// deduct for an absence because it is never told about one.
describe('what is never deducted', () => {
  it('takes no input for absences at all', () => {
    const result = computeLine({
      monthlyGross: 26000, workingDays: 26, lopDays: 0,
      components: [{ ...BASIC, value: 100 }],
    })
    expect(result.netPay).toBe(26000)
  })

  it('ships no statutory deduction of any kind', () => {
    const result = computeLine({
      monthlyGross: 50000, workingDays: 26, lopDays: 0,
      components: [{ ...BASIC, value: 100 }],
    })
    // No provident fund, no professional tax, no income tax. Only what HR
    // configured, and HR configured one earning.
    expect(result.otherDeductions).toBe(0)
    expect(result.totalDeductions).toBe(0)
    expect(result.netPay).toBe(50000)
  })
})

describe('HR typing an amount over the calculation', () => {
  it('uses the figure HR typed and marks the line as edited', () => {
    const result = computeLine({
      monthlyGross: 40000, workingDays: 26, lopDays: 0,
      components: [{ ...BASIC, overrideAmount: 21500 }, HRA],
    })
    const basic = result.components.find((c) => c.name === 'Basic Salary')!
    expect(basic.amount).toBe(21500)
    expect(basic.isOverridden).toBe(true)
    expect(result.components.find((c) => c.name === 'House Rent Allowance')!.isOverridden)
      .toBe(false)
    expect(result.grossEarnings).toBe(26500)
  })

  it('accepts an override of zero, which is not the same as no override', () => {
    const result = computeLine({
      monthlyGross: 40000, workingDays: 26, lopDays: 0,
      components: [{ ...HRA, overrideAmount: 0 }],
    })
    expect(result.components[0]!.amount).toBe(0)
    expect(result.components[0]!.isOverridden).toBe(true)
  })
})

describe('rounding', () => {
  // The printed lines must add up to the printed total. Totalling the exact
  // values and rounding at the end is how a payslip ends up a paisa out from
  // its own breakdown.
  it('sums the rounded lines, so the breakdown adds up to the total', () => {
    const result = computeLine({
      monthlyGross: 33333.33, workingDays: 26, lopDays: 0,
      components: [
        { ...BASIC, value: 33.33 },
        { ...HRA, calculation: 'PERCENT_OF_GROSS', value: 33.33 },
        { name: 'Other', type: 'EARNING', calculation: 'PERCENT_OF_GROSS', value: 33.34 },
      ],
    })
    const added = result.components.reduce((t, c) => t + c.amount, 0)
    expect(Math.round(added * 100) / 100).toBe(result.grossEarnings)
  })

  it('rounds half a paisa up, the way an invoice does', () => {
    const result = computeLine({
      monthlyGross: 1000.05, workingDays: 2, lopDays: 1,
      components: [{ ...BASIC, value: 100 }],
    })
    // 1000.05 / 2 = 500.025 → 500.03
    expect(result.perDayRate).toBe(500.03)
  })

  it('keeps a percentage of an awkward gross to the paisa', () => {
    const result = computeLine({
      monthlyGross: 12345.67, workingDays: 26, lopDays: 0,
      components: [{ ...BASIC, value: 33 }],
    })
    expect(result.components[0]!.amount).toBe(4074.07)
  })
})

describe('what stops a line being paid', () => {
  it('flags a person with no salary recorded', () => {
    const result = computeLine({
      monthlyGross: 0, workingDays: 26, lopDays: 0, components: [HRA],
    })
    expect(result.validationCodes).toContain('NO_SALARY')
  })

  it('flags a person with no breakdown at all', () => {
    const result = computeLine({
      monthlyGross: 40000, workingDays: 26, lopDays: 0, components: [],
    })
    expect(result.validationCodes).toContain('NO_BREAKDOWN')
    expect(result.grossEarnings).toBe(0)
  })

  it('flags a negative net rather than quietly paying zero', () => {
    const result = computeLine({
      monthlyGross: 10000, workingDays: 26, lopDays: 0,
      components: [{ ...HRA, value: 1000 }, { ...TDS, value: 5000 }],
    })
    expect(result.netPay).toBe(-4000)
    expect(result.validationCodes).toContain('NEGATIVE_NET')
  })
})

describe('a run’s totals', () => {
  it('adds the lines up', () => {
    const totals = totalsFor([
      { grossEarnings: 25000, lopAmount: 1000, totalDeductions: 2000, netPay: 23000 },
      { grossEarnings: 15000.5, lopAmount: 0, totalDeductions: 500.25, netPay: 14500.25 },
    ])
    expect(totals).toEqual({
      totalGross: 40000.5, totalLop: 1000, totalDeductions: 2500.25, totalNet: 37500.25,
    })
  })

  it('is zero for an empty run rather than NaN', () => {
    expect(totalsFor([])).toEqual({
      totalGross: 0, totalLop: 0, totalDeductions: 0, totalNet: 0,
    })
  })
})
