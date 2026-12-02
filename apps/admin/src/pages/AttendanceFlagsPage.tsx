import { type FormEvent, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import {
  useAttendanceFlagsQuery, useResolveFlagMutation, useResolveFlagsMutation, type FlagRow,
} from '@/features/attendance/attendanceApi'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import { Badge, Button, Input, Label } from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const FLAG_TYPES = [
  'LATE_CHECK_IN', 'EARLY_CHECK_OUT', 'FORGOT_CHECK_IN', 'FORGOT_BREAK_IN',
  'FORGOT_CHECK_OUT', 'EARLY_BREAK_OUT', 'LATE_BREAK_IN', 'EXCESSIVE_BREAK',
  'MANUAL_ATTENDANCE_REQUEST', 'ATTENDANCE_CORRECTION_REQUEST',
  'CHECK_OUT_OUTSIDE_GEOFENCE', 'CHECK_OUT_OFF_OFFICE_NETWORK', 'SUSPICIOUS_LOCATION',
]

const humanise = (value: string) => value.replace(/_/g, ' ').toLowerCase()

export const AttendanceFlagsPage = () => {
  // Department Admin can see the queue but not clear it (PRD §23 vs §24), so
  // the Resolve column is simply absent for them.
  const { isOrgWide } = useRole()
  const [page, setPage] = useState(1)
  const [type, setType] = useState('')
  const [resolved, setResolved] = useState(false)
  const [target, setTarget] = useState<FlagRow | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [bulk, setBulk] = useState<'selected' | 'all' | null>(null)

  const { data, isLoading, isError, refetch } = useAttendanceFlagsQuery({
    page, pageSize: 25, resolved, type: type || undefined,
  })

  const rows = data?.data ?? []
  // Ticks belong to the rows on screen. Changing page or filter and keeping
  // them would resolve things the admin can no longer see.
  const visibleSelected = selected.filter((id) => rows.some((r) => r.id === id))
  const allVisibleTicked = rows.length > 0 && visibleSelected.length === rows.length
  const canResolve = isOrgWide && !resolved

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    )

  return (
    <div>
      {canResolve ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button
            variant="outline" size="sm" disabled={visibleSelected.length === 0}
            onClick={() => setBulk('selected')}
          >
            <CheckCircle2 className="h-4 w-4" />
            Resolve selected ({visibleSelected.length})
          </Button>
          <Button
            variant="outline" size="sm" disabled={!data?.meta.total}
            onClick={() => setBulk('all')}
          >
            Resolve all {data?.meta.total ? `(${data.meta.total})` : ''}
          </Button>
          {type ? (
            <span className="text-xs text-muted-foreground">
              “Resolve all” clears every unresolved {humanise(type)} flag, not just this page.
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              “Resolve all” clears every unresolved flag, not just this page.
            </span>
          )}
        </div>
      ) : null}

      <TablePanel
        title="Flagged days"
        count={data?.meta.total}
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="flag-type" className="text-xs text-muted-foreground">Type</Label>
            <Select
              id="flag-type" className="w-56" value={type}
              onChange={(e) => { setType(e.target.value); setPage(1); setSelected([]) }}
            >
              <option value="">All types</option>
              {FLAG_TYPES.map((t) => <option key={t} value={t}>{humanise(t)}</option>)}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="flag-state" className="text-xs text-muted-foreground">State</Label>
            <Select
              id="flag-state" className="w-40" value={resolved ? 'resolved' : 'open'}
              onChange={(e) => { setResolved(e.target.value === 'resolved'); setPage(1); setSelected([]) }}
            >
              <option value="open">Unresolved</option>
              <option value="resolved">Resolved</option>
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
            {canResolve ? (
              <TH className="w-8">
                <input
                  type="checkbox" aria-label="Select all on this page"
                  checked={allVisibleTicked}
                  onChange={() =>
                    setSelected(allVisibleTicked ? [] : rows.map((r) => r.id))
                  }
                />
              </TH>
            ) : null}
            <TH>Employee</TH>
            <TH>Work date</TH>
            <TH>Flag</TH>
            <TH>Detail</TH>
            {canResolve ? <TH className="text-right">Action</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading} isError={isError} isEmpty={!data?.data.length}
            colSpan={canResolve ? 6 : 4}
            emptyTitle={resolved ? 'Nothing resolved yet' : 'No open flags'}
            emptyDescription={resolved ? undefined : 'Attendance exceptions will appear here as they occur.'}
            onRetry={refetch}
          >
            {rows.map((flag) => (
              <TR key={flag.id}>
                {canResolve ? (
                  <TD>
                    <input
                      type="checkbox" aria-label={`Select ${flag.employeeCode} ${humanise(flag.type)}`}
                      checked={selected.includes(flag.id)}
                      onChange={() => toggle(flag.id)}
                    />
                  </TD>
                ) : null}
                <TD className="font-mono text-xs">{flag.employeeCode}</TD>
                <TD className="whitespace-nowrap">{formatDate(flag.workDate)}</TD>
                <TD><Badge variant="warning">{humanise(flag.type)}</Badge></TD>
                <TD className="max-w-md text-sm text-muted-foreground">
                  {/* Resolution notes are appended to the original detail, so
                      the row still explains what happened. */}
                  {flag.detail?.split('\n').map((line, i) => <p key={i}>{line}</p>) ?? '—'}
                </TD>
                {canResolve ? (
                  <TD className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setTarget(flag)}>
                      <CheckCircle2 className="h-4 w-4" />
                      Resolve
                    </Button>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <ResolveDialog flag={target} onClose={() => setTarget(null)} />
      <BulkResolveDialog
        mode={bulk}
        count={bulk === 'all' ? (data?.meta.total ?? 0) : visibleSelected.length}
        flagIds={visibleSelected}
        type={type || undefined}
        onClose={(cleared) => { setBulk(null); if (cleared) setSelected([]) }}
      />
    </div>
  )
}

const ResolveDialog = ({ flag, onClose }: { flag: FlagRow | null; onClose: () => void }) => {
  const [resolve, { isLoading }] = useResolveFlagMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!flag) return
    setError(null)
    const note = String(new FormData(event.currentTarget).get('note') || '')
    try {
      await resolve({ id: flag.id, note: note || undefined }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={Boolean(flag)} onClose={onClose} title="Resolve flag"
      description={flag ? `${humanise(flag.type)} · ${flag.employeeCode} · ${formatDate(flag.workDate)}` : undefined}
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="note">What did you do? (optional)</Label>
          <Input id="note" name="note" autoFocus placeholder="e.g. Spoke to employee; traffic delay" />
          <p className="text-xs text-muted-foreground">
            Kept alongside the original detail, so the record still explains what happened.
          </p>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Mark resolved</Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Confirms clearing many flags at once.
 *
 * Deliberately a dialog rather than an immediate action: resolving cannot be
 * undone, and "resolve all" reaches rows the admin has not seen — every
 * unresolved flag matching the filter, across pages, not just the twenty-five
 * on screen. The count is spelled out for that reason.
 */
const BulkResolveDialog = ({
  mode, count, flagIds, type, onClose,
}: {
  mode: 'selected' | 'all' | null
  count: number
  flagIds: string[]
  type?: string
  onClose: (cleared: boolean) => void
}) => {
  const [resolveMany, { isLoading }] = useResolveFlagsMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!mode) return
    setError(null)
    const note = String(new FormData(event.currentTarget).get('note') || '') || undefined
    try {
      const result = await resolveMany(
        mode === 'all' ? { all: true, type, note } : { flagIds, note },
      ).unwrap()
      // `remaining` counts the whole queue, so it is non-zero whenever other
      // flags exist — which for a deliberate selection of five rows out of
      // fifty is normal, not a capped batch. Only "resolve all" can be cut
      // short by the server's limit, so only that offers another pass.
      if (mode === 'all' && result.remaining > 0) setRemaining(result.remaining)
      else onClose(true)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  /** `cleared` says whether anything was actually resolved — cancelling must
   *  not throw away ticks the admin spent time making. */
  const close = (cleared: boolean) => { setRemaining(null); setError(null); onClose(cleared) }

  return (
    <Dialog
      open={Boolean(mode)} onClose={() => close(false)}
      title={mode === 'all' ? 'Resolve every open flag' : 'Resolve selected flags'}
      description={
        mode === 'all'
          ? `${count} unresolved ${type ? `${humanise(type)} ` : ''}flag(s), including any on other pages. This cannot be undone.`
          : `${count} flag(s). This cannot be undone.`
      }
    >
      {remaining === null ? (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="bulk-note">Why? (optional)</Label>
            <Input
              id="bulk-note" name="note" autoFocus
              placeholder="e.g. Power cut, whole shift affected"
            />
            <p className="text-xs text-muted-foreground">
              Appended to every flag it clears, so each row still explains what happened.
            </p>
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" disabled={isLoading || count === 0}>
              Resolve {count}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">
            Cleared that batch. <span className="font-medium">{remaining}</span> still open —
            resolving happens in batches so one click cannot write thousands of rows.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => close(true)}>Done</Button>
            <Button onClick={() => setRemaining(null)}>Clear the next batch</Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
