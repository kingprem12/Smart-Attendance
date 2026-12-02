import { type FormEvent, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  type ExpenseCategory,
  useCreateExpenseCategoryMutation, useDeleteExpenseCategoryMutation,
  useExpenseCategoriesQuery, useUpdateExpenseCategoryMutation,
} from '@/features/reimbursement/reimbursementApi'
import { parseApiError } from '@/lib/apiError'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'
import { TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

interface Draft {
  name: string
  displayOrder: string
  isActive: boolean
}

const EMPTY: Draft = { name: '', displayOrder: '0', isActive: true }

/**
 * What a claim can be filed under.
 *
 * Retiring a category is usually what HR wants rather than deleting it: the
 * name stays readable on past claims either way, but retiring keeps it out of
 * the employee's picker without touching anything.
 */
export const ExpenseCategoriesPage = () => {
  const { data, isLoading, isError, refetch } = useExpenseCategoriesQuery()
  const [createCategory, { isLoading: isCreating }] = useCreateExpenseCategoryMutation()
  const [updateCategory, { isLoading: isSaving }] = useUpdateExpenseCategoryMutation()
  const [deleteCategory] = useDeleteExpenseCategoryMutation()

  const [editing, setEditing] = useState<ExpenseCategory | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<ExpenseCategory | null>(null)

  const open = (category: ExpenseCategory | 'new') => {
    setError(null)
    setDraft(
      category === 'new'
        ? EMPTY
        : {
            name: category.name,
            displayOrder: String(category.displayOrder),
            isActive: category.isActive,
          },
    )
    setEditing(category)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const body = {
      name: draft.name,
      displayOrder: Number(draft.displayOrder || 0),
      isActive: draft.isActive,
    }
    try {
      if (editing === 'new') await createCategory(body).unwrap()
      else if (editing) await updateCategory({ id: editing.id, body }).unwrap()
      setEditing(null)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const remove = async (category: ExpenseCategory) => {
    setRowError(null)
    try {
      await deleteCategory(category.id).unwrap()
      setConfirmRemove(null)
    } catch (caught) {
      // Usually CATEGORY_HAS_OPEN_CLAIMS, and the message says how many.
      setRowError(parseApiError(caught).message)
      setConfirmRemove(null)
    }
  }

  return (
    <div>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
        The list an employee picks from when filing a claim. Retire one to stop it being
        offered; every claim already filed keeps the name it was filed under either way.
      </p>

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="Expense categories"
        count={data?.length}
        action={
          <Button onClick={() => open('new')}>
            <Plus className="h-4 w-4" />
            New category
          </Button>
        }
      >
        <THead>
          <TR>
            <TH>Name</TH>
            <TH>Order</TH>
            <TH>Status</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.length}
            colSpan={4}
            emptyTitle="No categories yet"
            emptyDescription="Add the kinds of spending employees claim back."
            onRetry={refetch}
          >
            {data?.map((category) => (
              <TR key={category.id}>
                <TD className="font-medium">{category.name}</TD>
                <TD>{category.displayOrder}</TD>
                <TD>
                  <Badge variant={category.isActive ? 'success' : 'secondary'}>
                    {category.isActive ? 'In use' : 'Retired'}
                  </Badge>
                </TD>
                <TD className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => open(category)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${category.name}`}
                      onClick={() => setConfirmRemove(category)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'New category' : 'Edit category'}
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="category-name">Name</Label>
            <Input
              id="category-name" required autoFocus maxLength={60} value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Travel"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="category-order">Order in the picker</Label>
            <Input
              id="category-order" type="number" min="0" max="999" value={draft.displayOrder}
              onChange={(e) => setDraft({ ...draft, displayOrder: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox" checked={draft.isActive}
              onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
            />
            In use — offered to employees filing a claim
          </label>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating || isSaving}>
              {editing === 'new' ? 'Add category' : 'Save'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={confirmRemove !== null}
        onClose={() => setConfirmRemove(null)}
        title={`Remove ${confirmRemove?.name ?? ''}?`}
        description="Claims already filed keep this name. If any are still awaiting a decision, the removal is refused — retire it instead."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmRemove(null)}>Cancel</Button>
          <Button variant="destructive" onClick={() => confirmRemove && remove(confirmRemove)}>
            Remove
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
