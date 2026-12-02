import { api } from '@/app/api'
import { tokenStore } from '@/app/tokens'

export interface EmployeeProfile {
  id: string
  employeeCode: string
  firstName: string
  lastName: string
  email: string
  type: 'EMPLOYEE' | 'INTERN'
  status: string
  designation: string | null
  joiningDate: string
  mobileNumber: string | null
  profileImageId: string | null
  profileImageUrl: string | null
  bloodGroup: string | null
  emergencyName: string | null
  emergencyRelation: string | null
  emergencyMobile: string | null
  currentDepartment: { id: string; name: string } | null
}

export const authApi = api.injectEndpoints({
  endpoints: (build) => ({
    login: build.mutation<
      { accessToken: string; refreshToken: string; subjectType: string },
      { email: string; password: string }
    >({
      query: (body) => ({ url: '/auth/employee/login', method: 'POST', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          await tokenStore.save({ accessToken: data.accessToken, refreshToken: data.refreshToken })
          // Drop anything cached for a previous session on this device.
          dispatch(api.util.resetApiState())
        } catch {
          // The caller surfaces the failure to the user. Swallowing it here
          // stops RTK Query reporting an unhandled rejection, which React
          // Native shows as a red error toast over the actual message.
        }
      },
    }),

    me: build.query<EmployeeProfile, void>({
      query: () => '/me/profile',
      providesTags: ['Me'],
    }),

    logout: build.mutation<void, void>({
      query: () => ({
        url: '/auth/logout',
        method: 'POST',
        body: { refreshToken: tokenStore.get()?.refreshToken },
      }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        // Swallowed rather than rethrown: the caller signs out locally in its
        // own `finally`, so rethrowing would add an unhandled rejection — and
        // React Native shows those as a red overlay — on top of a sign-out
        // that did work.
        try {
          await queryFulfilled
        } catch {
          // Server-side revocation failed; the local session still ends.
        } finally {
          // Clear locally whether or not the server call succeeded — the
          // employee is signing out either way.
          await tokenStore.clear()
          dispatch(api.util.resetApiState())
        }
      },
    }),
  }),
})

export const { useLoginMutation, useMeQuery, useLogoutMutation } = authApi
