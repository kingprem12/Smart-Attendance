import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A task on the website (2026-10-12).
 *
 * Two rules carry the weight. Hours are typed in hours and stored in minutes,
 * so what is SENT is the thing to assert. And a reviewed task is locked (PRD
 * §74) — if the page still offered its controls, every one of them would fail
 * at the server, which reads as a broken page rather than a locked task.
 */

const task = vi.fn()
const dashboard = vi.fn()
const updateTask = vi.fn()
const addSubtask = vi.fn()
const updateSubtask = vi.fn()
const addTimeEntry = vi.fn()

vi.mock('../employeeApi', async () => ({
  ...(await vi.importActual<object>('../employeeApi')),
  useMyTaskQuery: () => task(),
  useMyDashboardQuery: () => dashboard(),
  useUpdateTaskMutation: () => [updateTask, { isLoading: false }],
  useAddSubtaskMutation: () => [addSubtask, { isLoading: false }],
  useUpdateSubtaskMutation: () => [updateSubtask, { isLoading: false }],
  useAddTimeEntryMutation: () => [addTimeEntry, { isLoading: false }],
}))

const { TaskDetailPage } = await import('../pages/TaskDetailPage')

const TASK = {
  id: 't1', title: 'Quarterly report', description: 'Pull the figures together',
  status: 'IN_PROGRESS', startDate: null, dueDate: '2026-10-20',
  isLocked: false, lockedAt: null, completedAt: null, createdAt: '2026-10-02T20:00:00.000Z',
  totalMinutes: 90,
  subtasks: [{ id: 's1', title: 'Collect numbers', status: 'TODO' }],
  timeEntries: [{ id: 'e1', workDate: '2026-10-09', minutes: 90, note: 'Draft' }],
  reviews: [],
}
const showing = (overrides: Record<string, unknown> = {}) =>
  task.mockReturnValue({ data: { ...TASK, ...overrides }, isLoading: false, isError: false, refetch: vi.fn() })
const ok = (fn: ReturnType<typeof vi.fn>) => fn.mockReturnValue({ unwrap: async () => ({}) })

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/my/tasks/t1']}>
      <Routes>
        <Route path="/my/tasks/:taskId" element={<TaskDetailPage />} />
        <Route path="/my/tasks" element={<p>TASK LIST</p>} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  showing()
  // The business date the server attributes hours to — on a night shift the
  // browser's calendar day is the wrong answer.
  dashboard.mockReturnValue({ data: { workDate: '2026-10-11' } })
  for (const fn of [updateTask, addSubtask, updateSubtask, addTimeEntry]) ok(fn)
})

describe('TaskDetailPage — logging hours', () => {
  it.each([
    ['1.5', 90],
    ['2:45', 165],
    ['8', 480],
  ])('turns %s into %i minutes, against the server’s work date', async (typed, minutes) => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByLabelText('Hours worked'), typed)
    await user.click(screen.getByRole('button', { name: 'Log' }))

    await waitFor(() => expect(addTimeEntry).toHaveBeenCalledTimes(1))
    expect(addTimeEntry).toHaveBeenCalledWith({ taskId: 't1', workDate: '2026-10-11', minutes })
  })

  it('sends a note when one is given', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByLabelText('Hours worked'), '2')
    await user.type(screen.getByLabelText('Note'), 'Reviewed figures')
    await user.click(screen.getByRole('button', { name: 'Log' }))

    await waitFor(() => expect(addTimeEntry).toHaveBeenCalledWith(
      expect.objectContaining({ minutes: 120, note: 'Reviewed figures' }),
    ))
  })

  it.each(['', 'two hours', '0', '-3', '30'])(
    'refuses %s rather than sending it',
    async (typed) => {
      const user = userEvent.setup()
      renderPage()

      if (typed) await user.type(screen.getByLabelText('Hours worked'), typed)
      await user.click(screen.getByRole('button', { name: 'Log' }))

      expect(addTimeEntry).not.toHaveBeenCalled()
      expect(await screen.findByText(/Enter the hours worked as a number/)).toBeInTheDocument()
    },
  )

  it('says which date the hours will land on', () => {
    renderPage()
    expect(screen.getByText(/Logged against 11 Oct 2026/)).toBeInTheDocument()
  })
})

describe('TaskDetailPage — subtasks and status', () => {
  it('adds a subtask', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByPlaceholderText('Add a subtask'), 'Check totals')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() => expect(addSubtask).toHaveBeenCalledWith({ taskId: 't1', title: 'Check totals' }))
  })

  it('sends nothing for an empty subtask', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(addSubtask).not.toHaveBeenCalled()
  })

  it('changes the task status, and a subtask’s', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.selectOptions(screen.getByLabelText('Task status'), 'COMPLETED')
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith({ taskId: 't1', status: 'COMPLETED' }))

    await user.selectOptions(screen.getByLabelText('Status of Collect numbers'), 'COMPLETED')
    await waitFor(() => expect(updateSubtask).toHaveBeenCalledWith({
      taskId: 't1', subtaskId: 's1', status: 'COMPLETED',
    }))
  })

  it('shows the server’s reason when a change is refused', async () => {
    updateTask.mockReturnValue({
      unwrap: async () => { throw { status: 409, data: { code: 'TASK_LOCKED', message: 'This task has been reviewed and can no longer be changed.' } } },
    })
    const user = userEvent.setup()
    renderPage()

    await user.selectOptions(screen.getByLabelText('Task status'), 'COMPLETED')
    expect(await screen.findByText(/can no longer be changed/)).toBeInTheDocument()
  })
})

/** PRD §74. The employee keeps reading it; only changing stops. */
describe('TaskDetailPage — once an admin has reviewed it', () => {
  beforeEach(() =>
    showing({
      isLocked: true, lockedAt: '2026-10-10T06:00:00.000Z',
      reviews: [{ id: 'r1', adminName: 'HR Admin', feedback: 'Good, but add last year.', createdAt: '2026-10-10T06:00:00.000Z' }],
    }),
  )

  it('offers nothing that would be refused', () => {
    renderPage()
    expect(screen.queryByLabelText('Hours worked')).toBeNull()
    expect(screen.queryByPlaceholderText('Add a subtask')).toBeNull()
    expect(screen.queryByLabelText('Task status')).toBeNull()
    expect(screen.queryByLabelText('Status of Collect numbers')).toBeNull()
  })

  it('still shows the task, its hours and the feedback', () => {
    renderPage()
    expect(screen.getByText('Quarterly report')).toBeInTheDocument()
    expect(screen.getByText('Good, but add last year.')).toBeInTheDocument()
    expect(screen.getByText(/Reviewed on 10 Oct 2026/)).toBeInTheDocument()
    expect(screen.getByText('1h 30m')).toBeInTheDocument()
    // The subtask is readable, as a badge rather than a control.
    expect(screen.getByText('Collect numbers')).toBeInTheDocument()
  })
})
