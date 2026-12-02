import { api } from '@/app/api'

/**
 * The employee's own account and home screen (2026-10-12).
 *
 * Everything here is an endpoint the mobile app already uses. The website adds
 * no API of its own: an employee on the web can do exactly what the same
 * employee can do in the app, because it is the same server deciding.
 */

export interface MyAccount {
  id: string
  employeeCode: string
  firstName: string
  lastName: string
  email: string
  type: 'EMPLOYEE' | 'INTERN'
  designation: string | null
  currentDepartment: { id: string; name: string } | null
}

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const

/** `GET /me/profile` — more than `/auth/me`, and the only editable fields. */
export interface MyProfile extends MyAccount {
  status: string
  joiningDate: string
  mobileNumber: string | null
  profileImageId: string | null
  profileImageUrl: string | null
  bloodGroup: string | null
  emergencyName: string | null
  emergencyRelation: string | null
  emergencyMobile: string | null
}

export interface MyBankDetail {
  id: string
  accountHolderName: string
  bankName: string
  branchName: string
  /** Masked. The employee knows their own account; a passer-by need not. */
  accountNumber: string
  ifscCode: string
  accountType: 'SAVINGS' | 'CURRENT'
  proofFileId: string | null
  proofFileName: string | null
  updatedAt: string
}

export type NextAction = 'CHECK_IN' | 'BREAK_IN' | 'CHECK_OUT' | 'NONE'

export interface MyDashboard {
  workDate: string
  todayShift: { id: string; name: string; startMinute: number; endMinute: number } | null
  todayAttendance: {
    status: string
    checkInAt: string | null
    checkOutAt: string | null
    isLate: boolean
    flags: string[]
  } | null
  /** Decided by the server, so the page does not re-derive the punch rules. */
  nextAction: NextAction
  /** The admin's geofence setting: whether a punch must carry coordinates. */
  locationRequired?: boolean
  casualLeaveBalance: number
  openTaskCount: number
  unreadNotificationCount: number
  upcomingNonWorkingDays: { date: string; type: string; reason: string | null }[]
  /**
   * The working week so far — Monday to TODAY, not the whole week, so a week
   * in progress does not read as a bad one (DENDO, 2026-10-27).
   */
  thisWeek: {
    from: string
    to: string
    scheduledSoFar: number
    present: number
    late: number
    absent: number
    onLeave: number
  }
  /** Leave, permission and work from home still waiting on an approver. */
  pendingRequests: {
    id: string
    kind: 'LEAVE' | 'PERMISSION' | 'WFH'
    label: string
    detail: string
    fromDate: string
    toDate: string
  }[]
}

export interface Coordinates {
  latitude: number
  longitude: number
  accuracyMeters?: number
}

/** A punch carries coordinates only when the geofence is on. */
type PunchBody = Coordinates | Record<string, never>

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
export type LeaveType = 'CASUAL' | 'SICK' | 'LOSS_OF_PAY'

export interface MyAttendance {
  id: string
  workDate: string
  status: string
  checkInAt: string | null
  checkOutAt: string | null
  shiftNameSnapshot: string | null
  isLate: boolean
  lateByMinutes: number | null
  isEarlyCheckOut: boolean
  workedMinutes: number | null
  totalBreakMinutes: number | null
  breaks: {
    id: string
    type: 'LUNCH' | 'DINNER'
    breakOutAt: string
    breakInAt: string | null
    durationMinutes: number | null
  }[]
  /** The employee's own view of what HR will see on their record. */
  flags: { id: string; type: string; detail: string | null }[]
}

export interface MyAttendanceRequest {
  id: string
  workDate: string
  type: 'MANUAL_ATTENDANCE' | 'CORRECTION'
  requestedCheckInAt: string | null
  requestedCheckOutAt: string | null
  reason: string
  status: RequestStatus
  rejectionReason: string | null
  decisionAt: string | null
}

export interface MyLeave {
  id: string
  type: LeaveType
  fromDate: string
  toDate: string
  fromTime: string | null
  /** Working days charged, as a decimal string — 0.5 for a partial day. */
  days: string
  calendarDays: number
  /** The part no balance covered, charged as loss of pay. */
  unpaidDays?: string | null
  reason: string
  status: RequestStatus
  rejectionReason: string | null
}

