import { api } from '@/app/api'
import type { Department } from '@/app/types'

export const departmentsApi = api.injectEndpoints({
  endpoints: (build) => ({
    departments: build.query<Department[], { status?: 'ACTIVE' | 'INACTIVE' } | void>({
      query: (params) => ({ url: '/departments', params: params ? { ...params } : undefined }),
      providesTags: ['Department'],
    }),

    createDepartment: build.mutation<Department, { name: string }>({
      query: (body) => ({ url: '/departments', method: 'POST', body }),
      invalidatesTags: ['Department'],
    }),

    updateDepartment: build.mutation<
      Department,
      { id: string; body: { name?: string; status?: 'ACTIVE' | 'INACTIVE' } }
    >({
      query: ({ id, body }) => ({ url: `/departments/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Department', { type: 'Employee', id: 'LIST' }],
    }),
  }),
})

export const { useDepartmentsQuery, useCreateDepartmentMutation, useUpdateDepartmentMutation } =
  departmentsApi
