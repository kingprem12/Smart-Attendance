import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export type ClaimStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'PAID'

export interface ExpenseCategory {
  id: string
  name: string
  isActive: boolean
  displayOrder: number
}

export interface Claim {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  categoryId: string | null
  /** The name as it was when the claim was filed. */
  category: string
  description: string
  amount: number
  spentOn: string
  status: ClaimStatus
  receiptFileId: string | null
  receiptName: string | null
  /** The bytes are gone, but the claim still records that a bill was supplied. */
  receiptPurged: boolean
  rejectionReason: string | null
  decisionAt: string | null
  cancelledAt: string | null
  paidAt: string | null
  paymentMode: string | null
  paymentNote: string | null
  createdAt: string
}

export interface ClaimListParams {
  page?: number
  pageSize?: number
  status?: ClaimStatus
  employeeId?: string
  categoryId?: string
  from?: string
  to?: string
}

export interface ClaimTotals {
  pending: { count: number; amount: number }
  approved: { count: number; amount: number }
  paid: { count: number; amount: number }
  rejected: { count: number; amount: number }
  cancelled: { count: number; amount: number }
}

/**
 * Reimbursement (DENDO, 2026-10-16).
 *
 * Deciding and paying is HR and Super Admin only. The reads are scoped by the
 * server — an employee gets their own claims from the same endpoints, and a
 * Department Admin gets 403, as with payroll.
 */
export const reimbursementApi = api.injectEndpoints({
  endpoints: (build) => ({
    expenseCategories: build.query<ExpenseCategory[], void>({
      query: () => ({ url: '/reimbursement/categories' }),
      providesTags: ['ExpenseCategory'],
    }),
    createExpenseCategory: build.mutation<ExpenseCategory, Record<string, unknown>>({
      query: (body) => ({ url: '/reimbursement/categories', method: 'POST', body }),
      invalidatesTags: ['ExpenseCategory'],
    }),
    updateExpenseCategory: build.mutation<
      ExpenseCategory,
      { id: string; body: Record<string, unknown> }
    >({
      query: ({ id, body }) => ({
        url: `/reimbursement/categories/${id}`, method: 'PATCH', body,
      }),
      invalidatesTags: ['ExpenseCategory'],
    }),
    deleteExpenseCategory: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/reimbursement/categories/${id}`, method: 'DELETE' }),
      invalidatesTags: ['ExpenseCategory'],
    }),

    claims: build.query<Paginated<Claim> & { pendingCount: number }, ClaimListParams>({
      query: (params) => ({ url: '/reimbursement/claims', params }),
      providesTags: ['Claim'],
    }),
    // One claim in full. The queue truncates the description to keep the rows
    // scannable, so the detail view is where a long one is actually readable,
    // along with the payment note and the dates.
    claim: build.query<Claim, string>({
      query: (id) => ({ url: `/reimbursement/claims/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'Claim', id }],
    }),
    claimTotals: build.query<ClaimTotals, { from?: string; to?: string } | void>({
      query: (params) => ({ url: '/reimbursement/claims/totals', params: params ?? undefined }),
      providesTags: ['Claim'],
    }),
    decideClaim: build.mutation<
      Claim,
      { id: string; decision: 'APPROVE' | 'REJECT'; rejectionReason?: string }
    >({
      query: ({ id, ...body }) => ({
        url: `/reimbursement/claims/${id}/decision`, method: 'PATCH', body,
      }),
      invalidatesTags: ['Claim'],
    }),
    // Its own step: approving says the company owes it, paying says the money
    // has gone.
    payClaim: build.mutation<Claim, { id: string; paymentMode?: string; paymentNote?: string }>({
      query: ({ id, ...body }) => ({
        url: `/reimbursement/claims/${id}/pay`, method: 'POST', body,
      }),
      invalidatesTags: ['Claim'],
    }),
  }),
})

export const {
  useExpenseCategoriesQuery, useCreateExpenseCategoryMutation,
  useUpdateExpenseCategoryMutation, useDeleteExpenseCategoryMutation,
  useClaimsQuery, useClaimQuery, useClaimTotalsQuery,
  useDecideClaimMutation, usePayClaimMutation,
} = reimbursementApi
