import { z } from 'zod'

export const loginSchema = z.object({
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
  password: z.string().min(1),
})

/**
 * The single sign-in used by the website. `as` is sent only on the second
 * attempt, after the server has said the credentials open both an admin and an
 * employee account.
 */
export const unifiedLoginSchema = loginSchema.extend({
  as: z.enum(['ADMIN', 'EMPLOYEE']).optional(),
})

export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
})

export type LoginInput = z.infer<typeof loginSchema>
