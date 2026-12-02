import { type FormEvent, useState } from 'react'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE, employeePickerNote } from '@/lib/employeePicker'
import {
  useSalaryHistoryQuery, useSalaryStructuresQuery, useSetSalaryMutation,
} from '@/features/payroll/payrollApi'
import { parseApiError } from '@/lib/apiError'
import { employmentTypeLabel, formatDate, formatMoney } from '@/lib/utils'
import {
  Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Input, Label,
} from '@/components/ui'
import { FormError, Select } from '@/components/ui/dialog'
import { Table, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

/** Today in IST, as the date input wants it. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/**
 * What each person is paid per month, kept with its history.
 *
 * A revision never overwrites the one before it: a payslip for July has to use
 * July's figure, so the earlier rows must still be there to find. Entering a
 * date that already has a row revises that row instead of adding another.
 *
 * The breakdown comes from a salary structure (DENDO, 2026-10-22), and is
 * COPIED onto the person when it is assigned — so editing that structure
 * later does not reach back into anybody already on it. That is worth saying
 * on the page, because people expect the opposite.
 */
export const PayrollSalariesPage = () => {
  const { data: employees, isLoading: loadingEmployees } = useEmployeesQuery({
    pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE',
  })
  const [employeeId, setEmployeeId] = useState('')
  const {
    data: history, isLoading, isError, refetch,
  } = useSalaryHistoryQuery(employeeId, { skip: !employeeId })
  const [setSalary, { isLoading: isSaving }] = useSetSalaryMutation()

  const { data: structures } = useSalaryStructuresQuery()

  const [monthlyGross, setMonthlyGross] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState(today())
  const [note, setNote] = useState('')
  const [structureId, setStructureId] = useState('')
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)
  const [saved, setSaved] = useState(false)

  const selected = employees?.data.find((e) => e.id === employeeId)
  /**
   * Structures suited to this person, so a full-timer is not offered the
   * intern one. Narrowed, not forbidden — a structure marked for everyone
   * stays on the list.
   */
  const offered = (structures ?? []).filter(
    (structure) =>
      structure.isActive
      && (structure.appliesTo === 'ALL'
        || !selected
        || structure.appliesTo === selected.type),
  )
  const pickerNote = employeePickerNote(employees?.data.length, employees?.meta.total)
  const current = history?.[0]

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setSaved(false)
    try {
      await setSalary({
        employeeId,
        monthlyGross: Number(monthlyGross),
        effectiveFrom,
        ...(note.trim() ? { note: note.trim() } : {}),
        // Sent only when one is chosen: left out entirely, the person's
        // existing breakdown is untouched, which is what revising only the
        // monthly figure should do.
        ...(structureId ? { structureId } : {}),
      }).unwrap()
      setMonthlyGross('')
      setNote('')
      setSaved(true)
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <div className="space-y-6">
      {/* One field does not need a card with a heading over it: the card was
          a 72px box holding a dropdown. */}
      <Card>
        <CardContent>
          <div className="max-w-md space-y-2">
            <Label htmlFor="salary-employee">Employee or intern</Label>
            <Select
              id="salary-employee"
              value={employeeId}
              disabled={loadingEmployees}
              onChange={(e) => {
                setEmployeeId(e.target.value)
                setSaved(false)
                setError(null)
              }}
            >
              <option value="">Select…</option>
              {employees?.data.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employeeCode} — {employee.firstName} {employee.lastName} (
                  {employmentTypeLabel(employee.type)})
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">
              Only active employees and interns are listed. Someone on hold keeps the figure
              they had.{pickerNote ? ` ${pickerNote}` : ''}
            </p>
          </div>
        </CardContent>
      </Card>

      {!employeeId ? (
        <EmptyState
          title="No one selected"
          description="Pick an employee or intern above to see and set their monthly figure."
        />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                {selected ? `${selected.firstName} ${selected.lastName}` : 'Monthly figure'}
              </CardTitle>
              <CardDescription>
                {current
                  ? `Currently ${formatMoney(current.monthlyGross)} a month, from ${formatDate(current.effectiveFrom)}.`
                  : 'Nothing on record yet. A payslip cannot be generated until there is.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="salary-amount">Monthly gross (₹)</Label>
                    <Input
                      id="salary-amount" type="number" min="0" step="0.01" required
                      value={monthlyGross}
                      onChange={(e) => setMonthlyGross(e.target.value)}
                      placeholder="e.g. 13000"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="salary-from">From</Label>
                    <Input
                      id="salary-from" type="date" required value={effectiveFrom}
                      onChange={(e) => setEffectiveFrom(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="salary-note">Note (optional)</Label>
                    <Input
                      id="salary-note" maxLength={200} value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="e.g. Annual revision"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="salary-structure">Salary structure</Label>
                  <Select
                    id="salary-structure"
                    value={structureId}
                    onChange={(e) => setStructureId(e.target.value)}
                    className="max-w-md"
                  >
                    <option value="">
                      {current?.structureName
                        ? `Keep the current breakdown (${current.structureName})`
                        : 'Keep the current breakdown'}
                    </option>
                    {offered.map((structure) => (
                      <option key={structure.id} value={structure.id}>
                        {structure.name}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Choosing one copies its breakdown onto this person. Editing that structure
                    later will not change their figures — or any payroll already approved.
                  </p>
                </div>

                <FormError message={error?.message} fields={error?.fields} />
                {saved ? (
                  <p className="text-sm text-success" role="status">
                    Saved. Payroll runs and payslips from now on will use it.
                  </p>
                ) : null}

                <div className="flex justify-end">
                  <Button type="submit" disabled={isSaving}>Save figure</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <div>
            <h3 className="mb-3 text-sm font-semibold">History</h3>
            <Table>
              <THead>
                <TR>
                  <TH>From</TH>
                  <TH>Monthly gross</TH>
                  <TH>Breakdown</TH>
                  <TH>Note</TH>
                </TR>
              </THead>
              <TBody>
                <TableState
                  isLoading={isLoading}
                  isError={isError}
                  isEmpty={!history?.length}
                  colSpan={4}
                  emptyTitle="Nothing on record"
                  emptyDescription="Save a figure above to start the history."
                  onRetry={refetch}
                >
                  {history?.map((row, index) => (
                    <TR key={row.id}>
                      <TD className="font-medium">{formatDate(row.effectiveFrom)}</TD>
                      <TD>
                        {formatMoney(row.monthlyGross)}
                        {index === 0 ? (
                          <span className="ml-2 text-xs text-muted-foreground">current</span>
                        ) : null}
                      </TD>
                      <TD>
                        {row.lines.length === 0 ? (
                          <span className="text-muted-foreground">
                            None — built on the payslip
                          </span>
                        ) : (
                          <div>
                            {row.structureName ? (
                              <div className="text-xs text-muted-foreground">
                                from {row.structureName}
                              </div>
                            ) : null}
                            <ul className="text-sm">
                              {row.lines.map((line) => (
                                <li key={line.id}>
                                  {line.name} —{' '}
                                  {line.calculation === 'PERCENT_OF_GROSS'
                                    ? `${line.value}% of gross`
                                    : formatMoney(line.value)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </TD>
                      <TD className="text-muted-foreground">{row.note ?? '—'}</TD>
                    </TR>
                  ))}
                </TableState>
              </TBody>
            </Table>
          </div>
        </>
      )}
    </div>
  )
}
