import { api } from '@/app/api'

export type QueryStatus = 'PENDING' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED'

export interface QueryThread {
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
  messages: {
    id: string
    authorType: 'EMPLOYEE' | 'ADMIN'
    authorName: string
    body: string
    createdAt: string
  }[]
  reopenRequests: {
    id: string
    reason: string
    status: string
    rejectionReason: string | null
    createdAt: string
  }[]
}

export const queryApi = api.injectEndpoints({
  endpoints: (build) => ({
    myQueries: build.query<
      { data: QueryThread[]; meta: { total: number; totalPages: number; page: number } },
      { page?: number; status?: QueryStatus }
    >({
      query: (params) => ({ url: '/queries', params }),
      providesTags: ['Query'],
    }),
    queryThread: build.query<QueryThread, string>({
      query: (queryId) => `/queries/${queryId}`,
      providesTags: ['Query'],
    }),
    createQuery: build.mutation<
      QueryThread,
      { subject: string; body: string; isConfidential: boolean }
    >({
      query: (body) => ({ url: '/queries', method: 'POST', body }),
      invalidatesTags: ['Query'],
    }),
    addQueryMessage: build.mutation<unknown, { queryId: string; body: string }>({
      query: ({ queryId, body }) => ({
        url: `/queries/${queryId}/messages`, method: 'POST', body: { body },
      }),
      invalidatesTags: ['Query'],
    }),
    requestReopen: build.mutation<unknown, { queryId: string; reason: string }>({
      query: ({ queryId, reason }) => ({
        url: `/queries/${queryId}/reopen-requests`, method: 'POST', body: { reason },
      }),
      invalidatesTags: ['Query'],
    }),
  }),
})

export const {
  useMyQueriesQuery, useQueryThreadQuery, useCreateQueryMutation,
  useAddQueryMessageMutation, useRequestReopenMutation,
} = queryApi
