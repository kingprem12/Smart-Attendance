import { type FormEvent, useState } from 'react'
import { Paperclip, Plus } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatMoney } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { Pagination } from '@/components/ui/table'
import {
  type MyClaim, type MyClaimStatus,
  useCancelClaimMutation, useCreateClaimMutation, useExpenseCategoriesQuery,
  useMyClaimTotalsQuery, useMyClaimsQuery, useUploadFileMutation,
} from '../employeeApi'

const STATUS_LABEL: Record<MyClaimStatus, string> = {
  PENDING: 'Waiting with HR', APPROVED: 'Approved', REJECTED: 'Rejected',
  CANCELLED: 'Withdrawn', PAID: 'Paid',
}

const STATUS_VARIANT: Record<MyClaimStatus, 'warning' | 'default' | 'destructive' | 'secondary' | 'success'> = {
  PENDING: 'warning', APPROVED: 'default', REJECTED: 'destructive',
  CANCELLED: 'secondary', PAID: 'success',
}

/** Today in IST, so the date input cannot offer tomorrow. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** What the bill upload accepts — a phone photo or a PDF. */
const RECEIPT_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf'

/**
 * Claiming back what you spent for the company (DENDO, 2026-10-16; PRD §117b).
 *
 * Pick a category, say what it was actually spent on, enter the amount, attach
 * the bill. A bill is required above ₹100 — the form says so before it is
 * submitted, and the server refuses it either way.
 */
