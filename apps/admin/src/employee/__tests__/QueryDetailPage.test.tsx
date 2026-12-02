import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A query thread on the website (2026-10-12).
 *
 * The rule worth pinning is PRD §83: replying to a resolved query does NOT
 * reopen it. An employee who believes a reply was enough waits for an answer
 * that is never coming, so the page has to say so and offer the real route.
 */

const query = vi.fn()
const addMessage = vi.fn()
const requestReopen = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyQueryQuery: () => query(),
  useAddQueryMessageMutation: () => [addMessage, { isLoading: false }],
  useRequestReopenMutation: () => [requestReopen, { isLoading: false }],
}))

const { QueryDetailPage } = await import('../pages/QueryDetailPage')

const THREAD = {
  id: 'q1', subject: 'Payslip query', body: 'My last payslip looks short.',
  isConfidential: false, status: 'IN_REVIEW', resolvedAt: null, closedAt: null,
  createdAt: '2026-10-05T04:00:00.000Z',
  messages: [{ id: 'm1', authorType: 'ADMIN', authorName: 'HR Admin', body: 'Looking into it.', createdAt: '2026-10-06T05:00:00.000Z' }],
  reopenRequests: [],
}
const showing = (overrides: Record<string, unknown> = {}) =>
  query.mockReturnValue({ data: { ...THREAD, ...overrides }, isLoading: false, isError: false, refetch: vi.fn() })
const ok = (fn: ReturnType<typeof vi.fn>) => fn.mockReturnValue({ unwrap: async () => ({}) })

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/my/queries/q1']}>
      <Routes>
        <Route path="/my/queries/:queryId" element={<QueryDetailPage />} />
        <Route path="/my/queries" element={<p>QUERY LIST</p>} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  showing()
  ok(addMessage)
  ok(requestReopen)
})

describe('QueryDetailPage', () => {
  it('shows the query, HR’s reply and who wrote it', () => {
    renderPage()
    expect(screen.getByText('My last payslip looks short.')).toBeInTheDocument()
    expect(screen.getByText('Looking into it.')).toBeInTheDocument()
    expect(screen.getByText(/HR Admin · HR/)).toBeInTheDocument()
  })

  it('sends a message', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByLabelText('Add a message'), 'Any update?')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(addMessage).toHaveBeenCalledWith({ queryId: 'q1', body: 'Any update?' }))
  })

  it('sends nothing for an empty message', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(addMessage).not.toHaveBeenCalled()
  })
})

describe('QueryDetailPage — a resolved query', () => {
  beforeEach(() => showing({ status: 'RESOLVED', resolvedAt: '2026-10-08T05:00:00.000Z' }))

  it('says a reply will not reopen it, and offers the request instead', () => {
    renderPage()
    expect(screen.getByText(/Replying does not reopen a resolved query/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ask to reopen' })).toBeInTheDocument()
  })

  it('sends the reopen request with its reason', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: 'Ask to reopen' }))
    await user.type(screen.getByLabelText('Why should it be reopened?'), 'Still short by 500.')
    await user.click(screen.getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(requestReopen).toHaveBeenCalledWith({
      queryId: 'q1', reason: 'Still short by 500.',
    }))
  })

  // Only one may be pending at a time, so asking again would only be refused.
  it('does not offer a second request while one is with HR', () => {
    showing({
      status: 'RESOLVED',
      reopenRequests: [{ id: 'r1', reason: 'Still short.', status: 'PENDING', rejectionReason: null, createdAt: '2026-10-09T05:00:00.000Z' }],
    })
    renderPage()
    expect(screen.getByText('A reopen request is already with HR.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ask to reopen' })).toBeNull()
  })

  it('shows a refused request and the reason given', () => {
    showing({
      status: 'RESOLVED',
      reopenRequests: [{ id: 'r1', reason: 'Still short.', status: 'REJECTED', rejectionReason: 'Already corrected in this month’s run.', createdAt: '2026-10-09T05:00:00.000Z' }],
    })
    renderPage()
    expect(screen.getByText(/Already corrected in this month/)).toBeInTheDocument()
    // Rejected, so they may ask again.
    expect(screen.getByRole('button', { name: 'Ask to reopen' })).toBeInTheDocument()
  })
})

describe('QueryDetailPage — a closed query', () => {
  it('takes no more messages', () => {
    showing({ status: 'CLOSED', closedAt: '2026-10-09T05:00:00.000Z' })
    renderPage()
    expect(screen.getByText(/closed, so no more messages/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Add a message')).toBeNull()
  })
})
