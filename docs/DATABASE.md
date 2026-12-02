# DENDO PEOPLE — Database Guide

The patterns in the schema, why they exist, and how to change it safely.

Schema: `apps/backend/prisma/schema.prisma` · Migrations:
`apps/backend/prisma/migrations/`

---

## 1. The one rule everything else follows

**Changing current configuration must never rewrite history** (PRD §98, §106).

An attendance record from March must still explain itself in September, after
the office has moved, the employee has changed department, and the shift has been
edited. Three mechanisms deliver this:

### Temporal rows

`EmployeeDepartmentAssignment` and `ShiftAssignment` carry
`effectiveFrom` / `effectiveTo`. The current value is the row with
`effectiveTo IS NULL`.

**`Employee` has no `departmentId` column, and that is deliberate.** A mutable
foreign key would silently rewrite every historical report the moment somebody
transferred. A transfer closes the open row and opens a new one:

```text
Asha, Tech,      2026-02-01 → 2026-05-31   (closed by the transfer)
Asha, Marketing, 2026-06-01 → null          (current)
```

Enforced by a partial unique index — at most one open assignment per employee.

### Value snapshots

`Attendance` copies the shift name, start/end minutes, grace period, office
coordinates, radius, and computed distance onto the row at punch time. These
columns are written once and **never recomputed**. They are what lets an admin
see *why* a punch was accepted under rules that have since changed.

### Actor snapshots

`AuditLog` stores `actorNameSnapshot` / `actorEmailSnapshot` beside the FK, and
holds **no foreign key to `Employee`** — so a permanent deletion cannot cascade
away the record of itself (PRD §95, §11).

---

## 2. Ledgers, not counters

Casual Leave balance is `SUM(LeaveLedgerEntry.amount)`. There is deliberately no
balance column.

A counter can drift, be double-written, or be reset by a well-meaning job — and
PRD §54 specifically requires that unused CL is never incorrectly reset. A ledger
cannot be reset without leaving evidence.

- `ACCRUAL` +1.00 monthly from the joining month, unprorated (D3), interns
  included (D31).
- `CONSUMPTION` negative, written in the same transaction as leave approval.
- `REVERSAL` compensating entry when an approved request is cancelled.
- **The balance may go negative** (D22). No constraint forbids it and the accrual
  job must never "repair" it — a negative balance is a management decision.

Idempotency comes from `@@unique([employeeId, type, entryType, periodMonth])`:
a retried or double-fired accrual job cannot double-credit.

---

## 3. Invariants that live in SQL, not Prisma

Prisma cannot express partial unique indexes or check constraints, so these live
as raw SQL **inside the migrations** — not in a separate script that could be
skipped in another environment.

| Constraint | Enforces |
|---|---|
| `employee_open_department_idx` | one open department assignment per employee |
| `office_location_single_active_idx` | exactly one active office location (PRD §31) |
| `work_week_rule_open_idx` | one open baseline rule per weekday |
| `employee_email_active_unique_idx` | email unique among **non-terminated** employees (D38) |
| `admin_department_scope_chk` | Department Admin has a department; others do not |
| `shift_minute_range_chk` | shift times are 0–1439 |
| `leave_date_order_chk`, `wfh_date_order_chk` | ranges point forward |
| `sick_leave_certificate_chk` | sick leave > 1 day needs a certificate (PRD §57) |
| `working_day_exception_chk` | exception type and its boolean agree |
| `refresh_token_subject_chk` | a token belongs to exactly one subject |
| `notification_recipient_chk` | a notification has exactly one recipient |
| `LoginThrottle` (table) | failed sign-in counts per address and per account; incremented in one atomic statement (D75) |
| `shift_name_live_unique_idx` | shift name unique among shifts that have **not been deleted** (D71) |
| `employee_code_seq` | `DEN-####`, never reused after deletion (D27) |

Each is negative-tested — see §5.

**Why belt and braces?** `sick_leave_certificate_chk` duplicates a service-layer
check on purpose. The service protects the API; the constraint protects the
*data*, including against a migration, a script, or a future bug that bypasses
the service.

---

## 4. Changing the schema

```bash
cd apps/backend
# 1. Edit prisma/schema.prisma
npx prisma migrate dev --name what_changed --create-only   # generate, don't apply
# 2. Append any raw SQL (partial indexes, CHECK constraints) to that same file
npx prisma migrate dev                                      # apply
npx prisma generate
npm test
```

Raw SQL goes **into the generated migration**, never a separate one. A
constraint in its own migration is a constraint someone can forget to run.

Never edit an applied migration. Never run `prisma db push` against anything
shared.

---

## 5. Verifying constraints actually bite

A constraint that exists but does not reject anything is worse than none,
because it reads as protection. Every constraint above was tested by attempting
the violation:

```bash
docker compose exec -T postgres psql -U dendo -d dendo_dev
```

