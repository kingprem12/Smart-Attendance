import { type FormEvent, useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  type PayComponent, type SalaryStructure,
  useCreateSalaryStructureMutation, useDeleteSalaryStructureMutation,
  usePayComponentsQuery, useSalaryStructuresQuery, useUpdateSalaryStructureMutation,
} from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { formatMoney } from '@/lib/utils'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const AUDIENCE_LABEL = {
  ALL: 'Everyone',
  EMPLOYEE: 'Full-time only',
  INTERN: 'Interns only',
} as const

interface DraftLine {
  componentId: string
  calculation: 'FIXED' | 'PERCENT_OF_GROSS'
  value: string
}

interface Draft {
  name: string
  appliesTo: 'ALL' | 'EMPLOYEE' | 'INTERN'
  note: string
  isActive: boolean
  lines: DraftLine[]
}

const EMPTY: Draft = { name: '', appliesTo: 'ALL', note: '', isActive: true, lines: [] }

const toDraft = (structure: SalaryStructure): Draft => ({
  name: structure.name,
  appliesTo: structure.appliesTo,
  note: structure.note ?? '',
  isActive: structure.isActive,
  lines: structure.lines.map((l) => ({
    componentId: l.componentId,
    calculation: l.calculation,
    value: String(l.value),
  })),
})

/**
 * Salary structures (DENDO, 2026-10-22).
 *
 * A structure is a breakdown HR can reuse: "DENDO Full-time" has a Basic
 * Salary, an intern's has a Basic Stipend, and neither has to pretend to be
 * the other.
 *
 * The thing worth saying out loud on the page is that assigning a structure
 * takes a COPY of it. HR editing a structure in March does not reach into the
 * payroll of anybody who was put on it in January, and people reasonably
 * expect the opposite — so the page says so rather than leaving them to find
 * out.
 */
