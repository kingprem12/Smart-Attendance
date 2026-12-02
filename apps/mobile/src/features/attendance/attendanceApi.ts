import { api } from '@/app/api'

export type NextAction = 'CHECK_IN' | 'BREAK_IN' | 'CHECK_OUT' | 'NONE'

export interface Dashboard {
  workDate: string
  todayShift: { id: string; name: string; startMinute: number; endMinute: number } | null
  todayAttendance: {
    status: string
    checkInAt: string | null
    checkOutAt: string | null
    isLate: boolean
    flags: string[]
  } | null
  nextAction: NextAction
  /**
   * Whether a punch must carry the device's location — the admin's geofence
   * setting. Optional because a server from before 2026-10-10 does not send
   * it, and that server always needs one.
   */
  locationRequired?: boolean
  casualLeaveBalance: number
  openTaskCount: number
  unreadNotificationCount: number
  upcomingNonWorkingDays: { date: string; type: string; reason: string | null }[]
}

export interface AttendanceRecord {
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
  /** Each lunch or tea break, so the employee can see when they were taken. */
  breaks: {
    id: string
    type: 'LUNCH' | 'DINNER'
    breakOutAt: string
    breakInAt: string | null
    durationMinutes: number | null
  }[]
  flags: { id: string; type: string; detail: string | null }[]
}

interface Coordinates {
  latitude: number
  longitude: number
  accuracyMeters?: number
}

export const attendanceApi = api.injectEndpoints({
  endpoints: (build) => ({
    dashboard: build.query<Dashboard, void>({
      query: () => '/dashboard/me',
      providesTags: ['Dashboard'],
    }),

    checkIn: build.mutation<AttendanceRecord, Coordinates | Record<string, never>>({
      query: (body) => ({ url: '/attendance/check-in', method: 'POST', body }),
      invalidatesTags: ['Dashboard', 'Attendance'],
    }),
    checkOut: build.mutation<AttendanceRecord, Coordinates | Record<string, never>>({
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

    myAttendance: build.query<
      { data: AttendanceRecord[]; meta: { total: number; totalPages: number; page: number } },
      { page?: number; from?: string; to?: string }
    >({
      query: (params) => ({ url: '/attendance/me', params }),
      providesTags: ['Attendance'],
    }),
  }),
})

export const {
  useDashboardQuery, useCheckInMutation, useCheckOutMutation,
  useBreakOutMutation, useBreakInMutation, useMyAttendanceQuery,
} = attendanceApi
