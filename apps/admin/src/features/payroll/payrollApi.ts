import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export type PayComponentType = 'EARNING' | 'DEDUCTION'
export type PayComponentCalculation = 'FIXED' | 'PERCENT_OF_GROSS'
export type PayslipStatus = 'DRAFT' | 'PUBLISHED'
/** Who a component is offered to when generating a payslip. */
export type PayComponentAudience = 'ALL' | 'EMPLOYEE' | 'INTERN'

export type PayrollRunStatus = 'DRAFT' | 'REVIEWED' | 'APPROVED' | 'PAID' | 'CANCELLED'

export interface PayComponent {
  id: string
  name: string
  type: PayComponentType
  calculation: PayComponentCalculation
  /** The ledger account it posts to in the journal entry. Null while unmapped. */
  accountId: string | null
  /**
   * Who it suits. A full-time employee has a Basic Salary and no stipend; an
   * intern has the reverse.
   */
  appliesTo: PayComponentAudience
  /** An amount when FIXED; a percentage of monthly gross when PERCENT_OF_GROSS. */
  defaultValue: number
  isActive: boolean
  displayOrder: number
}

export interface SalaryStructureLine {
  id: string
  componentId: string
  name: string
  type: PayComponentType
  componentIsActive: boolean
  calculation: PayComponentCalculation
  value: number
  displayOrder: number
}

/**
 * A reusable breakdown HR assigns to people (DENDO, 2026-10-22).
 *
 * Assigning one COPIES its lines onto the person, so editing a structure
 * later changes who is assigned it next and nobody who already was.
 */
export interface SalaryStructure {
  id: string
  name: string
  appliesTo: PayComponentAudience
  note: string | null
  isActive: boolean
  lines: SalaryStructureLine[]
}

/** A ledger account, named by an admin — none ship with the system. */
export interface PayrollAccount {
  id: string
  name: string
  code: string | null
  note: string | null
  isActive: boolean
}

export interface EmployeeSalaryLine {
  id: string
  componentId: string | null
  name: string
  type: PayComponentType
  calculation: PayComponentCalculation
  value: number
  displayOrder: number
}

export interface EmployeeSalary {
  id: string
  employeeId: string
  monthlyGross: number
  effectiveFrom: string
  note: string | null
  structureId: string | null
  structureName: string | null
  lines: EmployeeSalaryLine[]
}

export interface PayrollOverride {
  id: string
  field: string
  previousValue: string
  newValue: string
  reason: string
  changedByAdminId: string | null
  at: string
}

export interface PayrollRunLineComponent {
  id: string
  componentId: string | null
  name: string
  type: PayComponentType
  calculation: PayComponentCalculation
  value: number
  amount: number
  /** True when HR typed the amount instead of letting it be worked out. */
  isOverridden: boolean
  displayOrder: number
}

export interface PayrollRunLine {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  employeeType: 'EMPLOYEE' | 'INTERN'
  department: string | null
  designation: string | null
  workingDays: number
  workedDays: number
  paidLeaveDays: number
  lopDays: number
  absentDays: number
  unmarkedDays: number
  payableDays: number
  /** Which figures HR typed rather than accepted from the records. */
  overriddenFields: string[]
  monthlyGross: number
  grossEarnings: number
  lopAmount: number
  otherDeductions: number
  totalDeductions: number
  netPay: number
  /** Why this line cannot be paid yet. Empty means it is ready. */
  validationCodes: string[]
  isExcluded: boolean
  excludeReason: string | null
  payslipId: string | null
  components: PayrollRunLineComponent[]
  overrides: PayrollOverride[]
}

export interface PayrollRun {
  id: string
  reference: string
  /** `YYYY-MM`. */
  month: string
  frequency: 'MONTHLY'
  status: PayrollRunStatus
  /** The month's working days, and so the LOP divisor. */
  workingDays: number
  payDate: string
  note: string | null
  totalGross: number
  totalLop: number
  totalDeductions: number
  totalNet: number
  needsReapproval: boolean
  reviewedAt: string | null
  reviewedByAdminId: string | null
  approvedAt: string | null
  approvedByAdminId: string | null
  paidAt: string | null
  paidByAdminId: string | null
  cancelledAt: string | null
  cancelReason: string | null
  journalEntry: { id: string; reference: string } | null
  blockingCount: number
  lines: PayrollRunLine[]
}

