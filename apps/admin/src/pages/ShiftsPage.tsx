import { type FormEvent, useState } from 'react'
import { CalendarRange, Moon, Plus, Sun } from 'lucide-react'
import {
  useAssignShiftMutation, useCreateShiftMutation, useDeleteShiftAssignmentMutation,
  useEndShiftAssignmentMutation, useShiftAssignmentsQuery,
  useDeleteShiftMutation, useShiftsQuery, useUpdateShiftMutation, type Shift, type ShiftAssignment,
} from '@/features/shifts/shiftsApi'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE } from '@/lib/employeePicker'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { formatDate, formatMinuteOfDay } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle,
  Input, Label, PageHeader,
} from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'
import { TablePanel, TBody, TD, TH, THead, TR, TableState } from '@/components/ui/table'

/** "09:00" ⇄ minutes since midnight, which is how the API stores shift times. */
const toMinutes = (value: string) => {
  const [h, m] = value.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}
const toTimeValue = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

export const ShiftsPage = () => {
  const { isOrgWide } = useRole()
  const { data: shifts, isLoading, isError, refetch } = useShiftsQuery()
  const { data: assignments } = useShiftAssignmentsQuery()
  const [editing, setEditing] = useState<Shift | null>(null)
  const [creating, setCreating] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ending, setEnding] = useState<ShiftAssignment | null>(null)
  const [updateShift] = useUpdateShiftMutation()
  const [deleteShift] = useDeleteShiftMutation()
  const [deleteAssignment] = useDeleteShiftAssignmentMutation()

  /**
   * Deleting is refused once attendance exists inside the assignment's range,
   * so the error is shown rather than swallowed — it tells the admin to end the
   * assignment instead, which is the supported route.
   */
  const removeAssignment = async (row: ShiftAssignment) => {
    setError(null)
    if (!window.confirm(`Delete ${row.employeeCode}'s ${row.shiftName} assignment? This cannot be undone.`)) return
    try {
      await deleteAssignment(row.id).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const toggleActive = async (shift: Shift) => {
    setError(null)
    try {
      await updateShift({ id: shift.id, body: { isActive: !shift.isActive } }).unwrap()
    } catch (caught) {
      // Usually SHIFT_HAS_ACTIVE_ASSIGNMENTS — the message names how many.
      setError(parseApiError(caught).message)
    }
  }

  /**
   * Offered only on an inactive shift — the server refuses an active one. The
   * wording says what survives, because "delete" otherwise reads as losing the
   * roster history, which it does not.
   */
  const removeShift = async (shift: Shift) => {
    setError(null)
    if (!window.confirm(
      `Delete the ${shift.name} shift? It will disappear from this page and from every shift picker. ` +
        'Past assignments and attendance keep showing it. This cannot be undone.',
    )) return
    try {
      await deleteShift(shift.id).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  return (
    <div>
      <PageHeader
        title="Shifts"
        description="Attendance is evaluated against the shift assigned for that work date."
        action={
          isOrgWide ? (
            <div className="flex gap-2">
              <Button onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" />
                New shift
              </Button>
            </div>
          ) : null
        }
      />

      {error ? <div className="mb-4"><FormError message={error} /></div> : null}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {shifts?.map((shift) => (
          <Card key={shift.id}>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between">
                <CardTitle className="flex items-center gap-2 text-base">
                  {shift.isOvernight ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
                  {shift.name}
                </CardTitle>
                <Badge variant={shift.isActive ? 'success' : 'secondary'}>
                  {shift.isActive ? 'Active' : 'Inactive'}
                </Badge>
              </div>
              <CardDescription>
                {formatMinuteOfDay(shift.startMinute)} – {formatMinuteOfDay(shift.endMinute)}
                {/* Derived by the server from the times, never sent by a client:
                    attendance uses it to pick the work date. */}
                {shift.isOvernight ? ' · crosses midnight' : null}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
              <p>{shift.breakType === 'LUNCH' ? 'Lunch' : 'Dinner'} break · {shift.breakDurationMinutes} min</p>
              <p>Grace period · {shift.graceMinutes} min</p>
              {isOrgWide ? (
                <div className="flex gap-2 pt-3">
                  <Button variant="outline" size="sm" onClick={() => setEditing(shift)}>Edit</Button>
                  <Button variant="ghost" size="sm" onClick={() => toggleActive(shift)}>
                    {shift.isActive ? 'Deactivate' : 'Reactivate'}
                  </Button>
                  {shift.isActive ? null : (
                    <Button variant="ghost" size="sm" onClick={() => removeShift(shift)}>Delete</Button>
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {isError ? (
          <Button variant="outline" onClick={refetch}>Could not load shifts — retry</Button>
        ) : null}
      </div>

      {/* "Assign" sits with the assignments it creates rather than up in the
          page header, where it read as a second way to make a shift. */}
      <div className="mt-8">
        <p className="mb-3 max-w-3xl text-sm text-muted-foreground">
          Rotation is expressed as consecutive date ranges. Overlapping assignments for the same
          employee are refused, so the shift for any work date is unambiguous.
        </p>
      </div>
      <TablePanel
        title="Assignments"
        count={assignments?.length}
        action={
          isOrgWide ? (
            <Button variant="outline" onClick={() => setAssigning(true)}>
              <CalendarRange className="h-4 w-4" />
              Assign
            </Button>
          ) : null
        }
      >
        <THead>
          <TR>
            <TH>Employee</TH><TH>Shift</TH><TH>From</TH><TH>To</TH>
            {isOrgWide ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          <TableState
            isLoading={false} isError={false} isEmpty={!assignments?.length} colSpan={isOrgWide ? 5 : 4}
            emptyTitle="No assignments yet"
            emptyDescription="Employees need a shift before they can check in."
          >
            {assignments?.map((row) => (
              <TR key={row.id}>
                <TD>
                  <div className="font-medium">{row.employeeName}</div>
                  <div className="font-mono text-xs text-muted-foreground">{row.employeeCode}</div>
                </TD>
                <TD className="font-medium">{row.shiftName}</TD>
                <TD>{formatDate(row.effectiveFrom)}</TD>
                <TD>
                  {row.effectiveTo ? formatDate(row.effectiveTo) : <Badge variant="secondary">Open ended</Badge>}
                </TD>
                {isOrgWide ? (
                  <TD className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setEnding(row)}>End</Button>
                      <Button variant="outline" size="sm" onClick={() => removeAssignment(row)}>Delete</Button>
                    </div>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TableState>
        </TBody>
      </TablePanel>

      <ShiftDialog
        open={creating || Boolean(editing)}
        shift={editing}
        onClose={() => { setCreating(false); setEditing(null) }}
      />
      <AssignDialog open={assigning} onClose={() => setAssigning(false)} shifts={shifts ?? []} />
      <EndAssignmentDialog assignment={ending} onClose={() => setEnding(null)} />
    </div>
  )
}

const ShiftDialog = ({
  open, shift, onClose,
}: { open: boolean; shift: Shift | null; onClose: () => void }) => {
  const [createShift, { isLoading: isCreating }] = useCreateShiftMutation()
  const [updateShift, { isLoading: isUpdating }] = useUpdateShiftMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const body = {
      name: String(form.get('name')),
      startMinute: toMinutes(String(form.get('start'))),
      endMinute: toMinutes(String(form.get('end'))),
      breakType: String(form.get('breakType')),
      breakDurationMinutes: Number(form.get('breakDurationMinutes')),
      graceMinutes: Number(form.get('graceMinutes')),
    }
    try {
      if (shift) await updateShift({ id: shift.id, body }).unwrap()
      else await createShift(body).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose}
      title={shift ? `Edit ${shift.name}` : 'New shift'}
      description={
        shift
          ? 'Changes apply to attendance recorded from now on. Past records keep the times that applied then.'
          : undefined
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" key={shift?.id ?? 'new'}>
        <div className="space-y-1.5">
          <Label htmlFor="shift-name">Name</Label>
          <Input id="shift-name" name="name" required autoFocus defaultValue={shift?.name} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="start">Starts</Label>
            <Input id="start" name="start" type="time" required
              defaultValue={toTimeValue(shift?.startMinute ?? 540)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="end">Ends</Label>
            <Input id="end" name="end" type="time" required
              defaultValue={toTimeValue(shift?.endMinute ?? 1080)} />
            <p className="text-xs text-muted-foreground">
              An end at or before the start means the shift crosses midnight.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="breakType">Break</Label>
            <Select id="breakType" name="breakType" defaultValue={shift?.breakType ?? 'LUNCH'}>
              <option value="LUNCH">Lunch</option>
              <option value="DINNER">Dinner</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="breakDurationMinutes">Break (min)</Label>
            <Input id="breakDurationMinutes" name="breakDurationMinutes" type="number" min={0} max={480}
              required defaultValue={shift?.breakDurationMinutes ?? 60} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="graceMinutes">Grace (min)</Label>
            <Input id="graceMinutes" name="graceMinutes" type="number" min={0} max={240}
              required defaultValue={shift?.graceMinutes ?? 10} />
          </div>
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isCreating || isUpdating}>
            {shift ? 'Save changes' : 'Create shift'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

const AssignDialog = ({
  open, onClose, shifts,
}: { open: boolean; onClose: () => void; shifts: Shift[] }) => {
  const { data: employees } = useEmployeesQuery({
    pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE',
  })
  const [assign, { isLoading }] = useAssignShiftMutation()
  const [selected, setSelected] = useState<string[]>([])
  const [supersede, setSupersede] = useState(false)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    )

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await assign({
        employeeIds: selected,
        shiftId: String(form.get('shiftId')),
        effectiveFrom: String(form.get('effectiveFrom')),
        effectiveTo: String(form.get('effectiveTo') || '') || null,
        supersede,
      }).unwrap()
      setSelected([])
      setSupersede(false)
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={onClose} title="Assign a shift"
      description="One shift, several employees, one date range. Replace the current shift to rotate someone onto a new one — including from today."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="shiftId">Shift</Label>
          <Select id="shiftId" name="shiftId" required defaultValue="">
            <option value="" disabled>Select…</option>
            {shifts.filter((s) => s.isActive).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label>Employees ({selected.length} selected)</Label>
          <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border p-2">
            {employees?.data.map((employee) => (
              <label key={employee.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-accent">
                <input
                  type="checkbox" checked={selected.includes(employee.id)}
                  onChange={() => toggle(employee.id)}
                />
                <span className="font-mono text-xs text-muted-foreground">{employee.employeeCode}</span>
                {employee.firstName} {employee.lastName}
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="effectiveFrom">From</Label>
            <Input id="effectiveFrom" name="effectiveFrom" type="date" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="effectiveTo">To</Label>
            <Input id="effectiveTo" name="effectiveTo" type="date" />
            <p className="text-xs text-muted-foreground">Leave blank for open ended.</p>
          </div>
        </div>

        {/* Rotation without this meant ending the old assignment by hand and
            starting the new one the following day, because both ends of a
            range are inclusive. That also made "move them to nights today"
            impossible: the old assignment cannot stop before end of today. */}
        <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm hover:bg-accent">
          <input
            type="checkbox" className="mt-0.5" checked={supersede}
            onChange={(event) => setSupersede(event.target.checked)}
          />
          <span>
            <span className="font-medium">Replace the current shift</span>
            <span className="block text-xs text-muted-foreground">
              Ends whatever they are on the day before this one starts, instead of refusing
              the overlap. Attendance already recorded keeps the shift it was judged against.
            </span>
          </span>
        </label>

        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading || selected.length === 0}>
            {supersede ? 'Replace shift' : 'Assign'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Ends an assignment so another can follow it.
 *
 * Only the end date is editable. The shift and start date are fixed once
 * created, because changing either would rewrite what applied on dates already
 * past (PRD §49) — a different shift is a new assignment starting the day after
 * this one ends, which is also how rotation is expressed (PRD §50).
 */
const EndAssignmentDialog = ({
  assignment, onClose,
}: { assignment: ShiftAssignment | null; onClose: () => void }) => {
  const [endAssignment, { isLoading }] = useEndShiftAssignmentMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  // The server refuses an end date before today, so the picker does not offer
  // one — the rule is enforced server-side either way (PRD §49).
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!assignment) return
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await endAssignment({
        id: assignment.id,
        effectiveTo: String(form.get('effectiveTo')),
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={Boolean(assignment)} onClose={onClose} title="End this assignment"
      description="Sets the last day this shift applies, so a different shift can be assigned afterwards. Past dates are not allowed — attendance already recorded was judged against this shift."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="rounded-md border bg-muted/40 p-3 text-sm">
          <span className="font-medium">{assignment?.employeeName}</span>
          {' '}
          <span className="font-mono text-xs text-muted-foreground">{assignment?.employeeCode}</span>
          {' — '}
          <span className="font-medium">{assignment?.shiftName}</span>
          {' from '}{assignment ? formatDate(assignment.effectiveFrom) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="effectiveTo">Last day</Label>
          <Input
            id="effectiveTo" name="effectiveTo" type="date" required
            min={today} defaultValue={today}
          />
        </div>

        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>End assignment</Button>
        </div>
      </form>
    </Dialog>
  )
}
