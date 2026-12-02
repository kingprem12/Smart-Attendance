import { type FormEvent, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  type PayrollAccount,
  useCreatePayrollAccountMutation, useDeletePayrollAccountMutation,
  usePayComponentsQuery, usePayrollAccountsQuery, useUpdatePayComponentMutation,
  useUpdatePayrollAccountMutation,
} from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Table, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

interface Draft {
  name: string
  code: string
  note: string
  isActive: boolean
}

const EMPTY: Draft = { name: '', code: '', note: '', isActive: true }

/**
 * The ledger accounts payroll posts to (DENDO, 2026-10-22).
 *
 * None ship with the system, deliberately: a chart of accounts is the
 * accountant's to decide and ours to record. The page therefore starts empty
 * and says what to do about it.
 *
 * The second table is the mapping, which is where the work actually is — an
 * account nobody maps a component to does nothing, and a component mapped to
 * nothing shows up in the journal entry under a visible "Unmapped" heading
 * rather than being quietly filed somewhere wrong.
 */
export const PayrollAccountsPage = () => {
  const { data, isLoading, isError, refetch } = usePayrollAccountsQuery()
  const { data: components } = usePayComponentsQuery()
  const [createAccount, { isLoading: isCreating }] = useCreatePayrollAccountMutation()
  const [updateAccount, { isLoading: isSaving }] = useUpdatePayrollAccountMutation()
  const [deleteAccount] = useDeletePayrollAccountMutation()
  const [updateComponent] = useUpdatePayComponentMutation()

  const [editing, setEditing] = useState<PayrollAccount | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<PayrollAccount | null>(null)

  const open = (account: PayrollAccount | 'new') => {
    setError(null)
    setDraft(
      account === 'new'
        ? EMPTY
        : {
            name: account.name,
            code: account.code ?? '',
            note: account.note ?? '',
            isActive: account.isActive,
          },
    )
    setEditing(account)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const body = {
      name: draft.name,
      ...(draft.code ? { code: draft.code } : {}),
      ...(draft.note ? { note: draft.note } : {}),
      isActive: draft.isActive,
    }
    try {
      if (editing === 'new') await createAccount(body).unwrap()
      else if (editing) await updateAccount({ id: editing.id, body }).unwrap()
      setEditing(null)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const remove = async (account: PayrollAccount) => {
    setRowError(null)
    try {
      await deleteAccount(account.id).unwrap()
      setConfirmRemove(null)
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  const mapComponent = async (componentId: string, accountId: string) => {
    setRowError(null)
    try {
      await updateComponent({
        id: componentId,
        body: { accountId: accountId || null },
      }).unwrap()
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  return (
    <div className="space-y-8">
      <section>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-2xl text-sm text-muted-foreground">
            The accounts your journal entries post to. None come with the system — use whatever
            names and codes your accountant uses, because the entry is a record for them to read.
            Renaming an account later leaves entries already made exactly as they were.
          </p>
          <Button onClick={() => open('new')}>
            <Plus className="h-4 w-4" />
            New account
          </Button>
        </div>

        {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

        <Table>
          <THead>
            <TR>
              <TH>Account</TH>
              <TH>Code</TH>
              <TH>Note</TH>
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
              emptyTitle="No accounts yet"
              emptyDescription="Add the ones payroll touches — a salary expense account, one per deduction, and the account net pay is owed from."
              onRetry={refetch}
            >
              {data?.map((account) => (
                <TR key={account.id}>
                  <TD className="font-medium">{account.name}</TD>
                  <TD>{account.code ?? <span className="text-muted-foreground">—</span>}</TD>
                  <TD className="text-sm text-muted-foreground">{account.note ?? '—'}</TD>
                  <TD>
                    <Badge variant={account.isActive ? 'success' : 'secondary'}>
                      {account.isActive ? 'In use' : 'Retired'}
                    </Badge>
                  </TD>
                  <TD className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => open(account)}>
                        Edit
                      </Button>
                      <Button
                        variant="ghost" size="icon"
                        aria-label={`Remove ${account.name}`}
                        onClick={() => setConfirmRemove(account)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </TD>
                </TR>
              ))}
            </TableState>
          </TBody>
        </Table>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold">Which account each line posts to</h2>
        <p className="mb-4 max-w-2xl text-sm text-muted-foreground">
          A component left unmapped still appears in the journal entry, under an
          &ldquo;Unmapped&rdquo; heading, so nothing is filed somewhere wrong by accident.
        </p>
        <Table>
          <THead>
            <TR>
              <TH>Component</TH>
              <TH>Kind</TH>
              <TH>Account</TH>
            </TR>
          </THead>
          <TBody>
            <TableState
              isLoading={false}
              isError={false}
              isEmpty={!components?.length}
              colSpan={3}
              emptyTitle="No components yet"
              emptyDescription="Add them on the Components tab first."
            >
              {components?.map((component) => (
                <TR key={component.id}>
                  <TD className="font-medium">{component.name}</TD>
                  <TD>
                    <Badge variant={component.type === 'EARNING' ? 'success' : 'secondary'}>
                      {component.type === 'EARNING' ? 'Earning' : 'Deduction'}
                    </Badge>
                  </TD>
                  <TD>
                    <Select
                      aria-label={`Account for ${component.name}`}
                      value={component.accountId ?? ''}
                      onChange={(e) => mapComponent(component.id, e.target.value)}
                      className="max-w-[18rem]"
                    >
                      <option value="">Not mapped</option>
                      {data?.filter((a) => a.isActive || a.id === component.accountId)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code ? `${a.code} — ${a.name}` : a.name}
                          </option>
                        ))}
                    </Select>
                  </TD>
                </TR>
              ))}
            </TableState>
          </TBody>
        </Table>
      </section>

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'New account' : 'Edit account'}
        description="Use the name and code your accountant uses — the journal entry is written for them."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="account-name">Name</Label>
            <Input
              id="account-name" required autoFocus maxLength={120} value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Salaries & Wages"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-code">Code (optional)</Label>
            <Input
              id="account-code" maxLength={40} value={draft.code}
              onChange={(e) => setDraft({ ...draft, code: e.target.value })}
              placeholder="e.g. 5001"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-note">Note (optional)</Label>
            <Input
              id="account-note" maxLength={300} value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox" checked={draft.isActive}
              onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
            />
            In use — offered when mapping a component
          </label>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating || isSaving}>
              {editing === 'new' ? 'Add account' : 'Save'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={confirmRemove !== null}
        onClose={() => setConfirmRemove(null)}
        title={`Remove ${confirmRemove?.name ?? ''}?`}
        description="Journal entries already made keep the account name they were given — it was copied onto each line. Any component mapped to this account simply becomes unmapped."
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
