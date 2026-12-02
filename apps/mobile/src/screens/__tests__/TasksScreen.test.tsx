import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { TasksScreen } from '@/screens/TasksScreen'
import type { Task } from '@/features/tasks/taskApi'

/**
 * These exist because of a bug that looked like data loss.
 *
 * The screen asked for `{ page: 1 }` and nothing else. The server pages tasks
 * at 25, newest first, and reports `totalPages` — which the screen ignored. So
 * creating a 26th task pushed the oldest off the only page the app could see,
 * and employees reported that adding a task deleted their first one. Nothing
 * was ever deleted; there was no way to ask for page 2.
 *
 * So what these assert is the paging contract: that the screen asks for the
 * next page, and that it never silently claims to be showing everything.
 */

const mockMyTasks = jest.fn()

jest.mock('@/features/tasks/taskApi', () => ({
  ...jest.requireActual('@/features/tasks/taskApi'),
  useMyTasksQuery: (args: { page?: number }) => mockMyTasks(args),
  useCreateTaskMutation: () => [jest.fn(() => ({ unwrap: () => Promise.resolve({}) })), {}],
  useAddSubtaskMutation: () => [jest.fn(), {}],
  useAddTimeEntryMutation: () => [jest.fn(), {}],
}))

jest.mock('@/features/attendance/attendanceApi', () => ({
  ...jest.requireActual('@/features/attendance/attendanceApi'),
  useDashboardQuery: () => ({ data: { workDate: '2026-10-05' } }),
}))

const task = (n: number): Task => ({
  id: `task-${n}`,
  employeeId: 'emp-1',
  title: `Task number ${n}`,
  description: null,
  status: 'TODO',
  startDate: null,
  dueDate: null,
  isLocked: false,
  lockedAt: null,
  completedAt: null,
  totalMinutes: 60,
  subtasks: [],
  timeEntries: [],
  reviews: [],
})

/** A page of rows, plus the meta the server really sends. */
const pageOf = (count: number, total: number, page: number, totalPages: number) => ({
  data: Array.from({ length: count }, (_, i) => task(i + 1 + (page - 1) * 25)),
  meta: { total, totalPages, page },
})

beforeEach(() => {
  jest.clearAllMocks()
  mockMyTasks.mockReturnValue({
    data: pageOf(25, 27, 1, 2), refetch: jest.fn(), isFetching: false,
  })
})

const renderScreen = () => render(<TasksScreen onOpenTask={jest.fn()} />)

describe('TasksScreen — paging', () => {
  it('offers a way to reach the tasks beyond the first page', () => {
    renderScreen()
    // Without this the 26th and 27th tasks are unreachable, which is what
    // employees read as the oldest task having been deleted.
    expect(screen.getByText('Load more (2 left)')).toBeTruthy()
  })

  it('asks the server for the next page when it is pressed', () => {
    renderScreen()
    expect(mockMyTasks).toHaveBeenLastCalledWith({ page: 1 })

    fireEvent.press(screen.getByText('Load more (2 left)'))

    expect(mockMyTasks).toHaveBeenLastCalledWith({ page: 2 })
  })

  it('does not offer it when everything is already loaded', () => {
    mockMyTasks.mockReturnValue({
      data: pageOf(8, 8, 1, 1), refetch: jest.fn(), isFetching: false,
    })
    renderScreen()
    expect(screen.queryByText(/Load more/)).toBeNull()
  })

  it('says how much of the total the hours figure covers', () => {
    // Claiming "across all tasks" while two sit unloaded is how nobody noticed
    // the list was truncated in the first place.
    renderScreen()
    expect(screen.getByText(/25 of 27 tasks/)).toBeTruthy()
  })

  it('says "all tasks" only when it really is all of them', () => {
    mockMyTasks.mockReturnValue({
      data: pageOf(8, 8, 1, 1), refetch: jest.fn(), isFetching: false,
    })
    renderScreen()
    expect(screen.getByText(/across all tasks/)).toBeTruthy()
  })
})
