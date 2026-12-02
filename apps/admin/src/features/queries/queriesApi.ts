import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export type QueryStatus = 'PENDING' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED'

export interface QueryMessage {
  id: string
  authorType: 'ADMIN' | 'EMPLOYEE' | 'SYSTEM'
  authorName: string
  body: string
  createdAt: string
}

export interface ReopenRequest {
  id: string
  reason: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  rejectionReason: string | null
  createdAt: string
}

export interface EmployeeQuery {
  id: string
  employeeId: string
  employeeCode: string
  subject: string
  body: string
  isConfidential: boolean
  status: QueryStatus
  departmentNameSnapshot: string | null
  resolvedAt: string | null
  closedAt: string | null
  createdAt: string
  messages: QueryMessage[]
  reopenRequests: ReopenRequest[]
}

export const queriesApi = api.injectEndpoints({
  endpoints: (build) => ({
    queries: build.query<
      Paginated<EmployeeQuery>,
      { page?: number; pageSize?: number; status?: QueryStatus }
    >({
      query: (params) => ({ url: '/queries', params }),
      providesTags: ['Query'],
    }),
    query: build.query<EmployeeQuery, string>({
      query: (id) => `/queries/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Query', id }],
    }),
    postQueryMessage: build.mutation<QueryMessage, { id: string; body: string }>({
      query: ({ id, body }) => ({ url: `/queries/${id}/messages`, method: 'POST', body: { body } }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Query', id }, 'Query'],
    }),
    updateQueryStatus: build.mutation<EmployeeQuery, { id: string; status: QueryStatus }>({
      query: ({ id, status }) => ({ url: `/queries/${id}/status`, method: 'PATCH', body: { status } }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Query', id }, 'Query', 'Dashboard'],
    }),
    decideReopen: build.mutation<
      ReopenRequest,
      { requestId: string; queryId: string; decision: 'APPROVE' | 'REJECT'; rejectionReason?: string }
    >({
      query: ({ requestId, ...body }) => ({
        url: `/queries/reopen-requests/${requestId}/decision`, method: 'POST', body,
      }),
      invalidatesTags: (_r, _e, { queryId }) => [{ type: 'Query', id: queryId }, 'Query', 'Dashboard'],
    }),
  }),
})

export const {
  useQueriesQuery, useQueryQuery, usePostQueryMessageMutation,
  useUpdateQueryStatusMutation, useDecideReopenMutation,
} = queriesApi
