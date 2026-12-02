import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const queries = vi.fn()
const createQuery = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyQueriesQuery: () => queries(),
  useCreateQueryMutation: () => [createQuery, { isLoading: false }],
}))

const { QueriesPage } = await import('../pages/QueriesPage')

const QUERY = {
  id: 'q1', subject: 'Payslip query', body: 'Short.', isConfidential: false,
  status: 'PENDING', resolvedAt: null, closedAt: null, createdAt: '2026-10-05T04:00:00.000Z',
  messages: [], reopenRequests: [],
}
const showing = (rows: unknown[]) =>
  queries.mockReturnValue({
    data: { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([QUERY])
  createQuery.mockReturnValue({ unwrap: async () => ({ id: 'q2' }) })
})

const renderPage = () => render(<MemoryRouter><QueriesPage /></MemoryRouter>)

describe('QueriesPage', () => {
  it('lists a query with its status', () => {
    renderPage()
    expect(screen.getByRole('link', { name: 'Payslip query' })).toHaveAttribute('href', '/my/queries/q1')
    expect(screen.getByText('Pending')).toBeInTheDocument()
  })

  it('marks a confidential one as confidential', () => {
    showing([{ ...QUERY, isConfidential: true }])
    renderPage()
    expect(screen.getByText('Confidential')).toBeInTheDocument()
  })

  it('sends a new query, confidential off unless ticked', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /New query/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Subject'), 'Leave balance')
    await user.type(within(dialog).getByLabelText('Your query'), 'Mine looks wrong.')
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(createQuery).toHaveBeenCalledWith({
      subject: 'Leave balance', body: 'Mine looks wrong.', isConfidential: false,
    }))
  })

  // A checkbox read as its "on" string rather than a boolean would send a
  // confidential query as a normal one, which a Department Admin could read.
  it('sends confidential as a boolean when ticked', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /New query/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Subject'), 'Private matter')
    await user.type(within(dialog).getByLabelText('Your query'), 'Rather not say here.')
    await user.click(within(dialog).getByRole('checkbox', { name: /Confidential/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(createQuery).toHaveBeenCalledWith(
      expect.objectContaining({ isConfidential: true }),
    ))
  })

  it('says who can read a confidential query', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: /New query/ }))
    expect(screen.getByText(/Your department admin cannot/)).toBeInTheDocument()
  })

  it('says so when nothing has been raised', () => {
    showing([])
    renderPage()
    expect(screen.getByText('Nothing raised yet')).toBeInTheDocument()
  })
})
