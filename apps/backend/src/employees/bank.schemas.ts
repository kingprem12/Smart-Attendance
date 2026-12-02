import { z } from 'zod'

/**
 * Indian Financial System Code: four letters for the bank, a reserved zero,
 * then six alphanumerics for the branch. Matched case-insensitively and stored
 * upper case, because people type it either way and a lookup that depends on
 * which is a lookup that fails.
 */
const ifsc = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid IFSC code, e.g. HDFC0001234')

/**
 * Length varies by bank — 9 to 18 digits covers every Indian bank in practice —
 * and leading zeros are real, so this stays a string and is never parsed as a
 * number.
 */
const accountNumber = z
  .string()
  .trim()
  .regex(/^\d{9,18}$/, 'An account number is 9 to 18 digits.')

export const bankDetailSchema = z
  .object({
    accountHolderName: z.string().trim().min(1).max(120),
    bankName: z.string().trim().min(1).max(120),
    branchName: z.string().trim().min(1).max(120),
    accountNumber,
    // Typed twice on purpose: a mistyped account number sends someone's salary
    // to a stranger, and nothing later in the process would catch it.
    confirmAccountNumber: accountNumber,
    ifscCode: ifsc,
    accountType: z.enum(['SAVINGS', 'CURRENT']),
    proofFileId: z.string().uuid(),
  })
  .refine((v) => v.accountNumber === v.confirmAccountNumber, {
    message: 'The account numbers do not match.',
    path: ['confirmAccountNumber'],
  })

/**
 * HR amending what is on record. Every field optional — a branch rename or a
 * corrected spelling should not require re-entering the account number — but
 * when the number IS changed it must still be confirmed.
 */
export const bankDetailUpdateSchema = z
  .object({
    accountHolderName: z.string().trim().min(1).max(120).optional(),
    bankName: z.string().trim().min(1).max(120).optional(),
    branchName: z.string().trim().min(1).max(120).optional(),
    accountNumber: accountNumber.optional(),
    confirmAccountNumber: accountNumber.optional(),
    ifscCode: ifsc.optional(),
    accountType: z.enum(['SAVINGS', 'CURRENT']).optional(),
    proofFileId: z.string().uuid().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Provide at least one field to update.' })
  .refine((v) => !v.accountNumber || v.accountNumber === v.confirmAccountNumber, {
    message: 'The account numbers do not match.',
    path: ['confirmAccountNumber'],
  })
