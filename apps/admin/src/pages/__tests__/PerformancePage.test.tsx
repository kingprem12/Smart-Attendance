import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

/** The list shows when each task was entered (2026-10-10). */

const TASK = {
  id: 't1', employeeId: 'e1', title: 'Quarterly report', description: null,
  status: 'IN_PROGRESS', startDate: null, dueDate: '2026-10-20',
  isLocked: false, lockedAt: null, completedAt: null,
  // 20:00 UTC on the 2nd is 01:30 on the 3rd in India — the date an admin in
  // Bengaluru would call the creation date.
  createdAt: '2026-10-02T20:00:00.000Z',
  totalMinutes: 90, subtasks: [], timeEntries: [], reviews: [],
}

vi.mock('@/features/performance/performanceApi', async () => ({
  ...(await vi.importActual<object>('@/features/performance/performanceApi')),
  useTasksQuery: () => ({
    data: { data: [TASK], meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 } },
    isLoading: false, isError: false, refetch: vi.fn(),
  }),
}))
vi.mock('@/features/employees/employeesApi', async () => ({
  ...(await vi.importActual<object>('@/features/employees/employeesApi')),
  useEmployeesQuery: () => ({ data: { data: [] } }),
}))
vi.mock('@/features/departments/departmentsApi', async () => ({
  ...(await vi.importActual<object>('@/features/departments/departmentsApi')),
  useDepartmentsQuery: () => ({ data: [] }),
}))
vi.mock('@/features/auth/useRole', () => ({ useRole: () => ({ isOrgWide: true }) }))

const { PerformancePage } = await import('@/pages/PerformancePage')

describe('PerformancePage — creation date', () => {
  it('has a Created column, filled with the India date the task was entered', () => {
    render(<MemoryRouter><PerformancePage /></MemoryRouter>)

    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['Task', 'Employee', 'Created', 'Status', 'Hours', 'Due', 'Review'])

    const row = screen.getByText('Quarterly report').closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(cells[2]!.textContent).toMatch(/03 Oct 2026/)
    // And it is not the due date turning up in the wrong column.
    expect(cells[5]!.textContent).toMatch(/20 Oct 2026/)
  })
})
