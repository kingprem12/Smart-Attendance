import { useRef, useState } from 'react'
import {
  CalendarDays, CheckCircle2, Clock, Coffee, Hourglass, ListTodo, LogIn, LogOut,
} from 'lucide-react'
import { parseApiError } from '@/lib/apiError'
import { cn, formatDate, formatMinuteOfDay, formatTime } from '@/lib/utils'
import { Badge, Button, Card, CardContent, ErrorState, Spinner } from '@/components/ui'
import {
  useBreakInMutation, useBreakOutMutation, useCheckInMutation, useCheckOutMutation,
  useMyAccountQuery, useMyDashboardQuery, type NextAction,
} from '../employeeApi'
import { LocationError, getCurrentPosition } from '../location'

const ACTION_LABEL: Record<NextAction, string> = {
  CHECK_IN: 'Check in',
  BREAK_IN: 'End break',
  CHECK_OUT: 'Check out',
  NONE: 'Nothing to do',
}

/**
 * Morning / afternoon / evening in the organisation's timezone rather than the
 * computer's, as in the app.
 */
export const greetingFor = (instant: Date) => {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' })
      .format(instant),
  )
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export const HomePage = () => {
  const { data: me } = useMyAccountQuery()
  const { data, isLoading, isError, refetch } = useMyDashboardQuery()
  const [checkIn, { isLoading: checkingIn }] = useCheckInMutation()
  const [checkOut, { isLoading: checkingOut }] = useCheckOutMutation()
  const [breakOut, { isLoading: breakingOut }] = useBreakOutMutation()
  const [breakIn, { isLoading: breakingIn }] = useBreakInMutation()
  const [error, setError] = useState<string | null>(null)
  /** Checking out ends the day, so it is confirmed on the page, not instant. */
  const [confirmingCheckOut, setConfirmingCheckOut] = useState(false)

  /**
   * True from the click, not from when the request starts. With the geofence
   * on, a location fix comes first and can take many seconds; a button that
   * looks idle for that long gets clicked again. A ref as well as state,
   * because two clicks in the same tick see the same state.
   */
  const [locating, setLocating] = useState(false)
  const punching = useRef(false)
  const busy = locating || checkingIn || checkingOut || breakingOut || breakingIn

  // Only an explicit `false` skips the location: a server that does not say is
  // an older one, and that one always needs a position.
  const locationRequired = data?.locationRequired !== false

  const punch = async (kind: 'IN' | 'OUT') => {
    if (punching.current) return
    punching.current = true
    setLocating(true)
    setError(null)
    try {
      const body = locationRequired ? await getCurrentPosition() : {}
      if (kind === 'IN') await checkIn(body).unwrap()
      else await checkOut(body).unwrap()
    } catch (caught) {
      // The server decides the punch, so its message is the accurate one —
      // "Attendance can only be recorded on the office network", for instance.
      setError(caught instanceof LocationError ? caught.message : parseApiError(caught).message)
    } finally {
      punching.current = false
      setLocating(false)
    }
  }

  const takeBreak = async (start: boolean) => {
    setError(null)
    try {
      await (start ? breakOut() : breakIn()).unwrap()
    } catch (caught) {
      setError(parseApiError(caught).message)
    }
  }

  const runPrimaryAction = () => {
    if (!data) return
    if (data.nextAction === 'CHECK_IN') void punch('IN')
    else if (data.nextAction === 'BREAK_IN') void takeBreak(false)
    else if (data.nextAction === 'CHECK_OUT') setConfirmingCheckOut(true)
  }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  if (isError || !data) return <ErrorState message="Could not load your day." onRetry={refetch} />

  const attendance = data.todayAttendance

  return (
    <div className="space-y-6">
      {/* The page header carries the greeting and the date, and nothing else.
          Everything actionable sits in the cards below it, so the eye has one
          obvious place to land. */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {greetingFor(new Date())}{me ? `, ${me.firstName}` : ''}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{formatDate(data.workDate)}</p>
        </div>
        {data.todayShift ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground shadow-sm">
            <Clock className="h-3.5 w-3.5" />
            {formatMinuteOfDay(data.todayShift.startMinute)} – {formatMinuteOfDay(data.todayShift.endMinute)}
          </span>
        ) : null}
      </header>

      {/*
        * Two columns from `lg` up (DENDO, 2026-10-27).
        *
        * Everything used to stack in one narrow column, which left most of a
        * laptop screen empty and gave the shift card, the counters and the
        * days-off list equal weight. Today's attendance is the only thing
        * somebody opens this page to act on, so it takes two thirds and the
        * rest becomes a sidebar that can be read without being looked at.
        */}
      <div className="grid items-start gap-5 lg:grid-cols-3">
        {/* The two main cards are wrapped rather than placed directly in the
            grid. As siblings they were auto-placed around the sidebar, which
            put the week card in the same row as it and stretched the card to
            the sidebar's height — a tall box with four numbers at the top and
            nothing under them. */}
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardContent className="space-y-5 p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Today’s shift
                  </p>
                  <p className="text-xl font-semibold leading-tight">
                    {data.todayShift?.name ?? 'No shift assigned'}
                  </p>
                </div>
                {attendance ? (
                  <Badge variant={attendance.status === 'PRESENT' ? 'success' : 'warning'}>
                    {attendance.status.replace('_', ' ').toLowerCase()}
                  </Badge>
                ) : null}
              </div>

              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border">
                <div className="space-y-1 bg-card p-5">
                  <dt className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <LogIn className="h-3.5 w-3.5" />
                    Checked in
                  </dt>
                  <dd className="text-3xl font-semibold tabular-nums leading-none">
                    {formatTime(attendance?.checkInAt)}
                  </dd>
                  {attendance?.isLate ? (
                    <div className="pt-1"><Badge variant="warning">Late</Badge></div>
                  ) : null}
                </div>
                <div className="space-y-1 bg-card p-5">
                  <dt className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <LogOut className="h-3.5 w-3.5" />
                    Checked out
                  </dt>
                  <dd className="text-3xl font-semibold tabular-nums leading-none">
                    {formatTime(attendance?.checkOutAt)}
                  </dd>
                </div>
              </dl>

              {error ? (
                <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                  {error}
                </p>
              ) : null}

              {confirmingCheckOut ? (
                <div className="space-y-3 rounded-xl border border-border bg-muted/40 p-4" role="group" aria-label="Confirm check out">
                  <p className="text-sm font-medium">Check out? This records the end of your shift.</p>
                  <div className="flex gap-2">
                    <Button
                      disabled={busy}
                      onClick={() => { setConfirmingCheckOut(false); void punch('OUT') }}
                    >
                      Yes, check out
                    </Button>
                    <Button variant="outline" onClick={() => setConfirmingCheckOut(false)}>Not yet</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="lg"
                    onClick={runPrimaryAction}
                    disabled={busy || data.nextAction === 'NONE'}
                  >
                    {busy ? <Spinner /> : null}
                    {ACTION_LABEL[data.nextAction]}
                  </Button>

                  {/* Offered once checked in and not yet out. Disabled for any
                      punch in flight, not just its own request. */}
                  {data.nextAction === 'CHECK_OUT' ? (
                    <Button variant="outline" size="lg" disabled={busy} onClick={() => void takeBreak(true)}>
                      <Coffee className="h-4 w-4" />
                      Start break
                    </Button>
                  ) : null}
                </div>
              )}

              {locating && locationRequired ? (
                <p className="text-sm text-muted-foreground">Getting your location…</p>
              ) : null}

              {!data.todayShift ? (
                <p className="text-sm text-muted-foreground">
                  You have no shift for today, so attendance cannot be recorded. Contact HR if that
                  looks wrong.
                </p>
              ) : null}
            </CardContent>
          </Card>

          {/*
            * This week so far (DENDO, 2026-10-27).
            *
            * Counted to TODAY, not across the whole week: a Monday reading
            * "1 of 5 days present" would look like four days missed rather
            * than four days not yet happened.
            */}
          <Card>
            <CardContent className="space-y-4 p-6">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                  This week so far
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDate(data.thisWeek.from)} – {formatDate(data.thisWeek.to)}
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-4">
                {([
                  ['Days worked', `${data.thisWeek.present} / ${data.thisWeek.scheduledSoFar}`, null],
                  ['Late', data.thisWeek.late, data.thisWeek.late > 0 ? 'warning' : null],
                  ['Absent', data.thisWeek.absent, data.thisWeek.absent > 0 ? 'bad' : null],
                  ['On leave', data.thisWeek.onLeave, null],
                ] as const).map(([label, value, tone]) => (
                  <div key={label} className="bg-card p-4">
                    <dt className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {label}
                    </dt>
                    <dd
                      className={cn(
                        'mt-1 text-2xl font-semibold tabular-nums leading-none',
                        tone === 'warning' && 'text-amber-600',
                        tone === 'bad' && 'text-destructive',
                      )}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>

        </div>

        <aside className="space-y-5">
          <Card>
            <CardContent className="space-y-4 p-5">
              <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                At a glance
              </p>
              <dl className="space-y-4">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary">
                    <CalendarDays className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <dd className="text-2xl font-semibold leading-none tabular-nums">
                      {data.casualLeaveBalance}
                    </dd>
                    <dt className="mt-1 text-sm text-muted-foreground">Casual leave days available</dt>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-subtle text-primary">
                    <ListTodo className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <dd className="text-2xl font-semibold leading-none tabular-nums">
                      {data.openTaskCount}
                    </dd>
                    <dt className="mt-1 text-sm text-muted-foreground">Open tasks</dt>
                  </div>
                </div>
              </dl>
            </CardContent>
          </Card>

          {/*
            * What is still with an approver (DENDO, 2026-10-27). One list,
            * not three: the employee thinks "what have I asked for that has
            * not come back", not "which queue is it in".
            */}
          <Card>
            <CardContent className="space-y-3 p-5">
              <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                Waiting on approval
              </p>
              {data.pendingRequests.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  Nothing pending
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.pendingRequests.slice(0, 5).map((request) => (
                    <li key={`${request.kind}-${request.id}`} className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0">
                      <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm capitalize leading-tight">{request.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDate(request.fromDate)}
                          {request.toDate !== request.fromDate ? ` – ${formatDate(request.toDate)}` : ''}
                          {request.detail ? ` · ${request.detail}` : ''}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {data.upcomingNonWorkingDays.length ? (
            <Card>
              <CardContent className="space-y-3 p-5">
                <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Upcoming days off
                </p>
                <ul className="divide-y divide-border">
                  {data.upcomingNonWorkingDays.map((day) => (
                    <li key={day.date} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span className="text-sm capitalize">
                        {day.reason ?? day.type.replaceAll('_', ' ').toLowerCase()}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {formatDate(day.date)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
