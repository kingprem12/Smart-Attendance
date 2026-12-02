import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query'
import { config } from '@/lib/config'
import { tokenStore } from './tokens'

export interface ApiError {
  success: false
  message: string
  code: string
  errors?: { field: string; message: string }[]
}

const rawBaseQuery = fetchBaseQuery({
  baseUrl: config.apiBaseUrl,
  prepareHeaders: (headers) => {
    const tokens = tokenStore.get()
    if (tokens) headers.set('authorization', `Bearer ${tokens.accessToken}`)
    return headers
  },
})

/**
 * Refreshes once on a 401, then retries.
 *
 * Access tokens last 15 minutes. On a phone the app is often resumed hours
 * later, so without this almost every return to the app would land on the login
 * screen. Concurrent 401s share one refresh — otherwise parallel requests would
 * each rotate the refresh token and all but one would be rejected as replay.
 */
let refreshInFlight: Promise<boolean> | null = null

const refresh = async (): Promise<boolean> => {
  const tokens = tokenStore.get()
  if (!tokens) return false

  const response = await fetch(`${config.apiBaseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  })
  if (!response.ok) return false

  const data = (await response.json()) as { accessToken: string; refreshToken: string }
  await tokenStore.save({ accessToken: data.accessToken, refreshToken: data.refreshToken })
  return true
}

export const baseQueryWithRefresh: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions)

  if (result.error?.status === 401) {
    refreshInFlight ??= refresh().finally(() => {
      refreshInFlight = null
    })
    if (await refreshInFlight) {
      result = await rawBaseQuery(args, api, extraOptions)
    } else {
      // The session is genuinely over — terminated employee, or an expired
      // refresh token. Clearing notifies the navigator, which swaps to the
      // login screen; it does not merely wipe the Keychain.
      await tokenStore.clear()
    }
  }
  return result
}

export const api = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithRefresh,
  tagTypes: ['Me', 'Dashboard', 'Attendance', 'Leave', 'Task', 'Query', 'Notification', 'BankDetail'],
  endpoints: () => ({}),
})
