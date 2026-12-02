# Module — Reports

**Status:** implemented and tested (43 panel tests, 13 backend) · **PRD:** §117
**Code:** `apps/admin/src/features/reports/`, `apps/admin/src/pages/Report*.tsx`
**Tests:** `apps/admin/src/features/reports/__tests__/reportsApi.test.ts`

Added by DENDO on 2026-08-24 as PRD §117, which renumbered every later section
by one. Built in the admin panel by a second developer; this document records
how it works and the one correctness fix applied on merge.

---

## Decisions (2026-08-24)

D52–D55 answered the three questions this module raised, plus the audit gap:

| | Decision |
|---|---|
| D52 | Report access is audited via `POST /reports/access` |
| D53 | No combined performance rating — the four components stand alone |
| D54 | Attendance % excludes holidays, weekly offs and approved leave |
| D55 | Reports are generated on demand, never stored |

---

## There is no report *data* API

Reports are a **client-side composition** over endpoints that already exist:

| Section | Source |
|---|---|
| Personal and employment details | `/employees/:id` |
| Department history | `/employees/:id` (assignments) |
| Shift assignments | `/shift-assignments` |
| Attendance | `/attendance` |
| Leave and balance | `/leaves`, `/leaves/balance` |
| Permission | `/permissions` |
| WFH | `/wfh` |
| Tasks | `/tasks` |

This matters for authorization. **Department Admin scoping is inherited, not
reimplemented**: each of those endpoints already restricts a Department Admin
to their own department server-side, so the report cannot leak across
departments even though it is assembled in the browser. Adding a `/reports`
endpoint would have meant writing that scoping a second time, with a second
chance to get it wrong.

The only report endpoint is `POST /reports/access`, which writes nothing but
an audit record (see below).

---

## Auditing (PRD §117, D52)

PRD §117 requires report generation and downloads to be recorded. Because the
report is assembled in the browser, there is no server-side generation to hang
the record on, so the panel reports the access itself:

```
POST /reports/access
{ reportType, action, employeeId?, departmentId?, from, to }
```

Two details worth keeping:

**The subject is checked against the caller's scope before anything is
written.** This is *not* what protects the data — the endpoints the report
reads already scope a Department Admin to their department. It protects the
log. Without it, any admin could write "I viewed X's record" about anyone, and
the audit trail would become evidence of something that never happened. An
out-of-scope employee returns 404, not 403, so a Department Admin cannot learn
that an employee exists elsewhere.

**The record is keyed on the subject and period, not on the data arriving.**
RTK Query refetches on window focus; keying on `data` would log a fresh access
every time the admin tabbed back to the browser. Changing the period *is* a
new access and is recorded as one — "saw Asha's August" and "saw Asha's whole
year" are different events.

`audit.routes.ts` remains read-only. This is the one access recorded without a
state change, and that exception is noted there.

---

## Access (PRD §117)

| Role | Access |
|---|---|
| Super Admin | full |
| HR Admin | full employee and attendance reports |
| Department Admin | **limited to their department**, not excluded |

The sidebar link carries no `roles` restriction, and that is deliberate: a
Department Admin is *scoped*, not denied. Hiding the link would be the wrong
fix for a scoping worry, so `AppLayout.test.tsx` asserts all three roles see
it.

---

## The reporting window

`monthBounds('2026-08')` → `{ from: '2026-08-01', to: '2026-08-31' }`, or an
explicit date range. Every section is filtered to that window, each by the rule
that suits it:

| Section | Rule |
|---|---|
| Attendance, permission | the record's date falls inside the window |
| Leave, WFH | the request **overlaps** the window |
| Tasks | the task was **open during** the window |

The period selector offers **month, year or an explicit date range** (PRD §117
asks for "date/month/year"). A year is expressible as a range, but making
someone type both ends to see an appraisal period is friction on the most
common report there is.

### Task overlap — the fix applied on merge

The original filter kept a task only if its **due date** fell inside the
window:

```ts
tasks.filter((t) => !t.dueDate || (t.dueDate >= from && t.dueDate <= to))
```

Its own comment said "a task belongs to the window if it was open during it",
which is not what that code does. A task worked on throughout August but due
4 September was dropped from the August report **and took its logged hours
with it** — in the case that surfaced this, 90 minutes and one whole task
vanished from an employee's month.

Now `taskOverlapsWindow` applies the same overlap test the leave and WFH
filters use. An absent start or due date is unbounded on that side, so a task
with neither is always open.

### Logged minutes are windowed too

The summary previously summed each task's `totalMinutes`, which is its
**lifetime** total. A task spanning two months reported all of its hours
against whichever month the reader happened to open.
`minutesLoggedInWindow` sums only the time entries whose `workDate` falls
inside the window.

Both rules are exported functions rather than inline filters, so they can be
named, tested, and cited — the report is used to assess a person's month, and
an unnamed inline predicate is not a rule anyone can check.

---

## What is deliberately not computed

**No combined performance rating.** Attendance %, punctuality %, hours worked
and task completion are shown as four separate figures. The PRD defines no
formula weighting them into a single number, and a single number carries HR
consequences, so none is invented (OQ-15, open with DENDO). The UI says so on
the screen rather than leaving the reader to wonder.

**Attendance percentage denominator** excludes holidays, weekly offs and
approved leave from the expected days, so an authorised absence never lowers
the figure. `HALF_DAY` counts as 0.5 attended. This is reasonable but is *not*
a PRD rule — logged as OQ-16, assumed and awaiting confirmation.

**No stored reports.** Generated on demand, never archived (D55). A stored
copy is a second set of employee data to secure, and one that can disagree
with the live screen.

---

## Two display fixes applied on merge

**"Working days" was missing** from the monthly table though PRD §117 lists
it. The value already existed as the denominator of the attendance percentage;
it was simply not shown. `expectedDays()` is now exported and used by both, so
the column and the percentage cannot drift apart — and a reader can check the
percentage rather than having to trust it.

**Permission times rendered as "1970-".** Postgres `time` columns come back
from Prisma as `1970-01-01T14:00:00.000Z`, and the report sliced the first five
characters. `formatClockTime()` reads the time out of the string instead.
It deliberately does *not* format in a timezone: the stored value is already a
literal clock time, so converting it would shift 14:00 to 19:30 and invent a
change nobody made.

---

## Pagination cap

`MAX_PAGES = 20` per source endpoint. A runaway loop would hammer the API, so
the cap is explicit and the report **tells the reader when it bit** rather than
handing over a silently short list. Silent truncation in a report used for
assessment would be worse than no report.
