import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export interface Notification {
  id: string
  type: string
  title: string
  body: string
  payload: { entity?: string; id?: string } | null
  readAt: string | null
  createdAt: string
}

export const notificationsApi = api.injectEndpoints({
  endpoints: (build) => ({
    notifications: build.query<
      Paginated<Notification> & { unreadCount: number },
      { page?: number; pageSize?: number; unreadOnly?: boolean }
    >({
      query: (params) => ({ url: '/notifications', params }),
      providesTags: ['Notification'],
    }),
    markRead: build.mutation<void, { ids?: string[]; all?: boolean }>({
      query: (body) => ({ url: '/notifications/read', method: 'POST', body }),
      invalidatesTags: ['Notification'],
    }),
  }),
})

export const { useNotificationsQuery, useMarkReadMutation } = notificationsApi