export const ReimbursementPage = () => {
  const [page, setPage] = useState(1)
  const { data, isLoading, isError, refetch } = useMyClaimsQuery({ page })
  const { data: totals } = useMyClaimTotalsQuery()
  const { data: categories } = useExpenseCategoriesQuery()
  const [createClaim, { isLoading: isFiling }] = useCreateClaimMutation()
  const [cancelClaim] = useCancelClaimMutation()
  const [uploadFile, { isLoading: isUploading }] = useUploadFileMutation()

  const [filing, setFiling] = useState(false)
  const [categoryId, setCategoryId] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [spentOn, setSpentOn] = useState(today())
  const [receipt, setReceipt] = useState<File | null>(null)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [withdrawing, setWithdrawing] = useState<MyClaim | null>(null)

  // Mirrors the server's threshold so the requirement is visible while typing
  // rather than only after submitting. The server is still what enforces it.
  const receiptRequired = Number(amount) > 100

  const openForm = () => {
    setError(null)
    setCategoryId('')
    setDescription('')
    setAmount('')
    setSpentOn(today())
    setReceipt(null)
    setFiling(true)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    // Checked here rather than with `required` on the file input: a browser's
    // own message for a missing file is a bare tooltip, and this is the rule
    // most likely to send someone back to the form.
    if (receiptRequired && !receipt) {
      setError({ message: 'A bill is required for a claim above ₹100.', code: undefined, fields: undefined })
      return
    }
    try {
      // Two steps, as with a medical certificate: the file is uploaded first,
      // then its id goes on the claim, and the server re-checks that the bill
      // belongs to this employee and is not already attached elsewhere.
      let receiptFileId: string | undefined
      if (receipt) {
        receiptFileId = (
          await uploadFile({ file: receipt, purpose: 'REIMBURSEMENT_RECEIPT' }).unwrap()
        ).id
      }
      await createClaim({
        categoryId,
        description,
        amount: Number(amount),
        spentOn,
        ...(receiptFileId ? { receiptFileId } : {}),
      }).unwrap()
      setFiling(false)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const withdraw = async (claim: MyClaim) => {
    setRowError(null)
    try {
      await cancelClaim(claim.id).unwrap()
      setWithdrawing(null)
    } catch (caught) {
      setRowError(parseApiError(caught).message)
      setWithdrawing(null)
    }
  }

  if (isLoading) {
    return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  }
  if (isError || !data) {
    return <ErrorState message="Could not load your claims." onRetry={refetch} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Reimbursement"
        description="Claim back what you spent for DENDO. Attach the bill — it is required above ₹100."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        {([
          ['Waiting with HR', totals?.pending],
          ['Approved, not yet paid', totals?.approved],
          ['Paid to you', totals?.paid],
        ] as const).map(([label, row]) => (
          <Card key={label}>
            <CardContent>
              <p className="text-sm text-muted-foreground">{label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {formatMoney(row?.amount ?? 0)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      {rowError ? <FormError message={rowError} /> : null}

      <Panel
        title="Your claims"
        count={data.meta.total}
        action={
          <Button onClick={openForm}>
            <Plus className="h-4 w-4" />
            New claim
          </Button>
        }
        footer={
          <Pagination
            page={data.meta.page}
            pageSize={data.meta.pageSize}
            total={data.meta.total}
            totalPages={data.meta.totalPages}
            onPage={setPage}
          />
        }
      >
        {data.data.length === 0 ? (
          <Nothing
            title="No claims yet"
            hint="File one when you have spent your own money on something for the company."
          />
        ) : (
          data.data.map((claim) => (
            <PanelRow key={claim.id} accent={STATUS_VARIANT[claim.status]}>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{claim.category}</p>
                    <Badge variant={STATUS_VARIANT[claim.status]}>
                      {STATUS_LABEL[claim.status]}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    <span>{claim.description}</span>
                    <span aria-hidden> · </span>
                    <span>
                      spent {formatDate(claim.spentOn)}
                      {claim.receiptName ? `, ${claim.receiptName}` : ', no bill'}
                    </span>
                  </p>
                  {claim.rejectionReason ? (
                    <p className="mt-2 text-sm text-muted-foreground">
                      <span className="font-medium text-foreground">Reason given:</span>{' '}
                      {claim.rejectionReason}
                    </p>
                  ) : null}
                  {claim.paidAt ? (
                    <p className="mt-2 text-sm text-muted-foreground">
                      Paid {formatDate(claim.paidAt)}
                      {claim.paymentMode ? ` · ${claim.paymentMode}` : ''}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <p className="text-lg font-semibold tabular-nums">
                    {formatMoney(claim.amount)}
                  </p>
                  {claim.status === 'PENDING' ? (
                    <Button
                      variant="outline" size="sm"
                      onClick={() => setWithdrawing(claim)}
                    >
                      Withdraw
                    </Button>
                  ) : null}
                </div>
              </div>
            </PanelRow>
          ))
        )}
      </Panel>

      <Dialog
        open={filing}
        onClose={() => setFiling(false)}
        title="New claim"
        description="HR sees this once you submit it, and you will be told the outcome."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="claim-category">Category</Label>
            <Select
              id="claim-category" required value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">Select…</option>
              {categories?.map((category) => (
                <option key={category.id} value={category.id}>{category.name}</option>
              ))}
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="claim-description">What exactly did you spend on?</Label>
            <Input
              id="claim-description" required maxLength={500} value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Auto from the office to the client meeting"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="claim-amount">Amount (₹)</Label>
              <Input
                id="claim-amount" type="number" min="0.01" step="0.01" required value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="claim-spent-on">Date spent</Label>
              <Input
                id="claim-spent-on" type="date" required max={today()} value={spentOn}
                onChange={(e) => setSpentOn(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="claim-receipt">
              Bill {receiptRequired ? '(required above ₹100)' : '(optional below ₹100)'}
            </Label>
            <Input
              id="claim-receipt" type="file" accept={RECEIPT_ACCEPT}
              aria-required={receiptRequired}
              onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
            />
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Paperclip className="h-3 w-3" />
              A photo of the bill or a PDF.
            </p>
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setFiling(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isFiling || isUploading}>
              {isFiling || isUploading ? <Spinner /> : null}
              Submit claim
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={withdrawing !== null}
        onClose={() => setWithdrawing(null)}
        title="Withdraw this claim?"
        description="You can only withdraw a claim HR has not yet decided. You can file a fresh one afterwards."
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setWithdrawing(null)}>Keep it</Button>
          <Button
            variant="destructive"
            onClick={() => withdrawing && withdraw(withdrawing)}
          >
            Withdraw
          </Button>
        </div>
      </Dialog>
    </div>
  )
}
