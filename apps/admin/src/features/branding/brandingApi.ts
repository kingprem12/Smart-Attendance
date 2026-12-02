import { api } from '@/app/api'

export interface Branding {
  /**
   * Where the uploaded logo lives, or null when DENDO has not uploaded one —
   * in which case the apps show the logo they ship with, so there is never a
   * moment with no mark at all.
   */
  logoUrl: string | null
}

/**
 * The organisation logo (DENDO, 2026-10-16).
 *
 * Shared by the Admin Panel, the employee website and the payslip, which is
 * why it lives here rather than under either side — the boundary test allows
 * this feature from `src/employee` for the same reason it allows `authApi`.
 *
 * Reading needs no token: the sign-in page shows the logo before anyone has
 * one.
 */
export const brandingApi = api.injectEndpoints({
  endpoints: (build) => ({
    branding: build.query<Branding, void>({
      query: () => '/branding',
      providesTags: ['Branding'],
    }),
    uploadLogo: build.mutation<{ logoUrl: string; fileName: string }, File>({
      query: (file) => {
        const body = new FormData()
        body.append('file', file)
        // No Content-Type: the browser has to add its own multipart boundary.
        return { url: '/branding/logo', method: 'PUT', body }
      },
      invalidatesTags: ['Branding'],
    }),
    clearLogo: build.mutation<{ logoUrl: null }, void>({
      query: () => ({ url: '/branding/logo', method: 'DELETE' }),
      invalidatesTags: ['Branding'],
    }),
  }),
})

export const { useBrandingQuery, useUploadLogoMutation, useClearLogoMutation } = brandingApi
