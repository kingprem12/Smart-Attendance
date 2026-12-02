import { api } from '@/app/api'
import type { EmployeeProfile } from '@/features/auth/authApi'

export interface UploadedFile {
  id: string
  mimeType: string
  sizeBytes: number
}

export interface BankDetail {
  id: string
  accountHolderName: string
  bankName: string
  branchName: string
  /** Masked — the employee knows their own account; nobody looking over their
   *  shoulder needs to. */
  accountNumber: string
  ifscCode: string
  accountType: 'SAVINGS' | 'CURRENT'
  proofFileId: string | null
  proofFileName: string | null
  updatedAt: string
}

export interface BankDetailInput {
  accountHolderName: string
  bankName: string
  branchName: string
  accountNumber: string
  confirmAccountNumber: string
  ifscCode: string
  accountType: 'SAVINGS' | 'CURRENT'
  proofFileId: string
}

export const profileApi = api.injectEndpoints({
  endpoints: (build) => ({
    /** Null until the employee has submitted; that is not an error. */
    bankDetail: build.query<BankDetail | null, void>({
      query: () => '/me/bank-detail',
      providesTags: ['BankDetail'],
    }),
    submitBankDetail: build.mutation<BankDetail, BankDetailInput>({
      query: (body) => ({ url: '/me/bank-detail', method: 'POST', body }),
      invalidatesTags: ['BankDetail'],
    }),
    /**
     * Multipart, so the body is FormData rather than JSON. The Content-Type is
     * deliberately left unset — the runtime appends its own multipart
     * boundary, and setting the header by hand strips it.
     */
    uploadProfileImage: build.mutation<
      UploadedFile,
      {
        uri: string
        name: string
        type: string
        purpose?: 'PROFILE_IMAGE' | 'MEDICAL_CERTIFICATE' | 'BANK_PROOF'
      }
    >({
      query: (file) => {
        const body = new FormData()
        // The purpose decides which types the server accepts and who may read
        // the file back, so it travels with the upload rather than being
        // inferred from the mime type.
        body.append('purpose', file.purpose ?? 'PROFILE_IMAGE')
        body.append('file', { uri: file.uri, name: file.name, type: file.type } as never)
        return { url: '/files', method: 'POST', body }
      },
    }),

    updateProfile: build.mutation<
      EmployeeProfile,
      {
        profileImageId?: string | null
        bloodGroup?: string | null
        mobileNumber?: string
        emergencyName?: string
        emergencyRelation?: string
        emergencyMobile?: string
      }
    >({
      query: (body) => ({ url: '/me/profile', method: 'PATCH', body }),
      invalidatesTags: ['Me'],
    }),
  }),
})

export const {
  useUploadProfileImageMutation, useUpdateProfileMutation,
  useBankDetailQuery, useSubmitBankDetailMutation,
} = profileApi
