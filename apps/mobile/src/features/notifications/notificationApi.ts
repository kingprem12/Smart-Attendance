import { api } from '@/app/api'

export interface Notification {
  id: string
  type: string
  title: string
  body: string
  payload: Record<string, unknown> | null
  readAt: string | null
  createdAt: string
}

export const notificationApi = api.injectEndpoints({
  endpoints: (build) => ({
    notifications: build.query<
      {
        data: Notification[]
        meta: { total: number; totalPages: number; page: number }
        unreadCount: number
      },
      { page?: number; unreadOnly?: boolean }
    >({
      query: (params) => ({ url: '/notifications', params }),
      providesTags: ['Notification'],
    }),
    /**
     * Registers this device for push (PRD §86).
     *
     * The token identifies the install, not the person: it is re-registered
     * after every sign-in because the same handset may be used by a different
     * employee, and FCM rotates tokens on its own schedule.
     */
    registerDeviceToken: build.mutation<void, { token: string; platform: 'IOS' | 'ANDROID' }>({
      query: (body) => ({ url: '/notifications/device-tokens', method: 'POST', body }),
    }),

    markRead: build.mutation<void, { ids?: string[]; all?: boolean }>({
      query: (body) => ({ url: '/notifications/read', method: 'POST', body }),
      invalidatesTags: ['Notification', 'Dashboard'],
    }),
  }),
})

export const {
  useNotificationsQuery, useMarkReadMutation, useRegisterDeviceTokenMutation,
} = notificationApi
