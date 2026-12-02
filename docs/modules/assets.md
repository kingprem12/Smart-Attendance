# Module — Assets

**Status:** implemented and tested (38 backend tests, 29 web tests) · **PRD:** §117c
**Code:** `src/assets/`, `apps/admin/src/features/assets/`,
`apps/admin/src/pages/AssetsPage.tsx`, `apps/admin/src/employee/pages/AssetsPage.tsx`,
the Assets-held card on `EmployeeDetailPage` · **Tests:** `tests/assets.test.ts`,
`src/pages/__tests__/AssetsPage.test.tsx`, `src/employee/__tests__/AssetsPage.test.tsx`

Built 2026-10-16. What DENDO owns, and who is holding it.

---

## One register, two kinds of thing

Laptops, phones, SIMs and keys sit beside tool logins and mailboxes. `kind`
separates them and `identifier` holds the serial of a physical item or the
login of a digital one — one column, because it answers the same question:
which particular thing is this (D94).

The **tag** is DENDO's own and is what identifies an asset: required, unique,
and case-insensitive so `DEN-001` and `den-001` cannot both exist. A serial is
optional, because a SIM card has none.

Software licences with renewal reminders are out of scope.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/assets` | any admin — a Department Admin sees only what their team holds |
| POST | `/assets` | Super, HR |
| GET | `/assets/{id}` | any admin, scoped; includes every hand it passed through |
| PATCH/DELETE | `/assets/{id}` | Super, HR |
| POST | `/assets/{id}/assign` | Super, HR |
| POST | `/assets/{id}/return` | Super, HR |
| POST | `/assets/{id}/retire` | Super, HR |
| GET | `/assets/employees/{employeeId}` | Super, HR; a Department Admin for their own team; an employee for themselves |
| GET | `/assets/me` | **employee only** |
| POST | `/assets/assignments/{id}/acknowledge` | **employee only**, their own |

---

## Rules enforced

### One holder at a time

Assigning an asset that is already out is `ASSET_ALREADY_ASSIGNED`. Two open
rows would mean nobody knows who actually has it.

### It cannot be handed to somebody who has left

`EMPLOYEE_TERMINATED`.

### The condition that comes back sticks

Returning with `DAMAGED` makes the asset damaged from then on — nobody has to
remember to edit it separately.

### A return closes, never deletes

The assignment row is stamped, so the register answers who held what and when,
years later (D95). The same temporal shape as the department and shift
assignments.

### Only the employee confirms receipt

Not HR, not a Super Admin (D96). An admin attempting it is refused, and another
employee gets a 404. The acknowledgement is the record that matters when
something cannot be found, and one an admin could set is worth nothing.

A missing confirmation is shown rather than hidden: the register marks it, and
so does the leaving checklist.

### Retire, don't delete

An asset with history is refused deletion (`ASSET_HAS_HISTORY`) and retired
instead, with a reason (D97). One still in somebody's hands cannot be retired
(`ASSET_STILL_ASSIGNED`), or the register would show nobody responsible for
something still out there. A retired asset cannot be assigned.

### Dates are checked

A return dated before the hand-over is `RETURNED_BEFORE_ASSIGNED`.

---

## The leaving checklist

The employee's own page carries an **Assets held** card: what they still have,
and which items they never confirmed receiving. The termination dialog says
plainly that assets are **not** returned automatically.

Termination is not blocked by outstanding equipment (D98) — blocking it would
mean somebody who has already left cannot be marked as having left.

---

## Who sees what

A Department Admin reads what their own team holds — read-only, no controls,
and not the pool of unassigned equipment (D99). That is looser than payroll and
reimbursement, which they cannot see at all: a laptop is not sensitive the way
a salary is, and knowing who on your team has one is useful when somebody
leaves.

---

## Open question

None open. All five questions this module started with are answered in
BACKLOG.md.

---

## Not built here

- **No warranty expiry.** Considered and left out by DENDO.
- **No licence renewal reminders.** Out of scope from the start.
- **No bulk import.** Assets are registered one at a time.
- **No depreciation.** Purchase date and cost are recorded; nothing is computed
  from them.
