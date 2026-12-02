import { api } from '@/app/api'
import type { Admin, AdminRole, Paginated } from '@/app/types'

export const adminsApi = api.injectEndpoints({
  endpoints: (build) => ({
    admins: build.query<Paginated<Admin & { removedAt: string | null }>, { page?: number; pageSize?: number; includeRemoved?: boolean }>({
      query: (params) => ({ url: '/admins', params }),
      providesTags: ['Admin'],
    }),
    createAdmin: build.mutation<Admin, Record<string, unknown>>({
      query: (body) => ({ url: '/admins', method: 'POST', body }),
      invalidatesTags: ['Admin'],
    }),
    updateAdmin: build.mutation<
      Admin,
      { id: string; body: { name?: string; role?: AdminRole; departmentId?: string | null; password?: string } }
    >({
      query: ({ id, body }) => ({ url: `/admins/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Admin', 'Me'],
    }),
    removeAdmin: build.mutation<void, string>({
      query: (id) => ({ url: `/admins/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Admin'],
    }),
  }),
})

export const { useAdminsQuery, useCreateAdminMutation, useUpdateAdminMutation, useRemoveAdminMutation } = adminsApi
