import { api } from '@/app/api'
import type { Paginated } from '@/app/types'

export type AssetKind = 'PHYSICAL' | 'DIGITAL'
export type AssetCondition = 'NEW' | 'GOOD' | 'FAIR' | 'DAMAGED'
export type AssetStatus = 'AVAILABLE' | 'ASSIGNED' | 'RETIRED'

export interface AssetHolder {
  assignmentId: string
  employeeId: string
  employeeCode: string
  employeeName: string
  assignedOn: string
  /** Null until the employee confirms they received it. */
  acknowledgedAt: string | null
}

export interface Asset {
  id: string
  tag: string
  name: string
  kind: AssetKind
  /** Serial number for a physical item, login or account name for a digital one. */
  identifier: string | null
  category: string | null
  purchaseDate: string | null
  purchaseCost: number | null
  condition: AssetCondition
  notes: string | null
  status: AssetStatus
  retiredAt: string | null
  retiredReason: string | null
  holder: AssetHolder | null
  createdAt: string
}

export interface AssetHistoryRow {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  assignedOn: string
  assignNote: string | null
  acknowledgedAt: string | null
  returnedOn: string | null
  returnCondition: AssetCondition | null
  returnNote: string | null
}

export interface AssetDetail extends Asset {
  history: AssetHistoryRow[]
}

export interface Holding {
  assignmentId: string
  assetId: string
  tag: string
  name: string
  kind: AssetKind
  identifier: string | null
  category: string | null
  assignedOn: string
  assignNote: string | null
  acknowledgedAt: string | null
  returnedOn: string | null
  returnCondition: AssetCondition | null
}

export interface Holdings {
  data: Holding[]
  outstanding: number
  awaitingConfirmation: number
}

export interface AssetListParams {
  page?: number
  pageSize?: number
  kind?: AssetKind
  status?: AssetStatus
  employeeId?: string
  category?: string
  search?: string
}

/**
 * Assets (DENDO, 2026-10-16).
 *
 * Registering, assigning and taking back is HR and Super Admin; a Department
 * Admin reads what their own team holds. The server decides that, so the same
 * endpoints serve both.
 */
export const assetsApi = api.injectEndpoints({
  endpoints: (build) => ({
    assets: build.query<Paginated<Asset>, AssetListParams>({
      query: (params) => ({ url: '/assets', params }),
      providesTags: ['Asset'],
    }),
    asset: build.query<AssetDetail, string>({
      query: (id) => ({ url: `/assets/${id}` }),
      providesTags: (_r, _e, id) => [{ type: 'Asset', id }],
    }),
    createAsset: build.mutation<Asset, Record<string, unknown>>({
      query: (body) => ({ url: '/assets', method: 'POST', body }),
      invalidatesTags: ['Asset'],
    }),
    updateAsset: build.mutation<Asset, { id: string; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/assets/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Asset'],
    }),
    deleteAsset: build.mutation<{ id: string; deleted: boolean }, string>({
      query: (id) => ({ url: `/assets/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Asset'],
    }),
    assignAsset: build.mutation<
      Asset,
      { id: string; employeeId: string; assignedOn: string; assignNote?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/assets/${id}/assign`, method: 'POST', body }),
      invalidatesTags: ['Asset'],
    }),
    returnAsset: build.mutation<
      Asset,
      { id: string; returnedOn: string; returnCondition: AssetCondition; returnNote?: string }
    >({
      query: ({ id, ...body }) => ({ url: `/assets/${id}/return`, method: 'POST', body }),
      invalidatesTags: ['Asset'],
    }),
    // Not a delete: the history of who held it outlives the laptop.
    retireAsset: build.mutation<Asset, { id: string; retiredReason: string }>({
      query: ({ id, ...body }) => ({ url: `/assets/${id}/retire`, method: 'POST', body }),
      invalidatesTags: ['Asset'],
    }),
    /** What one person holds — the leaving checklist. */
    employeeAssets: build.query<Holdings, { employeeId: string; includeReturned?: boolean }>({
      query: ({ employeeId, includeReturned }) => ({
        url: `/employees/${employeeId}/assets`,
        params: includeReturned ? { includeReturned: true } : undefined,
      }),
      providesTags: (_r, _e, { employeeId }) => [{ type: 'Asset', id: `employee-${employeeId}` }],
    }),
  }),
})

export const {
  useAssetsQuery, useAssetQuery, useCreateAssetMutation, useUpdateAssetMutation,
  useDeleteAssetMutation, useAssignAssetMutation, useReturnAssetMutation,
  useRetireAssetMutation, useEmployeeAssetsQuery,
} = assetsApi
