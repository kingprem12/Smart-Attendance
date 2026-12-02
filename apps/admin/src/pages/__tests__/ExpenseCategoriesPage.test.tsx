import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const list = vi.fn()
const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()

vi.mock('@/features/reimbursement/reimbursementApi', async () => ({
  ...(await vi.importActual<object>('@/features/reimbursement/reimbursementApi')),
  useExpenseCategoriesQuery: () => list(),
  useCreateExpenseCategoryMutation: () => [create, { isLoading: false }],
  useUpdateExpenseCategoryMutation: () => [update, { isLoading: false }],
  useDeleteExpenseCategoryMutation: () => [remove, { isLoading: false }],
}))

const { ExpenseCategoriesPage } = await import('../ExpenseCategoriesPage')

const TRAVEL = { id: 'c1', name: 'Travel', isActive: true, displayOrder: 1 }
const OLD = { id: 'c2', name: 'Fax', isActive: false, displayOrder: 9 }

beforeEach(() => {
  vi.clearAllMocks()
  list.mockReturnValue({ data: [TRAVEL, OLD], isLoading: false, isError: false, refetch: vi.fn() })
  create.mockReturnValue({ unwrap: async () => TRAVEL })
  update.mockReturnValue({ unwrap: async () => TRAVEL })
  remove.mockReturnValue({ unwrap: async () => ({ id: 'c1', deleted: true }) })
})

const rowFor = (name: string) =>
  screen.getAllByRole('row').find((row) => row.textContent?.includes(name))!

describe('ExpenseCategoriesPage', () => {
  it('separates the ones in use from the retired', () => {
    render(<ExpenseCategoriesPage />)
    expect(within(rowFor('Travel')).getByText('In use')).toBeInTheDocument()
    expect(within(rowFor('Fax')).getByText('Retired')).toBeInTheDocument()
  })

  it('creates one', async () => {
    const user = userEvent.setup()
    render(<ExpenseCategoriesPage />)
    await user.click(screen.getByRole('button', { name: /New category/ }))

    await user.type(screen.getByLabelText('Name'), 'Equipment')
    await user.clear(screen.getByLabelText('Order in the picker'))
    await user.type(screen.getByLabelText('Order in the picker'), '4')
    await user.click(screen.getByRole('button', { name: 'Add category' }))

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({ name: 'Equipment', displayOrder: 4, isActive: true }),
    )
  })

  // Retiring is what HR usually wants: the name stays on old claims and stops
  // being offered for new ones.
  it('retires one without deleting it', async () => {
    const user = userEvent.setup()
    render(<ExpenseCategoriesPage />)
    await user.click(within(rowFor('Travel')).getByRole('button', { name: 'Edit' }))

    await user.click(screen.getByLabelText(/In use/))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 'c1', body: expect.objectContaining({ isActive: false }),
      }),
    )
    expect(remove).not.toHaveBeenCalled()
  })

  it('asks before removing, and says old claims keep the name', async () => {
    const user = userEvent.setup()
    render(<ExpenseCategoriesPage />)
    await user.click(screen.getByRole('button', { name: 'Remove Travel' }))

    expect(screen.getByText(/keep this name/)).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('c1'))
  })

  // The server refuses while claims are still awaiting a decision, and its
  // message says how many.
  it('shows the server’s reason when a removal is refused', async () => {
    const user = userEvent.setup()
    remove.mockReturnValue({
      unwrap: async () => {
        throw {
          status: 409,
          data: {
            message: '2 claim(s) under this category are still awaiting a decision.',
            code: 'CATEGORY_HAS_OPEN_CLAIMS',
          },
        }
      },
    })
    render(<ExpenseCategoriesPage />)

    await user.click(screen.getByRole('button', { name: 'Remove Travel' }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    await waitFor(() =>
      expect(
        screen.getByText('2 claim(s) under this category are still awaiting a decision.'),
      ).toBeInTheDocument(),
    )
  })

  it('says so rather than showing an empty table', () => {
    list.mockReturnValue({ data: [], isLoading: false, isError: false, refetch: vi.fn() })
    render(<ExpenseCategoriesPage />)
    expect(screen.getByText('No categories yet')).toBeInTheDocument()
  })
})