export const SalaryStructuresPage = () => {
  const { data, isLoading, isError, refetch } = useSalaryStructuresQuery()
  const { data: components } = usePayComponentsQuery()
  const [createStructure, { isLoading: isCreating }] = useCreateSalaryStructureMutation()
  const [updateStructure, { isLoading: isSaving }] = useUpdateSalaryStructureMutation()
  const [deleteStructure] = useDeleteSalaryStructureMutation()

  const [editing, setEditing] = useState<SalaryStructure | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<SalaryStructure | null>(null)

  const byId = useMemo(
    () => new Map((components ?? []).map((c) => [c.id, c])),
    [components],
  )

  /** Components not already on the draft, so the picker cannot add a duplicate. */
  const addable = useMemo(
    () =>
      (components ?? []).filter(
        (c) => c.isActive && !draft.lines.some((l) => l.componentId === c.id),
      ),
    [components, draft.lines],
  )

  const open = (structure: SalaryStructure | 'new') => {
    setError(null)
    setDraft(structure === 'new' ? EMPTY : toDraft(structure))
    setEditing(structure)
  }

  const addLine = (component: PayComponent) =>
    setDraft((d) => ({
      ...d,
      lines: [
        ...d.lines,
        {
          componentId: component.id,
          calculation: component.calculation,
          value: String(component.defaultValue),
        },
      ],
    }))

  const setLine = (index: number, patch: Partial<DraftLine>) =>
    setDraft((d) => ({
      ...d,
      lines: d.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    }))

  const removeLine = (index: number) =>
    setDraft((d) => ({ ...d, lines: d.lines.filter((_, i) => i !== index) }))

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const body = {
      name: draft.name,
      appliesTo: draft.appliesTo,
      ...(draft.note ? { note: draft.note } : {}),
      isActive: draft.isActive,
      lines: draft.lines.map((l, index) => ({
        componentId: l.componentId,
        calculation: l.calculation,
        value: Number(l.value || 0),
        displayOrder: index,
      })),
    }
    try {
      if (editing === 'new') await createStructure(body).unwrap()
      else if (editing) await updateStructure({ id: editing.id, body }).unwrap()
      setEditing(null)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const remove = async (structure: SalaryStructure) => {
    setRowError(null)
    try {
      await deleteStructure(structure.id).unwrap()
      setConfirmRemove(null)
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  const lineLabel = (line: { calculation: string; value: number; name: string }) =>
    line.calculation === 'PERCENT_OF_GROSS'
      ? `${line.name} — ${line.value}% of gross`
      : `${line.name} — ${formatMoney(line.value)}`

  return (
    <div>
      <div className="mb-4">
        <p className="max-w-3xl text-sm text-muted-foreground">
          A structure is a breakdown you can reuse. Assigning one to somebody takes a
          <strong className="font-medium text-foreground"> copy</strong> of it — so editing a
          structure later applies to whoever is assigned it next, and changes nothing for anybody
          already on it, or any payroll already approved.
        </p>
      </div>

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="Salary structures"
        count={data?.length}
        action={
          <Button onClick={() => open('new')}>
            <Plus className="h-4 w-4" />
            New structure
          </Button>
        }
      >
        <THead>
          <TR>
            <TH>Name</TH>
            <TH>For</TH>
            <TH>Breakdown</TH>
            <TH>Status</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.length}
            colSpan={5}
            emptyTitle="No structures yet"
            emptyDescription="Build one for full-time employees and one for interns."
            onRetry={refetch}
          >
            {data?.map((structure) => (
              <TR key={structure.id}>
                <TD className="font-medium">{structure.name}</TD>
                <TD>{AUDIENCE_LABEL[structure.appliesTo]}</TD>
                <TD>
                  {structure.lines.length === 0 ? (
                    <span className="text-muted-foreground">No lines</span>
                  ) : (
                    <ul className="space-y-0.5 text-sm">
                      {structure.lines.map((line) => (
                        <li key={line.id}>
                          {lineLabel(line)}
                          {line.type === 'DEDUCTION' ? (
                            <span className="ml-1 text-xs text-muted-foreground">(deduction)</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </TD>
                <TD>
                  <Badge variant={structure.isActive ? 'success' : 'secondary'}>
                    {structure.isActive ? 'In use' : 'Retired'}
                  </Badge>
                </TD>
                <TD className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => open(structure)}>
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${structure.name}`}
                      onClick={() => setConfirmRemove(structure)}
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
        size="wide"
        title={editing === 'new' ? 'New salary structure' : 'Edit salary structure'}
        description="Each figure is what a payslip starts at. HR sets the final amount on the payroll run."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="structure-name">Name</Label>
              <Input
                id="structure-name" required autoFocus maxLength={80} value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="e.g. DENDO Full-time 2026"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="structure-audience">Meant for</Label>
              <Select
                id="structure-audience" value={draft.appliesTo}
                onChange={(e) =>
                  setDraft({ ...draft, appliesTo: e.target.value as Draft['appliesTo'] })
                }
              >
                <option value="ALL">Everyone</option>
                <option value="EMPLOYEE">Full-time employees</option>
                <option value="INTERN">Interns</option>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="structure-note">Note (optional)</Label>
            <Input
              id="structure-note" maxLength={300} value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              placeholder="What this structure is for"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Breakdown</Label>
              {addable.length > 0 ? (
                <Select
                  aria-label="Add a component"
                  value=""
                  onChange={(e) => {
                    const component = byId.get(e.target.value)
                    if (component) addLine(component)
                  }}
                  className="max-w-[16rem]"
                >
                  <option value="">Add a component…</option>
                  {addable.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type === 'EARNING' ? 'earning' : 'deduction'})
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>

            {draft.lines.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                No components yet. Add Basic Salary or Basic Stipend, any allowances, and the
                deductions that apply.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-[1fr_11rem_8rem_2.5rem] gap-2 px-1 text-xs font-medium text-muted-foreground">
                  <span>Component</span>
                  <span>How it starts</span>
                  <span>Figure</span>
                  <span />
                </div>
                {draft.lines.map((line, index) => {
                  const component = byId.get(line.componentId)
                  return (
                    <div
                      key={line.componentId}
                      className="grid grid-cols-[1fr_11rem_8rem_2.5rem] items-center gap-2"
                    >
                      <span className="text-sm">
                        {component?.name ?? 'Unknown component'}
                        {component?.type === 'DEDUCTION' ? (
                          <span className="ml-1 text-xs text-muted-foreground">(deduction)</span>
                        ) : null}
                      </span>
                      <Select
                        aria-label={`How ${component?.name ?? 'this line'} starts`}
                        value={line.calculation}
                        onChange={(e) =>
                          setLine(index, {
                            calculation: e.target.value as DraftLine['calculation'],
                          })
                        }
                      >
                        <option value="FIXED">A fixed amount</option>
                        <option value="PERCENT_OF_GROSS">A share of gross</option>
                      </Select>
                      <Input
                        aria-label={`Figure for ${component?.name ?? 'this line'}`}
                        type="number" min="0" step="0.01"
                        max={line.calculation === 'PERCENT_OF_GROSS' ? '100' : undefined}
                        value={line.value}
                        onChange={(e) => setLine(index, { value: e.target.value })}
                      />
                      <Button
                        type="button" variant="ghost" size="icon"
                        aria-label={`Remove ${component?.name ?? 'this line'}`}
                        onClick={() => removeLine(index)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox" checked={draft.isActive}
              onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
            />
            In use — offered when assigning somebody a salary
          </label>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating || isSaving}>
              {editing === 'new' ? 'Add structure' : 'Save'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={confirmRemove !== null}
        onClose={() => setConfirmRemove(null)}
        title={`Remove ${confirmRemove?.name ?? ''}?`}
        description="Anybody already assigned this structure keeps their breakdown — it was copied onto them. If it has ever been assigned, retire it instead."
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
