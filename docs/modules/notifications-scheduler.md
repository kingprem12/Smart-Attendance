# Module — Notifications & Scheduler

**Status:** implemented and tested (26 tests) · **PRD:** §39, §53, §86–§88; D16
**Code:** `src/notifications/`, `src/scheduler/` · **Tests:** `tests/scheduler.test.ts`

Closes the `ABSENT` gap left open by the Attendance module, and gives the
retention purge and CL accrual an actual schedule.

---

## Notifications

| Method | Path | Who |
|---|---|---|
| GET | `/notifications` | employee **and admin** (D32), own only |
| POST | `/notifications/read` | own, `{ids}` or `{all:true}` |
| POST | `/notifications/device-tokens` | **employee only** — admins are on the web |

Emitted on every decision (PRD §86): leave, permission, WFH, attendance
correction, and performance feedback. Each is written **in the same transaction
as the decision** — a decision the employee is never told about is worse than no
decision.

### FCM is not wired, and is not faked

Push delivery is stubbed in `dispatcher.ts`. No Firebase service account exists
and none should be created before DENDO owns the project. The stub logs what it
would send and returns.

This is honest rather than incomplete: the **stored notification is the record
of truth** (PRD §88), so in-app notification history is fully working today.
Only the push is pending, and `dispatchPush` is the single function to fill in.

Pushes are fire-and-forget — a delivery failure must never roll back the
decision that triggered it.

---

## Scheduled jobs

| Job | Schedule (IST) | Purpose |
|---|---|---|
| `casualLeaveAccrual` | `05 00 1 * *` | +1.00 CL per active employee (PRD §53) |
| `forgottenCheckout` | every 15 min | remind, one hour after shift end (PRD §39, §87) |

**Overnight shifts.** "One hour after the end" is measured from the start of the
record's `workDate`. A 22:00–06:00 end counts as 06:00 the *next* day, and now
counts as whole days since `workDate` plus the current minute. The midnight
crossing is counted once. Until 2026-10-06 it was counted twice, which flagged
and notified night workers at about 00:15, mid-shift. `tests/scheduler.test.ts`
pins this.

| `attendanceFinalisation` | 01:00 daily | mark yesterday's unexplained days `ABSENT` |
| `certificatePurge` | 02:00 daily | retention purge (D28) |

Every expression runs in **Asia/Kolkata** (D15): a start-of-month job must fire
at midnight in Kolkata, not wherever the server happens to run.

A failing job logs and returns — it never takes the API process down.

### Concurrency needs two guards, not one

`withJobLock` holds **both** an in-process set and a Postgres advisory lock:

- The **advisory lock** covers overlap across instances — once the API runs on
  more than one node, every node's cron fires the same job.
- The **in-process set** covers overlap within one instance. node-cron fires on
  schedule whether or not the previous run finished, so a slow job would
  otherwise overlap itself.

The advisory lock cannot do the second job. Advisory locks are held by the
**session** and are re-entrant: the same connection re-acquires a lock it
already holds and gets `true`. Prisma pools connections, so whether two
same-process runs even share a session is non-deterministic. A test caught this
— the naive single-lock version let a nested run straight through.

---

## Idempotency

Every job is safe to re-run; a missed firing, a retry, or a manual invocation
must not corrupt anything.

- **Accrual** — the unique index on `(employeeId, type, entryType, periodMonth)`
  means a second run this month inserts nothing.
- **Reminder** — the `FORGOT_CHECK_OUT` flag doubles as the guard: one per
  attendance record, so a later run does not re-notify.
- **Finalisation** — only creates rows where none exist.
- **Purge** — `purgedAt` marks what is done.

---

## `ABSENT` and why non-working days get no row (D46)

Finalisation runs over **yesterday**, never today: a day still in progress has
no unexplained absence, only an unfinished one.

A day is `ABSENT` when it was a working day (D13/D14), the employee had a shift
assigned, and no attendance row exists. Approved leave and WFH already wrote
their rows on approval (D44), so whatever is still missing is genuinely
unaccounted for.

**Non-working days get no row at all.** Writing `WEEKLY_OFF`/`HOLIDAY` for every
employee every Sunday would add ~60 rows per employee per year carrying no
information the working calendar does not already hold. The register derives
those days from the calendar instead. The enum values remain for manual use.

---

## Not built here

- **FCM delivery** — pending DENDO's Firebase project.
- **`FORGOT_CHECK_IN` flags** — distinguishing "forgot to punch" from "absent"
  is the employee's claim, made through a correction request (PRD §37).
