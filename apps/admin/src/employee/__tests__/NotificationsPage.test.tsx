import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const notifications = vi.fn()
const markRead = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyNotificationsQuery: () => notifications(),
  useMarkNotificationsReadMutation: () => [markRead, { isLoading: false }],
}))

const { NotificationsPage } = await import('../pages/NotificationsPage')

const UNREAD = {
  id: 'n1', type: 'LEAVE_DECISION', title: 'Leave request approved',
  body: 'Your casual request for 2 day(s) was approved.', readAt: null,
  createdAt: '2026-10-11T05:00:00.000Z',
}
const READ = {
  ...UNREAD, id: 'n2', title: 'Shift changed', body: 'You are on the Night shift from Monday.',
  readAt: '2026-10-11T06:00:00.000Z',
}

const showing = (rows: unknown[], unreadCount: number) =>
  notifications.mockReturnValue({
    data: { data: rows, meta: { page: 1, pageSize: 25, total: rows.length, totalPages: 1 }, unreadCount },
    isLoading: false, isError: false, refetch: vi.fn(),
  })

beforeEach(() => {
  vi.clearAllMocks()
  showing([UNREAD, READ], 1)
  markRead.mockReturnValue({ unwrap: async () => ({}) })
})

describe('NotificationsPage', () => {
  it('lists them with what each one says', () => {
    render(<NotificationsPage />)
    expect(screen.getByText('Leave request approved')).toBeInTheDocument()
    expect(screen.getByText(/casual request for 2 day\(s\) was approved/)).toBeInTheDocument()
  })

  it('offers "mark as read" on the unread one only', () => {
    render(<NotificationsPage />)
    expect(screen.getAllByRole('button', { name: 'Mark as read' })).toHaveLength(1)
  })

  it('marks one as read by id', async () => {
    const user = userEvent.setup()
    render(<NotificationsPage />)

    await user.click(screen.getByRole('button', { name: 'Mark as read' }))
    await waitFor(() => expect(markRead).toHaveBeenCalledWith({ ids: ['n1'] }))
  })

  it('marks them all at once', async () => {
    const user = userEvent.setup()
    render(<NotificationsPage />)

    await user.click(screen.getByRole('button', { name: 'Mark all as read' }))
    await waitFor(() => expect(markRead).toHaveBeenCalledWith({ all: true }))
  })

  it('does not offer "mark all" when nothing is unread', () => {
    showing([READ], 0)
    render(<NotificationsPage />)
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).toBeNull()
  })

  it('says so when there is nothing', () => {
    showing([], 0)
    render(<NotificationsPage />)
    expect(screen.getByText('Nothing yet')).toBeInTheDocument()
  })
})