export type PayrollRunSummary = Omit<PayrollRun, 'lines'> & { people: number }

export interface JournalEntryLine {
  id: string
  accountName: string
  accountCode: string | null
  debit: number
  credit: number
  description: string | null
  displayOrder: number
}

export interface JournalEntry {
  id: string
  reference: string
  runId: string
  entryDate: string
  narration: string | null
  totalDebit: number
  totalCredit: number
  isBalanced: boolean
  lines: JournalEntryLine[]
}

/** The EPF Form 11 declaration — a joining document, not a pay rule. */
export interface EpfForm11 {
  employeeId: string
  wasEpfMember: boolean
  wasPensionMember: boolean
  uan: string | null
  previousPfNumber: string | null
  previousPensionNumber: string | null
  dateOfExitPrevious: string | null
  isInternationalWorker: boolean
  passportNumber: string | null
  passportValidFrom: string | null
  passportValidTo: string | null
  declaredOn: string | null
  note: string | null
  documentFileId: string | null
  updatedAt: string
}

export interface PayslipLine {
  id: string
  name: string
  type: PayComponentType
  amount: number
  /** Earned under this line so far this year. Null when not shown. */
  yearToDate: number | null
}

export interface Payslip {
  id: string
  /** This payslip's own reference, e.g. PS-2026-10-004. */
  reference: string | null
  /** Snapshotted at generation; an intern's payslip hides the journal entry. */
  employeeType: 'EMPLOYEE' | 'INTERN'
  employeeId: string
  /** `YYYY-MM` — the month being paid for, not the month it is paid in. */
  month: string
  status: PayslipStatus
  payDate: string
  paymentMode: string | null
  monthlyGross: number
  employeeCode: string
  employeeName: string
  department: string | null
  designation: string | null
  /** Already masked by the server to the last four digits. */
  bankAccount: string | null
  bankName: string | null
  /** The letterhead as it stood when this payslip was issued. */
  companyName: string
  companyAddress: string | null
  companySecondAddress: string | null
  companyPan: string | null
  companyGstin: string | null
  footerNote: string | null
  /** The monthly run that produced it, if one did. */
  payrollRunReference: string | null
  /** The payroll entry for one issued outside a run, e.g. PE-2027-03-001. */
  payrollEntryReference: string | null
  journalEntryReference: string | null
  totalEarnings: number
  totalDeductions: number
  netPay: number
  attendance: {
    workingDays: number | null
    absentDays: number | null
    paymentDays: number | null
    unmarkedDays: number | null
    lossOfPayDays: number | null
  } | null
  leaveLines: { id: string; label: string; allocated: number; used: number; balance: number }[]
  grossYearToDate: number | null
  publishedAt: string | null
  lines: PayslipLine[]
}

export interface PayslipSuggestion {
  employeeId: string
  month: string
  attendance: {
    workingDays: number
    absentDays: number
    paymentDays: number
    unmarkedDays: number
    lossOfPayDays: number
  }
  leave: { label: string; allocated: number; used: number; balance: number }[]
  yearToDate: {
    leaveYearStart: string
    /** How many issued payslips went into it — zero means nothing to go on. */
    payslipsCounted: number
    grossYearToDate: number
    lines: { name: string; amount: number }[]
  }
}

export interface PayslipListParams {
  page?: number
  pageSize?: number
  month?: string
  employeeId?: string
  status?: PayslipStatus
}

/**
 * Payroll (DENDO, 2026-10-15).
 *
 * Every one of these endpoints is refused for a Department Admin, including
 * the component library — pay is organisation-wide sensitive. The two payslip
 * reads double as the employee's own, where the server narrows them to that
 * person's issued payslips.
 */
