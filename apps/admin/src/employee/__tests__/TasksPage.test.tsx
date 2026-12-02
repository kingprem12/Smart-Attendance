import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tasks = vi.fn()
const createTask = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyTasksQuery: (args: unknown) => tasks(args),
  useCreateTaskMutation: () => [createTask, { isLoading: false }],
}))

const { TasksPage } = await import('../pages/TasksPage')

const TASK = {
  id: 't1', title: 'Quarterly report', description: null, status: 'IN_PROGRESS',
  startDate: null, dueDate: '2026-10-20', isLocked: false, lockedAt: null, completedAt: null,
  createdAt: '2026-10-02T20:00:00.000Z', totalMinutes: 90,
  subtasks: [{ id: 's1', title: 'A', status: 'COMPLETED' }, { id: 's2', title: 'B', status: 'TODO' }],
  timeEntries: [], reviews: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  tasks.mockReturnValue({
    data: { data: [TASK], meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  })
  createTask.mockReturnValue({ unwrap: async () => ({ id: 't2' }) })
})

const renderPage = () => render(<MemoryRouter><TasksPage /></MemoryRouter>)

describe('TasksPage', () => {
  it('lists a task with its hours and subtask progress', () => {
    renderPage()
    expect(screen.getByRole('link', { name: 'Quarterly report' })).toHaveAttribute('href', '/my/tasks/t1')
    expect(screen.getByText(/1h 30m logged · 1 of 2 subtasks done · due 20 Oct 2026/)).toBeInTheDocument()
  })

  it('filters by status, and starts again at the first page', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.selectOptions(screen.getByLabelText('Status'), 'COMPLETED')
    await waitFor(() =>
      expect(tasks).toHaveBeenLastCalledWith({ page: 1, status: 'COMPLETED' }),
    )
  })

  it('creates a task, leaving out the fields that were left blank', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /New task/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Title'), 'Write the brief')
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }))

    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1))
    // A blank date sent as an empty string would be refused by the schema.
    expect(createTask).toHaveBeenCalledWith({ title: 'Write the brief' })
  })

  it('sends the optional fields when they are filled in', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByRole('button', { name: /New task/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Title'), 'Write the brief')
    await user.type(within(dialog).getByLabelText('Description'), 'For the board')
    await user.type(within(dialog).getByLabelText('Due date'), '2026-11-30')
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }))

    await waitFor(() => expect(createTask).toHaveBeenCalledWith({
      title: 'Write the brief', description: 'For the board', dueDate: '2026-11-30',
    }))
  })

  it('marks a reviewed task as reviewed in the list', () => {
    tasks.mockReturnValue({
      data: { data: [{ ...TASK, isLocked: true }], meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 } },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    renderPage()
    expect(screen.getByText('Reviewed')).toBeInTheDocument()
  })

  it('says so when there are none', () => {
    tasks.mockReturnValue({
      data: { data: [], meta: { page: 1, pageSize: 25, total: 0, totalPages: 0 } },
      isLoading: false, isError: false, refetch: vi.fn(),
    })
    renderPage()
    expect(screen.getByText('No tasks yet')).toBeInTheDocument()
  })
})