```sql
BEGIN;
-- must fail: HR Admin cannot hold a department
INSERT INTO "Admin"(id,name,email,"passwordHash",role,"departmentId","createdAt","updatedAt")
VALUES (gen_random_uuid(),'X','x@d.com','h','HR_ADMIN',
        (SELECT id FROM "Department" LIMIT 1), now(), now());
ROLLBACK;
```

The same discipline applies to permission tests: `tests/permissions.test.ts` was
verified by reintroducing a known regression and confirming the suite failed.

---

## 6. Local database

Postgres 16 in Docker on **port 5433** (not 5432 — another stack on this machine
uses that), database `dendo_dev`, user `dendo`.

```bash
docker compose up -d
cd apps/backend && npm run db:seed     # idempotent
```

The seed writes starting values only — departments, two shifts including an
overnight one, one office location, three admins, five employees. Everything it
writes is editable from the Admin Panel afterwards; see TECHNICAL_DESIGN §5.7.


---

## `employee_blood_group_chk`

`Employee.bloodGroup` accepts only the eight ABO/Rh types, or NULL.

Enforced in the database as well as in Zod because this is the field somebody
reads in an emergency: a value of `o+ve` or `O positive` is worse than a blank,
since it looks answered. Prisma cannot express a CHECK, so it is written by
hand in `20260827050129_add_employee_blood_group`.

The field is **employee-maintained**, like the emergency contact beside it —
HR does not collect it at onboarding, and `selfUpdateSchema` is what accepts
it. An admin can read it and cannot set it; the strict admin update schema
refuses the key outright.

---

## Payroll tables (added 2026-10-15)

Four tables, in `20261015113344_payroll` and `20261015121017_payslip_letterhead`.

| Table | What it holds |
|---|---|
| `PayComponent` | The library HR builds a breakdown from. `name` unique, `type` earning or deduction, `calculation` fixed or percent-of-gross, `defaultValue` the starting figure only |
| `EmployeeSalary` | Monthly gross with history — unique on `[employeeId, effectiveFrom]`, so a revision adds a row and re-sending a date revises that row |
| `Payslip` | One per person per month (`@@unique([employeeId, month])`), `DRAFT` or `PUBLISHED` |
| `PayslipLine` | A line on a payslip. The name is a **copy**, not a reference |

### Why so much is duplicated onto `Payslip`

Everything the document states is stored on it: `employeeCodeSnapshot`,
`employeeNameSnapshot`, `departmentSnapshot`, `designationSnapshot`,
`monthlyGrossSnapshot`, `bankAccountSnapshot`, `bankNameSnapshot`,
`companyNameSnapshot`, `companyAddressSnapshot`, `footerNoteSnapshot`, and the
three totals.

A payslip is a statement about a month that has passed. Joining to the employee
to render it would mean a transfer, a rename, a pay rise or a new registered
address silently rewriting a document somebody has already been paid against.
Same guarantee as the temporal assignment tables, reached by copying rather
than by dating — see TECHNICAL_DESIGN D81.

`bankAccountSnapshot` is already masked when written (`••••4207`). The full
number is never copied onto a payslip, so a leaked PDF cannot carry it.

### Why `PayComponent` deletes for real

Unlike `Shift` (D71), a deleted pay component is a real row deletion rather
than a `deletedAt` stamp. Nothing issued points at it: `PayslipLine.name` is a
copied string, so the payslips that used a component keep their line exactly as
it was and the row has no remaining referents.

---

## Reimbursement tables (added 2026-10-16)

In `20261016033522_reimbursement` and `20261016033553_reimbursement_notification`.

| Table | What it holds |
|---|---|
| `ExpenseCategory` | What a claim can be filed under. `name` unique, `isActive` for retiring one, `displayOrder` for the picker |
| `ReimbursementClaim` | One claim: category, description, amount, date spent, bill, status, the decision and the payment |

`ReimbursementStatus` is `PENDING → APPROVED → PAID`, or `PENDING → REJECTED`,
or `PENDING → CANCELLED` when the employee withdraws it.

### The three foreign keys, and why each behaves differently

- `employeeId` **Cascade** — deleting an employee (PRD §15, which is rare and
  deliberate) takes their claims with them.
- `categoryId` **SetNull** — deleting a category must never delete a claim.
  `categoryNameSnapshot` is what the claim actually displays, so it still reads
  correctly afterwards.
- `receiptFileId` **Restrict** — the same guard a medical certificate has: a
  retention job must not be able to orphan the evidence behind a claim that was
  paid.

### Why the category name is duplicated

Same reason as a payslip line (D79, D87): a claim is a record of something that
happened. Joining to the category to display it would mean a rename
retroactively changing what a past claim says it was for.

---

## Asset tables (added 2026-10-16)

In `20261016114540_assets`.

| Table | What it holds |
|---|---|
| `Asset` | One thing DENDO owns — physical or digital. `tag` unique, `identifier` holding a serial or a login |
| `AssetAssignment` | Who held it, from when, and what came back |

### The status nobody stores

