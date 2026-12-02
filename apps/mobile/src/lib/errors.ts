import type { ApiError } from '@/app/api'

/**
 * The server explains refusals better than the client can guess — a leave cap,
 * a geofence rejection, a locked task. Prefer its message, and fall back only
 * when there is nothing to show.
 *
 * Validation failures are the exception: for those the top-level message is a
 * fixed "The request could not be processed.", and the part worth reading is
 * in `errors` — "The account numbers do not match.", "Enter a valid IFSC code".
 * Showing only the generic line leaves someone re-reading eight identical-
 * looking fields with no idea which one the server objected to, so the field
 * messages win when there are any.
 *
 * All of them, not just the first: with several fields wrong, one message per
 * attempt turns one correction into three round trips.
 */
export const errorMessage = (caught: unknown, fallback = 'Something went wrong. Please try again.') => {
  const error = (caught as { data?: ApiError } | undefined)?.data
  const fields = error?.errors?.map((entry) => entry.message).filter(Boolean) ?? []
  if (fields.length > 0) return [...new Set(fields)].join('\n')
  return error?.message ?? fallback
}
