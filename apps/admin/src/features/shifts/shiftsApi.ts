import { api } from '@/app/api'

export interface Shift {
  id: string
  name: string
  startMinute: number
  endMinute: number
  isOvernight: boolean
  breakType: 'LUNCH' | 'DINNER'
  breakDurationMinutes: number
  graceMinutes: number
  isActive: boolean
}

export interface ShiftAssignment {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  shiftId: string
  shiftName: string
  effectiveFrom: string
  effectiveTo: string | null
}

export const shiftsApi = api.injectEndpoints({
  endpoints: (build) => ({
    shifts: build.query<Shift[], { isActive?: boolean } | void>({
      query: (params) => ({ url: '/shifts', params: params ? { ...params } : undefined }),
      providesTags: ['Shift'],
    }),
    createShift: build.mutation<Shift, Record<string, unknown>>({
      query: (body) => ({ url: '/shifts', method: 'POST', body }),
      invalidatesTags: ['Shift'],
    }),
    updateShift: build.mutation<Shift, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/shifts/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Shift'],
    }),
    // Only a deactivated shift can be deleted. Its past assignments stay, so
    // the roster below still names it.
    deleteShift: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/shifts/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Shift'],
    }),

    shiftAssignments: build.query<ShiftAssignment[], { employeeId?: string; shiftId?: string } | void>({
      query: (params) => ({ url: '/shift-assignments', params: params ? { ...params } : undefined }),
      providesTags: ['ShiftAssignment'],
    }),
    assignShift: build.mutation<
      ShiftAssignment[],
      {
        employeeIds: string[]
        shiftId: string
        effectiveFrom: string
        effectiveTo?: string | null
        /** Close whatever they are on rather than refusing the overlap. */
        supersede?: boolean
      }
    >({
      query: (body) => ({ url: '/shift-assignments', method: 'POST', body }),
      // Attendance resolves the shift through the assignment, so the register
      // can change for dates covered by a new one.
      invalidatesTags: ['ShiftAssignment', 'Attendance'],
    }),
    // Ending is the only edit: the shift and start date are fixed once created,
    // because changing them would rewrite what applied on past dates (PRD §49).
    endShiftAssignment: build.mutation<ShiftAssignment, { id: string; effectiveTo: string }>({
      query: ({ id, effectiveTo }) => ({
        url: `/shift-assignments/${id}`, method: 'PATCH', body: { effectiveTo },
      }),
      invalidatesTags: ['ShiftAssignment', 'Attendance'],
    }),
    deleteShiftAssignment: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/shift-assignments/${id}`, method: 'DELETE' }),
      invalidatesTags: ['ShiftAssignment', 'Attendance'],
    }),
  }),
})

export const {
  useShiftsQuery, useCreateShiftMutation, useUpdateShiftMutation, useDeleteShiftMutation,
  useShiftAssignmentsQuery, useAssignShiftMutation,
  useEndShiftAssignmentMutation, useDeleteShiftAssignmentMutation,
} = shiftsApi
