# Module — Employees & Departments

**Status:** implemented and tested (33 tests) · **PRD:** §7–§21, §24, §93, §99
**Code:** `src/employees/`, `src/departments/`, `src/me/`
**Tests:** `tests/employees.test.ts`

The dependency root of the system — every other module references an employee or
a department.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/employees` | any admin (Dept Admin scoped) |
| GET | `/employees/:id` | any admin (Dept Admin scoped) |
| GET | `/employees/:id/department-history` | any admin (scoped) |
| POST | `/employees` | Super, HR |
| PATCH | `/employees/:id` | Super, HR |
| PATCH | `/employees/:id/credentials` | Super, HR |
| POST | `/employees/:id/terminate` | Super, HR |
| POST | `/employees/:id/department` | Super, HR |
| DELETE | `/employees/:id` | **Super only** |
| GET/PATCH | `/me/profile` | employee (self) |
| GET | `/departments` | any authenticated |
| POST | `/departments` | **Super only** |
| PATCH | `/departments/:id` | **Super only** |

Department Admin is **read-only** throughout (PRD §24, D30). They may view their
department's employees and nothing else here.

---

## Rules enforced

### Employee vs admin-controlled fields (PRD §13, §14)

`PATCH /me/profile` accepts exactly four fields: `mobileNumber`,
`emergencyName`, `emergencyRelation`, `emergencyMobile`.

The schema is `.strict()`, so sending `departmentId`, `email`, or `password`
returns **422 — not a silent drop**. An employee attempting to change their own
email or password is refused, because no such route exists for them at all
(PRD §6.3, §6.4).

### Department transfer (PRD §21, §98)

Closes the current assignment at `effectiveFrom - 1 day` and opens a new one.
Historical records keep resolving to the department that applied at the time.
Refused when the target is inactive, is the current department, or the date
precedes the current assignment.

**The designation can change in the same action** (added 2026-10-15). A move is
usually a role change, and requiring a second edit afterwards is how a stale
title survives a promotion. Omitting it leaves the title alone; null clears it.
`designation` is a plain column rather than a dated row, so this changes what
the current record says — the audit entry is the only place the previous title
survives, and it records the change only when there actually was one.

### Termination (PRD §10, D38, D39)

One transaction, all-or-nothing:

1. status → `TERMINATED`, `terminatedAt` stamped
2. **all refresh tokens revoked** — login stops immediately (PRD §6.5)
3. open department assignment closed (ended, never deleted)
4. **pending leave / permission / WFH / attendance requests auto-cancelled**
   (D39), with the counts recorded in the audit entry
5. audit written

**Termination is permanent (D38).** There is no reactivation endpoint. A rehire
is a new employee record with a new `employeeCode`, and therefore a separate
leave balance and service period.

Because of that, `email` is unique only among **non-terminated** employees — a
returning employee must be able to reuse their work address. Login resolves
newest-record-first, so a rehire's current record wins while a terminated-only
match still reports `EMPLOYEE_INACTIVE` rather than reading as "no such account".

### Hold — a temporary suspension (decided 2026-09-21)

`INACTIVE` was in the enum from the start but nothing ever set it, so there was
no state between "working" and "gone". An intern sitting semester exams was
either left able to log in and marked absent every day, or terminated — which
is permanent and makes their return a new record (D38).

A hold stops access the way termination does: login refused, live sessions
revoked. What makes it different is everything it does **not** do. The
department assignment stays open and pending requests stay pending, because the
person is coming back and re-creating all of it would be work for nobody's
benefit.

Accrual and the daily absence job already filter on `ACTIVE`, so a hold pauses
the monthly Casual Leave credit and stops the register recording absences for
someone not expected in. They return with the balance they left with; paused
months are not credited retrospectively.

`expectedReturnOn` is informational. Nothing restores the account on that date —
coming back early or late is ordinary, and a job flipping someone to ACTIVE on
a date nobody rechecked would hand back access without anyone deciding to.

A terminated employee cannot be held: offering it would suggest a way back that
does not exist.

### Bank details (2026-09-21)

Where a salary or stipend is paid: holder name, bank, branch, account number,
IFSC, account type, and a photograph of the passbook front page.

**The employee submits it once.** A second attempt is refused and points at HR.
Amending it afterwards is an HR / Super Admin action, audited. An account number
is where payroll fraud aims — someone with a borrowed phone redirects a salary —
and a transfer to the wrong account is hard to recall, so self-service edits are
not worth what they cost when abused.

The account number is **masked to the employee** (last four digits) and returned
in full to HR, who has to put it into a payroll run. The audit trail records only
the last four: repeating the value into a second table widens the blast radius of
any leak for nothing.

The number is typed twice on submission. A mistyped account number sends someone's
salary to a stranger and nothing later in the process would catch it.

The passbook image uploads with purpose `BANK_PROOF` and is stored `PRIVATE`, like
a medical certificate — signed links only, and out of reach of a Department Admin,
who can see their department's people but not where their pay goes.

### Department deactivation (PRD §19)

Refused with `DEPARTMENT_HAS_ACTIVE_EMPLOYEES` while any **active** employee
remains assigned. Terminated employees do not block it. Renaming is always safe:
records reference the department by id.

### Permanent deletion (PRD §11)

Super Admin only, and requires `confirmEmployeeCode` to match — a deliberate
speed bump. The `AuditLog` row survives, because that table holds no foreign key
to `Employee`.

### Casual Leave on creation

Backdated `ACCRUAL` rows from the joining month to the current month, 1.00 each,
unprorated (D3). Interns included (D31).

---

## Behaviour worth knowing

**Out-of-scope records return 404, not 403.** A `403` would confirm the record
exists to someone not entitled to know that.

**A `departmentId` query parameter is never authority.** A Department Admin
filtering by another department gets their own scope, not an error and not the
requested data. The same holds for the joining-date filter: it narrows within
scope, it never reaches across it.

**`joinedFrom`/`joinedTo` filter the directory by joining date**, inclusive at
both ends, and either may be given alone — "joined since April" is as ordinary a
question as a closed range. `joiningDate` is indexed, so this filters rather
than scans.

Both bounds go through `toDateOnly`, because `joiningDate` is a `@db.Date`. A
bare `new Date(iso)` upper bound lands at midnight and silently drops everyone
who joined on the closing date itself — the boundary case the tests pin down.

A reversed range is **rejected with 422**, not silently swapped. Returning an
empty list would read as "nobody joined then" and hide the caller's mistake.

**Credential changes revoke sessions.** Resetting a password kills live sessions;
whoever held the old password should not keep an authenticated session.

**Passwords never enter the audit trail** — the entry records
`{ emailChanged, passwordChanged }` booleans only.

---

## Not built here

- `/me/dashboard` (specced in `openapi.yaml`) needs attendance and leave
  balance — it lands with the Attendance module.
- Admin account management (`/admins`) is its own module.
- Employee profile images depend on the Files module.

---

## Open question

Reactivation is closed (D38: not supported). No open questions remain for this
module.


---

## Blood group (2026-08-27)

Added at DENDO's request as an employee-maintained field, alongside the
emergency contact and for the same reason: HR does not collect it at
onboarding, so the person it concerns is the only one who can supply it.

| | |
|---|---|
| Employee | sets and clears it in the app's profile tab |
| Admin | reads it on the employee record; cannot set it |
| Values | the eight ABO/Rh types, or unset |

Constrained twice — `z.enum` in `selfUpdateSchema` and
`employee_blood_group_chk` in the database. A typo here looks answered while
being wrong, which is worse than a blank in the one situation the field exists
for.

The app offers a picker rather than a text field for the same reason. Tapping
the selected value again clears it, so a mis-tap is correctable without a
separate control.
