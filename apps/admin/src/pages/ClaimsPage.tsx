import { useState } from 'react'
import { Check, FileText, IndianRupee, Info, X } from 'lucide-react'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE, employeePickerNote } from '@/lib/employeePicker'
import { useLazyDownloadUrlQuery } from '@/features/files/filesApi'
import {
  type Claim, type ClaimStatus,
  useClaimQuery, useClaimTotalsQuery, useClaimsQuery,
  useDecideClaimMutation, usePayClaimMutation,
} from '@/features/reimbursement/reimbursementApi'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatMoney } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, ErrorState, Input, Label, Spinner,
} from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination, TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

const STATUS_LABEL: Record<ClaimStatus, string> = {
  PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected',
  CANCELLED: 'Withdrawn', PAID: 'Paid',
}

const STATUS_VARIANT: Record<ClaimStatus, 'warning' | 'default' | 'destructive' | 'secondary' | 'success'> = {
  PENDING: 'warning', APPROVED: 'default', REJECTED: 'destructive',
  CANCELLED: 'secondary', PAID: 'success',
}

/** Opens the bill in a new tab through a short-lived signed URL. */
const ReceiptLink = ({ claim }: { claim: Claim }) => {
  const [fetchUrl, { isLoading }] = useLazyDownloadUrlQuery()
  const [error, setError] = useState<string | null>(null)

  if (!claim.receiptFileId) {
    return <span className="text-xs text-muted-foreground">No bill</span>
  }
  if (claim.receiptPurged) {
    return <span className="text-xs text-muted-foreground">Bill expired</span>
  }

  const open = async () => {
    setError(null)
    try {
      const { url } = await fetchUrl(claim.receiptFileId!).unwrap()
      window.open(url, '_blank', 'noopener')
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  return (
    <>
      <button
        type="button" onClick={open} disabled={isLoading}
        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
      >
        <FileText className="h-3 w-3" />
        {isLoading ? 'Opening…' : 'Bill'}
      </button>
      {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
    </>
  )
}

/**
 * One claim in full.
 *
 * Fetched by id rather than taken from the row: the list truncates the
 * description, and the row carries no payment note or timeline.
 */
const ClaimDetail = ({ claimId }: { claimId: string }) => {
  const { data, isLoading, isError, refetch } = useClaimQuery(claimId)

  if (isLoading) return <div className="flex justify-center py-8"><Spinner /></div>
  if (isError || !data) return <ErrorState message="Could not load this claim." onRetry={refetch} />

  const rows: [string, string][] = [
    ['Person', `${data.employeeName} (${data.employeeCode})`],
    ['Category', data.category],
    ['Amount', formatMoney(data.amount)],
    ['Spent on', formatDate(data.spentOn)],
    ['Filed', formatDate(data.createdAt)],
    ...(data.decisionAt ? ([['Decided', formatDate(data.decisionAt)]] as [string, string][]) : []),
    ...(data.cancelledAt
      ? ([['Withdrawn', formatDate(data.cancelledAt)]] as [string, string][])
      : []),
    ...(data.paidAt ? ([['Paid', formatDate(data.paidAt)]] as [string, string][]) : []),
    ...(data.paymentMode ? ([['Paid by', data.paymentMode]] as [string, string][]) : []),
    ...(data.paymentNote ? ([['Payment note', data.paymentNote]] as [string, string][]) : []),
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Badge variant={STATUS_VARIANT[data.status]}>{STATUS_LABEL[data.status]}</Badge>
        <ReceiptLink claim={data} />
      </div>

      <div>
        <p className="text-xs text-muted-foreground">What it was for</p>
        <p className="mt-1 whitespace-pre-line text-sm">{data.description}</p>
      </div>

      {data.rejectionReason ? (
        <div>
          <p className="text-xs text-muted-foreground">Reason given</p>
          <p className="mt-1 text-sm text-destructive">{data.rejectionReason}</p>
        </div>
      ) : null}

      <dl className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/**
 * The claims queue (DENDO, 2026-10-16).
 *
 * Approving and paying are two steps on purpose: approving says DENDO owes the
 * money, and only HR knows when it actually left the account. So a claim can
 * sit approved-but-unpaid, and the totals at the top say how much that is.
 */
export const ClaimsPage = () => {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState<ClaimStatus | ''>('PENDING')
  const [employeeId, setEmployeeId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const { data, isLoading, isError, refetch } = useClaimsQuery({
    page, pageSize: 20,
    ...(status ? { status } : {}),
    ...(employeeId ? { employeeId } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  })
  const { data: totals } = useClaimTotalsQuery(
    from || to ? { ...(from ? { from } : {}), ...(to ? { to } : {}) } : undefined,
  )
  const { data: employees } = useEmployeesQuery({
    pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE',
  })

  const [decideClaim, { isLoading: isDeciding }] = useDecideClaimMutation()
  const [payClaim, { isLoading: isPaying }] = usePayClaimMutation()

  const [rejecting, setRejecting] = useState<Claim | null>(null)
  const [reason, setReason] = useState('')
  const [paying, setPaying] = useState<Claim | null>(null)
  const [paymentMode, setPaymentMode] = useState('Bank Transfer')
  const [paymentNote, setPaymentNote] = useState('')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<Claim | null>(null)
  const pickerNote = employeePickerNote(employees?.data.length, employees?.meta.total)

  const approve = async (claim: Claim) => {
    setRowError(null)
    try {
      await decideClaim({ id: claim.id, decision: 'APPROVE' }).unwrap()
    } catch (caught) {
      setRowError(parseApiError(caught).message)
    }
  }

  const reject = async () => {
    if (!rejecting) return
    setError(null)
    try {
      await decideClaim({
        id: rejecting.id, decision: 'REJECT', rejectionReason: reason,
      }).unwrap()
      setRejecting(null)
      setReason('')
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const markPaid = async () => {
    if (!paying) return
    setError(null)
    try {
      await payClaim({
        id: paying.id,
        ...(paymentMode.trim() ? { paymentMode: paymentMode.trim() } : {}),
        ...(paymentNote.trim() ? { paymentNote: paymentNote.trim() } : {}),
      }).unwrap()
      setPaying(null)
      setPaymentNote('')
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <div>
      {/* What is waiting, what is owed, what has gone out. The middle one is
          the figure that has no other home. */}
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {([
          ['Waiting on you', totals?.pending, 'warning'],
          ['Approved, not yet paid', totals?.approved, 'default'],
          ['Paid', totals?.paid, 'success'],
        ] as const).map(([label, row, variant]) => (
          <Card key={label}>
            <CardContent className="pt-5 sm:pt-6">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{label}</p>
                <Badge variant={variant}>{row?.count ?? 0}</Badge>
              </div>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {formatMoney(row?.amount ?? 0)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      {rowError ? <div className="mb-4"><FormError message={rowError} /></div> : null}

      <TablePanel
        title="All claims"
        count={data?.meta.total}
        filters={<>
          <div className="space-y-1.5">
            <Label htmlFor="claim-status">Status</Label>
            <Select
              id="claim-status" className="w-[10rem]" value={status}
              onChange={(e) => { setStatus(e.target.value as ClaimStatus | ''); setPage(1) }}
            >
              <option value="">All</option>
              <option value="PENDING">Waiting</option>
              <option value="APPROVED">Approved</option>
              <option value="PAID">Paid</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Withdrawn</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="claim-employee">Person</Label>
            <Select
              id="claim-employee" className="w-[16rem]" value={employeeId}
              onChange={(e) => { setEmployeeId(e.target.value); setPage(1) }}
            >
              <option value="">Everyone</option>
              {employees?.data.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employeeCode} — {employee.firstName} {employee.lastName}
                </option>
              ))}
            </Select>
            {pickerNote ? <p className="text-xs text-muted-foreground">{pickerNote}</p> : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="claim-from">Spent from</Label>
            <Input
              id="claim-from" type="date" className="w-[10rem]" value={from}
              onChange={(e) => { setFrom(e.target.value); setPage(1) }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="claim-to">Spent to</Label>
            <Input
              id="claim-to" type="date" className="w-[10rem]" value={to}
              onChange={(e) => { setTo(e.target.value); setPage(1) }}
            />
          </div>
        </>}
        footer={data ? (
            <Pagination
              page={data.meta.page}
              pageSize={data.meta.pageSize}
              total={data.meta.total}
              totalPages={data.meta.totalPages}
              onPage={setPage}
            />
        ) : null}
      >
        <THead>
          <TR>
            <TH>Person</TH>
            <TH>Category</TH>
            <TH>What it was for</TH>
            <TH>Amount</TH>
            <TH>Spent on</TH>
            <TH>Bill</TH>
            <TH>Status</TH>
            <TH className="text-right">Actions</TH>
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={isLoading}
            isError={isError}
            isEmpty={!data?.data.length}
            colSpan={8}
            emptyTitle="Nothing here"
            emptyDescription="No claims match these filters."
            onRetry={refetch}
          >
            {data?.data.map((claim) => (
              <TR key={claim.id}>
                <TD className="whitespace-nowrap">
                  <p className="font-medium">{claim.employeeName}</p>
                  <p className="text-xs text-muted-foreground">{claim.employeeCode}</p>
                </TD>
                <TD>{claim.category}</TD>
                <TD className="max-w-[18rem]">
                  <p className="truncate" title={claim.description}>{claim.description}</p>
                  {claim.rejectionReason ? (
                    <p className="mt-0.5 text-xs text-destructive">{claim.rejectionReason}</p>
                  ) : null}
                  {claim.paidAt ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Paid {formatDate(claim.paidAt)}
                      {claim.paymentMode ? ` · ${claim.paymentMode}` : ''}
                    </p>
                  ) : null}
                </TD>
                <TD className="font-medium tabular-nums">{formatMoney(claim.amount)}</TD>
                <TD className="whitespace-nowrap">{formatDate(claim.spentOn)}</TD>
                <TD><ReceiptLink claim={claim} /></TD>
                <TD>
                  <Badge variant={STATUS_VARIANT[claim.status]}>
                    {STATUS_LABEL[claim.status]}
                  </Badge>
                </TD>
                <TD className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost" size="icon"
                      aria-label={`Open the claim for ${claim.description}`}
                      onClick={() => setViewing(claim)}
                    >
                      <Info className="h-4 w-4" />
                    </Button>
                    {claim.status === 'PENDING' ? (
                      <>
                        <Button size="sm" disabled={isDeciding} onClick={() => approve(claim)}>
                          <Check className="h-4 w-4" />
                          Approve
                        </Button>
                        <Button
                          variant="outline" size="sm"
                          onClick={() => { setError(null); setReason(''); setRejecting(claim) }}
                        >
                          <X className="h-4 w-4" />
                          Reject
                        </Button>
                      </>
                    ) : null}
                    {claim.status === 'APPROVED' ? (
                      <Button
                        size="sm"
                        onClick={() => { setError(null); setPaying(claim) }}
                      >
                        <IndianRupee className="h-4 w-4" />
                        Mark paid
                      </Button>
                    ) : null}
                    {claim.status === 'PAID' ? (
                      <span className="self-center text-xs text-muted-foreground">Settled</span>
                    ) : null}
                  </div>
                </TD>
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <Dialog
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title="Claim"
      >
        {viewing ? <ClaimDetail claimId={viewing.id} /> : null}
      </Dialog>

      <Dialog
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        title="Reject this claim"
        description="The reason is sent to the employee, so write it for them to read."
      >
        <div className="space-y-4">
          {rejecting ? (
            <dl className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Person</dt>
                <dd className="font-medium">{rejecting.employeeName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Amount</dt>
                <dd className="font-semibold">{formatMoney(rejecting.amount)}</dd>
              </div>
            </dl>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="reject-reason">Reason</Label>
            <Input
              id="reject-reason" required autoFocus maxLength={500} value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. No bill attached for this amount"
            />
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={isDeciding || !reason.trim()}
              onClick={reject}
            >
              Reject claim
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={paying !== null}
        onClose={() => setPaying(null)}
        title="Mark as paid"
        description="Record this once the money has actually left the account. The employee is told."
      >
        <div className="space-y-4">
          {paying ? (
            <dl className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Person</dt>
                <dd className="font-medium">{paying.employeeName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Amount</dt>
                <dd className="font-semibold">{formatMoney(paying.amount)}</dd>
              </div>
            </dl>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="pay-mode">Paid by</Label>
            <Input
              id="pay-mode" maxLength={60} value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-note">Note (optional)</Label>
            <Input
              id="pay-note" maxLength={200} value={paymentNote}
              onChange={(e) => setPaymentNote(e.target.value)}
              placeholder="e.g. October batch"
            />
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPaying(null)}>Cancel</Button>
            <Button disabled={isPaying} onClick={markPaid}>
              {isPaying ? <Spinner /> : null}
              Mark paid
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
