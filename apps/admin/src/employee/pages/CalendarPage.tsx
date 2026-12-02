import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatDate } from '@/lib/utils'
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, ErrorState, PageHeader, Spinner,
} from '@/components/ui'
import {
  useCalendarEventsQuery, useMonthCalendarQuery, useMyDaysOffQuery, useMyLeavesQuery,
  useMyWfhQuery,
} from '../employeeApi'
import { indiaToday, monthGrid, monthLabel, monthOf, shiftMonth, withinRange } from '../requests'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** What a non-working day is called, when the calendar says why. */
const REASON: Record<string, string> = {
  HOLIDAY: 'Holiday',
  SATURDAY_OFF: 'Saturday off',
  COMPENSATORY_WORKING_DAY: 'Working day',
  // A day HR granted this person off while the rest of the office works it.
  EMPLOYEE_DAY_OFF: 'Comp off',
}

/**
 * The company calendar (PRD §89).
 *
 * Working and non-working days come from `/work-calendar`, which is the single
 * place that decides the question (D19) — company events are informational and
 * never change whether a day is worked. The employee's own approved leave and
 * work-from-home are drawn on top, because "when am I off" and "when is the
 * office closed" are the two things anyone opens a calendar to answer.
 */
export const CalendarPage = () => {
  const [month, setMonth] = useState(() => monthOf(indiaToday()))
  const calendar = useMonthCalendarQuery(month)
  const events = useCalendarEventsQuery({ from: `${month}-01`, to: `${month}-31` })
  // Their own requests, to mark on the grid. Not month-filtered server-side,
  // so the first page is enough — these are read-only decoration, and the
  // Leave tab is where the full list lives.
  const leaves = useMyLeavesQuery({ page: 1 })
  const wfh = useMyWfhQuery({ page: 1 })
  // Their own granted days off. The month view is the ORGANISATION's calendar,
  // so a day granted to one person does not appear in it — it has to be laid
  // over here.
  const daysOff = useMyDaysOffQuery({ from: `${month}-01`, to: `${month}-31` })

  if (calendar.isLoading) {
    return <div className="flex justify-center py-16"><Spinner className="h-6 w-6" /></div>
  }
  if (calendar.isError || !calendar.data) {
    return <ErrorState message="Could not load the calendar." onRetry={calendar.refetch} />
  }

  const byDate = new Map(calendar.data.days.map((day) => [day.date, day]))
  const today = indiaToday()

  const approvedLeave = (leaves.data?.data ?? []).filter((l) => l.status === 'APPROVED')
  const approvedWfh = (wfh.data?.data ?? []).filter((w) => w.status === 'APPROVED')

  const mine = (date: string) => {
    if (approvedLeave.some((l) => withinRange(date, l.fromDate, l.toDate))) return 'Leave'
    if (approvedWfh.some((w) => withinRange(date, w.fromDate, w.toDate))) return 'WFH'
    return null
  }

  const monthEvents = (events.data ?? []).filter((e) =>
    // An event spanning a month boundary still belongs to this month's list.
    e.startDate <= `${month}-31` && e.endDate >= `${month}-01`,
  )

  /**
   * The events covering a given day. Marked on the grid as well as listed
   * below: a list alone makes the reader map a date back onto the month
   * themselves, which is the one thing a calendar is for.
   */
  const eventsOn = (date: string) =>
    monthEvents.filter((e) => withinRange(date, e.startDate, e.endDate))

  /**
   * How a day is painted. Each state gets its own hue, validated as a set
   * against the card surface (see index.css) — and each also carries a text
   * label, so the colour is never the only thing saying what a day is.
   *
   * A personal state wins the fill over an event, because "am I working that
   * day" outranks "something is on"; an event on the same day still shows as
   * its own dot, so neither hides the other.
   */
  const paint = (date: string) => {
    const day = byDate.get(date)
    const grantedOff = (daysOff.data ?? []).find((d) => d.date === date)
    const working = grantedOff ? false : day?.isWorkingDay ?? true
    const own = mine(date)

    /**
     * A comp-off is painted like any other non-working day, and NAMED rather
     * than given a hue of its own.
     *
     * Four hues that stay apart for a colourblind reader in every pairing is
     * not available on this surface — violet, red, magenta and yellow were all
     * measured against the existing three and every one failed (worst
     * colourblind separation 4.5 to 5.6, or normal-vision 12.9 to 13.7, against
     * floors of 8 and 15). Rather than ship a pair somebody cannot tell apart,
     * the label does the work. It is also the truer reading: for this person
     * the day simply is not a working day.
     */
    if (grantedOff) {
      return {
        fill: 'bg-muted',
        bar: 'bg-border-strong',
        label: grantedOff.reason ? `Comp off — ${grantedOff.reason}` : 'Comp off',
      }
    }
    if (own === 'Leave') {
      return { fill: 'bg-cal-leave-tint', bar: 'bg-cal-leave', label: 'Leave' }
    }
    if (own === 'WFH') {
      return { fill: 'bg-cal-wfh-tint', bar: 'bg-cal-wfh', label: 'Work from home' }
    }
    if (!working) {
      const reason = day?.exceptionType ? REASON[day.exceptionType] : 'Non-working'
      return { fill: 'bg-muted', bar: 'bg-border-strong', label: reason ?? 'Non-working' }
    }
    return { fill: 'bg-card', bar: null, label: null }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendar"
        description="Which days the office works, the holidays, and your own approved time off."
      />

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
          <CardTitle className="text-base">{monthLabel(month)}</CardTitle>
          <div className="flex items-center gap-1">
            <Button
              variant="outline" size="icon"
              aria-label="Previous month"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMonth(monthOf(indiaToday()))}>
              Today
            </Button>
            <Button
              variant="outline" size="icon"
              aria-label="Next month"
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* The grid scrolls sideways on a phone rather than shrinking: at
              390px a seventh of the card is 45px, and "Non-working" came out
              as "Non-worki". A day that cannot say what it is has lost the
              point of the colour beside it. */}
          <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[34rem] table-fixed border-collapse text-sm">
              <thead>
                <tr>
                  {WEEKDAYS.map((day) => (
                    <th key={day} className="pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monthGrid(month).map((week, index) => (
                  <tr key={index}>
                    {week.map((date, cell) => {
                      if (!date) return <td key={cell} className="p-0.5" />
                      const { fill, bar, label } = paint(date)
                      const dayEvents = eventsOn(date)
                      return (
                        <td key={cell} className="p-0.5 align-top">
                          <div
                            className={[
                              // The colour bar runs down the left edge, so the
                              // state reads even where the tint is faint.
                              'relative min-h-[4.5rem] overflow-hidden rounded-md border p-1.5 pl-2.5',
                              date === today ? 'border-primary ring-1 ring-primary/40' : 'border-border',
                              fill,
                            ].join(' ')}
                          >
                            {bar ? (
                              <span className={`absolute inset-y-0 left-0 w-1 ${bar}`} aria-hidden />
                            ) : null}
                            <p
                              className={[
                                'text-sm',
                                date === today ? 'font-bold text-primary' : 'font-medium',
                              ].join(' ')}
                            >
                              {Number(date.slice(8))}
                            </p>
                            {/* Text, not colour alone — and in ink rather than
                                the state's hue, which the bar already carries. */}
                            {label ? (
                              <p className="mt-0.5 text-2xs leading-tight text-muted-foreground">{label}</p>
                            ) : null}
                            {dayEvents.length ? (
                              <p className="mt-0.5 flex items-start gap-1 text-2xs leading-tight text-muted-foreground">
                                <span
                                  className="mt-[3px] size-1.5 shrink-0 rounded-full bg-cal-event"
                                  aria-hidden
                                />
                                <span className="truncate">
                                  {dayEvents.length === 1 ? dayEvents[0]!.title : `${dayEvents.length} events`}
                                </span>
                              </p>
                            ) : null}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* A legend is always present, and each state is named on the day
              itself too, so nothing is identified by colour alone. */}
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
            {[
              { swatch: 'bg-cal-leave', label: 'Your leave' },
              { swatch: 'bg-cal-wfh', label: 'Your work from home' },
              { swatch: 'bg-cal-event', label: 'Company event' },
              { swatch: 'bg-border-strong', label: 'Non-working day' },
            ].map((item) => (
              <li key={item.label} className="flex items-center gap-1.5">
                <span className={`inline-block h-3 w-1.5 rounded-sm ${item.swatch}`} aria-hidden />
                {item.label}
              </li>
            ))}
          </ul>

          {/* D25: an unconfigured month treats every Saturday as working. The
              employee is told rather than left to wonder why a Saturday they
              expected off is not shown as one. */}
          {!calendar.data.isConfigured ? (
            <p className="mt-3 text-xs text-amber-700">
              HR has not set this month's Saturday off-days yet, so every Saturday is shown as a
              working day.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Events this month</CardTitle></CardHeader>
        <CardContent>
          {monthEvents.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing announced for this month.</p>
          ) : (
            <ul className="space-y-3">
              {monthEvents.map((event) => (
                <li key={event.id} className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-block size-2 shrink-0 rounded-full bg-cal-event" aria-hidden />
                    <p className="font-medium">{event.title}</p>
                    <Badge variant={event.type === 'ANNOUNCEMENT' ? 'secondary' : 'default'}>
                      {event.type === 'ANNOUNCEMENT' ? 'Announcement' : 'Event'}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {event.startDate === event.endDate
                      ? formatDate(event.startDate)
                      : `${formatDate(event.startDate)} – ${formatDate(event.endDate)}`}
                  </p>
                  {event.description ? <p className="text-sm">{event.description}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
