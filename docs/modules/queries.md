# Module — Employee Queries & Feedback

**Status:** implemented and tested (22 tests) · **PRD:** §76–§85, §105
**Code:** `src/queries/` · **Tests:** `tests/queries.test.ts`

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/queries` · `/queries/:id` | scoped (see below) |
| POST | `/queries` | **employee only** |
| POST | `/queries/:id/messages` | employee or admin, within scope |
| PATCH | `/queries/:id/status` | admin, within scope |
| POST | `/queries/:id/reopen-requests` | employee (own) |
| POST | `/queries/reopen-requests/:id/decision` | admin, within scope |

The reopen-decision route is declared **before** the `/:queryId` routes: Express
matches in order, so a literal segment must precede the parameter that would
otherwise swallow it.

---

## Visibility

| Caller | Sees |
|---|---|
| Employee | own queries, including their own confidential ones |
| Department Admin | own department, **non-confidential only** |
| HR Admin / Super Admin | everything |

Scope is a `WHERE` fragment, not a post-fetch filter — a confidential query is
never loaded for someone not entitled to it (PRD §107).

**A Department Admin cannot reach a confidential query by any route.** Tested
against list, direct fetch, status change, and messages; all return **404**, not
403, because a 403 would confirm the query exists. Passing
`?isConfidential=true` does not help either: the scope wins over the filter.

Department matching uses the **snapshot** taken at submission, so transferring an
employee afterwards does not move their old queries into a different admin's
queue (PRD §98). Tested by transferring an employee and asserting the query
stays with the original department.

Confidential queries are also kept out of Department Admins' **notification
feed** — visibility that leaks through a notification is still a leak.

---

## Status lifecycle (PRD §78–§82)

```text
PENDING → IN_REVIEW → RESOLVED → CLOSED
```

Any other transition returns `409 INVALID_STATUS_TRANSITION` — skipping a step
and moving backwards are both refused. `RESOLVED → IN_REVIEW` happens only
through an approved reopen request.

---

## Replying is not reopening (PRD §83)

An employee replying to a **resolved** query does **not** reopen it. The message
is recorded, the status stays `RESOLVED`. Reopening requires an explicit request
with a reason, which an admin approves or rejects:

- **Approve** → `RESOLVED` becomes `IN_REVIEW`, `resolvedAt` cleared
- **Reject** → stays `RESOLVED`

Either way the employee is notified, with the rejection reason when supplied.
Only one reopen request may be pending at a time, and a decision cannot be made
twice.

A `CLOSED` query accepts no further messages.

---

## Not built here

- **Query categories or priority** — the OpenAPI spec mentions filtering by
  them (TECH_STACK §80) but the PRD defines neither, so nothing was invented.
- **Assignment to a specific admin** — `handlingAdminId` records whoever last
  acted, but there is no claim/assign workflow; the PRD describes none.
