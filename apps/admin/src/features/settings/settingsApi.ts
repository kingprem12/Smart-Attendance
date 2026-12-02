import { api } from '@/app/api'

export interface SystemSettings {
  organizationTimezone: string
  forgotCheckoutReminderDelayMinutes: number
  casualLeaveMaxRequestDays: number
  casualLeaveMonthlyAccrual: number
  medicalCertificateMaxSizeMb: number
  medicalCertificateAllowedTypes: string[]
  medicalCertificateRetentionDays: number
  attendanceGeofenceEnabled: boolean
  attendanceIpCheckEnabled: boolean
  /** Plain addresses or CIDR ranges, v4 or v6. */
  attendanceAllowedIpRanges: string[]
  /** Failed sign-in attempts, counted per address and per account. */
  loginMaxFailuresPerAddress: number
  loginAddressWindowMinutes: number
  loginMaxFailuresPerAccount: number
  loginAccountLockMinutes: number
  /** Printed at the top of every payslip, and recorded on each one when issued. */
  payslipCompanyName: string
  payslipCompanyAddress: string
  /** Statutory identifiers, printed under the address when set. */
  payslipCompanyPan: string
  payslipCompanyGstin: string
  /** The operations/admin office, shown only when switched on. */
  payslipSecondAddressEnabled: boolean
  payslipCompanySecondAddress: string
  payslipSecondAddressLabel: string
  payslipFooterNote: string
  /** A bill is mandatory on a reimbursement claim above this amount. */
  reimbursementReceiptRequiredAbove: number
}

export const settingsApi = api.injectEndpoints({
  endpoints: (build) => ({
    settings: build.query<SystemSettings, void>({
      query: () => '/settings',
      providesTags: ['Settings'],
    }),
    updateSettings: build.mutation<SystemSettings, Partial<SystemSettings>>({
      query: (body) => ({ url: '/settings', method: 'PATCH', body }),
      invalidatesTags: ['Settings', 'Dashboard'],
    }),
  }),
})

export const { useSettingsQuery, useUpdateSettingsMutation } = settingsApi
