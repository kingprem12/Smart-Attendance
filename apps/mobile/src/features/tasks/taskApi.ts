import { api } from '@/app/api'

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED'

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
  totalMinutes: number
  subtasks: { id: string; title: string; status: TaskStatus }[]
  timeEntries: { id: string; workDate: string; minutes: number; note: string | null }[]
  reviews: { id: string; adminId: string; adminName: string; feedback: string; createdAt: string }[]
}

interface Page<T> {
  data: T[]
  meta: { total: number; totalPages: number; page: number }
}

export const taskApi = api.injectEndpoints({
  endpoints: (build) => ({
    /**
     * Every page of one status shares a cache entry, so "load more" grows a
     * single list instead of swapping one page for the next.
     *
     * Without this the screen showed only the newest 25 and had no way to ask
     * for the rest — so creating a 26th task pushed the oldest off the only
     * page it could see, which read as the task having been deleted. Nothing
     * was ever deleted; the server was returning `totalPages` the whole time
     * and nobody looked at it.
     */
    myTasks: build.query<Page<Task>, { page?: number; status?: TaskStatus }>({
      query: (params) => ({ url: '/tasks', params }),
      serializeQueryArgs: ({ endpointName, queryArgs }) =>
        `${endpointName}-${queryArgs.status ?? 'all'}`,
      merge: (existing, incoming, { arg }) => {
        // Page 1 is a fresh start — a pull-to-refresh, a newly created task,
        // or the screen remounting after a task was edited. Appending there
        // would stack a second copy of everything already held.
        if ((arg.page ?? 1) === 1) return incoming
        existing.meta = incoming.meta
        // Appending the same page twice is possible: invalidating the Task tag
        // refetches whatever page was last asked for. Matching on id keeps
        // that harmless instead of showing the row twice.
        const seen = new Set(existing.data.map((task) => task.id))
        existing.data.push(...incoming.data.filter((task) => !seen.has(task.id)))
      },
      forceRefetch: ({ currentArg, previousArg }) => currentArg?.page !== previousArg?.page,
      providesTags: ['Task'],
    }),
    task: build.query<Task, string>({
      query: (taskId) => `/tasks/${taskId}`,
      providesTags: ['Task'],
    }),
    createTask: build.mutation<
      Task,
      { title: string; description?: string; startDate?: string; dueDate?: string }
    >({
      query: (body) => ({ url: '/tasks', method: 'POST', body }),
      invalidatesTags: ['Task', 'Dashboard'],
    }),
    updateTask: build.mutation<
      Task,
      { taskId: string; title?: string; description?: string; status?: TaskStatus; dueDate?: string }
    >({
      query: ({ taskId, ...body }) => ({ url: `/tasks/${taskId}`, method: 'PATCH', body }),
      invalidatesTags: ['Task', 'Dashboard'],
    }),
    addSubtask: build.mutation<unknown, { taskId: string; title: string }>({
      query: ({ taskId, ...body }) => ({ url: `/tasks/${taskId}/subtasks`, method: 'POST', body }),
      invalidatesTags: ['Task'],
    }),
    updateSubtask: build.mutation<unknown, { taskId: string; subtaskId: string; status: TaskStatus }>({
      query: ({ taskId, subtaskId, status }) => ({
        url: `/tasks/${taskId}/subtasks/${subtaskId}`, method: 'PATCH', body: { status },
      }),
      invalidatesTags: ['Task'],
    }),
    addTimeEntry: build.mutation<
      unknown,
      { taskId: string; workDate: string; minutes: number; note?: string }
    >({
      query: ({ taskId, ...body }) => ({ url: `/tasks/${taskId}/time-entries`, method: 'POST', body }),
      invalidatesTags: ['Task'],
    }),
  }),
})

export const {
  useMyTasksQuery, useTaskQuery, useCreateTaskMutation, useUpdateTaskMutation,
  useAddSubtaskMutation, useUpdateSubtaskMutation, useAddTimeEntryMutation,
} = taskApi
