import { prisma } from '../database/prisma.js'

/**
 * The defaults every system setting falls back to (PRD §22).
 *
 * Kept here rather than in the router because business logic needs them too:
 * the Casual Leave cap is enforced in leave.service, and a second copy of the
 * number there would drift the moment one of them changed. The router owns the
 * *schema* that validates writes; this module owns the values reads see.
 */
export const SETTING_DEFAULTS = {
  organizationTimezone: 'Asia/Kolkata',
  forgotCheckoutReminderDelayMinutes: 60,
  casualLeaveMaxRequestDays: 7,
  casualLeaveMonthlyAccrual: 1,
  /**
   * Sick leave now accrues like casual leave (DENDO, 2026-10-20; PRD §53a).
   *
   * Before this it had no allowance at all. An intern has a single pool rather
   * than two, so this figure applies to full-time employees only.
   */
  sickLeaveMonthlyAccrual: 1,
  /**
   * The most that can be credited to one pool in a leave year, which runs
   * April to March. At 1 a month the cap is reached exactly; it exists so that
   * raising the monthly figure cannot quietly hand out more than a year's
   * worth.
   */
  leaveAnnualCap: 12,
  medicalCertificateMaxSizeMb: 10,
  medicalCertificateAllowedTypes: ['application/pdf', 'image/png'],
  medicalCertificateRetentionDays: 365,

  /**
   * Whether the office radius is enforced on check-in.
   *
   * On by default — turning it off is a deliberate act, not the state a fresh
   * install falls into. When off the distance is still measured and stored, so
   * switching it back on can be judged against real punches.
   */
  attendanceGeofenceEnabled: true,
  /**
   * Whether a punch must arrive from the office network.
   *
   * Off by default, and deliberately so: switching it on with an empty or
   * wrong range list would refuse every check-in in the building. An admin
   * turns it on once they have confirmed the office's public address, and the
   * check is skipped entirely while the range list is empty for the same
   * reason.
   */
  attendanceIpCheckEnabled: false,
  /**
   * Addresses a punch may arrive from — plain IPs or CIDR ranges, v4 or v6.
   *
   * A list rather than one address because an office commonly egresses through
   * more than one link, and because most Indian business broadband hands out a
   * dynamic address: without a static IP this list needs updating whenever the
   * ISP rotates it, which is exactly why it lives in settings.
   */
  attendanceAllowedIpRanges: [] as string[],

  /**
   * Sign-in attempt limits (2026-10-12).
   *
   * Only FAILED attempts count. The whole office shares one public address, so
   * counting every sign-in would lock the building out on a normal morning.
   * Even so, the per-address figure has to leave room for an office's worth of
   * honest typos — raise it here rather than in code if it proves too tight.
   */
  loginMaxFailuresPerAddress: 10,
  loginAddressWindowMinutes: 15,
  loginMaxFailuresPerAccount: 5,
  loginAccountLockMinutes: 15,

  /**
   * What a payslip prints at the top (DENDO, 2026-10-15).
   *
   * Settings rather than constants because these are the parts of a payslip
   * that are nobody's business to change in code: a registered address moves,
   * and the closing note is wording HR owns. The address and note are blank by
   * default and simply left off the page while they are — an invented address
   * on a pay document is worse than none.
   */
  /**
   * A bill is mandatory on a claim above this amount (DENDO, 2026-10-15: 100).
   *
   * A setting, not a constant, because it is a figure DENDO will want to move.
   * There is deliberately no maximum claim amount anywhere: HR's approval is
   * the gate, and a cap in code would only stop a genuine large expense being
   * recorded at all (DENDO, 2026-10-16).
   */
  reimbursementReceiptRequiredAbove: 100,

  /**
   * The uploaded organisation logo, as a FileObject id — empty for none.
   *
   * Empty is the normal state: the apps then show the logo that ships with
   * them, so there is never a moment with no mark at all. Uploading one
   * replaces it everywhere at once — the panel, the employee website and every
   * payslip issued from then on (DENDO, 2026-10-16).
   */
  brandLogoFileId: '',

  payslipCompanyName: 'DENDO',
  /**
   * Statutory identifiers printed under the address (DENDO, 2026-10-20).
   *
   * Blank by default and left off the page while blank, like the address: a
   * made-up PAN on a pay document is worse than no PAN.
   */
  payslipCompanyPan: '',
  payslipCompanyGstin: '',
  /**
   * A second address — the operations or admin office — shown only when it is
   * switched on. Off by default, so a company with one office prints one.
   */
  payslipSecondAddressEnabled: false,
  payslipCompanySecondAddress: '',
  payslipSecondAddressLabel: 'Admin Office',
  payslipCompanyAddress: '',
  payslipFooterNote: '',

  /**
   * The two accounts a payroll journal entry needs that are not a pay
   * component's own (DENDO, 2026-10-22).
   *
   * Held as settings, and as the account's own name rather than an id, so the
   * entry reads the way the accountant wrote it. Blank is allowed: the entry
   * then uses the fallback wording below, which is visibly a placeholder
   * rather than a guess at their chart of accounts.
   */
  payrollNetPayableAccount: 'Salaries Payable',
  payrollLopAccount: 'Loss of Pay Recovered',
} as const

export type SettingKey = keyof typeof SETTING_DEFAULTS

/**
 * One setting, falling back to its default when unset.
 *
 * An admin who has never opened the settings page has no rows at all, so the
 * absent case is normal rather than an error.
 */
export const readSetting = async <K extends SettingKey>(
  key: K,
): Promise<(typeof SETTING_DEFAULTS)[K]> => {
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  return (row?.value as (typeof SETTING_DEFAULTS)[K]) ?? SETTING_DEFAULTS[key]
}

/** Every setting, stored values layered over the defaults. */
export const readAllSettings = async (): Promise<Record<string, unknown>> => {
  const rows = await prisma.systemSetting.findMany()
  return { ...SETTING_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) }
}

/**
 * The three attendance controls, read in one query.
 *
 * Every punch needs all of them, and three `readSetting` calls would be three
 * round trips on the hottest write path in the system.
 */
export const readAttendancePolicy = async () => {
  const rows = await prisma.systemSetting.findMany({
    where: {
      key: {
        in: ['attendanceGeofenceEnabled', 'attendanceIpCheckEnabled', 'attendanceAllowedIpRanges'],
      },
    },
  })
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  const read = <K extends SettingKey>(key: K) =>
    (stored[key] as (typeof SETTING_DEFAULTS)[K] | undefined) ?? SETTING_DEFAULTS[key]

  return {
    geofenceEnabled: read('attendanceGeofenceEnabled'),
    ipCheckEnabled: read('attendanceIpCheckEnabled'),
    allowedIpRanges: read('attendanceAllowedIpRanges'),
  }
}
