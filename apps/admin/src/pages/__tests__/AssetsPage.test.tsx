import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const assets = vi.fn()
const asset = vi.fn()
const createAsset = vi.fn()
const updateAsset = vi.fn()
const deleteAsset = vi.fn()
const assignAsset = vi.fn()
const returnAsset = vi.fn()
const retireAsset = vi.fn()
const role = vi.fn()

vi.mock('@/features/assets/assetsApi', async () => ({
  ...(await vi.importActual<object>('@/features/assets/assetsApi')),
  useAssetsQuery: (params: unknown) => assets(params),
  useAssetQuery: (id: string) => asset(id),
  useCreateAssetMutation: () => [createAsset, { isLoading: false }],
  useUpdateAssetMutation: () => [updateAsset, { isLoading: false }],
  useDeleteAssetMutation: () => [deleteAsset, { isLoading: false }],
  useAssignAssetMutation: () => [assignAsset, { isLoading: false }],
  useReturnAssetMutation: () => [returnAsset, { isLoading: false }],
  useRetireAssetMutation: () => [retireAsset, { isLoading: false }],
}))

vi.mock('@/features/auth/useRole', () => ({ useRole: () => role() }))

vi.mock('@/features/employees/employeesApi', async () => ({
  ...(await vi.importActual<object>('@/features/employees/employeesApi')),
  useEmployeesQuery: () => ({
    data: {
      data: [{ id: 'e1', employeeCode: 'DEN0007', firstName: 'Ragavi', lastName: 'Ravikumar' }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    },
  }),
}))

const { AssetsPage } = await import('../AssetsPage')

const BASE = {
  identifier: 'C02XK1XYZ', category: 'Laptop', purchaseDate: '2026-02-10',
  purchaseCost: 94999, condition: 'GOOD' as const, notes: null,
  retiredAt: null, retiredReason: null, createdAt: '2026-02-10T00:00:00.000Z',
}
const SHELF = {
  ...BASE, id: 'a1', tag: 'DEN-LAP-001', name: 'MacBook Air M2',
  kind: 'PHYSICAL' as const, status: 'AVAILABLE' as const, holder: null,
}
const OUT = {
  ...BASE, id: 'a2', tag: 'DEN-LAP-002', name: 'ThinkPad X1',
  kind: 'PHYSICAL' as const, status: 'ASSIGNED' as const,
  holder: {
    assignmentId: 'as1', employeeId: 'e1', employeeCode: 'DEN0007',
    employeeName: 'Ragavi Ravikumar', assignedOn: '2026-10-01', acknowledgedAt: null,
  },
}
const RETIRED = {
  ...BASE, id: 'a3', tag: 'DEN-LAP-003', name: 'Old Dell', kind: 'PHYSICAL' as const,
  status: 'RETIRED' as const, holder: null, retiredAt: '2026-09-01T00:00:00.000Z',
  retiredReason: 'Beyond repair',
}

const showing = (rows: unknown[]) =>
  assets.mockReturnValue({
    data: { data: rows, meta: { page: 1, pageSize: 20, total: rows.length, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  role.mockReturnValue({ isOrgWide: true })
  showing([SHELF, OUT, RETIRED])
  asset.mockReturnValue({
    data: { ...OUT, history: [
      {
        id: 'as1', employeeId: 'e1', employeeCode: 'DEN0007', employeeName: 'Ragavi Ravikumar',
        assignedOn: '2026-10-01', assignNote: 'With charger', acknowledgedAt: null,
        returnedOn: null, returnCondition: null, returnNote: null,
      },
    ] },
    isLoading: false, isError: false, refetch: vi.fn(),
  })
  createAsset.mockReturnValue({ unwrap: async () => SHELF })
  updateAsset.mockReturnValue({ unwrap: async () => SHELF })
  deleteAsset.mockReturnValue({ unwrap: async () => ({ id: 'a1', deleted: true }) })
  assignAsset.mockReturnValue({ unwrap: async () => OUT })
  returnAsset.mockReturnValue({ unwrap: async () => SHELF })
  retireAsset.mockReturnValue({ unwrap: async () => RETIRED })
})

const rowFor = (text: string) =>
  screen.getAllByRole('row').find((row) => row.textContent?.includes(text))!

describe('AssetsPage', () => {
  it('says where each asset is', () => {
    render(<AssetsPage />)
    expect(within(rowFor('MacBook Air M2')).getByText('On the shelf')).toBeInTheDocument()
    expect(within(rowFor('ThinkPad X1')).getByText('With someone')).toBeInTheDocument()
    expect(within(rowFor('Old Dell')).getByText('Retired')).toBeInTheDocument()
  })

  // The unconfirmed ones are the awkward conversation later, so they are
  // visible in the list rather than only in the detail.
  it('flags an asset the holder has not confirmed', () => {
    render(<AssetsPage />)
    expect(within(rowFor('ThinkPad X1')).getByText(/not confirmed/)).toBeInTheDocument()
  })

  it('offers hand-out only for something on the shelf', () => {
    render(<AssetsPage />)
    expect(within(rowFor('MacBook Air M2')).getByRole('button', { name: /Hand out/ })).toBeInTheDocument()
    expect(within(rowFor('ThinkPad X1')).queryByRole('button', { name: /Hand out/ })).not.toBeInTheDocument()
  })

  it('offers take-back only for something that is out', () => {
    render(<AssetsPage />)
    expect(within(rowFor('ThinkPad X1')).getByRole('button', { name: /Take back/ })).toBeInTheDocument()
    expect(within(rowFor('MacBook Air M2')).queryByRole('button', { name: /Take back/ })).not.toBeInTheDocument()
  })

  it('offers nothing but a look at a retired asset', () => {
    render(<AssetsPage />)
    const retired = rowFor('Old Dell')
    expect(within(retired).getAllByRole('button')).toHaveLength(1)
    expect(within(retired).getByRole('button', { name: /^Open/ })).toBeInTheDocument()
  })

  it('registers an asset from what HR typed', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(screen.getByRole('button', { name: /Register an asset/ }))

    await user.type(screen.getByLabelText('Asset tag'), 'DEN-PHN-004')
    await user.type(screen.getByLabelText('What is it'), 'iPhone 14')
    await user.type(screen.getByLabelText('Serial number'), 'F2LW8')
    await user.click(screen.getByRole('button', { name: 'Register' }))

    await waitFor(() =>
      expect(createAsset).toHaveBeenCalledWith(
        expect.objectContaining({
          tag: 'DEN-PHN-004', name: 'iPhone 14', kind: 'PHYSICAL', identifier: 'F2LW8',
        }),
      ),
    )
  })

  // A SIM or a tool login has no serial, so the field asks for the account.
  it('asks for an account rather than a serial on a digital asset', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(screen.getByRole('button', { name: /Register an asset/ }))

    // Scoped to the dialog: the filter row has a "Kind" select too.
    const dialog = screen.getByRole('dialog')
    await user.selectOptions(within(dialog).getByLabelText('Kind'), 'DIGITAL')
    expect(within(dialog).getByLabelText('Account or login')).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Serial number')).not.toBeInTheDocument()
  })

  it('leaves empty optional fields out rather than sending blanks', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(screen.getByRole('button', { name: /Register an asset/ }))

    await user.type(screen.getByLabelText('Asset tag'), 'DEN-KEY-001')
    await user.type(screen.getByLabelText('What is it'), 'Office key')
    await user.click(screen.getByRole('button', { name: 'Register' }))

    await waitFor(() => expect(createAsset).toHaveBeenCalled())
    const sent = createAsset.mock.calls[0]![0]
    expect(sent).not.toHaveProperty('identifier')
    expect(sent).not.toHaveProperty('purchaseCost')
  })

  it('hands an asset to the chosen person on the chosen date', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(within(rowFor('MacBook Air M2')).getByRole('button', { name: /Hand out/ }))

    await user.selectOptions(screen.getByLabelText('Give it to'), 'e1')
    await user.clear(screen.getByLabelText('Handed over on'))
    await user.type(screen.getByLabelText('Handed over on'), '2026-10-16')
    await user.type(screen.getByLabelText('Note (optional)'), 'With charger')
    // The dialog's button, not the row's behind it.
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hand out' }))

    await waitFor(() =>
      expect(assignAsset).toHaveBeenCalledWith({
        id: 'a1', employeeId: 'e1', assignedOn: '2026-10-16', assignNote: 'With charger',
      }),
    )
  })

  it('records the condition it came back in', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(within(rowFor('ThinkPad X1')).getByRole('button', { name: /Take back/ }))

    await user.selectOptions(screen.getByLabelText('Came back'), 'DAMAGED')
    await user.clear(screen.getByLabelText('Returned on'))
    await user.type(screen.getByLabelText('Returned on'), '2026-10-16')
    await user.type(screen.getByLabelText('Note (optional)'), 'Lid cracked')
    // The dialog's button, not the row's behind it.
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Take back' }))

    await waitFor(() =>
      expect(returnAsset).toHaveBeenCalledWith({
        id: 'a2', returnedOn: '2026-10-16', returnCondition: 'DAMAGED', returnNote: 'Lid cracked',
      }),
    )
  })

  it('names who is holding it when taking it back', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(within(rowFor('ThinkPad X1')).getByRole('button', { name: /Take back/ }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Ragavi Ravikumar')).toBeInTheDocument()
  })

  it('requires a reason to retire something', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(within(rowFor('MacBook Air M2')).getByRole('button', { name: 'Retire' }))

    await user.type(screen.getByLabelText('Why'), 'Sold')
    // The dialog's button, not the row's behind it.
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retire' }))

    await waitFor(() =>
      expect(retireAsset).toHaveBeenCalledWith({ id: 'a1', retiredReason: 'Sold' }),
    )
  })

  it('shows every hand an asset has passed through', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    await user.click(within(rowFor('ThinkPad X1')).getByRole('button', { name: /^Open/ }))

    await waitFor(() => expect(asset).toHaveBeenCalledWith('a2'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/Every hand it has passed through/)).toBeInTheDocument()
    expect(within(dialog).getByText(/Never confirmed receipt/)).toBeInTheDocument()
  })

  it('shows the server’s reason when a delete is refused', async () => {
    const user = userEvent.setup()
    deleteAsset.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 409,
          data: {
            message: 'Somebody has held this asset, so its history would go with it.',
            code: 'ASSET_HAS_HISTORY',
          },
        }
      },
    })
    render(<AssetsPage />)

    await user.click(within(rowFor('MacBook Air M2')).getByRole('button', { name: /^Delete/ }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(
        screen.getByText('Somebody has held this asset, so its history would go with it.'),
      ).toBeInTheDocument(),
    )
  })

  // Read-only for a Department Admin: they see what their team holds, and no
  // controls that the server would refuse them anyway.
  describe('as a Department Admin', () => {
    beforeEach(() => role.mockReturnValue({ isOrgWide: false }))

    it('offers no register, hand-out or take-back', () => {
      render(<AssetsPage />)
      expect(screen.queryByRole('button', { name: /Register an asset/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Hand out/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Take back/ })).not.toBeInTheDocument()
    })

    it('still lists what the team is holding', () => {
      render(<AssetsPage />)
      expect(within(rowFor('ThinkPad X1')).getByText('Ragavi Ravikumar')).toBeInTheDocument()
    })
  })

  it('narrows by status, kind and search', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)

    await user.selectOptions(screen.getByLabelText('Status'), 'ASSIGNED')
    await user.selectOptions(screen.getByLabelText('Kind'), 'DIGITAL')
    await user.type(screen.getByLabelText('Search'), 'canva')

    await waitFor(() =>
      expect(assets).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'ASSIGNED', kind: 'DIGITAL', search: 'canva' }),
      ),
    )
  })

  it('says so rather than showing an empty table', () => {
    showing([])
    render(<AssetsPage />)
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })
})
