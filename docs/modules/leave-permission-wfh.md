# Module — Leave, Permission, WFH & Working Calendar

**Status:** implemented and tested (41 tests) · **PRD:** §52–§67, §100
**Code:** `src/leave/`, `src/work-calendar/` · **Tests:** `tests/leave.test.ts`

Holds the arithmetic that decides what employees are owed.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/leaves/balance` | employee (own, `?employeeId=` ignored) · admin (`?employeeId=` **required**) |
| PATCH | `/leaves/balance/:employeeId` | Super, HR (D58) |
| GET/POST | `/leaves` | list scoped; submit is employee-only |
| POST | `/leaves/:id/decision` | Super, HR |
| POST | `/leaves/:id/cancel` | employee (own) |
| GET/POST | `/permissions`, `/wfh` | same shape; `?status=` filters (fixed 2026-10-15) |
| POST | `/{permissions,wfh}/:id/decision` | Super, HR |
| GET | `/work-calendar/rules` · `/months/:month` | any authenticated |
| PUT | `/work-calendar/months/:month/saturday-offs` | Super, HR |
| POST/DELETE | `/work-calendar/exceptions` | Super, HR |

---

## Working calendar (D13, D14, D19, D25)

Six-day week, Sunday off. Which Saturdays are non-working is set **per month as
explicit dates**, never an ordinal rule — "2nd and 4th Saturday" would assume
every month has the same shape and break on a five-Saturday month. August 2026
has five Saturdays and needs no special case; it is simply a longer list.

`PUT .../saturday-offs` **replaces** the month's list, so the admin screen is
"tick the Saturdays that are off, save" with no separate delete flow, and the
operation is safely repeatable.

`MonthCalendarConfig` records that a month was configured. Without it there is
no way to distinguish "no Saturdays are off" from "nobody has set this month
up" — both look like zero rows. An unconfigured month defaults to all Saturdays
working (D25) and reports `isConfigured: false` so the dashboard can warn.

`resolveWorkingDays()` answers a whole range in **two queries**, not one per
day — a month-long request would otherwise cost 30 round-trips.

---

## A day off for one person — comp-off (D77)

Decided 2026-10-15. Somebody works a non-working day; HR decides which day they
take instead and declares it off **for them**, while the rest of the office
works it.

`WorkingDayException` could not carry this: its `date` is unique, one row per
date for everyone. `EmployeeDayOff` is its own table, and
`resolveWorkingDays(from, to, employeeId?)` lays a person's days off over the
organisation's calendar.

**Everything that charges or marks an employee's days must pass the id**, or
the day is taken twice — charged as leave *and* marked absent:

| Caller | Passes the id |
|---|---|
| `computeLeaveDays` → charging | yes, so a comp-off inside a range is not charged |
| Leave and WFH approval → attendance rows | yes, so no row is written for it |
| The absence job | excludes anyone granted that date, via a relation filter |
| The month view | **no** — that answer is the organisation's, and must not depend on one person's day off |

No earned-credit tracking and no balance: HR's decision is the record.
Granting is bulk and all-or-nothing. Revoking is refused once the date has
arrived, because the register was written on that basis — the same reasoning as
the cancellation cut-off.

---

## Charging (D20, D43)

`days` counts **working days only**; `calendarDays` stores the full span
alongside so the difference is auditable rather than looking like a bug.

```text
Fri 14 Aug → Mon 17 Aug     calendarDays 4, days 2
  15th holiday, 16th Sunday
