import type { ApiError } from '@/app/api'

/**
 * Pulls the API's error envelope out of whatever RTK Query throws.
 *
 * The backend always returns { message, code, errors? } (TECH_STACK §78), and
 * its messages are written to be shown to users — so the default should be to
 * display them, not to replace them with something vaguer.
 */
export const parseApiError = (caught: unknown) => {
  const data = (caught as { data?: ApiError })?.data
  return {
    message: data?.message ?? 'Something went wrong. Please try again.',
    code: data?.code,
    fields: data?.errors,
  }
}
