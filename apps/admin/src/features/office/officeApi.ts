import { api } from '@/app/api'

export interface OfficeLocation {
  id: string
  name: string
  latitude: number
  longitude: number
  radiusMeters: number
  isActive: boolean
  effectiveFrom: string
}

export const officeApi = api.injectEndpoints({
  endpoints: (build) => ({
    officeLocations: build.query<OfficeLocation[], void>({
      query: () => '/office-locations',
      providesTags: ['OfficeLocation'],
    }),
    createOfficeLocation: build.mutation<
      OfficeLocation,
      { name: string; latitude: number; longitude: number; radiusMeters: number }
    >({
      query: (body) => ({ url: '/office-locations', method: 'POST', body }),
      invalidatesTags: ['OfficeLocation'],
    }),
    updateOfficeLocation: build.mutation<OfficeLocation, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/office-locations/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['OfficeLocation'],
    }),
    activateOfficeLocation: build.mutation<OfficeLocation, string>({
      query: (id) => ({ url: `/office-locations/${id}/activate`, method: 'POST' }),
      // Attendance reads the active location at punch time, so switching it
      // changes what future check-ins are measured against.
      invalidatesTags: ['OfficeLocation', 'Attendance'],
    }),
  }),
})

export const {
  useOfficeLocationsQuery, useCreateOfficeLocationMutation,
  useUpdateOfficeLocationMutation, useActivateOfficeLocationMutation,
} = officeApi