`AVAILABLE`, `ASSIGNED` and `RETIRED` are **derived**, not columns: an asset is
assigned when it has an assignment with `returnedOn` null, and retired when
`retiredAt` is set. A stored status would be a second source of truth that
could disagree with the assignments, and the assignments are the record.

### Why a return closes rather than deletes

Same guarantee as the department and shift assignments (PRD §98): the register
has to answer who held what, and when, years later. `returnedOn`,
`returnCondition` and `returnNote` stamp the row; nothing is removed.

`acknowledgedAt` on the same row is the employee's own confirmation that they
received it — the one field on this table that only the employee can set.

---

## The leave policy change (2026-10-20)

No schema change: `LeaveLedgerEntry` was already typed per `LeaveType`, so the
sick pool needed no new table. What changed is what gets written to it.

| Pool | Who has it |
|---|---|
| `CASUAL` | everybody — and for an **intern** it is their single pool, spent as casual or sick |
| `SICK` | full-time employees only |

An intern's sick request therefore writes a `CASUAL` row whose
`leaveRequestId` points at a SICK request. The pool is the bucket; the request
says what it was for (D101).

The **April reset** is an `ADJUSTMENT` carrying April's `periodMonth`. That is
what makes it idempotent: the existing unique index on
`(employeeId, type, entryType, periodMonth)` allows exactly one per pool per
year, while admin adjustments — which carry a **null** `periodMonth`, and
Postgres treats NULLs as distinct — are unaffected.

---

## Payslip: the month worked, leave and year to date (2026-10-20)

In `20261020121119_payslip_attendance_leave_ytd`.

Added to `Payslip`: `workingDays`, `absentDays`, `paymentDays`,
`unmarkedDays`, `lossOfPayDays` and `grossYearToDate` — all **nullable**,
because null is the real state "HR left this block off", which is different
from zero.

Added to `PayslipLine`: `yearToDate`, nullable for the same reason.

New table `PayslipLeaveLine`: the leave summary, one row per pool, copied onto
the payslip at issue like every other line. The balance printed is the balance
as it stood then, not whatever it is when somebody opens the PDF a year later.

These are stored rather than computed on read for the same reason as the rest
of a payslip: a correction to attendance months later must not change a
payslip somebody was already paid against.

## Payroll management tables (added 2026-10-22)

PRD §117d. Nine tables, and the reason each exists rather than being folded
into one of the others.

| Table | Why it is its own table |
|---|---|
| `SalaryStructure` + `SalaryStructureLine` | The reusable template. Separate from a person's breakdown precisely because assigning it COPIES it (D110) — one table would make an edit reach into everybody already assigned it |
| `EmployeeSalaryLine` | The person's OWN breakdown, hanging off their `EmployeeSalary` row. So a mid-year adjustment for one person is an edit here, and a payslip from six months ago can still explain the figures it used |
| `PayrollAccount` | The accountant's account names, admin-managed. None are seeded (D115) |
| `PayrollRun` | One month for everybody — the payroll entry. `month` is deliberately **not** unique: a cancelled run must leave the month free, and the service refuses a second LIVE one instead, which a partial unique index cannot express in Prisma |
| `PayrollRunLine` | One person in the run, with every input and every output stored. `@@unique([runId, employeeId])` is what stops a duplicate payroll for one person |
| `PayrollRunLineComponent` | That person's breakdown for that month, snapshotted name and all, so editing a structure or the library cannot move an approved figure |
| `PayrollOverride` | Append-only: how a figure got where it is. The run line carries the current value; this carries the history and the reason (D114) |
| `JournalEntry` + `JournalEntryLine` | The accounting record. `accountName` is snapshotted, so renaming an account leaves entries already made exactly as they were |
| `EpfForm11` | One per employee. A joining document; nothing derives pay from it (D111) |

### Why so much is copied, again

The same reason as the payslip tables above: a payroll run is a statement about
a month that has been paid. A salary structure edited in March, a component
renamed, a person moved between departments, an attendance record corrected —
none of them may move a figure somebody was paid against. So the employee's
name, code, type, department and designation, every component's name and
amount, and every day count are written onto the run's own rows when it is
built, and the only thing that changes them afterwards is HR, with a reason,
before approval.

### The two fields that carry intent

* `PayrollRunLine.overriddenFields` — a string array of the figures HR typed.
  Drives the "edited" marking in the Panel, and tells a recalculation what to
  leave alone.
* `PayrollRun.needsReapproval` — set when a reviewed run was then changed, so
  nobody signs off a version they did not read.

Both could in principle be derived — the first from `PayrollOverride`, the
second from timestamps — and both are stored because the derivation would be
read on every page load and would be wrong the first time somebody changed how
overrides are recorded.

### Payslip columns added

`Payslip.payrollRunReference` and `Payslip.journalEntryReference`: snapshotted
strings, printed on the document, null on a payslip generated one-off rather
than from a run. Strings rather than foreign keys, for the same reason every
other line on a payslip is a copy — the document has to keep saying what it
said, whatever happens to the run afterwards.
