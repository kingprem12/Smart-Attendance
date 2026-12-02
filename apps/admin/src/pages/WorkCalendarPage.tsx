import { type FormEvent, useMemo, useState } from 'react'
import { AlertTriangle, CalendarCog, CalendarPlus, Check, Megaphone, Pencil, Trash2 } from 'lucide-react'
import {
  useCalendarEventsQuery, useCreateCalendarEventMutation, useCreateExceptionMutation,
  useDeleteCalendarEventMutation, useDeleteExceptionMutation, useMonthCalendarQuery,
  useReplaceWorkWeekRulesMutation, useSetSaturdayOffsMutation, useUpdateCalendarEventMutation,
  useWorkWeekRulesQuery, useEmployeeDaysOffQuery, useGrantEmployeeDaysOffMutation,
  useRevokeEmployeeDayOffMutation,
  type CalendarEvent, type ExceptionType, type WorkWeekRule,
} from '@/features/work-calendar/workCalendarApi'
import { useEmployeesQuery } from '@/features/employees/employeesApi'
import { EMPLOYEE_PAGE_SIZE } from '@/lib/employeePicker'
import { useRole } from '@/features/auth/useRole'
import { parseApiError } from '@/lib/apiError'
import { cn, formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle,
  ErrorState, Input, Label, PageHeader, Spinner,
} from '@/components/ui'
import { Dialog, FormError, Select } from '@/components/ui/dialog'

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const monthOptions = () => {
  const now = new Date()
  // Two months back through six ahead: enough to fix a mistake and to plan.
  return Array.from({ length: 9 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2 + i, 1))
    const value = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    const label = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d)
    return { value, label }
  })
}

