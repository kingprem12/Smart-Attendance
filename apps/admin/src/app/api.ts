import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query'
import { tokens } from './tokens'

export interface ApiError {
  success: false
  message: string
  code: string
  errors?: { field: string; message: string }[]
}

const rawBaseQuery = fetchBaseQuery({
  baseUrl: '/api/v1',
  prepareHeaders: (headers) => {
    const token = tokens.access
    if (token) headers.set('authorization', `Bearer ${token}`)
    return headers
  },
})

/**
 * Refreshes the access token once on a 401, then retries the original request.
 *
 * Access tokens last 15 minutes, so without this the panel would log an admin
 * out mid-task several times a day. Concurrent 401s share a single refresh —
 * otherwise ten parallel requests would each rotate the refresh token and nine
 * would be rejected as replay, logging the user out for the opposite reason.
 */
let refreshInFlight: Promise<boolean> | null = null

const refreshTokens = async (): Promise<boolean> => {
  const refreshToken = tokens.refresh
  if (!refreshToken) return false

  const response = await fetch('/api/v1/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
  if (!response.ok) return false

  const data = (await response.json()) as { accessToken: string; refreshToken: string }
  tokens.set(data.accessToken, data.refreshToken)
  return true
}

export const baseQueryWithRefresh: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status === 401) {
    refreshInFlight ??= refreshTokens().finally(() => {
      refreshInFlight = null
    })
    const refreshed = await refreshInFlight

    if (refreshed) {
      result = await rawBaseQuery(args, api, extraOptions)
    } else {
      // The session is genuinely over — the employee was terminated, the admin
      // removed, or the refresh token expired. Clear and let the router send
      // them to the login screen.
      tokens.clear()
      window.location.href = '/login'
    }
  }
  return result
}

export const api = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithRefresh,
  tagTypes: [
    'Me', 'Employee', 'Department', 'Admin', 'Shift', 'ShiftAssignment',
    'OfficeLocation', 'Attendance', 'AttendanceFlag', 'AttendanceRequest',
    'Leave', 'Permission', 'Wfh', 'Task', 'Query', 'Notification',
    'WorkCalendar', 'CalendarEvent', 'Dashboard', 'Settings', 'AuditLog', 'BankDetail',
    'EmployeeDayOff', 'PayComponent', 'EmployeeSalary', 'Payslip',
    'ExpenseCategory', 'Claim', 'Branding', 'Asset',
    'SalaryStructure', 'PayrollAccount', 'PayrollRun', 'JournalEntry', 'EpfForm11',
  ],
  endpoints: () => ({}),
})
