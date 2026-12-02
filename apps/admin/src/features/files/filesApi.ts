import { api } from '@/app/api'

export const filesApi = api.injectEndpoints({
  endpoints: (build) => ({
    /**
     * Mints a short-lived signed URL for a private file.
     *
     * A lazy query rather than a normal one: the URL expires in minutes, so it
     * is fetched at the moment the reviewer clicks, not when the list renders.
     * Every read is authorised and audited server-side.
     */
    downloadUrl: build.query<{ url: string; expiresAt: string }, string>({
      query: (fileId) => `/files/${fileId}/download-url`,
    }),
  }),
})

export const { useLazyDownloadUrlQuery } = filesApi
