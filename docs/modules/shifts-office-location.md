# Module — Shifts & Office Location

**Status:** implemented and tested (21 tests) · **PRD:** §29–§34, §47–§51
**Code:** `src/shifts/`, `src/office-locations/` · **Tests:** `tests/shifts.test.ts`

Everything Attendance depends on. Both are fully dynamic and admin-managed —
no shift name, time, coordinate, or radius is a constant in code.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/shifts` | any authenticated (employees see their own shift) |
| POST/PATCH | `/shifts`, `/shifts/:id` | Super, HR |
| DELETE | `/shifts/:id` | Super, HR — deactivated shifts only (D71) |
| GET | `/shift-assignments` | any admin |
| POST | `/shift-assignments` | Super, HR |
| GET | `/office-locations` | any admin |
| POST/PATCH | `/office-locations`, `/:id` | **Super only** (PRD §33) |
| POST | `/office-locations/:id/activate` | **Super only** |

---

## Rules enforced

### `isOvernight` is derived, never accepted

A shift is overnight when `endMinute <= startMinute` (22:00 → 06:00). The server
computes it on create *and* recomputes it on edit; a client sending
`isOvernight: false` on a night shift is ignored.

This is not cosmetic. Attendance uses the flag to decide which **business date**
a punch belongs to (D4), so a client able to set it could place attendance on the
wrong day.

### Shift assignments must not overlap (PRD §48–§50)

Attendance resolves "the shift applicable to this work date". Two candidates
would make that ambiguous, and late/early evaluation non-deterministic — so
overlapping ranges for one employee are refused with
`409 SHIFT_ASSIGNMENT_OVERLAP`, naming the employees and the conflicting shift.

An assignment with `effectiveTo: null` is open-ended and overlaps everything
after it. To rotate someone onto a new shift, end the current assignment first.

**Rotation needs no rotation engine** (PRD §50) — it is consecutive date ranges:

```text
DEN-0001  Morning  2026-09-01 → 2026-09-07
DEN-0001  Night    2026-09-08 → 2026-09-14
```

Assignment is **bulk and atomic**: one shift, many employees. If any employee in
the batch is terminated or the shift is inactive, nothing is written for anyone.

`resolveShiftForDate(employeeId, workDate)` is the single implementation of the
lookup, and returns `null` when no assignment covers the date.

### Editing never rewrites history

Changing a shift's times or grace period, or moving the office, does **not**
recalculate past attendance: each `Attendance` row carries its own snapshot of
the shift times, grace period, coordinates, radius, and computed distance
(PRD §30, §32, §58, §98). Edits apply to attendance recorded from then on.

### Deleting a deactivated shift (D71, PRD §47)

Decided 2026-10-10. Retired shifts stayed on the Shifts page for good, and
their names stayed taken.

`DELETE /shifts/:id` is accepted **only for an inactive shift**; an active one
returns `409 SHIFT_STILL_ACTIVE`. Deactivation is where the "nobody is still
rostered to it" guard lives (OQ-14), so requiring it first means a shift people
are checking in against cannot be deleted from under them.

**The row is not removed.** It is stamped `deletedAt`, because past
`ShiftAssignment` rows reference it (`onDelete: Restrict`) and PRD §49 forbids
overwriting historical assignments. What the admin sees:

- the shift is gone from `GET /shifts`, the Shifts page and every picker
- editing it, deleting it again, or assigning it returns not-found
- its name is free for a new shift — `Shift.name` is unique only among
  non-deleted shifts, through the partial index `shift_name_live_unique_idx`
- the roster and attendance history still name it

The deletion is audited as `shift.delete`. There is no undelete.

### Exactly one active office location (PRD §31)

The **first** location created becomes active, since attendance cannot function
without one. Later ones are created inactive and activated explicitly.
Activation deactivates the previous row in the same transaction — deactivate
first, or the `office_location_single_active_idx` partial unique index would
abort mid-transaction.

Re-activating the current location returns `409 ALREADY_ACTIVE`.

Coordinates are bounded (±90 / ±180) and radius is 10–5000 m. Those are advisory
bounds on a configurable value: below ~50 m ordinary GPS error would reject
employees standing in the office, and a very wide geofence is meaningless.

---

## Open question

None open. OQ-14 was resolved on 2026-08-22 (D49): deactivating a shift is
refused with `SHIFT_HAS_ACTIVE_ASSIGNMENTS` while active employees are rostered
to it now or in future; past assignments never block it.

---

## Not built here

Attendance itself — check-in/out, geofence evaluation, `workDate` resolution,
breaks, and flags — is the next module and consumes everything above.
