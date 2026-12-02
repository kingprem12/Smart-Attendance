import { type FormEvent, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  type PayComponent,
  useCreatePayComponentMutation, useDeletePayComponentMutation,
  usePayComponentsQuery, useUpdatePayComponentMutation,
} from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { formatMoney } from '@/lib/utils'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

interface Draft {
  name: string
  type: 'EARNING' | 'DEDUCTION'
  calculation: 'FIXED' | 'PERCENT_OF_GROSS'
  appliesTo: 'ALL' | 'EMPLOYEE' | 'INTERN'
  defaultValue: string
  displayOrder: string
  isActive: boolean
}

/** How the audience reads in a table and a picker. */
const AUDIENCE_LABEL = {
  ALL: 'Everyone',
  EMPLOYEE: 'Full-time only',
  INTERN: 'Interns only',
} as const

const EMPTY: Draft = {
  name: '', type: 'EARNING', calculation: 'FIXED', appliesTo: 'ALL',
  defaultValue: '0', displayOrder: '0', isActive: true,
}

const toDraft = (component: PayComponent): Draft => ({
  name: component.name,
  type: component.type,
  calculation: component.calculation,
  appliesTo: component.appliesTo,
  defaultValue: String(component.defaultValue),
  displayOrder: String(component.displayOrder),
  isActive: component.isActive,
})

/**
 * The component library HR builds the breakdown from (DENDO, 2026-10-15).
 *
 * One library serves everybody: "Basic Salary" and "Basic Stipend" both live
 * here and HR picks whichever applies when generating. A component is a
 * starting figure, never the final one — HR sets that on the payslip itself.
 */
export const PayComponentsPage = () => {
  const { data, isLoading, isError, refetch } = usePayComponentsQuery()
  const [createComponent, { isLoading: isCreating }] = useCreatePayComponentMutation()
  const [updateComponent, { isLoading: isSaving }] = useUpdatePayComponentMutation()
  const [deleteComponent] = useDeletePayComponentMutation()

  const [editing, setEditing] = useState<PayComponent | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<PayComponent | null>(null)

  const open = (component: PayComponent | 'new') => {
    setError(null)
    setDraft(component === 'new' ? EMPTY : toDraft(component))
    setEditing(component)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const body = {
      name: draft.name,
      type: draft.type,
      calculation: draft.calculation,
      appliesTo: draft.appliesTo,
      defaultValue: Number(draft.defaultValue || 0),
      displayOrder: Number(draft.displayOrder || 0),
      isActive: draft.isActive,
    }
    try {
      if (editing === 'new') await createComponent(body).unwrap()
      else if (editing) await updateComponent({ id: editing.id, body }).unwrap()
      setEditing(null)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const remove = async (component: PayComponent) => {
    setRowError(null)
    try {
      await deleteComponent(component.id).unwrap()
      setConfirmRemove(null)
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  const amountLabel = (component: PayComponent) =>
    component.calculation === 'PERCENT_OF_GROSS'
      ? `${component.defaultValue}% of gross`
      : formatMoney(component.defaultValue)

  return (
    <div>
      <div className="mb-4">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Add the earnings and deductions your payslips use, and remove the ones you do not.
          Removing a component leaves every payslip already issued exactly as it was — each
          line was copied onto it when it was generated.
        </p>
      </div>

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="Pay components"
        count={data?.length}
        action={
          <Button onClick={() => open('new')}>
            <Plus className="h-4 w-4" />
            New component
          </Button>
        }
      >
        <THead>
          <TR>
            <TH>Name</TH>
            <TH>Kind</TH>
            <TH>Offered to</TH>
            <TH>Starting figure</TH>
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
            colSpan={7}
            emptyTitle="No components yet"
            emptyDescription="Add Basic, allowances and the deductions you apply."
            onRetry={refetch}
          >
            {data?.map((component) => (
              <TR key={component.id}>
                <TD className="font-medium">{component.name}</TD>
                <TD>
                  <Badge variant={component.type === 'EARNING' ? 'success' : 'secondary'}>
                    {component.type === 'EARNING' ? 'Earning' : 'Deduction'}
                  </Badge>
                </TD>
                <TD>{AUDIENCE_LABEL[component.appliesTo]}</TD>
                <TD>{amountLabel(component)}</TD>
                <TD>{component.displayOrder}</TD>
                <TD>
                  <Badge variant={component.isActive ? 'success' : 'secondary'}>
                    {component.isActive ? 'In use' : 'Retired'}
                  </Badge>
                </TD>
                <TD className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => open(component)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${component.name}`}
                      onClick={() => setConfirmRemove(component)}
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
        title={editing === 'new' ? 'New component' : 'Edit component'}
        description="The figure here is only what the payslip starts at. HR sets the final amount on the payslip."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="component-name">Name</Label>
            <Input
              id="component-name" required autoFocus maxLength={80} value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Housing Allowance"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="component-type">Kind</Label>
              <Select
                id="component-type" value={draft.type}
                onChange={(e) => setDraft({ ...draft, type: e.target.value as Draft['type'] })}
              >
                <option value="EARNING">Earning — adds to the pay</option>
                <option value="DEDUCTION">Deduction — comes off it</option>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="component-calculation">How it starts</Label>
              <Select
                id="component-calculation" value={draft.calculation}
                onChange={(e) =>
                  setDraft({ ...draft, calculation: e.target.value as Draft['calculation'] })
                }
              >
                <option value="FIXED">A fixed amount</option>
                <option value="PERCENT_OF_GROSS">A share of the monthly gross</option>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="component-audience">Offered to</Label>
            <Select
              id="component-audience" value={draft.appliesTo}
              onChange={(e) =>
                setDraft({ ...draft, appliesTo: e.target.value as Draft['appliesTo'] })
              }
            >
              <option value="ALL">Everyone</option>
              <option value="EMPLOYEE">Full-time employees only</option>
              <option value="INTERN">Interns only</option>
            </Select>
            <p className="text-xs text-muted-foreground">
              Decides who it is offered to when generating a payslip. A full-time employee has
              a Basic Salary and no stipend; an intern has the reverse.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="component-value">
                {draft.calculation === 'PERCENT_OF_GROSS' ? 'Percentage of gross' : 'Amount (₹)'}
              </Label>
              <Input
                id="component-value" type="number" min="0" step="0.01"
                max={draft.calculation === 'PERCENT_OF_GROSS' ? '100' : undefined}
                value={draft.defaultValue}
                onChange={(e) => setDraft({ ...draft, defaultValue: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="component-order">Order on the payslip</Label>
              <Input
                id="component-order" type="number" min="0" max="999" value={draft.displayOrder}
                onChange={(e) => setDraft({ ...draft, displayOrder: e.target.value })}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox" checked={draft.isActive}
              onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
            />
            In use — offered when generating a payslip
          </label>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating || isSaving}>
              {editing === 'new' ? 'Add component' : 'Save'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={confirmRemove !== null}
        onClose={() => setConfirmRemove(null)}
        title={`Remove ${confirmRemove?.name ?? ''}?`}
        description="Payslips already generated keep this line and its amount. It simply stops being offered for new ones."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmRemove(null)}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={() => confirmRemove && remove(confirmRemove)}
          >
            Remove
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
