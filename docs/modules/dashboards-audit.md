# Module — Dashboards & Audit Trail

**Status:** implemented and tested (33 tests) · **PRD:** §91, §92, §96, §130
**Code:** `src/dashboard/`, `src/audit/` · **Tests:** `tests/dashboard.test.ts`

Closes out the backend.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/dashboard/me` | **employee only** |
| GET | `/dashboard` | any admin, department-scoped |
| GET | `/dashboard/attendance-trend` | any admin, department-scoped |
| GET | `/audit-logs` | **Super Admin only** |

Each dashboard is **one call** returning everything the screen needs. A client
firing six requests on load is slower on mobile and makes the screen depend on
six separate failure modes.

---

## Employee dashboard (PRD §92)

Today's shift and attendance, Casual Leave balance, open task count, unread
notifications, and upcoming non-working days.

Plus `nextAction` — `CHECK_IN` · `BREAK_IN` · `CHECK_OUT` · `NONE` — which tells
the app what its primary button should do. Decided **server-side** so the mobile
app does not re-implement the punch state machine and drift from it. Tested
across a full day: check in → break out → break in → check out.

---

## Admin dashboard (PRD §91)

Headcount, today's attendance split, pending approvals by type, unresolved
attendance flags, and open queries.

**Department Admins are scoped to their own department**, and confidential
queries are excluded from their count — a total that includes rows they cannot
open would itself leak information.

`pendingApprovals.actionableByYou` is `false` for a Department Admin. They can
see the numbers, but cannot approve any of them (D30), so the UI should not
present them as a to-do list.

### The unconfigured-calendar warning (D25)

The dashboard checks the current and next month and warns when Saturday off-days
have not been set:

```json
{ "code": "WORK_CALENDAR_UNCONFIGURED",
  "message": "Saturday off-days have not been set for 2026-09. All Saturdays are treated as working days." }
```

Not an error — an unconfigured month simply treats every Saturday as working —
but almost always an oversight, and one that silently changes leave charging.
This is where D25's "never silently wrong" promise is actually kept.

---

## Audit trail (PRD §96, §130)

Read-only, Super Admin only, paginated. Filters: actor, action **prefix**
(`action=leave.` finds every leave action), entity type, entity id, date range.

**There is no create, update, or delete route** — verified by test, because a
trail the recorded parties can edit is not a trail. Records are written only by
`recordAudit` inside the transaction that made the change, and the application
database role should hold `INSERT`/`SELECT` on this table alone (see
[DATABASE.md](../DATABASE.md) §3).

Actor name and email are snapshotted, so entries stay attributable after an
admin account is removed (PRD §95).

---

## Dashboard sections (PRD §91)

Beyond the counts, `/dashboard` carries five aggregates, gathered in the same
pass so the screen stays **one call**:

| Section | What it answers |
|---|---|
| `leaveSummary` | approved days this month by type, pending, on leave today, CL balance |
| `performanceSummary` | tasks by status, completed this month, hours logged, awaiting review |
| `alerts` | what needs a look today |
| `upcomingEvents` | holidays, non-working Saturdays, and company events, next 30 days |
| `recentActivity` | latest requests, queries, and reviews |

**`totalCasualBalance` may be negative.** It is summed from the append-only
ledger, never a stored counter (D11), and an admin is permitted to approve a
CASUAL request beyond the balance (D22). Clamping it at zero would hide a
deliberate management decision.

**`awaitingReview` means completed but still unlocked.** The first review locks
a task (PRD §74), so an unlocked completed task is one nobody has looked at.

### Alerts

`ABSENT_TODAY` · `MISSING_CHECKOUT` · `UNRESOLVED_FLAGS` · `STALE_APPROVALS` ·
`NO_SHIFT_ASSIGNED` · `LATE_TODAY`.

**Only non-zero conditions are returned.** A list padded with "0 unresolved
flags" trains admins to skim past it, which is the one thing an alert list must
not do — verified by test.

Each carries `actionable`, false for a Department Admin on items only HR or
Super Admin can act on (D30, D50). Same reasoning as
`pendingApprovals.actionableByYou`: they see the number, they cannot clear it,
and the panel should not imply otherwise.

`ABSENT_TODAY` is meaningful because ABSENT rows are written only for
**unexplained** working days (D46) — approved leave produces a LEAVE row — so
the count is genuinely unaccounted for. `NO_SHIFT_ASSIGNED` catches an active
employee with no shift covering today, who cannot check in at all and would
otherwise surface tomorrow as an unexplained absence.

### Recent activity

Built from **domain records, not the audit log**. The trail is Super Admin only
(PRD §96), so sourcing the feed from it would either leak it to HR and
Department Admins or leave the panel permanently empty for them. Every row is
one they can already open, and a Department Admin's confidential queries are
excluded (D8, PRD §85).

---

## Attendance trend (dashboard chart)

`GET /dashboard/attendance-trend?month=YYYY-MM` — per-day counts by outcome,
plus monthly totals and an attendance rate.

**Its own endpoint, deliberately.** The month is switchable; folding it into
`/dashboard` would refetch headcount, approvals, alerts, and activity every time
an admin steps back a month, none of which changed.

**Every day of the month is returned, non-working days included and flagged.**
Dropping them would leave a gap the chart reads as missing data, when in fact
nobody was expected in — such days carry no attendance rows at all (D46), so
their counts are genuinely zero.

Aggregated with two `groupBy` queries rather than one per day: 31 round-trips to
answer what two settle.

`attendanceRate` is attended days over working days × **current** headcount, so
it is approximate for a month with joiners or leavers. It is named a rate, and
the panel says so under the chart, rather than presenting an unexplained
percentage.

### The chart itself

Drawn as plain SVG in `apps/admin/src/components/charts.tsx` — **no chart
library added**. The series palette was validated for lightness band, chroma,
colourblind separation, normal-vision separation, and contrast against the card
surface; the amber/red pair is close enough that an untested substitution fails
deuteranopia separation, so colours there are not to be swapped by eye.

Identity never rests on colour alone: the legend spells out each series' monthly
total, the tooltip names every series, stacked segments are separated by a 2px
surface gap, and a table view of the same numbers is one click away.

The panel defines no dark-mode tokens (`index.css` has a single `:root` block),
so the palette is validated against the light surface only. A dark palette would
need its own steps and its own validation run, not an inversion of these.
