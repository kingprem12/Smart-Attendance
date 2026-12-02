import { z } from 'zod'

/**
 * A boolean from a query string.
 *
 * NOT `z.coerce.boolean()`: coercion follows JavaScript truthiness, so the
 * string "false" becomes `true` and `?resolved=false` silently means the
 * opposite of what it says. This parses the words instead.
 */
export const booleanQuery = z.preprocess((value) => {
  if (typeof value !== 'string') return value
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  return value
}, z.boolean())

/** Server-side pagination is mandatory for admin lists (TECH_STACK §79). */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
})

export interface PageMeta {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export const paginate = <T>(data: T[], total: number, page: number, pageSize: number) => ({
  data,
  meta: {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  } satisfies PageMeta,
})

export const skipTake = (page: number, pageSize: number) => ({
  skip: (page - 1) * pageSize,
  take: pageSize,
})