```

A partial day is **0.5** (D43), and must start and end on the same date — a
timed range spanning days has no defined meaning in the PRD. A partial day
falling on a non-working day costs nothing.

The client never computes this: the calendar can change between rendering the
form and the request arriving.

---

## The leave policy (revised 2026-10-20)

**A full-time employee** is credited 1 Casual and 1 Sick leave a month, capped
at 12 each for the leave year. **An intern** is credited 1 a month into a
single pool, spent as casual or sick, also capped at 12.

**The leave year runs April to March**, and on 1 April every balance is zeroed
— nothing carries forward. Before this, casual leave accrued indefinitely and
sick leave had no allowance at all (D100).

Each balance is `SUM(ledger)` for that pool — never a counter (PRD §54, D11).

### Which pool an absence spends

`bucketFor(employeeType, requestType)` answers it in one place:

| Employee | Request | Charged to |
|---|---|---|
| Full-time | Casual | Casual |
| Full-time | Sick | Sick |
| Intern | Casual **or** Sick | their single pool |
| Either | Loss of Pay | nothing — unpaid by definition |

An intern's pool is stored under `CASUAL` (D101). A third `LeaveType` would
leak into what an employee picks when applying, so the pool is the bucket and
the request says what it was for. Everywhere a person reads it, it is labelled
**"Leave"**.

| Rule | Behaviour |
|---|---|
| Max per request (§55) | > `casualLeaveMaxRequestDays` working days (default 7) → `422 CL_REQUEST_EXCEEDS_LIMIT` (D59) |
| Beyond the balance | the excess is **unpaid**, not refused — now for sick leave too |
| Approval | writes `CONSUMPTION` to the right pool, in the **same transaction** as the status change |
| Cancellation (§64) | writes a compensating `REVERSAL` **to the pool it came from** — the ledger is append-only |

### The April reset

Written as a compensating `ADJUSTMENT` per pool carrying April's
`periodMonth`, so the ledger's unique index makes a second run a no-op while
admin adjustments — which carry a null `periodMonth` — are unaffected (D102).

The annual cap is on what has been **credited**, not on the balance: leave
taken must not earn a further month's credit, and an admin's correction is
their decision, not something accrual should undo.

### Moving existing people onto it

`npm run leave:rebase` replays the policy from 1 April rather than patching
balances (D103) — zero what stood before the year, credit each month from
April or from joining, charge sick leave already approved that was never
charged. Idempotent, with `--dry-run`. **It has to be run once against
production when this ships.**

### An admin can set a balance (D58)

`PATCH /leaves/balance/:employeeId` takes the balance the admin *wants*, not
the change to apply. It takes an optional `type` naming the pool; omitted
means casual, which is what every caller meant before sick leave had one:

```json
{ "targetBalance": 9.5, "reason": "Carried over from the previous system" }
```

The server reads the current balance, appends the difference as an
`ADJUSTMENT` row carrying the reason as its note, and audits the change with
before/after under `leave.balance.adjust`. Accrual and consumption totals are
untouched, so the ledger still shows what the balance was made of before
someone corrected it.

Three guards beyond the role check:

- **An intern's sick pool** → `422 NO_SUCH_POOL`. They have one pool; a sick
  balance would be a number nothing can ever spend.

- **A target equal to the current balance** → `422 NO_BALANCE_CHANGE`. A
  zero-amount ledger row records nothing and would only add noise.
- **A terminated employee** → `422 EMPLOYEE_TERMINATED`. Their balance is
  frozen (D21), and this endpoint would otherwise be the one way to move it.

`periodMonth` is null on these rows. The unique index on
`(employeeId, type, entryType, periodMonth)` exists to make the monthly accrual
job idempotent; because Postgres treats NULLs as distinct, it does not limit an
employee to a single lifetime adjustment.

### Totals are grouped by entry type, not by sign

`balance` is every ledger row summed. `accruedTotal` and `consumedTotal` are
not: they count `ACCRUAL` and `CONSUMPTION` rows specifically, with `REVERSAL`
netted off consumption.

`consumedTotal` used to sum every *negative* amount, which was
indistinguishable from consumption for as long as leave taken was the only
debit. D58 ended that: an admin reducing a balance writes a negative
`ADJUSTMENT`, and the old rule reported it to the employee as days they had
used. A cancelled-and-refunded leave was overcounted the same way, because the
compensating `REVERSAL` was positive and therefore ignored.

The employee app shows this figure as "used" on the Leave screen, so it has to
mean leave actually taken.

### Negative balance is an explicit override (D22)

The balance can fall between submission and approval, because another request
may be approved first. Only then may an admin override:

```text
approve → 409 CL_BALANCE_INSUFFICIENT_AT_APPROVAL
approve + allowNegativeBalance:true → 200, request stamped approvedIntoNegativeBalance
```

An employee can never reach a negative balance by over-applying; submission
still blocks that, so PRD §55 stands unamended.

---

## Sick Leave & Loss of Pay

**Sick** has no maximum. Beyond one day a certificate is mandatory (§57) and
submission is **blocked**, not warned (§122) — enforced in the service and again
by `sick_leave_certificate_chk`. It never touches the CL ledger.

**Loss of Pay** (D26, D29) is a leave type in its own right: no balance, no
maximum, reason required, no ledger entry — an LOP day is not a CL day. The
employee finds the section themselves; nothing auto-suggests it.

**A Casual Leave request the balance cannot cover is no longer refused**
(revised 2026-09-21, confirmed as D68 on 2026-10-06). An absence is one event, so five days against a balance
of three stays ONE request: `unpaidDays` records the shortfall, the ledger is
charged only the covered part, and the rest is loss of pay. Splitting it into
two requests was rejected — they could be approved and rejected separately and
leave the employee absent with no approved leave, and cancellation is
whole-request only.

The split is computed at submission so the employee is told what they are
agreeing to, and **recomputed at approval**, because the balance moves between
the two. `CL_INSUFFICIENT_BALANCE` and `CL_BALANCE_INSUFFICIENT_AT_APPROVAL` are
therefore gone. An admin may still pay the whole absence into a negative
balance, but it is now a choice made up front rather than a way past an error,
and it is still flagged on the request (D22).

**Cancelling refunds what was charged, not what was requested.** The reversal
equals this request's `CONSUMPTION` rows in the ledger. A partly unpaid leave
gives back only its paid days, a wholly unpaid one gives back nothing (and
writes no reversal), and one paid in full into a negative balance gives back
the full amount. This was fixed on 2026-10-06; before then cancelling refunded
`days`, which handed unpaid days back as paid balance.

---

## Approval writes attendance (D44)

Approving leave or WFH marks the covered **working** days: `LEAVE`, `HALF_DAY`
for a partial day (D23), or `WFH`. So an approved absence never reads as an
unexplained gap.

**A day the employee actually worked is never overwritten** — if a check-in
exists, the punch is the truth. Cancellation removes only rows this approval
created, never one carrying a real punch.

---

## Cancellation is whole-request only

There is deliberately **no PATCH endpoint** for any request. Shortening means
cancel and re-apply (PRD §61, §64, §65) — tested by asserting the PATCH route
404s. Overlapping requests are refused while one is live.

### An approved request cannot be cancelled once it has started (D70)

Decided 2026-10-10. Cancellation had no date check at all, so an employee could
take an approved leave and cancel it afterwards — which wrote the `REVERSAL`,
handing the Casual Leave back, and deleted the `LEAVE` rows from the register.

| Request status | First day | Cancel |
|---|---|---|
| `PENDING` | any | allowed — nothing was charged or written for it |
| `APPROVED` | tomorrow or later | allowed |
| `APPROVED` | today or earlier | `409 REQUEST_ALREADY_STARTED` |

"Today" is the business date in `Asia/Kolkata` (D15), not the server's UTC
date, which is still yesterday until 05:30 IST. The first day is `fromDate`
for leave and WFH and `date` for permission.

`assertNotStarted` in `leave.service.ts` is the single implementation, used by
all three cancel routes so they cannot drift apart. The boundary is tested on
the function with an explicit clock; the API tests use a leave in the past and
assert that the status, the balance and the attendance rows are all untouched
by the refused attempt.

The employee app does not offer **Cancel request** on an approved request that
has started (`canCancelRequest` in `src/lib/dates.ts`). That is a courtesy —
an older app build still shows the button and receives the server's message.

There is no admin-side cancel. A started leave that needs correcting is an HR
matter, and how HR does that has not been defined.

---

## A filter that was accepted and ignored

The Admin Panel's status filter worked on leave and did nothing on permission
and work from home. Both routes validated bare pagination, and `validate`
replaces the query with the **parsed** value — so `?status=APPROVED` was
stripped before the service saw it. The services had supported `status` all
along; only the schema never mentioned it, so the filter silently returned
everything.

Fixed 2026-10-15 with `listRequestSchema`, which declares exactly `status` and
nothing more: a filter the service ignores would recreate the same silence.
The tests assert the list is **narrowed**, not merely that the parameter is
accepted — accepting and ignoring it is precisely what the bug did.

Worth remembering generally: on this codebase an undeclared query parameter is
not an error, it vanishes. A filter that appears to do nothing is usually a
schema that does not mention it.

---

## Not built here

- **Notifications** on decisions (PRD §86) — Notifications module.
- **`ABSENT` finalisation** — the nightly job that marks unexplained working
  days. This module writes the explained ones.
- **Certificate upload** — `medicalCertificateFileId` is validated as a UUID but
  the Files module does not exist yet, so nothing yet enforces that the file
  exists or is readable by the reviewer.
