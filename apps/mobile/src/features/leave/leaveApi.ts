import { api } from '@/app/api'

export type LeaveType = 'CASUAL' | 'SICK' | 'LOSS_OF_PAY'
export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'

export interface LeaveRequest {
  id: string
  type: LeaveType
  fromDate: string
  toDate: string
  fromTime: string | null
  days: string
  calendarDays: number
  reason: string
  status: RequestStatus
  rejectionReason: string | null
}

export interface LeaveBalance {
  balance: number
  accruedTotal: number
  consumedTotal: number
}

export interface PermissionRequest {
  id: string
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
  fromDate: string
  toDate: string
  reason: string | null
  status: RequestStatus
  rejectionReason: string | null
}

interface Page<T> {
  data: T[]
  meta: { total: number; page: number; totalPages: number }
}

export const leaveApi = api.injectEndpoints({
  endpoints: (build) => ({
    myLeaves: build.query<Page<LeaveRequest>, { page?: number } | void>({
      query: (params) => ({ url: '/leaves', params: params ?? undefined }),
      providesTags: ['Leave'],
    }),
    leaveBalance: build.query<LeaveBalance, void>({
      query: () => '/leaves/balance',
      providesTags: ['Leave'],
    }),
    createLeave: build.mutation<
      LeaveRequest,
      { type: LeaveType; fromDate: string; toDate: string; reason: string; medicalCertificateFileId?: string }
    >({
      query: (body) => ({ url: '/leaves', method: 'POST', body }),
      invalidatesTags: ['Leave', 'Dashboard'],
    }),
    cancelLeave: build.mutation<LeaveRequest, string>({
      query: (id) => ({ url: `/leaves/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['Leave', 'Dashboard', 'Attendance'],
    }),

    myPermissions: build.query<Page<PermissionRequest>, void>({
      query: () => '/permissions',
      providesTags: ['Leave'],
    }),
    createPermission: build.mutation<
      PermissionRequest,
      { date: string; startTime: string; endTime: string; reason: string }
    >({
      query: (body) => ({ url: '/permissions', method: 'POST', body }),
      invalidatesTags: ['Leave'],
    }),

    myWfh: build.query<Page<WfhRequest>, void>({
      query: () => '/wfh',
      providesTags: ['Leave'],
    }),
    createWfh: build.mutation<WfhRequest, { fromDate: string; toDate: string; reason?: string }>({
      query: (body) => ({ url: '/wfh', method: 'POST', body }),
      invalidatesTags: ['Leave'],
    }),
    cancelWfh: build.mutation<WfhRequest, string>({
      query: (id) => ({ url: `/wfh/${id}/cancel`, method: 'POST' }),
      invalidatesTags: ['Leave', 'Attendance'],
    }),
  }),
})

export const {
  useMyLeavesQuery, useLeaveBalanceQuery, useCreateLeaveMutation, useCancelLeaveMutation,
  useMyPermissionsQuery, useCreatePermissionMutation,
  useMyWfhQuery, useCreateWfhMutation, useCancelWfhMutation,
} = leaveApi
