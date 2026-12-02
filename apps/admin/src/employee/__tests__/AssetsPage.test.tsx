import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const myAssets = vi.fn()
const acknowledge = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyAssetsQuery: (params: unknown) => myAssets(params),
  useAcknowledgeAssetMutation: () => [acknowledge, { isLoading: false }],
}))

const { AssetsPage } = await import('../pages/AssetsPage')

const BASE = {
  assetId: 'a1', kind: 'PHYSICAL' as const, identifier: 'C02XK1XYZ', category: 'Laptop',
  assignedOn: '2026-10-01', assignNote: 'With charger and sleeve',
  returnedOn: null, returnCondition: null,
}
const UNCONFIRMED = { ...BASE, assignmentId: 'as1', tag: 'DEN-LAP-001', name: 'MacBook Air M2', acknowledgedAt: null }
const CONFIRMED = {
  ...BASE, assignmentId: 'as2', assetId: 'a2', tag: 'DEN-PHN-002', name: 'iPhone 14',
  acknowledgedAt: '2026-10-02T05:00:00.000Z',
}
const RETURNED = {
  ...BASE, assignmentId: 'as3', assetId: 'a3', tag: 'DEN-LAP-009', name: 'Old ThinkPad',
  acknowledgedAt: '2026-05-02T05:00:00.000Z', returnedOn: '2026-09-30',
  returnCondition: 'FAIR' as const,
}

const showing = (rows: unknown[], awaiting = 0) =>
  myAssets.mockReturnValue({
    data: { data: rows, outstanding: rows.length, awaitingConfirmation: awaiting },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([UNCONFIRMED, CONFIRMED], 1)
  acknowledge.mockReturnValue({
    unwrap: async () => ({ assignmentId: 'as1', assetId: 'a1', acknowledgedAt: 'now' }),
  })
})

/** The one row the text sits in, not the panel that holds every row. */
const cardFor = (text: string): HTMLElement => {
  const node = screen.getByText(text)
  return (node.closest('[data-panel-row]') as HTMLElement | null) ?? node.parentElement!
}

describe('My assets', () => {
  it('lists what the company has given them', () => {
    render(<AssetsPage />)
    expect(screen.getByText('MacBook Air M2')).toBeInTheDocument()
    expect(screen.getByText('DEN-LAP-001')).toBeInTheDocument()
    // Both assets were given on the same date, so scope to one card.
    expect(within(cardFor('MacBook Air M2')).getByText(/Given to you on 01 Oct 2026/))
      .toBeInTheDocument()
  })

  it('says how many are waiting to be confirmed', () => {
    render(<AssetsPage />)
    expect(
      screen.getByText('One asset is waiting for you to confirm you received it.'),
    ).toBeInTheDocument()
  })

  it('counts them when there is more than one', () => {
    showing([UNCONFIRMED, { ...CONFIRMED, acknowledgedAt: null }], 2)
    render(<AssetsPage />)
    expect(
      screen.getByText('2 assets are waiting for you to confirm you received them.'),
    ).toBeInTheDocument()
  })

  it('offers the confirmation only on the unconfirmed one', () => {
    render(<AssetsPage />)
    expect(screen.getAllByRole('button', { name: /I received this/ })).toHaveLength(1)
    expect(within(cardFor('iPhone 14')).getByText('Confirmed')).toBeInTheDocument()
  })

  it('confirms by assignment, not by asset', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)

    await user.click(screen.getByRole('button', { name: /I received this/ }))
    await waitFor(() => expect(acknowledge).toHaveBeenCalledWith('as1'))
  })

  it('shows the server’s reason when a confirmation is refused', async () => {
    const user = userEvent.setup()
    acknowledge.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 409,
          data: { message: 'You have already confirmed this one.', code: 'ALREADY_ACKNOWLEDGED' },
        }
      },
    })
    render(<AssetsPage />)

    await user.click(screen.getByRole('button', { name: /I received this/ }))
    await waitFor(() =>
      expect(screen.getByText('You have already confirmed this one.')).toBeInTheDocument(),
    )
  })

  // Returned items are out of the way by default — the list is about what you
  // currently hold.
  it('asks for returned ones only when the employee wants them', async () => {
    const user = userEvent.setup()
    render(<AssetsPage />)
    expect(myAssets).toHaveBeenLastCalledWith(undefined)

    await user.click(screen.getByRole('button', { name: 'Show returned' }))
    await waitFor(() =>
      expect(myAssets).toHaveBeenLastCalledWith({ includeReturned: true }),
    )
  })

  it('marks a returned one as returned, with no confirmation offered', () => {
    showing([RETURNED], 0)
    render(<AssetsPage />)
    expect(screen.getByText('Returned')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /I received this/ })).not.toBeInTheDocument()
  })

  it('says so when nothing is assigned', () => {
    showing([], 0)
    render(<AssetsPage />)
    expect(screen.getByText('Nothing assigned to you')).toBeInTheDocument()
  })

  it('reports a failure to load rather than showing nothing', () => {
    myAssets.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch: vi.fn() })
    render(<AssetsPage />)
    expect(screen.getByText('Could not load your assets.')).toBeInTheDocument()
  })
})
