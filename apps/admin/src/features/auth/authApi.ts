import { api } from '@/app/api'
import { tokens } from '@/app/tokens'
import type { Admin, AuthResponse } from '@/app/types'

/**
 * What the single sign-in answers with: a session, or — when the same email
 * and password open both an admin and an employee account — the choice the
 * person still has to make. Nothing is signed in until they make it.
 */
export type LoginResult = AuthResponse | { accountChoice: ('ADMIN' | 'EMPLOYEE')[] }

export const needsAccountChoice = (
  result: LoginResult,
): result is { accountChoice: ('ADMIN' | 'EMPLOYEE')[] } => 'accountChoice' in result

export const authApi = api.injectEndpoints({
  endpoints: (build) => ({
    // One login page for admins and employees: the server looks in both and
    // says which account the credentials opened. `as` is sent only after it
    // has answered that they open one of each.
    login: build.mutation<
      LoginResult,
      { email: string; password: string; as?: 'ADMIN' | 'EMPLOYEE' }
    >({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          // Still choosing: no session exists yet, so nothing to store.
          if (needsAccountChoice(data)) return
          tokens.set(data.accessToken, data.refreshToken, data.subjectType)
          // Drop everything cached for whoever was signed in before. Without
          // this a Department Admin signing in after an HR Admin briefly sees
          // the previous user's organisation-wide figures — the data is scoped
          // correctly by the server, but the cache is not scoped to a user.
          dispatch(api.util.resetApiState())
        } catch {
          // The login screen shows the failure; rethrowing here would only
          // produce an unhandled rejection alongside it.
        }
      },
    }),

    me: build.query<Admin, void>({
      query: () => '/auth/me',
      providesTags: ['Me'],
    }),

    logout: build.mutation<void, void>({
      query: () => ({
        url: '/auth/logout',
        method: 'POST',
        body: { refreshToken: tokens.refresh },
      }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        // Clear the cache whether or not the server call succeeded: the user
        // is leaving either way, and their data must not survive on screen.
        // The failure is swallowed rather than rethrown — the caller already
        // signs out locally in a `finally`, and rethrowing here would only add
        // an unhandled rejection on top of a sign-out that did work.
        try {
          await queryFulfilled
        } catch {
          // Server-side revocation failed; the local session still ends.
        } finally {
          dispatch(api.util.resetApiState())
        }
      },
    }),
  }),
})

export const { useLoginMutation, useMeQuery, useLogoutMutation } = authApi
