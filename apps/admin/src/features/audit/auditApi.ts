import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export interface AuditEntry {
  id: string
  actorType: 'ADMIN' | 'EMPLOYEE' | 'SYSTEM'
  actorAdminId: string | null
  actorNameSnapshot: string | null
  actorEmailSnapshot: string | null
  action: string
  entityType: string
  entityId: string | null
  beforeData: Record<string, unknown> | null
  afterData: Record<string, unknown> | null
  ipAddress: string | null
  createdAt: string
}

export const auditApi = api.injectEndpoints({
  endpoints: (build) => ({
    auditLogs: build.query<
      Paginated<AuditEntry>,
      { page?: number; pageSize?: number; action?: string; entityType?: string }
    >({
      query: (params) => ({ url: '/audit-logs', params }),
      providesTags: ['AuditLog'],
    }),
  }),
})

export const { useAuditLogsQuery } = auditApi