export interface MyLeaveBalance {
  balance: number
  accruedTotal: number
  /** Leave actually taken: CONSUMPTION net of REVERSAL, never every debit. */
  consumedTotal: number
  employeeType: 'EMPLOYEE' | 'INTERN'
  /**
   * Every pool this person has (DENDO, 2026-10-20).
   *
   * Two for a full-time employee — casual and sick — and one for an intern,
   * labelled "Leave" because they spend it as either.
   */
  pools: {
    type: 'CASUAL' | 'SICK'
    label: string
    balance: number
    accruedTotal: number
    consumedTotal: number
  }[]
}

export interface MyPermission {
  id: string
  date: string
  startTime: string
  endTime: string
  durationMinutes: number
  reason: string
  status: RequestStatus
  rejectionReason: string | null
}

export interface MyWfh {
  id: string
  fromDate: string
  toDate: string
  reason: string | null
  status: RequestStatus
  rejectionReason: string | null
}

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED'

export interface MyTask {
  id: string
  title: string
  description: string | null
  status: TaskStatus
  startDate: string | null
  dueDate: string | null
  /** Set by the first admin review; while true nothing on the task may change. */
  isLocked: boolean
  lockedAt: string | null
  completedAt: string | null
  createdAt: string
  totalMinutes: number
  subtasks: { id: string; title: string; status: TaskStatus }[]
  timeEntries: { id: string; workDate: string; minutes: number; note: string | null }[]
  reviews: { id: string; adminName: string; feedback: string; createdAt: string }[]
}

export type QueryStatus = 'PENDING' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED'

export interface MyQuery {
  id: string
  subject: string
  body: string
  isConfidential: boolean
  status: QueryStatus
  resolvedAt: string | null
  closedAt: string | null
  createdAt: string
  messages: {
    id: string
    authorType: 'EMPLOYEE' | 'ADMIN'
    authorName: string
    body: string
    createdAt: string
  }[]
  reopenRequests: {
    id: string
    reason: string
    status: string
    rejectionReason: string | null
    createdAt: string
  }[]
}

/** `/work-calendar/months/:month` — which days the organisation works. */
export interface MonthCalendar {
  month: string
  timezone: string
  /** False means nobody has set this month's Saturdays up (D25). */
  isConfigured: boolean
  days: {
    date: string
    isWorkingDay: boolean
    source: 'BASELINE' | 'EXCEPTION'
    exceptionType: 'SATURDAY_OFF' | 'HOLIDAY' | 'COMPENSATORY_WORKING_DAY' | null
  }[]
}

/** A day HR granted this employee off while others work it (comp-off). */
export interface MyDayOff {
  id: string
  employeeId: string
  date: string
  reason: string | null
}

/** Informational only — never what decides a working day (D19). */
export interface CalendarEvent {
  id: string
  title: string
  type: 'COMPANY_EVENT' | 'ANNOUNCEMENT'
  startDate: string
  endDate: string
  description: string | null
}

export interface MyNotification {
  id: string
  type: string
  title: string
  body: string
  readAt: string | null
  createdAt: string
}

/**
 * A payslip as the employee receives it.
 *
 * Every field is a snapshot taken when it was issued, including the bank
 * account — already masked by the server — so the document never changes
 * underneath them. It matches `PayslipDocumentData` in the shared component,
 * which is declared separately because this bundle must not import from the
 * admin side.
 */
export interface MyPayslip {
  id: string
  /** This payslip's own reference, e.g. PS-2026-10-004. */
  reference: string | null
  /** Snapshotted at generation; an intern's payslip hides the journal entry. */
  employeeType: 'EMPLOYEE' | 'INTERN'
  month: string
  status: 'DRAFT' | 'PUBLISHED'
  payDate: string
  paymentMode: string | null
  monthlyGross: number
  employeeCode: string
  employeeName: string
  department: string | null
  designation: string | null
  bankAccount: string | null
  bankName: string | null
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
  companyName: string
  companyAddress: string | null
  companySecondAddress: string | null
  companyPan: string | null
  companyGstin: string | null
  footerNote: string | null
  lines: {
    id: string
    name: string
    type: 'EARNING' | 'DEDUCTION'
    amount: number
    yearToDate: number | null
  }[]
}

