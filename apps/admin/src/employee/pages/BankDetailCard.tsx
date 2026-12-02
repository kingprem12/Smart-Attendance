import { type FormEvent, useState } from 'react'
import { Lock } from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Spinner,
} from '@/components/ui'
import { FormError, Select } from '@/components/ui/dialog'
import { useMyBankDetailQuery, useSubmitMyBankDetailMutation, useUploadFileMutation } from '../employeeApi'

/** What the server accepts: 9 to 18 digits (bank account lengths vary). */
const ACCOUNT_MIN = 9
const ACCOUNT_MAX = 18

/**
 * Where the employee's salary or stipend is paid (decided 2026-09-21).
 *
 * Submitted ONCE. Amending it afterwards is an HR action: an account number is
 * where payroll fraud aims — someone with a borrowed session redirects a
 * salary — and a transfer to the wrong account is hard to recall, so
 * self-service edits are not worth what they cost when abused.
 *
 * The account number is shown in full, to the employee as well as to HR
 * (DENDO, 2026-10-23; D124). It read as the last four until then.
 */
export const BankDetailCard = () => {
  const { data, isLoading } = useMyBankDetailQuery()
  const [submit, { isLoading: submitting }] = useSubmitMyBankDetailMutation()
  const [uploadFile, { isLoading: uploading }] = useUploadFileMutation()
  const [proof, setProof] = useState<{ id: string; name: string } | null>(null)
  const [accountNumber, setAccountNumber] = useState('')
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex justify-center p-8"><Spinner className="h-5 w-5" /></CardContent>
      </Card>
    )
  }

  if (data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bank account</CardTitle>
          <CardDescription className="flex items-start gap-1.5">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            On record since {formatDate(data.updatedAt)}. Contact HR to change it — this is not
            something you can edit yourself.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Account holder</dt>
              <dd className="font-medium">{data.accountHolderName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Account number</dt>
              <dd className="font-mono font-medium">{data.accountNumber}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Bank</dt>
              <dd className="font-medium">{data.bankName} · {data.branchName}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">IFSC</dt>
              <dd className="font-mono font-medium">{data.ifscCode}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Type</dt>
              <dd className="font-medium">{data.accountType === 'CURRENT' ? 'Current' : 'Savings'}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    )
  }

  /**
   * An account number is 9 to 18 digits, which is what the server enforces.
   * The form used to accept anything of any length and only say so on submit
   * (found 2026-10-15) — so non-digits are dropped as they are typed and the
   * length is capped here, and the rule is stated beside the field rather than
   * discovered by being refused.
   */
  const onlyDigits = (value: string) => value.replace(/\D/g, '').slice(0, ACCOUNT_MAX)

  const lengthState =
    accountNumber.length === 0
      ? null
      : accountNumber.length < ACCOUNT_MIN
        ? 'short'
        : 'ok'

  const confirmState =
    confirmAccountNumber.length === 0
      ? null
      : accountNumber === confirmAccountNumber
        ? 'match'
        : 'differ'

  const attachProof = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      // BANK_PROOF is stored privately, like a medical certificate: signed
      // links only, and out of a Department Admin's reach.
      const uploaded = await uploadFile({ file, purpose: 'BANK_PROOF' }).unwrap()
      setProof({ id: uploaded.id, name: file.name })
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    if (!proof) {
      setError({ message: 'Attach a photograph of your passbook front page.', code: undefined, fields: undefined })
      return
    }
    void (async () => {
      try {
        await submit({
          accountHolderName: String(form.get('accountHolderName')),
          bankName: String(form.get('bankName')),
          branchName: String(form.get('branchName')),
          accountNumber,
          confirmAccountNumber,
          ifscCode: String(form.get('ifscCode')),
          accountType: String(form.get('accountType')) as 'SAVINGS' | 'CURRENT',
          proofFileId: proof.id,
        }).unwrap()
      } catch (caught) {
        setError(parseApiError(caught))
      }
    })()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Bank account</CardTitle>
        <CardDescription>
          Where your salary is paid. You submit this once — afterwards only HR can change it, so
          check every figure before sending.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="accountHolderName">Account holder name</Label>
            <Input id="accountHolderName" name="accountHolderName" required maxLength={120} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="bankName">Bank</Label>
              <Input id="bankName" name="bankName" required maxLength={120} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branchName">Branch</Label>
              <Input id="branchName" name="branchName" required maxLength={120} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="accountNumber">Account number</Label>
              <Input
                id="accountNumber"
                required
                inputMode="numeric"
                autoComplete="off"
                // Autocorrect and autocapitalise have no business near an
                // account number.
                spellCheck={false}
                className="font-mono"
                maxLength={ACCOUNT_MAX}
                value={accountNumber}
                onChange={(event) => setAccountNumber(onlyDigits(event.target.value))}
              />
              {lengthState === 'short' ? (
                <p className="text-xs text-destructive">
                  {accountNumber.length} of at least {ACCOUNT_MIN} digits.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {ACCOUNT_MIN}–{ACCOUNT_MAX} digits, numbers only.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirmAccountNumber">Confirm account number</Label>
              <Input
                id="confirmAccountNumber"
                required
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                maxLength={ACCOUNT_MAX}
                value={confirmAccountNumber}
                // Pasting the same typo twice is not a confirmation, so this
                // field refuses a paste.
                onPaste={(event) => event.preventDefault()}
                onChange={(event) => setConfirmAccountNumber(onlyDigits(event.target.value))}
              />
              {confirmState ? (
                <p className={`text-xs ${confirmState === 'match' ? 'text-success' : 'text-destructive'}`}>
                  {confirmState === 'match' ? 'They match.' : 'These do not match yet.'}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">Type it again — do not paste.</p>
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ifscCode">IFSC</Label>
              <Input
                id="ifscCode"
                name="ifscCode"
                required
                maxLength={11}
                spellCheck={false}
                autoComplete="off"
                className="font-mono uppercase"
                // Upper-cased in the value, not only by CSS: the class makes it
                // LOOK upper case while the form still submits what was typed.
                onChange={(event) => { event.target.value = event.target.value.toUpperCase() }}
                placeholder="SBIN0001234"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="accountType">Account type</Label>
              <Select id="accountType" name="accountType" defaultValue="SAVINGS">
                <option value="SAVINGS">Savings</option>
                <option value="CURRENT">Current</option>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="proof">Passbook front page</Label>
            {proof ? (
              <p className="flex items-center gap-2 text-sm">
                {proof.name}
                <Button type="button" variant="ghost" size="sm" onClick={() => setProof(null)}>Remove</Button>
              </p>
            ) : (
              <Input
                id="proof"
                type="file"
                accept="image/png,image/jpeg,application/pdf"
                disabled={uploading}
                onChange={(event) => void attachProof(event.target.files?.[0])}
              />
            )}
            <p className="text-xs text-muted-foreground">
              Stored privately, like a medical certificate — HR can open it, your department admin
              cannot.
            </p>
          </div>

          <FormError message={error?.message} fields={error?.fields} />
          <Button
            type="submit"
            disabled={submitting || uploading || confirmState !== 'match' || lengthState !== 'ok'}
          >
            Submit bank details
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
