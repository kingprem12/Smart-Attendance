import React, { type ReactNode } from 'react'
import { Provider } from 'react-redux'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { TaskDetailScreen } from '@/screens/TaskDetailScreen'
import type { Task } from '@/features/tasks/taskApi'

const mockTask = jest.fn()
const mockUpdateTask = jest.fn(() => ({ unwrap: () => Promise.resolve({}) }))
const mockAddTimeEntry = jest.fn(() => ({ unwrap: () => Promise.resolve({}) }))
const mockDashboard = jest.fn()

jest.mock('@/features/tasks/taskApi', () => ({
  ...jest.requireActual('@/features/tasks/taskApi'),
  useTaskQuery: () => mockTask(),
  useUpdateTaskMutation: () => [mockUpdateTask, {}],
  useAddSubtaskMutation: () => [jest.fn(), {}],
  useUpdateSubtaskMutation: () => [jest.fn(), {}],
  useAddTimeEntryMutation: () => [mockAddTimeEntry, {}],
}))

jest.mock('@/features/attendance/attendanceApi', () => ({
  ...jest.requireActual('@/features/attendance/attendanceApi'),
  useDashboardQuery: () => mockDashboard(),
}))

const task = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  employeeId: 'emp-1',
  title: 'Migrate the reporting queries',
  description: 'Rewrite the six slowest reports.',
  status: 'IN_PROGRESS',
  startDate: '2026-08-17',
  dueDate: '2026-08-28',
  isLocked: false,
  lockedAt: null,
  completedAt: null,
  totalMinutes: 700,
  subtasks: [{ id: 'sub-1', title: 'Audit the existing queries', status: 'TODO' }],
  timeEntries: [{ id: 'entry-1', workDate: '2026-08-17', minutes: 220, note: null }],
  reviews: [],
  ...overrides,
})

/** The placeholder carries an example, so it is matched loosely. */
const hoursField = () => screen.getByPlaceholderText(/Hours worked/)

const renderScreen = () => {
  const { store } = require('@/app/store')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return render(<TaskDetailScreen taskId="task-1" onBack={jest.fn()} />, { wrapper })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockDashboard.mockReturnValue({ data: { workDate: '2026-08-24' } })
  mockTask.mockReturnValue({ data: task() })
})

it('rolls logged minutes up into hours', () => {
  renderScreen()
  expect(screen.getByText('11h 40m logged')).toBeTruthy()
})

it('says so when nothing has been logged yet', () => {
  mockTask.mockReturnValue({ data: task({ totalMinutes: 0, timeEntries: [] }) })
  renderScreen()
  expect(screen.getByText('No time logged')).toBeTruthy()
})

/**
 * Time belongs to the server's business date, not the device's calendar day.
 * On the 10pm–6am shift those differ, and attributing an hour to the wrong day
 * would misreport effort on both.
 */
it('logs time against the business date the server reports', () => {
  renderScreen()
  fireEvent.changeText(hoursField(), '1.5')
  fireEvent.press(screen.getByText('Log'))
  // Entered as hours, stored as minutes.
  expect(mockAddTimeEntry).toHaveBeenCalledWith(
    expect.objectContaining({ taskId: 'task-1', minutes: 90, workDate: '2026-08-24' }),
  )
})

it('accepts an h:mm figure as well as a decimal', () => {
  renderScreen()
  fireEvent.changeText(hoursField(), '2:15')
  fireEvent.press(screen.getByText('Log'))
  expect(mockAddTimeEntry).toHaveBeenCalledWith(expect.objectContaining({ minutes: 135 }))
})

it('refuses text rather than sending NaN', () => {
  renderScreen()
  fireEvent.changeText(hoursField(), 'half a day')
  fireEvent.press(screen.getByText('Log'))
  expect(mockAddTimeEntry).not.toHaveBeenCalled()
  expect(screen.getByText('Enter the hours worked as a number, for example 1.5.')).toBeTruthy()
})

// More than a day against one day is a typo, and the server refuses it too.
it('refuses more than a day', () => {
  renderScreen()
  fireEvent.changeText(hoursField(), '25')
  fireEvent.press(screen.getByText('Log'))
  expect(mockAddTimeEntry).not.toHaveBeenCalled()
})

it('refuses zero and negative durations', () => {
  renderScreen()
  fireEvent.changeText(hoursField(), '0')
  fireEvent.press(screen.getByText('Log'))
  expect(mockAddTimeEntry).not.toHaveBeenCalled()
})

it('waits for the work date rather than guessing one', () => {
  mockDashboard.mockReturnValue({ data: undefined })
  renderScreen()
  fireEvent.changeText(hoursField(), '0.5')
  fireEvent.press(screen.getByText('Log'))
  expect(mockAddTimeEntry).not.toHaveBeenCalled()
})

it('sends the chosen status when a chip is tapped', () => {
  renderScreen()
  fireEvent.press(screen.getByText('Completed'))
  expect(mockUpdateTask).toHaveBeenCalledWith({ taskId: 'task-1', status: 'COMPLETED' })
})

describe('a locked task', () => {
  const locked = () =>
    mockTask.mockReturnValue({
      data: task({ isLocked: true, lockedAt: '2026-08-22T12:57:00.000Z' }),
    })

  it('explains why it cannot be edited, rather than failing on submit', () => {
    locked()
    renderScreen()
    expect(screen.getByText(/locked on 22 Aug 2026 and can no longer be edited/)).toBeTruthy()
  })

  it('hides the ways to change it', () => {
    locked()
    renderScreen()
    expect(screen.queryByPlaceholderText(/Hours worked/)).toBeNull()
    expect(screen.queryByPlaceholderText('Add a subtask')).toBeNull()
  })

  it('does not send a status change when a chip is tapped', () => {
    locked()
    renderScreen()
    fireEvent.press(screen.getByText('Completed'))
    expect(mockUpdateTask).not.toHaveBeenCalled()
  })
})

it('shows admin feedback when a review exists', () => {
  mockTask.mockReturnValue({
    data: task({
      reviews: [{
        id: 'rev-1', adminId: 'admin-1', adminName: 'Priya Sharma',
        feedback: 'Good progress, keep the old reports until sign-off.',
        createdAt: '2026-08-22T12:57:00.000Z',
      }],
    }),
  })
  renderScreen()
  expect(screen.getByText('Good progress, keep the old reports until sign-off.')).toBeTruthy()
  expect(screen.getByText(/Priya Sharma/)).toBeTruthy()
})