export interface MyExpenseCategory {
  id: string
  name: string
  isActive: boolean
  displayOrder: number
}

export type MyClaimStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'PAID'

export interface MyClaim {
  id: string
  employeeId: string
  categoryId: string | null
  /** The category name as it was when the claim was filed. */
  category: string
  description: string
  amount: number
  spentOn: string
  status: MyClaimStatus
  receiptFileId: string | null
  receiptName: string | null
  receiptPurged: boolean
  rejectionReason: string | null
  decisionAt: string | null
  cancelledAt: string | null
  paidAt: string | null
  paymentMode: string | null
  paymentNote: string | null
  createdAt: string
}

export interface MyClaimTotals {
  pending: { count: number; amount: number }
  approved: { count: number; amount: number }
  paid: { count: number; amount: number }
  rejected: { count: number; amount: number }
  cancelled: { count: number; amount: number }
}

export interface MyHolding {
  assignmentId: string
  assetId: string
  tag: string
  name: string
  kind: 'PHYSICAL' | 'DIGITAL'
  identifier: string | null
  category: string | null
  assignedOn: string
  assignNote: string | null
  acknowledgedAt: string | null
  returnedOn: string | null
  returnCondition: 'NEW' | 'GOOD' | 'FAIR' | 'DAMAGED' | null
}

export interface MyHoldings {
  data: MyHolding[]
  outstanding: number
  awaitingConfirmation: number
}

interface Page<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number; totalPages: number }
}