export const WorkCalendarPage = () => {
  const { isOrgWide, isSuperAdmin } = useRole()
  const months = useMemo(monthOptions, [])
  const [month, setMonth] = useState(months[2]!.value)
  const [adding, setAdding] = useState(false)
  const [changingWeek, setChangingWeek] = useState(false)

  const { data: rules } = useWorkWeekRulesQuery()

  /**
   * Only the open ruleset describes the week in force. Closed rows are history
   * — showing them would list the same weekday twice with different answers.
   */
  const activeRules = useMemo(
    () => (rules ?? []).filter((r) => r.effectiveTo === null).sort((a, b) => a.dayOfWeek - b.dayOfWeek),
    [rules],
  )
  const { data, isLoading, isError, refetch } = useMonthCalendarQuery(month)
  const [setSaturdayOffs, { isLoading: isSaving }] = useSetSaturdayOffsMutation()
  const [deleteException] = useDeleteExceptionMutation()
  const [error, setError] = useState<string | null>(null)

  const toggleSaturday = async (date: string) => {
    if (!data) return
    setError(null)
    // The API replaces the month's list, so send the whole set each time.
    const current = data.saturdays.filter((s) => !s.isWorkingDay).map((s) => s.date)
    const next = current.includes(date) ? current.filter((d) => d !== date) : [...current, date].sort()
    try {
      await setSaturdayOffs({ month, dates: next }).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const removeException = async (date: string) => {
    setError(null)
    try {
      await deleteException({ date, month }).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const exceptions = data?.days.filter((d) => d.source === 'EXCEPTION' && d.exceptionType !== 'SATURDAY_OFF') ?? []

  /**
   * Why a Saturday is non-working matters.
   *
   * A Saturday can be off because HR designated it, or because a holiday falls
   * on it. Only the first is toggled here — toggling the second would appear to
   * do nothing, since removing a SATURDAY_OFF that was never there leaves the
   * holiday in place.
   */
  const saturdayReason = (date: string) =>
    data?.days.find((d) => d.date === date)?.exceptionType ?? null

  return (
    <div>
      <PageHeader
        title="Work calendar"
        description="Decides which days count as working days — and therefore how leave is charged."
        action={
          isOrgWide ? (
            <Button onClick={() => setAdding(true)}>
              <CalendarPlus className="h-4 w-4" />
              Add holiday
            </Button>
          ) : null
        }
      />

      <Card className="mb-6">
        <CardHeader>
          <div className="flex items-start justify-between">
            <div>
              <CardTitle className="text-base">Working week</CardTitle>
              <CardDescription>
                The recurring baseline. Individual dates are changed below, not here.
              </CardDescription>
            </div>
            {isSuperAdmin ? (
              <Button variant="outline" size="sm" onClick={() => setChangingWeek(true)}>
                <CalendarCog className="h-4 w-4" />
                Change
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {activeRules.map((rule) => (
            <Badge key={rule.id} variant={rule.isWorkingDay ? 'success' : 'secondary'}>
              {DAY_NAMES[rule.dayOfWeek]}
              {rule.isWorkingDay ? '' : ' · off'}
            </Badge>
          ))}
        </CardContent>
      </Card>

      <WorkingWeekDialog
        open={changingWeek}
        onClose={() => setChangingWeek(false)}
        current={activeRules}
      />

      <div className="mb-4 flex items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="month" className="text-xs text-muted-foreground">Month</Label>
          <Select id="month" className="w-48" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </div>
        {isSaving ? <span className="pb-2 text-xs text-muted-foreground">Saving…</span> : null}
      </div>

      {error ? <div className="mb-4"><FormError message={error} /></div> : null}

      {isLoading ? (
        <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
      ) : isError || !data ? (
        <ErrorState message="Could not load this month." onRetry={refetch} />
      ) : (
        <>
          {!data.isConfigured ? (
            <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <p className="text-sm font-medium text-amber-900">Not configured yet</p>
                <p className="text-sm text-amber-800">
                  Every Saturday counts as a working day until you set this month. Saving with
                  none selected is a valid choice and clears this warning.
                </p>
              </div>
            </div>
          ) : null}

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Saturdays</CardTitle>
                <CardDescription>
                  {/* Explicit dates, never an ordinal rule — a month with five
                      Saturdays is just a longer list. */}
                  Tap a date to mark it non-working. This month has {data.saturdays.length}.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {data.saturdays.map((saturday) => {
                  const reason = saturdayReason(saturday.date)
                  const isHoliday = !saturday.isWorkingDay && reason !== 'SATURDAY_OFF'
                  const canToggle = isOrgWide && !isHoliday

                  return (
                    <button
                      key={saturday.date}
                      type="button"
                      disabled={!canToggle}
                      onClick={() => toggleSaturday(saturday.date)}
                      title={isHoliday ? 'Off because a holiday falls on this date' : undefined}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md border px-3 py-2 text-sm transition-colors',
                        saturday.isWorkingDay
                          ? 'bg-background hover:bg-accent'
                          : 'border-primary/30 bg-primary/5',
                        !canToggle && 'cursor-default opacity-80',
                      )}
                    >
                      <span>{formatDate(saturday.date)}</span>
                      <span className="flex items-center gap-2">
                        {saturday.isWorkingDay ? (
                          <span className="text-xs text-muted-foreground">Working</span>
                        ) : isHoliday ? (
                          // Distinguished, because it is not removed here — the
                          // holiday is edited in the panel beside this one.
                          <Badge variant="secondary">Holiday</Badge>
                        ) : (
                          <>
                            <Badge variant="default">Off</Badge>
                            <Check className="h-4 w-4 text-primary" />
                          </>
                        )}
                      </span>
                    </button>
                  )
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Holidays and exceptions</CardTitle>
                <CardDescription>
                  Government and company holidays, plus any compensatory working day.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {exceptions.length === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    None this month.
                  </p>
                ) : (
                  exceptions.map((day) => (
                    <div key={day.date} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                      <span>
                        {formatDate(day.date)}
                        <Badge className="ml-2" variant={day.isWorkingDay ? 'success' : 'secondary'}>
                          {day.exceptionType === 'HOLIDAY' ? 'Holiday' : 'Working day'}
                        </Badge>
                      </span>
                      {isOrgWide ? (
                        <Button variant="ghost" size="icon" aria-label="Remove"
                          onClick={() => removeException(day.date)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader>
              <CardTitle className="text-base">Non-working days this month</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {data.days.filter((d) => !d.isWorkingDay).map((day) => (
                <Badge key={day.date} variant="outline">
                  {formatDate(day.date)}
                  <span className="ml-1 text-muted-foreground">
                    · {day.exceptionType ? day.exceptionType.replace(/_/g, ' ').toLowerCase() : 'weekly off'}
                  </span>
                </Badge>
              ))}
            </CardContent>
          </Card>
        </>
      )}

      <EmployeeDaysOff month={month} canManage={isOrgWide} />

      <CompanyEvents month={month} canManage={isOrgWide} />

      <AddExceptionDialog open={adding} onClose={() => setAdding(false)} month={month} />
    </div>
  )
}

/**
 * Changing the working week opens a NEW ruleset from a chosen date rather than
 * editing the current one, so attendance and leave already recorded keep
 * evaluating against the week that applied at the time (PRD §98).
 */
const WorkingWeekDialog = ({
  open, onClose, current,
}: { open: boolean; onClose: () => void; current: WorkWeekRule[] }) => {
  const [replace, { isLoading }] = useReplaceWorkWeekRulesMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await replace({
        effectiveFrom: String(form.get('effectiveFrom')),
        // All seven days every time — the API rejects a partial week.
        days: DAY_NAMES.map((_, dayOfWeek) => ({
          dayOfWeek,
          isWorkingDay: form.get(`day-${dayOfWeek}`) === 'on',
        })),
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Change the working week">
      <form key={open ? 'open' : 'closed'} onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          This opens a new baseline from the date you choose. Days already recorded keep the week
          that applied then.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="ww-from">Effective from</Label>
          <Input id="ww-from" name="effectiveFrom" type="date" required autoFocus />
        </div>
        <div className="space-y-2">
          <Label>Working days</Label>
          {DAY_NAMES.map((name, dayOfWeek) => (
            <label key={name} className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
              <input
                type="checkbox"
                name={`day-${dayOfWeek}`}
                defaultChecked={current.find((r) => r.dayOfWeek === dayOfWeek)?.isWorkingDay ?? false}
                className="h-4 w-4"
              />
              {name}
            </label>
          ))}
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Open new baseline</Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Company events are informational only — announcements, town halls and the
 * like. They never affect whether a date is a working day; that is decided
 * above, and keeping one source for it means the two cannot disagree.
 */
const CompanyEvents = ({ month, canManage }: { month: string; canManage: boolean }) => {
  const from = `${month}-01`
  const to = `${month}-31`
  const { data } = useCalendarEventsQuery({ from, to })
  const [createEvent, { isLoading: isCreating }] = useCreateCalendarEventMutation()
  const [updateEvent, { isLoading: isUpdating }] = useUpdateCalendarEventMutation()
  const [deleteEvent] = useDeleteCalendarEventMutation()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const isLoading = isCreating || isUpdating

  const close = () => {
    setAdding(false)
    setEditing(null)
    setError(null)
  }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const description = String(form.get('description') || '').trim()
    const body = {
      title: String(form.get('title')),
      type: String(form.get('type')) as 'COMPANY_EVENT' | 'ANNOUNCEMENT',
      startDate: String(form.get('startDate')),
      endDate: String(form.get('endDate') || form.get('startDate')),
      // Omitted rather than null when blank: the API takes an optional string,
      // and null fails validation outright.
      ...(description ? { description } : {}),
    }
    try {
      if (editing) await updateEvent({ id: editing.id, ...body }).unwrap()
      else await createEvent(body).unwrap()
      close()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Card className="mt-4">
      <CardHeader>
        <div className="flex items-start justify-between">
          <div>
            <CardTitle className="text-base">Company events</CardTitle>
            <CardDescription>
              Announcements and events employees see in the app. These do not change working days.
            </CardDescription>
          </div>
          {canManage ? (
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <Megaphone className="h-4 w-4" />
              Add event
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {data?.length === 0 ? (
          <p className="py-2 text-center text-sm text-muted-foreground">None this month.</p>
        ) : (
          data?.map((item) => (
            <div key={item.id} className="flex items-start justify-between rounded-md border px-3 py-2">
              <div className="text-sm">
                <p className="font-medium">
                  {item.title}
                  <Badge variant="outline" className="ml-2">
                    {item.type === 'ANNOUNCEMENT' ? 'Announcement' : 'Event'}
                  </Badge>
                </p>
                <p className="text-muted-foreground">
                  {formatDate(item.startDate)}
                  {item.startDate !== item.endDate ? ` – ${formatDate(item.endDate)}` : null}
                </p>
                {item.description ? <p className="mt-1 text-muted-foreground">{item.description}</p> : null}
              </div>
              {canManage ? (
                <div className="flex shrink-0 items-center">
                  <Button variant="ghost" size="icon" aria-label="Edit"
                    onClick={() => { setError(null); setEditing(item) }}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Remove"
                    onClick={() => deleteEvent(item.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </CardContent>

      {/* One form for both, keyed so switching between add and edit remounts it
          and the uncontrolled inputs pick up the new defaults. */}
      <Dialog
        open={adding || editing !== null}
        onClose={close}
        title={editing ? 'Edit company event' : 'Add a company event'}
      >
        <form key={editing?.id ?? 'new'} onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ev-title">Title</Label>
            <Input id="ev-title" name="title" required autoFocus placeholder="e.g. Quarterly town hall"
              defaultValue={editing?.title ?? ''} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ev-type">Type</Label>
            <Select id="ev-type" name="type" defaultValue={editing?.type ?? 'COMPANY_EVENT'}>
              <option value="COMPANY_EVENT">Event</option>
              <option value="ANNOUNCEMENT">Announcement</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ev-start">Starts</Label>
              <Input id="ev-start" name="startDate" type="date" required
                defaultValue={editing?.startDate ?? ''} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ev-end">Ends</Label>
              <Input id="ev-end" name="endDate" type="date" defaultValue={editing?.endDate ?? ''} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ev-desc">Description</Label>
            <Input id="ev-desc" name="description" defaultValue={editing?.description ?? ''} />
          </div>
          <FormError message={error?.message} fields={error?.fields} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>Cancel</Button>
            <Button type="submit" disabled={isLoading}>
              {editing ? 'Save changes' : 'Add event'}
            </Button>
          </div>
        </form>
      </Dialog>
    </Card>
  )
}

const AddExceptionDialog = ({
  open, onClose, month,
}: { open: boolean; onClose: () => void; month: string }) => {
  const [create, { isLoading }] = useCreateExceptionMutation()
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    try {
      await create({
        date: String(form.get('date')),
        type: String(form.get('type')) as ExceptionType,
        reason: String(form.get('reason') || '') || undefined,
        month,
      }).unwrap()
      onClose()
    } catch (caught) {
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Add a holiday or working day">
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="ex-date">Date</Label>
          <Input id="ex-date" name="date" type="date" required autoFocus />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ex-type">Type</Label>
          <Select id="ex-type" name="type" defaultValue="HOLIDAY">
            <option value="HOLIDAY">Holiday — a normally working day, off</option>
            <option value="COMPENSATORY_WORKING_DAY">Compensatory working day — a normally off day, working</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ex-reason">Reason</Label>
          <Input id="ex-reason" name="reason" placeholder="e.g. Independence Day" />
        </div>
        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={isLoading}>Add</Button>
        </div>
      </form>
    </Dialog>
  )
}


/**
 * Comp-off: a day off for named individuals while everybody else works it
 * (DENDO, 2026-10-15).
 *
 * Deliberately separate from the month calendar above, which is the
 * ORGANISATION's: a day granted to one person is not a company holiday and
 * must not appear as one. Nothing here tracks what was earned — HR decides,
 * and that decision is the record.
 */
const EmployeeDaysOff = ({ month, canManage }: { month: string; canManage: boolean }) => {
  const from = `${month}-01`
  const to = `${month}-31`
  const { data, isLoading } = useEmployeeDaysOffQuery({ from, to })
  const [revoke] = useRevokeEmployeeDayOffMutation()
  const [granting, setGranting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const take = async (id: string, who: string, when: string) => {
    setError(null)
    if (!window.confirm(`Take back ${who}'s day off on ${formatDate(when)}?`)) return
    try {
      await revoke(id).unwrap()
    } catch (caught) {
      // Most likely DAY_OFF_ALREADY_STARTED — the day has been taken and the
      // register was written on that basis.
      setError(parseApiError(caught).message)
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Days off for individuals</CardTitle>
          <CardDescription>
            A day off for one person or a few — a comp-off for working a non-working day. Everybody
            else still works it. They will not be marked absent, and leave over that day is not
            charged for it.
          </CardDescription>
        </div>
        {canManage ? (
          <Button variant="outline" onClick={() => setGranting(true)}>Declare a day off</Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-2">
        <FormError message={error} />
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">None this month.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data?.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="text-sm">
                  <span className="font-mono text-xs text-muted-foreground">{row.employeeCode}</span>{' '}
                  {row.employeeName} · {formatDate(row.date)}
                  {row.reason ? (
                    <span className="block text-xs text-muted-foreground">{row.reason}</span>
                  ) : null}
                </div>
                {canManage ? (
                  <Button
                    variant="ghost" size="sm"
                    onClick={() => void take(row.id, row.employeeName, row.date)}
                  >
                    Take back
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <GrantDayOffDialog open={granting} onClose={() => setGranting(false)} month={month} />
    </Card>
  )
}

const GrantDayOffDialog = ({
  open, onClose, month,
}: { open: boolean; onClose: () => void; month: string }) => {
  const { data: employees } = useEmployeesQuery({
    pageSize: EMPLOYEE_PAGE_SIZE, status: 'ACTIVE',
  })
  const [grant, { isLoading }] = useGrantEmployeeDaysOffMutation()
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState<ReturnType<typeof parseApiError> | null>(null)

  const close = () => { setSelected([]); setError(null); onClose() }

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    const form = new FormData(event.currentTarget)
    const reason = String(form.get('reason') ?? '').trim()
    try {
      await grant({
        employeeIds: selected,
        date: String(form.get('date')),
        ...(reason ? { reason } : {}),
      }).unwrap()
      close()
    } catch (caught) {
      // ALREADY_NON_WORKING, ALREADY_GRANTED or a non-active employee — each
      // explained better by the server than by a guess here.
      setError(parseApiError(caught))
    }
  }

  return (
    <Dialog
      open={open} onClose={close} title="Declare a day off"
      description="Pick the date and the people it applies to. Everybody not selected still works that day."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="dayOffDate">Date</Label>
          <Input id="dayOffDate" name="date" type="date" required defaultValue={`${month}-01`} />
          <p className="text-xs text-muted-foreground">
            It must be a day the office works — a company holiday needs no granting.
          </p>
        </div>

        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">
            Who ({selected.length} selected)
          </legend>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border p-2">
            {employees?.data.map((e) => (
              <label key={e.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input"
                  checked={selected.includes(e.id)}
                  onChange={() => toggle(e.id)}
                />
                <span className="font-mono text-xs text-muted-foreground">{e.employeeCode}</span>
                <span>{e.firstName} {e.lastName}</span>
                {e.type === 'INTERN' ? <Badge variant="secondary">Intern</Badge> : null}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="dayOffReason">Reason</Label>
          <Input id="dayOffReason" name="reason" maxLength={200} placeholder="Worked Sunday 9 August" />
          <p className="text-xs text-muted-foreground">
            Optional, but it is what the employee sees on their calendar.
          </p>
        </div>

        <FormError message={error?.message} fields={error?.fields} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={isLoading || selected.length === 0}>
            Declare day off
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
