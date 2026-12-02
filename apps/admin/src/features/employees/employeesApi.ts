import { api } from '@/app/api'

export interface BankDetail {
  id: string
  accountHolderName: string
  bankName: string
  branchName: string
  /** Full for an admin — payroll has to use it. Masked in the employee app. */
  accountNumber: string
  ifscCode: string
  accountType: 'SAVINGS' | 'CURRENT'
  proofFileId: string | null
  proofFileName: string | null
  updatedAt: string
}
import type { Employee, EmployeeStatus, EmployeeType, Paginated } from '@/app/types'

export interface EmployeeListParams {
  page?: number
  pageSize?: number
  search?: string
  status?: EmployeeStatus
  departmentId?: string
  type?: EmployeeType
  /** Joining-date window, inclusive. Either end may be given on its own. */
  joinedFrom?: string
  joinedTo?: string
}

export interface DepartmentAssignment {
  id: string
  departmentId: string
  departmentName: string
  effectiveFrom: string
  effectiveTo: string | null
}

export const employeesApi = api.injectEndpoints({
  endpoints: (build) => ({
    employees: build.query<Paginated<Employee>, EmployeeListParams>({
      query: (params) => ({ url: '/employees', params }),
      // Tagged per row as well as as a list, so terminating one employee
      // refreshes that row without refetching every page.
      providesTags: (result) =>
        result
          ? [...result.data.map((e) => ({ type: 'Employee' as const, id: e.id })), { type: 'Employee' as const, id: 'LIST' }]
          : [{ type: 'Employee' as const, id: 'LIST' }],
    }),

    employee: build.query<Employee, string>({
      query: (id) => `/employees/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Employee', id }],
    }),

    departmentHistory: build.query<DepartmentAssignment[], string>({
      query: (id) => `/employees/${id}/department-history`,
      providesTags: (_r, _e, id) => [{ type: 'Employee', id: `${id}-history` }],
    }),

    createEmployee: build.mutation<Employee, Record<string, unknown>>({
      query: (body) => ({ url: '/employees', method: 'POST', body }),
      invalidatesTags: [{ type: 'Employee', id: 'LIST' }, 'Department', 'Dashboard'],
    }),

    updateEmployee: build.mutation<Employee, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/employees/${id}`, method: 'PATCH', body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Employee', id }, { type: 'Employee', id: 'LIST' }],
    }),

    updateCredentials: build.mutation<void, { id: string; body: { email?: string; password?: string } }>({
      query: ({ id, body }) => ({ url: `/employees/${id}/credentials`, method: 'PATCH', body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Employee', id }],
    }),

    bankDetail: build.query<BankDetail | null, string>({
      query: (employeeId) => `/employees/${employeeId}/bank-detail`,
      providesTags: (_r, _e, id) => [{ type: 'Employee', id: `bank-${id}` }],
    }),
    updateBankDetail: build.mutation<
      BankDetail,
      { employeeId: string; body: Record<string, unknown> }
    >({
      query: ({ employeeId, body }) => ({
        url: `/employees/${employeeId}/bank-detail`, method: 'PATCH', body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [{ type: 'Employee', id: `bank-${employeeId}` }],
    }),
    holdEmployee: build.mutation<
      Employee,
      { id: string; reason?: string; expectedReturnOn?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/employees/${id}/hold`, method: 'POST', body }),
      // Unlike termination, nothing is cancelled or closed — but the employee
      // stops counting as active, so headcount and the register change.
      invalidatesTags: (_r, _e, { id }) => [
        { type: 'Employee', id }, { type: 'Employee', id: 'LIST' }, 'Dashboard', 'Attendance',
      ],
    }),
    resumeEmployee: build.mutation<Employee, string>({
      query: (id) => ({ url: `/employees/${id}/resume`, method: 'POST' }),
      invalidatesTags: (_r, _e, id) => [
        { type: 'Employee', id }, { type: 'Employee', id: 'LIST' }, 'Dashboard', 'Attendance',
      ],
    }),
    terminateEmployee: build.mutation<Employee, { id: string; reason?: string }>({
      query: ({ id, reason }) => ({ url: `/employees/${id}/terminate`, method: 'POST', body: { reason } }),
      // Termination cancels pending requests and closes the department
      // assignment, so the approval queues and dashboard change too.
      invalidatesTags: (_r, _e, { id }) => [
        { type: 'Employee', id }, { type: 'Employee', id: 'LIST' },
        'Department', 'Dashboard', 'Leave', 'Permission', 'Wfh', 'AttendanceRequest',
      ],
    }),

    transferDepartment: build.mutation<
      DepartmentAssignment,
      {
        id: string; departmentId: string; effectiveFrom: string
        /** Omitted leaves the title alone; a transfer is often also a role change. */
        designation?: string
      }
    >({
      query: ({ id, ...body }) => ({ url: `/employees/${id}/department`, method: 'POST', body }),
      invalidatesTags: (_r, _e, { id }) => [
        { type: 'Employee', id }, { type: 'Employee', id: `${id}-history` },
        { type: 'Employee', id: 'LIST' }, 'Department',
      ],
    }),

    deleteEmployee: build.mutation<void, { id: string; confirmEmployeeCode: string }>({
      query: ({ id, confirmEmployeeCode }) => ({
        url: `/employees/${id}`, method: 'DELETE', body: { confirmEmployeeCode },
      }),
      invalidatesTags: [{ type: 'Employee', id: 'LIST' }, 'Department', 'Dashboard'],
    }),
  }),
})

export const {
  useEmployeesQuery, useEmployeeQuery, useDepartmentHistoryQuery,
  useCreateEmployeeMutation, useUpdateEmployeeMutation, useUpdateCredentialsMutation,
  useBankDetailQuery, useUpdateBankDetailMutation, useHoldEmployeeMutation, useResumeEmployeeMutation, useTerminateEmployeeMutation, useTransferDepartmentMutation, useDeleteEmployeeMutation,
} = employeesApi
