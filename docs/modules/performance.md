# Module — Performance Tracker

**Status:** implemented and tested (18 tests) · **PRD:** §68–§75
**Code:** `src/performance/` · **Tests:** `tests/performance.test.ts`

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/tasks` · `/tasks/:id` | scoped: employee own · Dept Admin department · HR/Super all |
| POST | `/tasks` | **employee only** |
| PATCH | `/tasks/:id` | employee (own, unlocked) |
| POST | `/tasks/:id/subtasks` · `/time-entries` | employee (own, unlocked) |
| PATCH | `/tasks/subtasks/:id` | employee (own, unlocked) |
| POST | `/tasks/:id/reviews` | **any admin**, scoped |

---

## The shape of the workflow

Work is assigned verbally; the **employee** enters the task (PRD §68). There is
deliberately no admin-side create route — administrators do not open tasks on
someone's behalf.

```text
Employee creates task → subtasks → status → hours
                                              ↓
                              Admin reviews and gives feedback
                                              ↓
                                       Task locks
```

Review is the **one write a Department Admin has** (PRD §24, §75), which makes
this the module where their department scope matters most.

---

## Locking (PRD §74)

The **first** review sets `isLocked` — in the *same transaction* as the review
row is written. Without that there is a window where an employee could edit
between the two writes, and the feedback would describe work that no longer
exists.

Locking **cascades**: subtasks and time entries are refused too, with
`409 TASK_LOCKED`. Locking only the parent row would leave the described work
mutable underneath the feedback.

The employee keeps **read** access to the task and its feedback — only
modification stops. There is no unlock endpoint; PRD §74 permits one only
through "an explicitly approved future workflow".

Later reviews **append**. Reviews accumulate as history rather than replacing
one another, and the task stays locked.

---

## Multi-day tasks (PRD §71, §72)

A task spanning days stays **one logical task**. Effort is recorded as
`TaskTimeEntry` rows attributed to a work date, and `totalMinutes` rolls them
up. Tested by logging three days against one task and asserting exactly one task
row exists — not three daily copies.

Minutes are capped at 1440: beyond a day's worth is a typo, not a long day.

`completedAt` is stamped when the status becomes `COMPLETED` and cleared if the
task reopens, so "when did this finish" survives a later status change.

---

## Creation date (D73)

Every task response carries `createdAt` — when the employee entered it. The
Admin Panel shows it as a **Created** column on the Performance list and beside
the logged hours on the task detail page, formatted in `Asia/Kolkata` like
every other date in the panel. The employee app does not show it.

---

## Visibility

| Caller | Sees |
|---|---|
| Employee | own tasks only |
| Department Admin | their department |
| HR / Super Admin | organisation-wide |

A Department Admin reviewing another department's task gets **404** — not 403,
which would confirm the task exists. Verified that nothing is written and the
task stays unlocked for its owner.

---

## Not built here

- **Notification on feedback** (PRD §86) — Notifications module.
- **Performance dashboards / statistics** — Dashboards module.
- No unlock workflow, by design.
