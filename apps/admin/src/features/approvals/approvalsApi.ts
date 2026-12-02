import { api } from '@/app/api'
import type { Paginated, RequestStatus } from '@/app/types'

export type LeaveType = 'CASUAL' | 'SICK' | 'LOSS_OF_PAY'

export interface LeaveRequest {
  id: string
  employeeCode: string
  employeeName: string
  employeeId: string
  type: LeaveType
  fromDate: string
  toDate: string
  fromTime: string | null
  toTime: string | null
  days: string
  /** Of `days`, how many the Casual Leave balance could not cover. */
  unpaidDays: string
  calendarDays: number
  reason: string
  medicalCertificateFileId: string | null
  status: RequestStatus
  rejectionReason: string | null
  balanceAtDecision: string | null
  approvedIntoNegativeBalance: boolean
  decisionAt: string | null
}

export interface PermissionRequest {
  id: string
  employeeCode: string
  employeeName: string
  employeeId: string
  date: string
  startTime: string
  endTime: string
  durationMinutes: number
  reason: string
  status: RequestStatus
  rejectionReason: string | null
}

export interface WfhRequest {
  id: string
  employeeCode: string
  employeeName: string
  employeeId: string
  fromDate: string
  toDate: string
  reason: string | null
  status: RequestStatus
  rejectionReason: string | null
}

export interface LeaveBalance {
  employeeId: string
  balance: number
  accruedTotal: number
  consumedTotal: number
  lastAccrualMonth: string | null
}

interface ListParams {
  page?: number
  pageSize?: number
  status?: RequestStatus
}

export const approvalsApi = api.injectEndpoints({
  endpoints: (build) => ({
    leaves: build.query<Paginated<LeaveRequest>, ListParams & { type?: LeaveType }>({
      query: (params) => ({ url: '/leaves', params }),
      providesTags: ['Leave'],
    }),
    leaveBalance: build.query<LeaveBalance, string>({
      query: (employeeId) => ({ url: '/leaves/balance', params: { employeeId } }),
      providesTags: ['Leave'],
    }),
    decideLeave: build.mutation<
      LeaveRequest,
      { id: string; decision: 'APPROVE' | 'REJECT'; rejectionReason?: string; allowNegativeBalance?: boolean }
    >({
      query: ({ id, ...body }) => ({ url: `/leaves/${id}/decision`, method: 'POST', body }),
      // Approving writes attendance for the covered days, so the register moves.
      invalidatesTags: ['Leave', 'Attendance', 'Dashboard', 'Notification'],
    }),

    permissions: build.query<Paginated<PermissionRequest>, ListParams>({
      query: (params) => ({ url: '/permissions', params }),
      providesTags: ['Permission'],
    }),
    decidePermission: build.mutation<
      PermissionRequest,
      { id: string; decision: 'APPROVE' | 'REJECT'; rejectionReason?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/permissions/${id}/decision`, method: 'POST', body }),
      invalidatesTags: ['Permission', 'Dashboard'],
    }),

    wfhRequests: build.query<Paginated<WfhRequest>, ListParams>({
      query: (params) => ({ url: '/wfh', params }),
      providesTags: ['Wfh'],
    }),
    decideWfh: build.mutation<
      WfhRequest,
      { id: string; decision: 'APPROVE' | 'REJECT'; rejectionReason?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/wfh/${id}/decision`, method: 'POST', body }),
      invalidatesTags: ['Wfh', 'Attendance', 'Dashboard'],
    }),
  }),
})

export const {
  useLeavesQuery, useLeaveBalanceQuery, useDecideLeaveMutation,
  usePermissionsQuery, useDecidePermissionMutation,
  useWfhRequestsQuery, useDecideWfhMutation,
} = approvalsApi