export const payrollApi = api.injectEndpoints({
  endpoints: (build) => ({
    payComponents: build.query<PayComponent[], { forEmployeeType?: 'EMPLOYEE' | 'INTERN' } | void>({
      query: (params) => ({
        url: '/payroll/components',
        params: params?.forEmployeeType ? { forEmployeeType: params.forEmployeeType } : undefined,
      }),
      providesTags: ['PayComponent'],
    }),
    createPayComponent: build.mutation<PayComponent, Record<string, unknown>>({
      query: (body) => ({ url: '/payroll/components', method: 'POST', body }),
      invalidatesTags: ['PayComponent'],
    }),
    updatePayComponent: build.mutation<PayComponent, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/payroll/components/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['PayComponent'],
    }),
    // Removing a component changes nothing on a payslip already generated —
    // each line was copied onto it, name and amount both.
    deletePayComponent: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/payroll/components/${id}`, method: 'DELETE' }),
      invalidatesTags: ['PayComponent'],
    }),

    salaryStructures: build.query<SalaryStructure[], void>({
      query: () => ({ url: '/payroll/structures' }),
      providesTags: ['SalaryStructure'],
    }),
    createSalaryStructure: build.mutation<SalaryStructure, Record<string, unknown>>({
      query: (body) => ({ url: '/payroll/structures', method: 'POST', body }),
      invalidatesTags: ['SalaryStructure'],
    }),
    // Editing a structure cannot reach anybody already assigned it — their
    // breakdown was copied when it was assigned — so no salary tag here.
    updateSalaryStructure: build.mutation<
      SalaryStructure,
      { id: string; body: Record<string, unknown> }
    >({
      query: ({ id, body }) => ({ url: `/payroll/structures/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['SalaryStructure'],
    }),
    deleteSalaryStructure: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/payroll/structures/${id}`, method: 'DELETE' }),
      invalidatesTags: ['SalaryStructure'],
    }),

    payrollAccounts: build.query<PayrollAccount[], void>({
      query: () => ({ url: '/payroll/accounts' }),
      providesTags: ['PayrollAccount'],
    }),
    createPayrollAccount: build.mutation<PayrollAccount, Record<string, unknown>>({
      query: (body) => ({ url: '/payroll/accounts', method: 'POST', body }),
      invalidatesTags: ['PayrollAccount'],
    }),
    updatePayrollAccount: build.mutation<
      PayrollAccount,
      { id: string; body: Record<string, unknown> }
    >({
      query: ({ id, body }) => ({ url: `/payroll/accounts/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['PayrollAccount'],
    }),
    deletePayrollAccount: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/payroll/accounts/${id}`, method: 'DELETE' }),
      invalidatesTags: ['PayrollAccount', 'PayComponent'],
    }),

    /**
     * The payroll run (DENDO, 2026-10-22).
     *
     * Every mutation returns the whole run, because every one of them can
     * move the totals and the status — a partial update would leave the
     * dashboard disagreeing with itself.
     */
    payrollRuns: build.query<PayrollRunSummary[], { month?: string; status?: PayrollRunStatus }>({
      query: (params) => ({ url: '/payroll/runs', params }),
      providesTags: ['PayrollRun'],
    }),
    payrollRun: build.query<PayrollRun, string>({
      query: (id) => ({ url: `/payroll/runs/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'PayrollRun', id }],
    }),
    createPayrollRun: build.mutation<
      PayrollRun,
      { month: string; payDate: string; workingDays: number; note?: string; employeeIds?: string[] }
    >({
      query: (body) => ({ url: '/payroll/runs', method: 'POST', body }),
      invalidatesTags: ['PayrollRun'],
    }),
    setRunWorkingDays: build.mutation<
      PayrollRun,
      { id: string; workingDays: number; payDate?: string; note?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/payroll/runs/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['PayrollRun'],
    }),
    recalculatePayrollRun: build.mutation<PayrollRun, string>({
      query: (id) => ({ url: `/payroll/runs/${id}/recalculate`, method: 'POST' }),
      invalidatesTags: ['PayrollRun'],
    }),
    /** A correction to one person, with the reason the server requires. */
    updateRunLine: build.mutation<PayrollRun, { lineId: string; body: Record<string, unknown> }>({
      query: ({ lineId, body }) => ({
        url: `/payroll/run-lines/${lineId}`, method: 'PATCH', body,
      }),
      invalidatesTags: ['PayrollRun'],
    }),
    reviewPayrollRun: build.mutation<PayrollRun, string>({
      query: (id) => ({ url: `/payroll/runs/${id}/review`, method: 'POST' }),
      invalidatesTags: ['PayrollRun'],
    }),
    approvePayrollRun: build.mutation<PayrollRun, string>({
      query: (id) => ({ url: `/payroll/runs/${id}/approve`, method: 'POST' }),
      invalidatesTags: ['PayrollRun'],
    }),
    markPayrollRunPaid: build.mutation<PayrollRun, string>({
      query: (id) => ({ url: `/payroll/runs/${id}/mark-paid`, method: 'POST' }),
      invalidatesTags: ['PayrollRun'],
    }),
    cancelPayrollRun: build.mutation<PayrollRun, { id: string; reason: string }>({
      query: ({ id, reason }) => ({
        url: `/payroll/runs/${id}/cancel`, method: 'POST', body: { reason },
      }),
      invalidatesTags: ['PayrollRun'],
    }),

    /**
     * The payslip for one person in a run (Raj, 2026-10-22).
     *
     * The real one once it exists, and before that a preview built by the
     * same code that generation uses — so a month can be checked while the
     * run is still a draft, and what HR checks is what goes out.
     */
    runLinePayslip: build.query<{ isPreview: boolean; payslip: Payslip }, string>({
      query: (lineId) => ({ url: `/payroll/run-lines/${lineId}/payslip` }),
      // Tied to the run rather than cached on its own: correcting a line
      // changes the payslip it would produce, and a stale preview is exactly
      // the thing this is supposed to prevent.
      providesTags: ['PayrollRun'],
    }),

    journalEntry: build.query<JournalEntry, string>({
      query: (runId) => ({ url: `/payroll/runs/${runId}/journal-entry` }),
      providesTags: (_r, _e, runId) => [{ type: 'JournalEntry', id: runId }],
    }),
    // No createJournalEntry: a run's entry is made with the run and rebuilt
    // as it changes (DENDO, 2026-10-26), so there is nothing to call.
    generateRunPayslips: build.mutation<
      { runId: string; created: number; payslipIds: string[]
        skipped: { employeeName: string; reason: string }[] },
      string
    >({
      query: (runId) => ({ url: `/payroll/runs/${runId}/payslips`, method: 'POST' }),
      invalidatesTags: ['PayrollRun', 'Payslip'],
    }),

    /**
     * Issues every draft payslip a run produced, in one act (Raj,
     * 2026-10-23). Idempotent: a second call issues nothing and says so.
     */
    issueRunPayslips: build.mutation<
      { runId: string; issued: number; alreadyIssued: number; names: string[] },
      string
    >({
      query: (runId) => ({ url: `/payroll/runs/${runId}/payslips/issue`, method: 'POST' }),
      invalidatesTags: ['PayrollRun', 'Payslip'],
    }),

    epfForm11: build.query<EpfForm11 | null, string>({
      query: (employeeId) => ({ url: `/payroll/epf-form-11/${employeeId}` }),
      providesTags: (_r, _e, employeeId) => [{ type: 'EpfForm11', id: employeeId }],
    }),
    saveEpfForm11: build.mutation<
      EpfForm11,
      { employeeId: string; body: Record<string, unknown> }
    >({
      query: ({ employeeId, body }) => ({
        url: `/payroll/epf-form-11/${employeeId}`, method: 'PUT', body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [{ type: 'EpfForm11', id: employeeId }],
    }),

    salaryHistory: build.query<EmployeeSalary[], string>({
      query: (employeeId) => ({ url: `/payroll/salaries/${employeeId}` }),
      providesTags: (_r, _e, employeeId) => [{ type: 'EmployeeSalary', id: employeeId }],
    }),
    setSalary: build.mutation<
      EmployeeSalary,
      { employeeId: string; monthlyGross: number; effectiveFrom: string; note?: string }
    >({
      query: ({ employeeId, ...body }) => ({
        url: `/payroll/salaries/${employeeId}`, method: 'PUT', body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [{ type: 'EmployeeSalary', id: employeeId }],
    }),

    /**
     * What the HRMS already knows about a month (DENDO, 2026-10-20).
     *
     * Only ever a suggestion: HR takes these figures or types their own, and
     * nothing reaches a payslip without them accepting it.
     */
    payslipSuggestion: build.query<PayslipSuggestion, { employeeId: string; month: string }>({
      query: (params) => ({ url: '/payroll/payslips/suggest', params }),
    }),

    payslips: build.query<Paginated<Payslip>, PayslipListParams>({
      query: (params) => ({ url: '/payroll/payslips', params }),
      providesTags: ['Payslip'],
    }),
    payslip: build.query<Payslip, string>({
      query: (id) => ({ url: `/payroll/payslips/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'Payslip', id }],
    }),
    generatePayslip: build.mutation<
      Payslip,
      {
        employeeId: string
        month: string
        /** Required: DENDO credits on a different date each month. */
        payDate: string
        attendance?: Record<string, number>
        leaveLines?: { label: string; allocated: number; used: number; balance: number }[]
        grossYearToDate?: number
        lineYearToDate?: { name: string; amount: number }[]
        componentIds?: string[]
        /** The breakdown with this payslip's own figures, not the library's. */
        components?: {
          componentId: string
          calculation?: PayComponentCalculation
          value?: number
        }[]
        paymentMode?: string
      }
    >({
      query: (body) => ({ url: '/payroll/payslips', method: 'POST', body }),
      invalidatesTags: ['Payslip'],
    }),
    updatePayslip: build.mutation<Payslip, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/payroll/payslips/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Payslip'],
    }),
    // Issuing is one-way: from here the employee can see it and nobody can
    // change it.
    publishPayslip: build.mutation<Payslip, string>({
      query: (id) => ({ url: `/payroll/payslips/${id}/publish`, method: 'POST' }),
      invalidatesTags: ['Payslip'],
    }),
    deletePayslip: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/payroll/payslips/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Payslip'],
    }),
  }),
})

export const {
  usePayComponentsQuery, useCreatePayComponentMutation, useUpdatePayComponentMutation,
  useDeletePayComponentMutation,
  useSalaryStructuresQuery, useCreateSalaryStructureMutation,
  useUpdateSalaryStructureMutation, useDeleteSalaryStructureMutation,
  usePayrollAccountsQuery, useCreatePayrollAccountMutation,
  useUpdatePayrollAccountMutation, useDeletePayrollAccountMutation,
  usePayrollRunsQuery, usePayrollRunQuery, useCreatePayrollRunMutation,
  useSetRunWorkingDaysMutation, useRecalculatePayrollRunMutation, useUpdateRunLineMutation,
  useReviewPayrollRunMutation, useApprovePayrollRunMutation,
  useMarkPayrollRunPaidMutation, useCancelPayrollRunMutation,
  useJournalEntryQuery, useGenerateRunPayslipsMutation,
  useRunLinePayslipQuery, useIssueRunPayslipsMutation,
  useEpfForm11Query, useSaveEpfForm11Mutation,
  useSalaryHistoryQuery, useSetSalaryMutation,
  usePayslipsQuery, usePayslipQuery, useLazyPayslipSuggestionQuery,
  useGeneratePayslipMutation, useUpdatePayslipMutation,
  usePublishPayslipMutation, useDeletePayslipMutation,
} = payrollApi
