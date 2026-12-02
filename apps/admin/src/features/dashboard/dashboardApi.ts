import { api } from '@/app/api'
import type { AdminDashboard, AttendanceTrend } from '@/app/types'

export const dashboardApi = api.injectEndpoints({
  endpoints: (build) => ({
    adminDashboard: build.query<AdminDashboard, void>({
      query: () => '/dashboard',
      providesTags: ['Dashboard'],
    }),

    /**
     * Separate from the dashboard because the month is switchable: stepping
     * back a month should not refetch headcount, approvals, alerts, and
     * activity, none of which changed.
     */
    attendanceTrend: build.query<AttendanceTrend, { month?: string }>({
      query: ({ month }) => ({ url: '/dashboard/attendance-trend', params: month ? { month } : {} }),
      providesTags: (_r, _e, { month }) => [{ type: 'Dashboard', id: `trend-${month ?? 'current'}` }],
    }),
  }),
})

export const { useAdminDashboardQuery, useAttendanceTrendQuery } = dashboardApi
