import { api } from '@/app/api'

export type ExceptionType = 'SATURDAY_OFF' | 'HOLIDAY' | 'COMPENSATORY_WORKING_DAY'

export interface WorkWeekRule {
  id: string
  dayOfWeek: number
  isWorkingDay: boolean
  effectiveFrom: string
  effectiveTo: string | null
}

export interface MonthDay {
  date: string
  isWorkingDay: boolean
  source: 'BASELINE' | 'EXCEPTION'
  exceptionType: ExceptionType | null
}

export interface MonthCalendar {
  month: string
  timezone: string
  isConfigured: boolean
  saturdays: { date: string; isWorkingDay: boolean }[]
  days: MonthDay[]
}

export const workCalendarApi = api.injectEndpoints({
  endpoints: (build) => ({
    workWeekRules: build.query<WorkWeekRule[], void>({
      query: () => '/work-calendar/rules',
      providesTags: ['WorkCalendar'],
    }),

    monthCalendar: build.query<MonthCalendar, string>({
      query: (month) => `/work-calendar/months/${month}`,
      providesTags: (_r, _e, month) => [{ type: 'WorkCalendar', id: month }],
    }),

    setSaturdayOffs: build.mutation<MonthCalendar, { month: string; dates: string[]; reason?: string }>({
      query: ({ month, ...body }) => ({
        url: `/work-calendar/months/${month}/saturday-offs`, method: 'PUT', body,
      }),
      // The dashboard warns about unconfigured months, so it changes too.
      invalidatesTags: (_r, _e, { month }) => [{ type: 'WorkCalendar', id: month }, 'WorkCalendar', 'Dashboard'],
    }),

    /**
     * Opens a new ruleset rather than editing the current one, so past periods
     * keep evaluating against the week that applied then. All seven days must
     * be sent — the API rejects a partial week with INCOMPLETE_WEEK.
     */
    replaceWorkWeekRules: build.mutation<
      WorkWeekRule[],
      { effectiveFrom: string; days: { dayOfWeek: number; isWorkingDay: boolean }[] }
    >({
      query: (body) => ({ url: '/work-calendar/rules', method: 'PUT', body }),
      // Re-basing the week changes every month's resolved calendar, so the
      // whole tag is dropped rather than one month's entry.
      invalidatesTags: ['WorkCalendar', 'Dashboard'],
    }),

    createException: build.mutation<
      unknown,
      { date: string; type: ExceptionType; reason?: string; month: string }
    >({
      query: ({ month: _month, ...body }) => ({
        url: '/work-calendar/exceptions', method: 'POST', body,
      }),
      invalidatesTags: (_r, _e, { month }) => [{ type: 'WorkCalendar', id: month }, 'Dashboard'],
    }),

    /**
     * Comp-off: a day off for named individuals while everybody else works it.
     *
     * Not part of the month calendar, which is the ORGANISATION's — a day
     * granted to one person never appears there, so this is its own list.
     */
    employeeDaysOff: build.query<EmployeeDayOff[], { from: string; to: string }>({
      query: (params) => ({ url: '/work-calendar/employee-days-off', params }),
      providesTags: ['EmployeeDayOff'],
    }),
    grantEmployeeDaysOff: build.mutation<
      { date: string; granted: number; alreadyHadIt: number },
      { employeeIds: string[]; date: string; reason?: string }
    >({
      query: (body) => ({ url: '/work-calendar/employee-days-off', method: 'POST', body }),
      // It changes what the register expects of those people, and the
      // employee's own calendar.
      invalidatesTags: ['EmployeeDayOff', 'WorkCalendar', 'Attendance'],
    }),
    revokeEmployeeDayOff: build.mutation<{ id: string; revoked: boolean }, string>({
      query: (id) => ({ url: `/work-calendar/employee-days-off/${id}`, method: 'DELETE' }),
      invalidatesTags: ['EmployeeDayOff', 'WorkCalendar', 'Attendance'],
    }),

    deleteException: build.mutation<void, { date: string; month: string }>({
      query: ({ date }) => ({ url: `/work-calendar/exceptions/${date}`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, { month }) => [{ type: 'WorkCalendar', id: month }, 'Dashboard'],
    }),
  }),
})

export interface EmployeeDayOff {
  id: string
  employeeId: string
  employeeCode: string
  employeeName: string
  date: string
  reason: string | null
}

export const {
  useWorkWeekRulesQuery, useMonthCalendarQuery, useSetSaturdayOffsMutation,
  useReplaceWorkWeekRulesMutation, useCreateExceptionMutation, useDeleteExceptionMutation,
  useEmployeeDaysOffQuery, useGrantEmployeeDaysOffMutation, useRevokeEmployeeDayOffMutation,
} = workCalendarApi

export interface CalendarEvent {
  id: string
  title: string
  type: 'COMPANY_EVENT' | 'ANNOUNCEMENT'
  startDate: string
  endDate: string
  description: string | null
}

/** What the API accepts when writing an event — description omitted, never null. */
export type CalendarEventBody = Omit<CalendarEvent, 'id' | 'description'> & { description?: string }

export const calendarEventsApi = api.injectEndpoints({
  endpoints: (build) => ({
    calendarEvents: build.query<CalendarEvent[], { from?: string; to?: string } | void>({
      query: (params) => ({ url: '/calendar/events', params: params ? { ...params } : undefined }),
      providesTags: ['CalendarEvent'],
    }),
    // `description` is optional, not nullable: the API takes a string or
    // nothing, and rejects an explicit null.
    createCalendarEvent: build.mutation<CalendarEvent, CalendarEventBody>({
      query: (body) => ({ url: '/calendar/events', method: 'POST', body }),
      invalidatesTags: ['CalendarEvent'],
    }),
    updateCalendarEvent: build.mutation<CalendarEvent, { id: string } & CalendarEventBody>({
      query: ({ id, ...body }) => ({ url: `/calendar/events/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['CalendarEvent'],
    }),
    deleteCalendarEvent: build.mutation<void, string>({
      query: (id) => ({ url: `/calendar/events/${id}`, method: 'DELETE' }),
      invalidatesTags: ['CalendarEvent'],
    }),
  }),
})

export const {
  useCalendarEventsQuery, useCreateCalendarEventMutation, useUpdateCalendarEventMutation,
  useDeleteCalendarEventMutation,
} = calendarEventsApi