export const employeeApi = api.injectEndpoints({
  endpoints: (build) => ({
    myAccount: build.query<MyAccount, void>({
      query: () => '/auth/me',
      providesTags: ['Me'],
    }),
    myDashboard: build.query<MyDashboard, void>({
      query: () => '/dashboard/me',
      providesTags: ['Dashboard'],
    }),
    checkIn: build.mutation<unknown, PunchBody>({
      query: (body) => ({ url: '/attendance/check-in', method: 'POST', body }),
      invalidatesTags: ['Dashboard', 'Attendance'],
    }),
    checkOut: build.mutation<unknown, PunchBody>({
      query: (body) => ({ url: '/attendance/check-out', method: 'POST', body }),
      invalidatesTags: ['Dashboard', 'Attendance'],
    }),
    breakOut: build.mutation<unknown, void>({
      query: () => ({ url: '/attendance/break/out', method: 'POST' }),
      invalidatesTags: ['Dashboard', 'Attendance'],
    }),
    breakIn: build.mutation<unknown, void>({
      query: () => ({ url: '/attendance/break/in', method: 'POST' }),
      invalidatesTags: ['Dashboard', 'Attendance'],
    }),

    myAttendance: build.query<Page<MyAttendance>, { page?: number; from?: string; to?: string }>({
      query: (params) => ({ url: '/attendance/me', params }),
      providesTags: ['Attendance'],
    }),

    myAttendanceRequests: build.query<Page<MyAttendanceRequest>, { page?: number }>({
      query: (params) => ({ url: '/attendance-requests', params }),
      providesTags: ['AttendanceRequest'],
    }),
    /**
     * A missing or wrong attendance day, with a reason (PRD §41).
     *
     * Times are sent as full instants, built from the work date and the clock
     * time the employee typed — the server stores an instant, and deriving it
     * here from the date being corrected is what keeps a 22:00 punch on the
     * right day.
     */
    createAttendanceRequest: build.mutation<
      MyAttendanceRequest,
      {
        workDate: string
        type: 'MANUAL_ATTENDANCE' | 'CORRECTION'
        requestedCheckInAt?: string
        requestedCheckOutAt?: string
        reason: string
      }
    >({
      query: (body) => ({ url: '/attendance-requests', method: 'POST', body }),
      invalidatesTags: ['AttendanceRequest'],
    }),

    myLeaves: build.query<Page<MyLeave>, { page?: number }>({
      query: (params) => ({ url: '/leaves', params }),
      providesTags: ['Leave'],
    }),
    myLeaveBalance: build.query<MyLeaveBalance, void>({
      query: () => '/leaves/balance',
      providesTags: ['Leave'],
    }),
    createLeave: build.mutation<
      MyLeave,
      {
        type: LeaveType; fromDate: string; toDate: string; reason: string
        medicalCertificateFileId?: string
      }
    >({
      query: (body) => ({ url: '/leaves', method: 'POST', body }),
      // Approving leave writes attendance rows, and a cancellation clears
      // them, so both lists can change either way.
      invalidatesTags: ['Leave', 'Dashboard', 'Attendance'],
    }),
    cancelLeave: build.mutation<MyLeave, string>({
      query: (id) => ({ url: `/leaves/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['Leave', 'Dashboard', 'Attendance'],
    }),

    myPermissions: build.query<Page<MyPermission>, { page?: number }>({
      query: (params) => ({ url: '/permissions', params }),
      providesTags: ['Permission'],
    }),
    createPermission: build.mutation<
      MyPermission,
      { date: string; startTime: string; endTime: string; reason: string }
    >({
      query: (body) => ({ url: '/permissions', method: 'POST', body }),
      invalidatesTags: ['Permission'],
    }),
    cancelPermission: build.mutation<MyPermission, string>({
      query: (id) => ({ url: `/permissions/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['Permission'],
    }),

    myWfh: build.query<Page<MyWfh>, { page?: number }>({
      query: (params) => ({ url: '/wfh', params }),
      providesTags: ['Wfh'],
    }),
    createWfh: build.mutation<MyWfh, { fromDate: string; toDate: string; reason?: string }>({
      query: (body) => ({ url: '/wfh', method: 'POST', body }),
      invalidatesTags: ['Wfh'],
    }),
    cancelWfh: build.mutation<MyWfh, string>({
      query: (id) => ({ url: `/wfh/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['Wfh', 'Dashboard', 'Attendance'],
    }),

    myTasks: build.query<Page<MyTask>, { page?: number; status?: TaskStatus }>({
      query: (params) => ({ url: '/tasks', params }),
      providesTags: ['Task'],
    }),
    myTask: build.query<MyTask, string>({
      query: (taskId) => `/tasks/${taskId}`,
      providesTags: ['Task'],
    }),
    createTask: build.mutation<
      MyTask,
      { title: string; description?: string; startDate?: string; dueDate?: string }
    >({
      query: (body) => ({ url: '/tasks', method: 'POST', body }),
      invalidatesTags: ['Task', 'Dashboard'],
    }),
    updateTask: build.mutation<
      MyTask,
      { taskId: string; title?: string; description?: string; status?: TaskStatus; dueDate?: string }
    >({
      query: ({ taskId, ...body }) => ({ url: `/tasks/${taskId}`, method: 'PATCH', body }),
      invalidatesTags: ['Task', 'Dashboard'],
    }),
    addSubtask: build.mutation<unknown, { taskId: string; title: string }>({
      query: ({ taskId, ...body }) => ({ url: `/tasks/${taskId}/subtasks`, method: 'POST', body }),
      invalidatesTags: ['Task'],
    }),
    updateSubtask: build.mutation<unknown, { taskId: string; subtaskId: string; status: TaskStatus }>({
      query: ({ taskId, subtaskId, status }) => ({
        url: `/tasks/${taskId}/subtasks/${subtaskId}`, method: 'PATCH', body: { status },
      }),
      invalidatesTags: ['Task'],
    }),
    addTimeEntry: build.mutation<
      unknown,
      { taskId: string; workDate: string; minutes: number; note?: string }
    >({
      query: ({ taskId, ...body }) => ({ url: `/tasks/${taskId}/time-entries`, method: 'POST', body }),
      invalidatesTags: ['Task'],
    }),

    myQueries: build.query<Page<MyQuery>, { page?: number; status?: QueryStatus }>({
      query: (params) => ({ url: '/queries', params }),
      providesTags: ['Query'],
    }),
    myQuery: build.query<MyQuery, string>({
      query: (queryId) => `/queries/${queryId}`,
      providesTags: ['Query'],
    }),
    createQuery: build.mutation<
      MyQuery,
      { subject: string; body: string; isConfidential: boolean }
    >({
      query: (body) => ({ url: '/queries', method: 'POST', body }),
      invalidatesTags: ['Query'],
    }),
    addQueryMessage: build.mutation<unknown, { queryId: string; body: string }>({
      query: ({ queryId, body }) => ({
        url: `/queries/${queryId}/messages`, method: 'POST', body: { body },
      }),
      invalidatesTags: ['Query'],
    }),
    requestReopen: build.mutation<unknown, { queryId: string; reason: string }>({
      query: ({ queryId, reason }) => ({
        url: `/queries/${queryId}/reopen-requests`, method: 'POST', body: { reason },
      }),
      invalidatesTags: ['Query'],
    }),

    monthCalendar: build.query<MonthCalendar, string>({
      query: (month) => `/work-calendar/months/${month}`,
      providesTags: ['WorkCalendar'],
    }),
    myDaysOff: build.query<MyDayOff[], { from: string; to: string }>({
      query: (params) => ({ url: '/work-calendar/employee-days-off', params }),
      providesTags: ['WorkCalendar'],
    }),
    calendarEvents: build.query<CalendarEvent[], { from: string; to: string }>({
      query: (params) => ({ url: '/calendar/events', params }),
      providesTags: ['CalendarEvent'],
    }),

    myNotifications: build.query<
      Page<MyNotification> & { unreadCount: number },
      { page?: number; unreadOnly?: boolean }
    >({
      query: (params) => ({ url: '/notifications', params }),
      providesTags: ['Notification'],
    }),
    markNotificationsRead: build.mutation<unknown, { ids?: string[]; all?: boolean }>({
      query: (body) => ({ url: '/notifications/read', method: 'POST', body }),
      // The home page shows the unread count, so it changes with this too.
      invalidatesTags: ['Notification', 'Dashboard'],
    }),

    myProfile: build.query<MyProfile, void>({
      query: () => '/me/profile',
      providesTags: ['Me'],
    }),
    /**
     * The four fields PRD §13 makes the employee's, plus their blood group and
     * picture. The server's schema is strict, so anything else is refused
     * outright rather than quietly dropped — this sends only these.
     */
    updateMyProfile: build.mutation<
      MyProfile,
      {
        mobileNumber?: string
        bloodGroup?: string | null
        profileImageId?: string | null
        emergencyName?: string
        emergencyRelation?: string
        emergencyMobile?: string
      }
    >({
      query: (body) => ({ url: '/me/profile', method: 'PATCH', body }),
      invalidatesTags: ['Me'],
    }),

    /** Null until the employee has submitted it; that is not an error. */
    myBankDetail: build.query<MyBankDetail | null, void>({
      query: () => '/me/bank-detail',
      providesTags: ['BankDetail'],
    }),
    submitMyBankDetail: build.mutation<
      MyBankDetail,
      {
        accountHolderName: string
        bankName: string
        branchName: string
        accountNumber: string
        confirmAccountNumber: string
        ifscCode: string
        accountType: 'SAVINGS' | 'CURRENT'
        proofFileId: string
      }
    >({
      query: (body) => ({ url: '/me/bank-detail', method: 'POST', body }),
      invalidatesTags: ['BankDetail'],
    }),

    /**
     * An image or a document, by purpose. The purpose decides which types the
     * server accepts and who may read the file back, so it travels with the
     * upload rather than being inferred from the mime type.
     */
    uploadFile: build.mutation<
      { id: string },
      { file: File; purpose: 'PROFILE_IMAGE' | 'BANK_PROOF' | 'REIMBURSEMENT_RECEIPT' }
    >({
      query: ({ file, purpose }) => {
        const body = new FormData()
        body.append('file', file)
        body.append('purpose', purpose)
        return { url: '/files', method: 'POST', body }
      },
    }),

    /**
     * The assets this person holds (DENDO, 2026-10-16).
     *
     * Confirming receipt is theirs alone — the server refuses it from anybody
     * else, including an admin. That record is the whole point on the day
     * something cannot be found.
     */
    myAssets: build.query<MyHoldings, { includeReturned?: boolean } | void>({
      query: (params) => ({
        url: '/assets/me',
        params: params?.includeReturned ? { includeReturned: true } : undefined,
      }),
      providesTags: ['Asset'],
    }),
    acknowledgeAsset: build.mutation<
      { assignmentId: string; assetId: string; acknowledgedAt: string },
      string
    >({
      query: (assignmentId) => ({
        url: `/assets/assignments/${assignmentId}/acknowledge`, method: 'POST',
      }),
      invalidatesTags: ['Asset'],
    }),

    /**
     * Reimbursement (DENDO, 2026-10-16).
     *
     * The employee picks a category, writes what they actually spent on,
     * enters the amount and attaches the bill. A bill is mandatory above the
     * figure in Settings (100), and the server is what enforces that — the
     * form only tries to say so before they submit.
     */
    expenseCategories: build.query<MyExpenseCategory[], void>({
      query: () => '/reimbursement/categories',
      providesTags: ['ExpenseCategory'],
    }),
    myClaims: build.query<Page<MyClaim> & { pendingCount: number }, { page?: number }>({
      query: (params) => ({ url: '/reimbursement/claims', params }),
      providesTags: ['Claim'],
    }),
    myClaimTotals: build.query<MyClaimTotals, void>({
      query: () => '/reimbursement/claims/totals',
      providesTags: ['Claim'],
    }),
    createClaim: build.mutation<
      MyClaim,
      {
        categoryId: string
        description: string
        amount: number
        spentOn: string
        receiptFileId?: string
      }
    >({
      query: (body) => ({ url: '/reimbursement/claims', method: 'POST', body }),
      invalidatesTags: ['Claim'],
    }),
    // Only while it is still waiting: once HR has decided, the decision is the
    // record (the same rule as a leave request).
    cancelClaim: build.mutation<MyClaim, string>({
      query: (id) => ({ url: `/reimbursement/claims/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['Claim'],
    }),

    /**
     * The employee's own payslips — issued ones only (DENDO, 2026-10-15).
     *
     * The server decides that, not this query: it narrows the same endpoint
     * the admin panel uses to this person and to PUBLISHED. A draft HR is
     * still working on is a 404 here, so an employee cannot learn a figure
     * before HR has finished with it.
     */
    myPayslips: build.query<Page<MyPayslip>, { page?: number }>({
      query: (params) => ({ url: '/payroll/payslips', params }),
      providesTags: ['Payslip'],
    }),
    myPayslip: build.query<MyPayslip, string>({
      query: (id) => `/payroll/payslips/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Payslip', id }],
    }),

    /**
     * Uploads a medical certificate, then its id goes on the leave request.
     *
     * Two steps, as in the app: the server re-checks on the second that the
     * file exists, was uploaded by this employee, and is a certificate — so
     * nobody can attach someone else's. FormData, not JSON, so no
     * Content-Type is set: the browser must add its own multipart boundary.
     */
    uploadCertificate: build.mutation<{ id: string }, File>({
      query: (file) => {
        const body = new FormData()
        body.append('file', file)
        body.append('purpose', 'MEDICAL_CERTIFICATE')
        return { url: '/files', method: 'POST', body }
      },
    }),
  }),
})

export const {
  useMyAccountQuery, useMyDashboardQuery, useCheckInMutation, useCheckOutMutation,
  useBreakOutMutation, useBreakInMutation, useMyAttendanceQuery,
  useMyLeavesQuery, useMyLeaveBalanceQuery, useCreateLeaveMutation, useCancelLeaveMutation,
  useMyPermissionsQuery, useCreatePermissionMutation, useCancelPermissionMutation,
  useMyWfhQuery, useCreateWfhMutation, useCancelWfhMutation, useUploadCertificateMutation,
  useMyTasksQuery, useMyTaskQuery, useCreateTaskMutation, useUpdateTaskMutation,
  useAddSubtaskMutation, useUpdateSubtaskMutation, useAddTimeEntryMutation,
  useMyQueriesQuery, useMyQueryQuery, useCreateQueryMutation, useAddQueryMessageMutation,
  useRequestReopenMutation,
  useMyNotificationsQuery, useMarkNotificationsReadMutation,
  useMyProfileQuery, useUpdateMyProfileMutation,
  useMyBankDetailQuery, useSubmitMyBankDetailMutation, useUploadFileMutation,
  useMyAttendanceRequestsQuery, useCreateAttendanceRequestMutation,
  useMonthCalendarQuery, useCalendarEventsQuery, useMyDaysOffQuery,
  useMyPayslipsQuery, useMyPayslipQuery,
  useMyAssetsQuery, useAcknowledgeAssetMutation,
  useExpenseCategoriesQuery, useMyClaimsQuery, useMyClaimTotalsQuery,
  useCreateClaimMutation, useCancelClaimMutation,
} = employeeApi
