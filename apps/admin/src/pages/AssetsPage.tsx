import { type FormEvent, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Info, Plus, Trash2 } from 'lucide-react'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE, employeePickerNote } from '@/lib/employeePicker'
import {
  type Asset, type AssetCondition, type AssetKind, type AssetStatus,
  useAssetQuery, useAssetsQuery, useAssignAssetMutation, useCreateAssetMutation,
  useDeleteAssetMutation, useRetireAssetMutation, useReturnAssetMutation,
  useUpdateAssetMutation,
} from '@/features/assets/assetsApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatMoney } from '@/lib/utils'
import {
  Badge, Button, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_VARIANT: Record<AssetStatus, 'success' | 'default' | 'secondary'> = {
  AVAILABLE: 'success', ASSIGNED: 'default', RETIRED: 'secondary',
}
const STATUS_LABEL: Record<AssetStatus, string> = {
  AVAILABLE: 'On the shelf', ASSIGNED: 'With someone', RETIRED: 'Retired',
}
const CONDITIONS: AssetCondition[] = ['NEW', 'GOOD', 'FAIR', 'DAMAGED']
const CONDITION_LABEL: Record<AssetCondition, string> = {
  NEW: 'New', GOOD: 'Good', FAIR: 'Fair', DAMAGED: 'Damaged',
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

interface Draft {
  tag: string
  name: string
  kind: AssetKind
  identifier: string
  category: string
  purchaseDate: string
  purchaseCost: string
  condition: AssetCondition
  notes: string
}

const EMPTY: Draft = {
  tag: '', name: '', kind: 'PHYSICAL', identifier: '', category: '',
  purchaseDate: '', purchaseCost: '', condition: 'GOOD', notes: '',
}

const toDraft = (asset: Asset): Draft => ({
  tag: asset.tag,
  name: asset.name,
  kind: asset.kind,
  identifier: asset.identifier ?? '',
  category: asset.category ?? '',
  purchaseDate: asset.purchaseDate ?? '',
  purchaseCost: asset.purchaseCost === null ? '' : String(asset.purchaseCost),
  condition: asset.condition,
  notes: asset.notes ?? '',
})

/** Everything an asset has been through — who held it, and what came back. */
const AssetDetailView = ({ assetId }: { assetId: string }) => {
  const { data, isLoading, isError, refetch } = useAssetQuery(assetId)

  if (isLoading) return <div className="flex justify-center py-8"><Spinner /></div>
  if (isError || !data) return <ErrorState message="Could not load this asset." onRetry={refetch} />

  const rows: [string, string][] = [
    ['Tag', data.tag],
    ['Name', data.name],
    ['Kind', data.kind === 'DIGITAL' ? 'Digital account' : 'Physical item'],
    [data.kind === 'DIGITAL' ? 'Account' : 'Serial', data.identifier ?? '—'],
    ['Category', data.category ?? '—'],
    ['Condition', CONDITION_LABEL[data.condition]],
    ['Bought', data.purchaseDate ? formatDate(data.purchaseDate) : '—'],
    ['Cost', data.purchaseCost === null ? '—' : formatMoney(data.purchaseCost)],
    ...(data.retiredReason ? ([['Retired', data.retiredReason]] as [string, string][]) : []),
  ]

  return (
    <div className="space-y-4">
      <Badge variant={STATUS_VARIANT[data.status]}>{STATUS_LABEL[data.status]}</Badge>

      <dl className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      {data.notes ? (
        <div>
          <p className="text-xs text-muted-foreground">Notes</p>
          <p className="mt-1 whitespace-pre-line text-sm">{data.notes}</p>
        </div>
      ) : null}

      <div>
        <p className="mb-2 text-xs text-muted-foreground">
          Every hand it has passed through
        </p>
        {data.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody has held this yet.</p>
        ) : (
          <ul className="space-y-2">
            {data.history.map((row) => (
              <li key={row.id} className="rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">{row.employeeName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(row.assignedOn)} →{' '}
                    {row.returnedOn ? formatDate(row.returnedOn) : 'still holding it'}
                  </p>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {row.acknowledgedAt
                    ? `Confirmed receipt on ${formatDate(row.acknowledgedAt)}`
                    : 'Never confirmed receipt'}
                  {row.returnCondition
                    ? ` · came back ${CONDITION_LABEL[row.returnCondition].toLowerCase()}`
                    : ''}
                </p>
                {row.assignNote ? <p className="mt-1 text-xs">{row.assignNote}</p> : null}
                {row.returnNote ? <p className="mt-1 text-xs">{row.returnNote}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/**
 * The asset register (DENDO, 2026-10-16; PRD §117c).
 *
 * Laptops, phones, SIMs and keys beside tool logins and mailboxes. HR hands
 * things out and takes them back; the register remembers who held what. A
 * Department Admin sees what their own team holds and no controls at all —
 * the server refuses them regardless.
 */
export const AssetsPage = () => {
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<AssetStatus | ''>('')
  const [kind, setKind] = useState<AssetKind | ''>('')
  const [search, setSearch] = useState('')

  const { data, isLoading, isError, refetch } = useAssetsQuery({
    page, pageSize: 20,
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  })
  const { data: employees } = useEmployeesQuery({ pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE' })
  const pickerNote = employeePickerNote(employees?.data.length, employees?.meta.total)

  const [createAsset, { isLoading: isCreating }] = useCreateAssetMutation()
  const [updateAsset, { isLoading: isSaving }] = useUpdateAssetMutation()
  const [assignAsset, { isLoading: isAssigning }] = useAssignAssetMutation()
  const [returnAsset, { isLoading: isReturning }] = useReturnAssetMutation()
  const [retireAsset] = useRetireAssetMutation()
  const [deleteAsset] = useDeleteAssetMutation()

  const [editing, setEditing] = useState<Asset | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [viewing, setViewing] = useState<Asset | null>(null)
  const [handingOut, setHandingOut] = useState<Asset | null>(null)
  const [takingBack, setTakingBack] = useState<Asset | null>(null)
  const [retiring, setRetiring] = useState<Asset | null>(null)
  const [removing, setRemoving] = useState<Asset | null>(null)

  const [assignTo, setAssignTo] = useState('')
  const [assignedOn, setAssignedOn] = useState(today())
  const [assignNote, setAssignNote] = useState('')
  const [returnedOn, setReturnedOn] = useState(today())
  const [returnCondition, setReturnCondition] = useState<AssetCondition>('GOOD')
  const [returnNote, setReturnNote] = useState('')
  const [retiredReason, setRetiredReason] = useState('')

  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  const openForm = (asset: Asset | 'new') => {
    setError(null)
    setDraft(asset === 'new' ? EMPTY : toDraft(asset))
    setEditing(asset)
  }

  const onSubmitAsset = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const body = {
      tag: draft.tag,
      name: draft.name,
      kind: draft.kind,
      condition: draft.condition,
      ...(draft.identifier.trim() ? { identifier: draft.identifier.trim() } : {}),
      ...(draft.category.trim() ? { category: draft.category.trim() } : {}),
      ...(draft.purchaseDate ? { purchaseDate: draft.purchaseDate } : {}),
      ...(draft.purchaseCost ? { purchaseCost: Number(draft.purchaseCost) } : {}),
      ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    }
    try {
      if (editing === 'new') await createAsset(body).unwrap()
      else if (editing) await updateAsset({ id: editing.id, body }).unwrap()
      setEditing(null)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const onAssign = async (event: FormEvent) => {
    event.preventDefault()
    if (!handingOut) return
    setError(null)
    try {
      await assignAsset({
        id: handingOut.id, employeeId: assignTo, assignedOn,
        ...(assignNote.trim() ? { assignNote: assignNote.trim() } : {}),
      }).unwrap()
      setHandingOut(null)
      setAssignTo('')
      setAssignNote('')
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const onReturn = async (event: FormEvent) => {
    event.preventDefault()
    if (!takingBack) return
    setError(null)
    try {
      await returnAsset({
        id: takingBack.id, returnedOn, returnCondition,
        ...(returnNote.trim() ? { returnNote: returnNote.trim() } : {}),
      }).unwrap()
      setTakingBack(null)
      setReturnNote('')
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const onRetire = async (event: FormEvent) => {
    event.preventDefault()
    if (!retiring) return
    setError(null)
    try {
      await retireAsset({ id: retiring.id, retiredReason }).unwrap()
      setRetiring(null)
      setRetiredReason('')
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const onRemove = async (asset: Asset) => {
    setRowError(null)
    try {
      await deleteAsset(asset.id).unwrap()
      setRemoving(null)
    } catch (caught) {
      // Usually ASSET_HAS_HISTORY, and the message says to retire it instead.
      setRowError(parseApiError(caught).message)
      setRemoving(null)
    }
  }

  return (
    <div>
      <PageHeader
        title="Assets"
        description={
          isOrgWide
            ? 'Laptops, phones, SIMs and keys, alongside tool logins and mailboxes. Hand one out, take it back, and the register remembers who held it.'
            : 'What your team currently holds. Registering and assigning is HR and Super Admin.'
        }
      />

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="Register"
        count={data?.meta.total}
        action={
          isOrgWide ? (
            <Button onClick={() => openForm('new')}>
              <Plus className="h-4 w-4" />
              Register an asset
            </Button>
          ) : null
        }
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="asset-search">Search</Label>
            <Input
              id="asset-search" className="w-[14rem]" value={search}
              placeholder="Tag, name or serial"
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="asset-status">Status</Label>
            <Select
              id="asset-status" className="w-[11rem]" value={status}
              onChange={(e) => { setStatus(e.target.value as AssetStatus | ''); setPage(1) }}
            >
              <option value="">All</option>
              <option value="AVAILABLE">On the shelf</option>
              <option value="ASSIGNED">With someone</option>
              <option value="RETIRED">Retired</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="asset-kind">Kind</Label>
            <Select
              id="asset-kind" className="w-[11rem]" value={kind}
              onChange={(e) => { setKind(e.target.value as AssetKind | ''); setPage(1) }}
            >
              <option value="">All</option>
              <option value="PHYSICAL">Physical item</option>
              <option value="DIGITAL">Digital account</option>
            </Select>
          </div>
        </>}
        footer={data ? (
            <Pagination
              page={data.meta.page} pageSize={data.meta.pageSize}
              total={data.meta.total} totalPages={data.meta.totalPages} onPage={setPage}
            />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Tag</TH>
            <TH>Asset</TH>
            <TH>Kind</TH>
            <TH>Condition</TH>
            <TH>Held by</TH>
            <TH>Status</TH>
            {isOrgWide ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.data.length}
            colSpan={isOrgWide ? 7 : 6}
            emptyTitle="Nothing here"
            emptyDescription={
              isOrgWide
                ? 'Register the first laptop, phone or account.'
                : 'Nobody in your team is holding an asset.'
            }
            onRetry={refetch}
          >
            {data?.data.map((asset) => (
              <TR key={asset.id}>
                <TD className="font-mono text-xs">{asset.tag}</TD>
                <TD>
                  <p className="font-medium">{asset.name}</p>
                  {asset.identifier ? (
                    <p className="text-xs text-muted-foreground">{asset.identifier}</p>
                  ) : null}
                </TD>
                <TD>{asset.kind === 'DIGITAL' ? 'Digital' : 'Physical'}</TD>
                <TD>{CONDITION_LABEL[asset.condition]}</TD>
                <TD>
                  {asset.holder ? (
                    <>
                      <p>{asset.holder.employeeName}</p>
                      <p className="text-xs text-muted-foreground">
                        since {formatDate(asset.holder.assignedOn)}
                        {asset.holder.acknowledgedAt ? '' : ' · not confirmed'}
                      </p>
                    </>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TD>
                <TD>
                  <Badge variant={STATUS_VARIANT[asset.status]}>{STATUS_LABEL[asset.status]}</Badge>
                </TD>
                {isOrgWide ? (
                  <TD className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        variant="ghost" size="icon"
                        aria-label={`Open ${asset.tag}`}
                        onClick={() => setViewing(asset)}
                      >
                        <Info className="h-4 w-4" />
                      </Button>
                      {asset.status === 'AVAILABLE' ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setError(null); setAssignTo(''); setAssignedOn(today())
                            setHandingOut(asset)
                          }}
                        >
                          <ArrowUpRight className="h-4 w-4" />
                          Hand out
                        </Button>
                      ) : null}
                      {asset.status === 'ASSIGNED' ? (
                        <Button
                          variant="outline" size="sm"
                          onClick={() => {
                            setError(null); setReturnedOn(today())
                            setReturnCondition(asset.condition); setTakingBack(asset)
                          }}
                        >
                          <ArrowDownLeft className="h-4 w-4" />
                          Take back
                        </Button>
                      ) : null}
                      {asset.status !== 'RETIRED' ? (
                        <Button variant="outline" size="sm" onClick={() => openForm(asset)}>
                          Edit
                        </Button>
                      ) : null}
                      {asset.status === 'AVAILABLE' ? (
                        <Button
                          variant="ghost" size="sm"
                          onClick={() => { setError(null); setRetiredReason(''); setRetiring(asset) }}
                        >
                          Retire
                        </Button>
                      ) : null}
                      {asset.status === 'AVAILABLE' && !asset.holder ? (
                        <Button
                          variant="ghost" size="icon"
                          aria-label={`Delete ${asset.tag}`}
                          onClick={() => setRemoving(asset)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      ) : null}
                    </div>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      {/* ------------------------------------------------- register / edit */}

      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Register an asset' : 'Edit asset'}
        description="The tag is yours to decide and must be unique. A serial is optional — a SIM or a login has none."
      >
        <form onSubmit={onSubmitAsset} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="asset-tag">Asset tag</Label>
              <Input
                id="asset-tag" required autoFocus maxLength={40} value={draft.tag}
                onChange={(e) => setDraft({ ...draft, tag: e.target.value })}
                placeholder="e.g. DEN-LAP-001"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-kind-field">Kind</Label>
              <Select
                id="asset-kind-field" value={draft.kind}
                onChange={(e) => setDraft({ ...draft, kind: e.target.value as AssetKind })}
              >
                <option value="PHYSICAL">Physical item</option>
                <option value="DIGITAL">Digital account</option>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="asset-name">What is it</Label>
            <Input
              id="asset-name" required maxLength={120} value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder={draft.kind === 'DIGITAL' ? 'e.g. Canva Pro seat' : 'e.g. MacBook Air M2'}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="asset-identifier">
                {draft.kind === 'DIGITAL' ? 'Account or login' : 'Serial number'}
              </Label>
              <Input
                id="asset-identifier" maxLength={120} value={draft.identifier}
                onChange={(e) => setDraft({ ...draft, identifier: e.target.value })}
                placeholder={draft.kind === 'DIGITAL' ? 'design@dendo.store' : 'optional'}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-category">Category</Label>
              <Input
                id="asset-category" maxLength={60} value={draft.category}
                onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                placeholder="e.g. Laptop"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="asset-bought">Bought on</Label>
              <Input
                id="asset-bought" type="date" max={today()} value={draft.purchaseDate}
                onChange={(e) => setDraft({ ...draft, purchaseDate: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-cost">Cost (₹)</Label>
              <Input
                id="asset-cost" type="number" min="0" step="0.01" value={draft.purchaseCost}
                onChange={(e) => setDraft({ ...draft, purchaseCost: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-condition">Condition</Label>
              <Select
                id="asset-condition" value={draft.condition}
                onChange={(e) =>
                  setDraft({ ...draft, condition: e.target.value as AssetCondition })
                }
              >
                {CONDITIONS.map((c) => (
                  <option key={c} value={c}>{CONDITION_LABEL[c]}</option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="asset-notes">Notes</Label>
            <Input
              id="asset-notes" maxLength={500} value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              placeholder="e.g. Charger and sleeve included"
            />
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" disabled={isCreating || isSaving}>
              {editing === 'new' ? 'Register' : 'Save'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* ---------------------------------------------------------- hand out */}

      <Dialog
        open={handingOut !== null}
        onClose={() => setHandingOut(null)}
        title={handingOut ? `Hand out ${handingOut.name}` : 'Hand out'}
        description="The employee is told, and is asked to confirm they received it."
      >
        <form onSubmit={onAssign} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="assign-to">Give it to</Label>
            <Select
              id="assign-to" required value={assignTo}
              onChange={(e) => setAssignTo(e.target.value)}
            >
              <option value="">Select…</option>
              {employees?.data.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employeeCode} — {employee.firstName} {employee.lastName}
                </option>
              ))}
            </Select>
            {pickerNote ? <p className="text-xs text-muted-foreground">{pickerNote}</p> : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="assign-on">Handed over on</Label>
            <Input
              id="assign-on" type="date" required value={assignedOn}
              onChange={(e) => setAssignedOn(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="assign-note">Note (optional)</Label>
            <Input
              id="assign-note" maxLength={300} value={assignNote}
              onChange={(e) => setAssignNote(e.target.value)}
              placeholder="e.g. With charger and sleeve"
            />
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setHandingOut(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isAssigning}>Hand out</Button>
          </div>
        </form>
      </Dialog>

      {/* --------------------------------------------------------- take back */}

      <Dialog
        open={takingBack !== null}
        onClose={() => setTakingBack(null)}
        title={takingBack ? `Take back ${takingBack.name}` : 'Take back'}
        description="The condition you record here becomes the asset's own, so a damaged item stays marked damaged."
      >
        <form onSubmit={onReturn} className="space-y-4">
          {takingBack?.holder ? (
            <dl className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Held by</dt>
                <dd className="font-medium">{takingBack.holder.employeeName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Since</dt>
                <dd>{formatDate(takingBack.holder.assignedOn)}</dd>
              </div>
            </dl>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="return-on">Returned on</Label>
              <Input
                id="return-on" type="date" required value={returnedOn}
                onChange={(e) => setReturnedOn(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="return-condition">Came back</Label>
              <Select
                id="return-condition" value={returnCondition}
                onChange={(e) => setReturnCondition(e.target.value as AssetCondition)}
              >
                {CONDITIONS.map((c) => (
                  <option key={c} value={c}>{CONDITION_LABEL[c]}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="return-note">Note (optional)</Label>
            <Input
              id="return-note" maxLength={300} value={returnNote}
              onChange={(e) => setReturnNote(e.target.value)}
              placeholder="e.g. Lid scratched, charger missing"
            />
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTakingBack(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isReturning}>Take back</Button>
          </div>
        </form>
      </Dialog>

      {/* ------------------------------------------------------------ retire */}

      <Dialog
        open={retiring !== null}
        onClose={() => setRetiring(null)}
        title={retiring ? `Retire ${retiring.name}` : 'Retire'}
        description="It leaves the pool but keeps its history — who held it, and when. Nothing is deleted."
      >
        <form onSubmit={onRetire} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="retire-reason">Why</Label>
            <Input
              id="retire-reason" required maxLength={300} value={retiredReason}
              onChange={(e) => setRetiredReason(e.target.value)}
              placeholder="e.g. Beyond economical repair"
            />
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRetiring(null)}>Cancel</Button>
            <Button type="submit">Retire</Button>
          </div>
        </form>
      </Dialog>

      {/* -------------------------------------------------------------- view */}

      <Dialog
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing ? `${viewing.tag} — ${viewing.name}` : 'Asset'}
      >
        {viewing ? <AssetDetailView assetId={viewing.id} /> : null}
      </Dialog>

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete ${removing?.tag ?? ''}?`}
        description="Only an asset nobody has ever held can be deleted. Anything with history must be retired instead, so the record of who had it survives."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setRemoving(null)}>Cancel</Button>
          <Button variant="destructive" onClick={() => removing && onRemove(removing)}>
            Delete
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
