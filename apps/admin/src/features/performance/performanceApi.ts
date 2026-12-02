import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED'

export interface Subtask {
  id: string
  title: string
  status: TaskStatus
}

export interface TaskTimeEntry {
  id: string
  workDate: string
  minutes: number
  note: string | null
}

export interface TaskReview {
  id: string
  adminId: string
  adminName: string
  feedback: string
  createdAt: string
}

export interface Task {
  id: string
  employeeId: string
  title: string
  description: string | null
  status: TaskStatus
  startDate: string | null
  dueDate: string | null
  isLocked: boolean
  lockedAt: string | null
  completedAt: string | null
  /** When the employee entered the task. */
  createdAt: string
  totalMinutes: number
  subtasks: Subtask[]
  timeEntries: TaskTimeEntry[]
  reviews: TaskReview[]
}

export const performanceApi = api.injectEndpoints({
  endpoints: (build) => ({
    tasks: build.query<
      Paginated<Task>,
      { page?: number; pageSize?: number; employeeId?: string; status?: TaskStatus; departmentId?: string }
    >({
      query: (params) => ({ url: '/tasks', params }),
      providesTags: ['Task'],
    }),
    task: build.query<Task, string>({
      query: (id) => `/tasks/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Task', id }],
    }),
    reviewTask: build.mutation<TaskReview, { id: string; feedback: string }>({
      query: ({ id, feedback }) => ({ url: `/tasks/${id}/reviews`, method: 'POST', body: { feedback } }),
      // The first review locks the task, so the row and the list both change.
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Task', id }, 'Task'],
    }),
  }),
})

export const { useTasksQuery, useTaskQuery, useReviewTaskMutation } = performanceApi
