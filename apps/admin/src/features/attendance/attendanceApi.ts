import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export type AttendanceStatus =
  | 'PRESENT' | 'ABSENT' | 'LEAVE' | 'WFH' | 'HOLIDAY' | 'WEEKLY_OFF' | 'HALF_DAY' | 'INCOMPLETE'

export interface AttendanceBreak {
  id: string
  type: 'LUNCH' | 'DINNER'
  breakOutAt: string
  breakInAt: string | null
  durationMinutes: number | null
}

export interface AttendanceFlag {
  id: string
  type: string
  detail: string | null
  createdAt: string
}

export interface AttendanceRecord {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  workDate: string
  status: AttendanceStatus
  checkInAt: string | null
  checkOutAt: string | null
  shiftNameSnapshot: string | null
  isLate: boolean
  lateByMinutes: number | null
  isEarlyCheckOut: boolean
  earlyByMinutes: number | null
  workedMinutes: number | null
  totalBreakMinutes: number | null
  isManualEntry: boolean
  checkInDistanceMeters: number | null
  checkOutDistanceMeters: number | null
  breaks: AttendanceBreak[]
  flags: AttendanceFlag[]
}

export interface FlagRow {
  id: string
  attendanceId: string
  employeeCode: string
  workDate: string
  type: string
  detail: string | null
  resolvedAt: string | null
  createdAt: string
}

export interface AttendanceRequestRow {
  id: string
  employeeId: string
  workDate: string
  type: 'MANUAL_ATTENDANCE' | 'CORRECTION'
  requestedCheckInAt: string | null
  requestedCheckOutAt: string | null
  reason: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  rejectionReason: string | null
  decisionAt: string | null
}

export const attendanceApi = api.injectEndpoints({
  endpoints: (build) => ({
    attendance: build.query<
      Paginated<AttendanceRecord>,
      { page?: number; pageSize?: number; from?: string; to?: string; employeeId?: string; departmentId?: string; status?: string; flagType?: string }
    >({
      query: (params) => ({ url: '/attendance', params }),
      providesTags: ['Attendance'],
    }),

    attendanceFlags: build.query<
      Paginated<FlagRow>,
      { page?: number; pageSize?: number; type?: string; resolved?: boolean }
    >({
      query: (params) => ({ url: '/attendance/flags', params }),
      providesTags: ['AttendanceFlag'],
    }),

    resolveFlags: build.mutation<
      { resolved: number; remaining: number },
      { flagIds: string[]; note?: string } | { all: true; type?: string; note?: string }
    >({
      query: (body) => ({ url: '/attendance/flags/resolve', method: 'POST', body }),
      invalidatesTags: ['AttendanceFlag'],
    }),
    resolveFlag: build.mutation<FlagRow, { id: string; note?: string }>({
      query: ({ id, note }) => ({ url: `/attendance/flags/${id}/resolve`, method: 'POST', body: { note } }),
      // The dashboard shows an unresolved-flag count, so it moves too.
      invalidatesTags: ['AttendanceFlag', 'Attendance', 'Dashboard'],
    }),

    attendanceRequests: build.query<
      Paginated<AttendanceRequestRow>,
      { page?: number; pageSize?: number; status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' }
    >({
      query: (params) => ({ url: '/attendance-requests', params }),
      providesTags: ['AttendanceRequest'],
    }),

    decideAttendanceRequests: build.mutation<
      { decided: number; skipped: number; remaining: number },
      (
        | { requestIds: string[] }
        | { all: true }
      ) & { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string }
    >({
      query: (body) => ({ url: '/attendance-requests/decision', method: 'POST', body }),
      // Approving writes attendance, so the register and the flag queue can
      // both change.
      invalidatesTags: ['AttendanceRequest', 'Attendance', 'AttendanceFlag'],
    }),
    decideAttendanceRequest: build.mutation<
      AttendanceRequestRow,
      { id: string; decision: 'APPROVE' | 'REJECT'; rejectionReason?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/attendance-requests/${id}/decision`, method: 'POST', body }),
      // Approving writes or amends an attendance record, so the register changes.
      invalidatesTags: ['AttendanceRequest', 'Attendance', 'AttendanceFlag', 'Dashboard'],
    }),
  }),
})

export const {
  useAttendanceQuery, useAttendanceFlagsQuery, useResolveFlagMutation, useResolveFlagsMutation,
  useAttendanceRequestsQuery, useDecideAttendanceRequestMutation, useDecideAttendanceRequestsMutation,
} = attendanceApi
