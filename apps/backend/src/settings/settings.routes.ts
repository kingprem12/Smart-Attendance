import { Router } from 'express'
import { z } from 'zod'
import ipaddr from 'ipaddr.js'
import { prisma } from '../database/prisma.js'
import { authenticate } from '../middleware/authenticate.js'
import { requireAdmin, ORG_WIDE_ROLES } from '../middleware/authorize.js'
import { validate } from '../middleware/validate.js'
import { recordAudit } from '../audit/audit.service.js'
import { readAllSettings } from './settings.service.js'

/**
 * Global system settings (PRD §22).
 *
 * These are the values that must be tunable without a deployment — grace
 * period, CL limits, retention. Keeping them here rather than as constants is
 * what "not hard-coded" means in this system (TECHNICAL_DESIGN §5.7).
 *
 * The schema below is the authoritative list: an unknown key is rejected, so a
 * typo cannot silently create a setting nothing reads.
 */
/**
 * One entry of the office allow-list: `203.0.113.7`, `203.0.113.0/24`, or the
 * v6 equivalents. Parsed rather than pattern-matched — `ipaddr.js` is what
 * Express itself resolves `req.ip` with, so what validates here and what is
 * compared at punch time agree by construction.
 */
const ipRange = z.string().trim().min(1).max(64).refine(
  (value) => {
    try {
      if (value.includes('/')) ipaddr.parseCIDR(value)
      else ipaddr.parse(value)
      return true
    } catch {
      return false
    }
  },
  { message: 'Enter an IP address or CIDR range, e.g. 203.0.113.7 or 203.0.113.0/24' },
)

const settingsSchema = z
  .object({
    organizationTimezone: z.string().min(1).max(64),
    forgotCheckoutReminderDelayMinutes: z.number().int().min(5).max(1440),
    casualLeaveMaxRequestDays: z.number().int().min(1).max(60),
    casualLeaveMonthlyAccrual: z.number().min(0).max(10),
    // Zero turns sick accrual off without any code change, which is what
    // "configurable" has to mean here.
    sickLeaveMonthlyAccrual: z.number().min(0).max(10),
    leaveAnnualCap: z.number().min(0).max(365),
    medicalCertificateMaxSizeMb: z.number().int().min(1).max(50),
    medicalCertificateAllowedTypes: z.array(z.string().min(1)).min(1),
    medicalCertificateRetentionDays: z.number().int().min(30).max(3650),
    attendanceGeofenceEnabled: z.boolean(),
    attendanceIpCheckEnabled: z.boolean(),
    // Validated as real addresses or ranges on the way in. A typo saved here
    // is a lockout discovered by an employee at the door, not by the admin who
    // made it.
    attendanceAllowedIpRanges: z.array(ipRange).max(50),
    // Lower bounds stop a typo turning the limiter into a lockout: one failure
    // per address would bar the whole office after a single mistyped password.
    loginMaxFailuresPerAddress: z.number().int().min(5).max(1000),
    loginAddressWindowMinutes: z.number().int().min(1).max(1440),
    loginMaxFailuresPerAccount: z.number().int().min(3).max(100),
    loginAccountLockMinutes: z.number().int().min(1).max(1440),
    // Printed on every payslip. Blank address or note means that part of the
    // page is left off rather than printed empty.
    // Zero would make a bill mandatory on every claim, which is a legitimate
    // choice; there is no upper bound because there is no maximum claim.
    reimbursementReceiptRequiredAbove: z.number().min(0).max(99_999_999),
    // Set through /branding/logo rather than typed here; listed so the key is
    // known and a stray value is still refused.
    brandLogoFileId: z.union([z.string().uuid(), z.literal('')]),
    payslipCompanyName: z.string().trim().min(1).max(120),
    // Shapes are not validated: a PAN or GSTIN format that is wrong today is a
    // rule that changes without warning, and refusing a correct new one would
    // be worse than printing an odd-looking old one.
    payslipCompanyPan: z.string().trim().max(20),
    payslipCompanyGstin: z.string().trim().max(20),
    payslipSecondAddressEnabled: z.boolean(),
    payslipCompanySecondAddress: z.string().trim().max(300),
    payslipSecondAddressLabel: z.string().trim().max(40),
    payslipCompanyAddress: z.string().trim().max(300),
    payslipFooterNote: z.string().trim().max(300),

    /**
     * The two accounts a payroll journal entry needs beyond the components'
     * own (DENDO, 2026-10-22). Named, not referenced by id, so the entry
     * reads the way the accountant wrote it.
     */
    payrollNetPayableAccount: z.string().trim().max(120),
    payrollLopAccount: z.string().trim().max(120),
  })
  .partial()
  .strict()


export const settingsRouter = Router()
settingsRouter.use(authenticate)

// HR needs to read them (e.g. the CL cap shown in the UI); only Super Admin
// changes them (PRD §22).
settingsRouter.get('/', requireAdmin(...ORG_WIDE_ROLES), async (_req, res) => {
  res.json(await readAllSettings())
})

settingsRouter.patch(
  '/',
  requireAdmin('SUPER_ADMIN'),
  validate(settingsSchema),
  async (req, res) => {
    const before = await readAllSettings()
    const entries = Object.entries(req.body as Record<string, unknown>)

    await prisma.$transaction(async (tx) => {
      for (const [key, value] of entries) {
        await tx.systemSetting.upsert({
          where: { key },
          create: { key, value: value as never },
          update: { value: value as never },
        })
      }
      // Every setting change is audited with before/after (PRD §97).
      await recordAudit(
        req.subject!,
        {
          action: 'settings.update',
          entityType: 'SystemSetting',
          entityId: null,
          beforeData: Object.fromEntries(entries.map(([k]) => [k, before[k]])) as never,
          afterData: req.body,
        },
        tx,
      )
    })
    res.json(await readAllSettings())
  },
)
