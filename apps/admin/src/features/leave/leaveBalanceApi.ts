import { api } from '@/app/api'

export type LeavePool = 'CASUAL' | 'SICK'

export interface LeaveBalance {
  employeeId: string
  type: LeavePool
  balance: number
  accruedTotal: number
  consumedTotal: number
  lastAccrualMonth: string | null
}

/**
 * Every pool a person has (DENDO, 2026-10-20).
 *
 * A full-time employee has two, casual and sick; an intern has one, labelled
 * "Leave" because they spend it as either. The top-level fields are the casual
 * figures, kept so the screens that read `balance` directly still work.
 */
export interface CasualLeaveBalance extends LeaveBalance {
  employeeType: 'EMPLOYEE' | 'INTERN'
  pools: (LeaveBalance & { label: string })[]
}

export const leaveBalanceApi = api.injectEndpoints({
  endpoints: (build) => ({
    casualLeaveBalance: build.query<CasualLeaveBalance, string>({
      query: (employeeId) => ({ url: '/leaves/balance', params: { employeeId } }),
      providesTags: (_r, _e, employeeId) => [{ type: 'Leave', id: `balance-${employeeId}` }],
    }),

    /**
     * The admin sends the balance they want, not the change to apply — the
     * server derives the difference and appends it to the ledger.
     *
     * Invalidates Dashboard too: leave figures there are derived from the same
     * ledger, so leaving them cached would show two different balances at once.
     */
    adjustCasualLeaveBalance: build.mutation<
      LeaveBalance,
      {
        employeeId: string
        targetBalance: number
        reason: string
        /** Omitted means casual — what every caller meant before sick had a balance. */
        type?: LeavePool
      }
    >({
      query: ({ employeeId, ...body }) => ({
        url: `/leaves/balance/${employeeId}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        { type: 'Leave', id: `balance-${employeeId}` },
        'Dashboard',
      ],
    }),
  }),
})

export const { useCasualLeaveBalanceQuery, useAdjustCasualLeaveBalanceMutation } = leaveBalanceApi
