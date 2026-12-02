import { type FormEvent, useState } from 'react'
import { Pencil } from 'lucide-react'
import { useEpfForm11Query, useSaveEpfForm11Mutation } from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { formatDate } from '@/lib/utils'
import {
  Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Spinner,
} from '@/components/ui'
import { Dialog, FormError } from '@/components/ui/dialog'

/** One read-only line, the same markup the employee page uses. */
const Field = ({ label, value }: { label: string; value: string | null | undefined }) => (
  <div>
    <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className="mt-0.5 text-sm">{value || '—'}</p>
  </div>
)

/**
 * The EPF Form 11 declaration (DENDO, 2026-10-22; PRD §117d).
 *
 * A joining document and nothing more: DENDO deducts no provident fund today,
 * and the card says so, because a form about PF sitting on an employee's page
 * otherwise reads as though PF were being deducted (D111).
 *
 * Every field is optional and clearable — the form arrives filled in over
 * time, and an employee who wrote their UAN down wrong has to be correctable.
 * Nothing is validated against a format: refusing a wrong-looking number
 * would just mean no record at all.
 */
export const EpfForm11Card = ({ employeeId }: { employeeId: string }) => {
  const { data: form, isLoading } = useEpfForm11Query(employeeId)
  const [save, { isLoading: isSaving }] = useSaveEpfForm11Mutation()

  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [draft, setDraft] = useState<Record<string, string | boolean>>({})

  const open = () => {
    setError(null)
    setDraft({
      wasEpfMember: form?.wasEpfMember ?? false,
      wasPensionMember: form?.wasPensionMember ?? false,
      isInternationalWorker: form?.isInternationalWorker ?? false,
      uan: form?.uan ?? '',
      previousPfNumber: form?.previousPfNumber ?? '',
      previousPensionNumber: form?.previousPensionNumber ?? '',
      dateOfExitPrevious: form?.dateOfExitPrevious ?? '',
      passportNumber: form?.passportNumber ?? '',
      declaredOn: form?.declaredOn ?? '',
      note: form?.note ?? '',
    })
    setEditing(true)
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    // An empty text field is sent as null, which clears it — leaving it out
    // would mean a wrong number could never be removed.
    const text = (key: string) => {
      const value = String(draft[key] ?? '').trim()
      return value === '' ? null : value
    }
    try {
      await save({
        employeeId,
        body: {
          wasEpfMember: Boolean(draft.wasEpfMember),
          wasPensionMember: Boolean(draft.wasPensionMember),
          isInternationalWorker: Boolean(draft.isInternationalWorker),
          uan: text('uan'),
          previousPfNumber: text('previousPfNumber'),
          previousPensionNumber: text('previousPensionNumber'),
          dateOfExitPrevious: text('dateOfExitPrevious'),
          passportNumber: text('passportNumber'),
          declaredOn: text('declaredOn'),
          note: text('note'),
        },
      }).unwrap()
      setEditing(false)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  const TEXT_FIELDS = [
    { key: 'uan', label: 'UAN' },
    { key: 'previousPfNumber', label: 'Previous PF number' },
    { key: 'previousPensionNumber', label: 'Previous pension number' },
  ] as const

  return (
    <>
      <Card className="mt-4">
        <CardHeader className="flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle className="text-base">EPF Form 11</CardTitle>
            <CardDescription>
              The declaration about any previous provident-fund membership. A joining
              document only — DENDO deducts no provident fund, and nothing here affects pay.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={open}>
            <Pencil className="h-3.5 w-3.5" />
            {form ? 'Edit' : 'Record'}
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Spinner />
          ) : !form ? (
            <p className="text-sm text-muted-foreground">Not recorded.</p>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Field
                label="Was an EPF member"
                value={form.wasEpfMember ? 'Yes' : 'No'}
              />
              <Field
                label="Was a pension member"
                value={form.wasPensionMember ? 'Yes' : 'No'}
              />
              <Field label="UAN" value={form.uan ?? '—'} />
              <Field label="Previous PF number" value={form.previousPfNumber ?? '—'} />
              <Field
                label="Left previous scheme"
                value={form.dateOfExitPrevious ? formatDate(form.dateOfExitPrevious) : '—'}
              />
              <Field
                label="Declared on"
                value={form.declaredOn ? formatDate(form.declaredOn) : '—'}
              />
              {form.isInternationalWorker ? (
                <Field label="Passport" value={form.passportNumber ?? '—'} />
              ) : null}
              {form.note ? <Field label="Note" value={form.note} /> : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        size="wide"
        title="EPF Form 11"
        description="Leave anything blank that the employee did not answer. Clearing a field removes it, because a number written down wrong has to be correctable."
      >
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            {([
              ['wasEpfMember', 'Was a member of the Employees’ Provident Fund before'],
              ['wasPensionMember', 'Was a member of the Employees’ Pension Scheme before'],
              ['isInternationalWorker', 'Is an international worker'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(draft[key])}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {TEXT_FIELDS.map((field) => (
              <div key={field.key} className="space-y-2">
                <Label htmlFor={`epf-${field.key}`}>{field.label}</Label>
                <Input
                  id={`epf-${field.key}`}
                  maxLength={60}
                  value={String(draft[field.key] ?? '')}
                  onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                />
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="epf-exit">Left the previous scheme</Label>
              <Input
                id="epf-exit" type="date"
                value={String(draft.dateOfExitPrevious ?? '')}
                onChange={(e) => setDraft({ ...draft, dateOfExitPrevious: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="epf-declared">Declared on</Label>
              <Input
                id="epf-declared" type="date"
                value={String(draft.declaredOn ?? '')}
                onChange={(e) => setDraft({ ...draft, declaredOn: e.target.value })}
              />
            </div>
            {draft.isInternationalWorker ? (
              <div className="space-y-2">
                <Label htmlFor="epf-passport">Passport number</Label>
                <Input
                  id="epf-passport" maxLength={40}
                  value={String(draft.passportNumber ?? '')}
                  onChange={(e) => setDraft({ ...draft, passportNumber: e.target.value })}
                />
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="epf-note">Note (optional)</Label>
            <Input
              id="epf-note" maxLength={500}
              value={String(draft.note ?? '')}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </div>

          <FormError message={error?.message} fields={error?.fields} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>Save</Button>
          </div>
        </form>
      </Dialog>
    </>
  )
}
