# DENDO PEOPLE — Technical Design

**Status:** living document. All three apps are built and in production; this
is the decision log and design reference they follow.
**Originally drafted:** 2026-08-21 (data model and API contract, approved
before implementation began) · **Last revised:** 2026-10-06

Companion documents: [PRD.md](PRD.md) (functional source of truth),
[TECH_STACK.md](TECH_STACK.md) (approved stack).

---

## 1. What this covers

The PRD (§132) defers the database schema and API specification to a separate
technical design. This is that document, plus the two artefacts it describes:

| Artefact | Path | Status |
|---|---|---|
| Prisma schema | `apps/backend/prisma/schema.prisma` | validates against Prisma 6 |
| OpenAPI 3.1 spec | `docs/openapi.yaml` | passes Redocly lint (2 intentional warnings) |
| Local Postgres + S3 stand-in | `docker-compose.yml` | running; container names left to Compose to avoid colliding with another local stack |
| First migration | `apps/backend/prisma/migrations/…_init` | applied and verified |
| Dev seed | `apps/backend/prisma/seed.ts` | applied; re-runnable (idempotent) |
| Backend | `apps/backend/src/` | all modules; 104 endpoints, 497 tests (2026-10-06) |
| Architecture guide | [ARCHITECTURE.md](ARCHITECTURE.md) | current |
| Database guide | [DATABASE.md](DATABASE.md) | current |

**First migration applied 2026-08-21** to the local development database
(`prisma/migrations/20260821145230_init`). It contains the generated schema plus
the §4 raw SQL appended into the same migration file, so the constraints can
never be applied separately or forgotten. Verified against the running database:
32 tables, 20 enums, 8 check constraints, 3 partial unique indexes, 1 sequence,
each negative-tested to confirm it actually rejects bad rows.

*(Historical: at the time of this pass there was no production database. Production now exists — see [DEPLOYMENT.md](DEPLOYMENT.md).)*

---

## 2. Repository layout

Monorepo, as decided:

```text
apps/
  backend/     Node 22 + Express + Prisma
  admin/       React + Vite + shadcn/ui
  mobile/      React Native 0.87
packages/
  shared/      Zod schemas and TypeScript types shared by all three
docs/
docker-compose.yml
```

The `packages/shared` boundary is the reason for choosing a monorepo over the
three repositories TECH_STACK §61 lists as an alternative: the same Zod schema
that validates a leave request in the backend should validate it in the app and
the admin panel. Three repos would mean either duplicating those rules or
publishing an internal npm package, and duplicated validation rules drift.

---

## 3. Decisions made in this pass

Recorded so they are reviewable rather than buried in code. Each is either a
PRD-deferred item now resolved, or a technical choice the PRD left open.

| # | Decision | Source |
|---|---|---|
| D1 | Monorepo with a shared Zod/types package | user, 2026-08-21 |
| D2 | Local Docker Postgres + MinIO. No AWS/RDS/S3/Firebase yet | user |
| D3 | CL accrues 1.00 per month from the joining month. Full credit for the joining month, no proration, no pre-joining allocation | user |
| D4 | Attendance is keyed on `workDate` (shift business date), not calendar date, so an overnight shift is one record | user |
| D5 | Shifts and office locations are fully dynamic and admin-managed. Dev seed data only; no production values in source | user |
| D6 | `AttendanceStatus` = PRESENT, ABSENT, LEAVE, WFH, HOLIDAY, WEEKLY_OFF, HALF_DAY, INCOMPLETE | user, resolving PRD §37 |
| D7 | `TaskStatus` = TODO, IN_PROGRESS, BLOCKED, COMPLETED | user, resolving PRD §70 |
| D8 | Department Admin sees their own department's non-confidential queries only | user, consistent with PRD §24/§85 |
| D9 | Department Admin is read-only on the calendar; create/edit is Super Admin and HR Admin | user, resolving PRD §90 |
| D10 | Employees and admins are separate auth subjects with separate tables | technical |
| D11 | CL balance is derived from an append-only ledger, never a stored counter | technical, protecting PRD §54 |
| D12 | Time-varying configuration is snapshotted onto the records it affected | technical, implementing PRD §98/§106 |
| D13 | Six-day working week; Sunday normally non-working | DENDO, 2026-08-21 |
| D14 | Non-working Saturdays are configured per month as explicit dates by HR/Super Admin. No ordinal ("2nd and 4th") and no Saturday count is ever assumed | DENDO, resolving OQ-5 |
| D15 | Organisation timezone is `Asia/Kolkata` (IST, UTC+05:30), stored as a setting and authoritative for all business date boundaries | DENDO |
| D16 | Scheduled jobs use `node-cron` + a PostgreSQL advisory lock. No Redis | approved 2026-08-21 |
| D17 | Server-side revocable refresh tokens with a `RefreshToken` table | approved 2026-08-21 |
| D18 | Mobile charts: `react-native-gifted-charts` (see §8) | confirmed 2026-08-21, see D33 |
| D19 | Working-day status lives in `WorkWeekRule` + `WorkingDayException`; `CalendarEvent` is informational only | technical, consequence of D13/D14 |
| D20 | Leave charges WORKING days only; non-working days inside a range are excluded | DENDO, OQ-10 |
| D21 | Termination freezes everything: accrual stops, balance stays as-is, nothing is zeroed or encashed (no payroll module exists) | DENDO, OQ-2 |
| D22 | An admin may approve a CASUAL request beyond the balance; CL may go negative | DENDO, OQ-3 |
| D23 | `HALF_DAY` means approved partial-day leave, and nothing else | DENDO, OQ-1 |
| D24 | Overnight overlap: the still-open earlier shift owns the punch | DENDO, OQ-4 |
| D25 | Unconfigured month = all Saturdays working, with a dashboard warning | DENDO, OQ-9 |
| D26 | `LOSS_OF_PAY` leave type added for absences the CL balance cannot cover | DENDO, OQ-7 |
| D27 | `employeeCode` = `DEN-####`, zero-padded, never reused | DENDO, OQ-6 |
| D28 | Medical certificates: **PDF/PNG** (JPEG dropped 2026-08-24), 10 MB cap, retained 1 year then purged. Settings-backed, so this is the default rather than a constant | DENDO, OQ-8; revised 2026-08-24 |
| D29 | Loss of Pay is a self-service section the employee finds and applies through directly; admin approves or rejects. No auto-suggestion | DENDO, OQ-7/OQ-11 |
| D30 | Department Admin is READ-ONLY on leave, permission, WFH, and attendance requests. Approval is HR Admin / Super Admin only | DENDO, C1 — corrects an over-permissive draft |
| D31 | Interns accrue Casual Leave identically to employees — 1.00/month, carried forward with no cap. **Revised 2026-08-26:** they *apply* through a single form stating a reason (personal or medical) rather than choosing a leave type; the reason maps to Casual and Sick, so the certificate rule and balance check are unchanged | DENDO, C2; revised 2026-08-26 |
| D32 | Admins receive notifications too; `Notification` is polymorphic over employee/admin. FCM device tokens stay employee-only, since admins are on web | DENDO, C3 |
| D33 | Mobile charts: `react-native-gifted-charts`, pending a one-hour RN 0.87 spike | DENDO, C4 |
| D34 | Tokens: 15-minute access, 30-day refresh | DENDO, C5 |
| D35 | Passwords: minimum 8 characters, no complexity rules (admins set all passwords; employees cannot change them) | DENDO, C6 |
| D38 | Termination is permanent. No reactivation endpoint; a rehire is a new employee record with a new code and a separate leave balance | DENDO, 2026-08-21 |
| D39 | Terminating auto-cancels the employee's pending leave, permission, WFH, and attendance requests, with counts recorded in the audit entry | DENDO, 2026-08-21 |
| D48 | `Admin.email` is unique among NON-REMOVED admins only, mirroring D40 for employees | DENDO, OQ-12 |
| D49 | Deactivating a shift is refused while active employees are rostered to it now or in future; past assignments never block it | recommended and approved, OQ-14 |
| D50 | HR Admin and Super Admin resolve attendance flags; Department Admin may view but not clear them | DENDO, 2026-08-22 |
| D51 | Employees set their own profile picture, shown in the app's profile tab; ownership and image type are verified server-side | DENDO, 2026-08-22 |
| D52 | Report access is audited through `POST /reports/access`; there is no report *data* endpoint, so the panel reports the access itself. The subject is checked against the caller's scope before writing — not to protect the data, which the underlying endpoints already scope, but so the log cannot record a claim about an employee the caller cannot see | PRD §117, 2026-08-24 |
| D53 | No combined performance rating is computed; the four components stand alone | DENDO, OQ-15 |
| D54 | Attendance % excludes holidays, weekly offs and approved leave from the denominator; HALF_DAY counts as 0.5 | DENDO, OQ-16 |
| D55 | Reports are generated on demand and never stored | DENDO, OQ-17 |
| D57 | An intern refused for insufficient balance is offered Loss of Pay rather than blocked. They have no Loss of Pay option to choose, so refusing would leave them unable to request unavoidable time off. The server's own working-day count decides, so the app never disagrees with it | DENDO, 2026-08-26 |
| D58 | HR and Super Admin may set an employee's Casual Leave balance from the Admin Panel. The admin types the balance they want; the server derives the difference and appends it as an `ADJUSTMENT` ledger row with a mandatory reason. Nothing is overwritten, so D11 holds. Department Admin is excluded — it is an org-wide power (PRD §24), and a terminated employee is refused so D21 holds | DENDO, 2026-09-03 |
| D59 | The Casual Leave per-request cap reads `casualLeaveMaxRequestDays` (default 7) instead of a constant. The setting already existed and was editable in the Admin Panel, but `leave.service` ignored it, so changing it did nothing. The cap applies to interns identically (D31) | DENDO, 2026-09-03 |
| D77 | **A day off for an individual** (`EmployeeDayOff`), for comp-off: HR names a date and the people it applies to, and everybody else works it. Its own table, because `WorkingDayException.date` is unique — one row per date for everyone — so a per-person day off cannot be expressed there. `resolveWorkingDays` takes an optional `employeeId` and lays the person's days off over the organisation's calendar; anything that charges or marks an employee's days passes it, or a comp-off would be charged as leave AND marked absent. No earned-credit tracking and no balance: HR's decision is the record (DENDO). Granting is bulk and all-or-nothing; revoking is refused once the date has arrived, since the register was written on that basis (same reasoning as D70). On the employee's calendar it is painted like any other non-working day and named "Comp off" rather than given its own hue — a fourth hue that stays apart for a colourblind reader was not available on that surface (violet, red, magenta and yellow each measured and failed), so the label carries the distinction | DENDO, 2026-10-15; PRD §19a |
| D70 | An APPROVED leave, permission or WFH request can be cancelled by the employee only before its first day, in `Asia/Kolkata`; from that day the API answers 409 `REQUEST_ALREADY_STARTED`. PENDING stays cancellable whatever its dates. Before this there was no date check, so a leave could be cancelled after it was taken, refunding the Casual Leave and deleting the days from the register. One shared guard (`assertNotStarted`) serves all three request types. No admin-side cancel was added — none was asked for | DENDO, 2026-10-10; PRD §64 |
| D71 | A deactivated shift can be deleted by HR Admin or Super Admin (`DELETE /shifts/:id`). The row is kept and stamped `deletedAt`, because past `ShiftAssignment` rows reference it and PRD §49 forbids overwriting them; it is hidden from every list and picker. `Shift.name` is therefore unique only among non-deleted shifts (`shift_name_live_unique_idx`), so the name can be reused. An active shift is refused with 409 `SHIFT_STILL_ACTIVE` — deactivation is where the "nobody is still rostered" guard lives (D49) | DENDO, 2026-10-10; PRD §47 |
| D72 | Punch coordinates are required only while the geofence setting is on. With it off, the clients ask the device for no location and send none, nothing is measured or stored, and the office-network check decides the punch; with it on, a punch without coordinates is refused with 422 `LOCATION_REQUIRED` so omitting them is not a way round the radius. `GET /dashboard/me` carries `locationRequired` so a client knows which applies. DENDO verifies attendance mainly by office IP, and the wait employees reported on check-in/check-out was a GPS fix of up to 20 seconds. The IP check gates punches only — sign-in stays possible from anywhere. A GPS warm-up was built first for the same complaint and removed the same day in favour of this | DENDO, 2026-10-10; PRD §29 |
| D74 | **One sign-in for both kinds of account.** `POST /auth/login` looks in both tables and its `subjectType` says which account opened; admins and employees stay separate accounts (D10). When the same email and password open an active account of each kind, nothing is issued — the answer is `accountChoice` and the client repeats the request with `as`. `as` only chooses between accounts the password already opened, so it cannot be used to ask for one it did not. Both hashes are always compared, against a dummy hash when there is no account, so neither the body nor the timing says which kind of account an email has or whether it has one. The two older login routes remain for the mobile app and for panel tabs open across the deploy | DENDO, 2026-10-10 and 2026-10-12; PRD §6.6 |
| D75 | **Failed sign-in attempts are limited**, per address and per account, in a `LoginThrottle` table so a restart or a second instance does not reset them. Defaults 10 failures per address in 15 minutes and 5 in a row per account, each locking for 15 minutes; all four are `SystemSetting` values with floors that stop a typo locking the office out. Only failures count against the ADDRESS, because the whole office shares one public address. The ACCOUNT is counted **before** the password is checked, in one `INSERT ... ON CONFLICT DO UPDATE` that both increments and decides, so the row lock serialises a parallel burst: the first `max` attempts in the window reach bcrypt and everything behind them is refused. **Revised 2026-10-15** after a security review showed the original (count only after a failed bcrypt) let a burst of 40 parallel guesses each get a password check. Two wrong turns on the way: counting up front while also refusing the attempt that reaches the limit locked out an employee who mistyped four times and then typed it right, and reading the prior lock from an MVCC snapshot leaked 6–12 of 40 through under load. The decision has to happen inside the same statement as the increment. The account key is the email as typed whether or not it exists, so locking does not reveal which emails are real. Known cost: anyone can lock a colleague's sign-in for 15 minutes by mistyping their email five times | DENDO, 2026-10-12; revised 2026-10-15; PRD §6.7 |
| D76 | **The employee website is part of the same web app and domain as the Admin Panel.** Admin screens are served at `/` and employee screens at `/my`, each as its own lazily loaded bundle (`AdminArea`, `EmployeeArea`), so an employee's browser never downloads the admin screens; a test reads `src/employee` and fails on any import from the admin side. Which screens open follows the account kind stored beside the tokens. That value is routing, not permission — the server authorises from the token alone | DENDO, 2026-10-10 and 2026-10-12 |
| D73 | The task API returns `createdAt`, and the Admin Panel shows it on the Performance list and the task detail page | DENDO, 2026-10-10; PRD §73 |
| D78 | **Payroll calculates nothing.** *(Revised 2026-10-22 by D109 — the system now does the arithmetic, but still decides nothing. The original wording is kept because every payslip issued before that date was produced under it.)*  HR records a monthly gross per person and sets the final amount on every payslip line by hand; no deduction is derived from attendance or leave. A pay cut for unauthorised leave is HR's judgement, and DENDO asked for it that way, so there is no formula to disagree with. The components carry a *starting* figure only (a fixed amount, or a percentage of gross) and prefill a draft | DENDO, 2026-10-15; PRD §117a |
| D79 | **Pay components are a library HR owns** (`PayComponent`), created and removed from the Panel, chosen per payslip. One library serves salaries and stipends — HR picks "Basic Salary" or "Basic Stipend" for the person being paid, rather than the system branching on employment type. A payslip's lines are **copies**, not references (`PayslipLine.name`), so removing or renaming a component cannot alter a payslip already issued. That is why delete is a real delete here and not a `deletedAt` as with shifts (D71): nothing issued points at the row | DENDO, 2026-10-15; PRD §117a |
| D80 | **Monthly salary is a temporal row** (`EmployeeSalary`, unique on `[employeeId, effectiveFrom]`): a revision adds a row, and re-sending the same start date revises that row. Generation resolves the figure in force at the **end** of the month being paid, so a mid-month revision applies to that month. Same shape as the department and shift assignments, for the same reason — a payslip for July must still be able to find July's figure years later | DENDO, 2026-10-15; PRD §117a |
| D81 | **Everything a payslip states is snapshotted onto it at generation**: name, code, department, designation, monthly gross, bank name and account, the company letterhead, and every line. A transfer, a rename, a pay rise or a new registered address therefore cannot rewrite a payslip that has been issued. The letterhead is three `SystemSetting` values (name, address, closing note) copied across like the rest; address and note are blank by default and omitted from the page while blank, because an invented address on a pay document is worse than none | DENDO, 2026-10-15; PRD §117a |
| D82 | **Draft then issue, and issued is final.** A draft can be edited or discarded; publishing locks the payslip against edit, delete and a second publish (409 `PAYSLIP_PUBLISHED` / `ALREADY_PUBLISHED`), and only then can the employee see it. An editable payslip someone has already been paid against is a worse failure than a correction made outside the system. An edit replaces the lines wholesale rather than merging, so a line HR deleted stays deleted. One payslip per person per month (`@@unique([employeeId, month])`) | DENDO, 2026-10-15; PRD §117a |
| D83 | **`payDate` is required and never defaulted.** DENDO credits salaries on a different date each month, so there is no date the system could offer that would not sometimes be wrong on a document stating when somebody was paid. The field is empty in the generate dialog and the schema has no default | DENDO, 2026-10-15; PRD §117a |
| D84 | **Pay is organisation-wide sensitive: a Department Admin reaches no payroll endpoint**, including the component library, which is stricter than everywhere else in the Panel where they may read their own department. Being in charge of people does not entitle an administrator to their salaries. An employee reaches only `GET /payroll/payslips` and `GET /payroll/payslips/:id`, narrowed by the server to their own PUBLISHED rows; a draft or someone else's payslip answers 404, not 403, so nothing is revealed by the refusal. The account number is masked to the last four before it is ever stored on the payslip, so a leaked PDF does not carry it | DENDO, 2026-10-15; PRD §117a |
| D85 | **A payslip PDF is the browser's print-to-PDF of the page it is read on**, not a server-rendered file. One copy of the layout then serves screen and document, so they cannot drift, and there is no second renderer to keep in step. `PayslipDocument` lives in `components/` and takes a structural prop type rather than either side's API type, because the employee bundle must not import from the admin side (D76). The print rules are injected for the duration of the print: `@page` cannot be scoped to a selector, and the attendance reports already claim A4 landscape | DENDO, 2026-10-15; PRD §117a |
| D86 | **A reimbursement claim is not salary.** It is paid separately and never appears on a payslip (DENDO), so the reimbursement tables and the payroll tables do not reference each other and no code path crosses between them. Its own module for the same reason, rather than a tab inside payroll | DENDO, 2026-10-15; PRD §117b |
| D87 | **Expense categories are a library HR owns** (`ExpenseCategory`), and a claim stores `categoryNameSnapshot` — the same copy-not-reference shape as a payslip line (D79). A category can be **retired** (`isActive`) as well as deleted, and retiring is what the UI nudges HR towards: it removes the category from the employee's picker while leaving it visible to HR. Deletion is refused while a claim under it is still PENDING (`CATEGORY_HAS_OPEN_CLAIMS`) — pulling the category out from under a claim HR is deciding would leave the decision naming something that no longer exists in the list; decided claims never block it, and `onDelete: SetNull` plus the snapshot is what keeps them readable | DENDO, 2026-10-16; PRD §117b |
| D88 | **A bill is mandatory above a configurable amount** (`reimbursementReceiptRequiredAbove`, default 100 per DENDO) and **there is no maximum claim at all**. A cap in code would not stop the spending that already happened — it would stop the claim being recorded, which is worse. HR's approval is the gate. The threshold is checked on the server; the employee's form mirrors it so the requirement is visible while typing, and reports it as a message rather than relying on the file input's `required` (a bare browser tooltip, and unverifiable under jsdom) | DENDO, 2026-10-16; PRD §117b |
| D89 | **A bill accepts wider formats than a medical certificate**: PDF, JPEG, PNG, WebP and HEIC, against the certificate's PDF-and-PNG (D28). A certificate excludes JPEG because lossy compression blurs the small print on a scan; a bill is normally a phone photograph of a paper slip, and HEIC is what an iPhone produces by default — refusing those would refuse the ordinary case. The purpose is its own (`REIMBURSEMENT_RECEIPT`), the file stays PRIVATE, and `assertUsableReceipt` checks the upload belongs to this employee, was uploaded as a bill, and is not already on another claim — the mirror of `assertUsableCertificate`, without which a well-formed UUID would be enough to attach somebody else's document | DENDO, 2026-10-16; PRD §117b |
| D90 | **Approving and paying are separate steps.** APPROVED says DENDO owes the money; PAID says it has gone, with the mode and an optional note. Only HR knows when the transfer actually happened, and the gap between the two is a real figure — "approved, not yet paid" is shown as its own total, because nothing else in the system would tell HR what is outstanding. Paying a claim that was never approved is refused (`CLAIM_NOT_APPROVED`), so an approval is always on record before money moves | DENDO, 2026-10-15/16; PRD §117b |
| D91 | **A claim can be withdrawn only before it is decided** (`CLAIM_ALREADY_DECIDED`), the same rule as a leave request (D70): a decision cannot be cancelled out from under HR. Reading follows payroll's line rather than leave's — a **Department Admin reaches no claim at all**, including their own department's, because a claim says what somebody spent and what the company owes them (D84). The two employee-reachable routes carry that check in the service, since the route cannot gate what an employee must also reach — the lesson from the payroll leak, applied before it could happen again, and tested | DENDO, 2026-10-16; PRD §117b |
| D92 | **The organisation logo is uploaded from Settings and read from one place.** A `brandLogoFileId` setting points at a `FileObject`; `BrandLogo` is the single component the panel, the employee website and the sign-in page render, and the payslip takes the URL as a prop so it stays a pure document. Three `<img>` tags with three paths would have been three things to remember. Reading is **unauthenticated** — hence its own `/branding` route rather than a signed URL from `/files`: the sign-in page shows the logo and nobody has a token there. A new `FileVisibility.PUBLIC` marks the one file that is, and only a Super Admin can put a file in it, so public is a deliberate act rather than something an upload acquires. **SVG is refused**: it is a scriptable document, and this is the one file served to everyone | DENDO, 2026-10-16; PRD §22a |
| D93 | **The logo on a payslip is the current one, not the one at issue.** Everything else on a payslip is snapshotted so it can never be rewritten (D81); this is the deliberate exception, because DENDO asked that changing the logo change it everywhere including payslips. The file id is in the URL, so replacing the logo is a new address and no browser serves the old one from cache, and the previous file is kept rather than deleted so an address already saved does not break | DENDO, 2026-10-16; PRD §22a |
| D94 | **One register for physical items and digital accounts.** `Asset.kind` separates a laptop from a Canva seat, and `identifier` holds the serial of one or the login of the other — one column, because it answers the same question: which particular thing is this. The **tag** is DENDO's own, required and unique, uppercased on the way in so `DEN-001` and `den-001` cannot both exist; the serial is optional, because a SIM has none (DENDO chose this over serial-only and over requiring both) | DENDO, 2026-10-16; PRD §117c |
| D95 | **An assignment is closed, never deleted** (`AssetAssignment`, open while `returnedOn` is null) — the same temporal shape as the department and shift assignments, for the same reason: the register has to answer who held what, and when, years later. One open row per asset, so an asset is with at most one person; the condition recorded on return becomes the asset's own, so a laptop that comes back damaged reads as damaged without anyone remembering to edit it | DENDO, 2026-10-16; PRD §117c |
| D96 | **Only the employee may confirm they received an asset** (`acknowledgedAt`). Not HR, not a Super Admin — the endpoint is employee-only and scoped to their own row, and an admin attempting it is refused. The acknowledgement is the record that matters on the day something cannot be found, and one that an admin can set on somebody's behalf is worth nothing. A missing confirmation is shown rather than hidden: the register and the leaving checklist both mark it | DENDO, 2026-10-16; PRD §117c |
| D97 | **Retire, don't delete.** An asset with any history is refused deletion (`ASSET_HAS_HISTORY`) and retired instead, keeping its assignment rows — the pattern already used for shifts (D71) and pay components (D79). One still in somebody's hands cannot be retired either (`ASSET_STILL_ASSIGNED`), or the register would show nobody responsible for something that is still out there | DENDO, 2026-10-16; PRD §117c |
| D98 | **Termination neither returns assets nor is blocked by them.** The employee's page lists what they still hold, and the termination dialog says the items are not returned automatically — but the collection is a real-world act and recording it stays deliberate. Blocking termination on outstanding equipment would mean somebody who has already left cannot be marked as having left | DENDO, 2026-10-16; PRD §117c |
| D99 | **A Department Admin reads what their team holds, and nothing else.** Not the pool of unassigned equipment, and no controls at all — scoped in the service by the holder's current department, because the same routes serve HR. Looser than payroll and reimbursement (D84, D91), which they cannot see at all: a laptop is not sensitive the way a salary is, and knowing who on your team has one is useful when somebody leaves | DENDO, 2026-10-16; PRD §117c |
| D100 | **Sick leave has a balance, and the leave year resets in April.** A full-time employee is credited 1 casual and 1 sick a month, capped at 12 each; an intern is credited 1 into a single pool spent as either; everything is zeroed on 1 April. This replaces D3 (1 CL a month, carried forward indefinitely) and the rule that sick leave had no allowance at all. The rules live in `leave/policy.ts` rather than across the service, the job and the routes — they are exactly the kind that get restated slightly differently in three places and then disagree. `leaveYearStart` is its own tested function because January to March belong to the year that began the previous April, which is the part everyone gets wrong inline | DENDO, 2026-10-20; PRD §53 |
| D101 | **An intern's single pool is stored under `CASUAL`.** Giving it a type of its own would leak a third value into `LeaveType`, which is also what an employee picks when applying. So an intern's SICK request charges their casual pool, and the ledger row points at the sick request that spent it: the pool is the bucket, the request says what it was for. Everywhere a person reads it, `poolLabel` calls it "Leave". Adjusting a sick balance for an intern is refused (`NO_SUCH_POOL`) rather than silently creating one nothing can spend | DENDO, 2026-10-20; PRD §53 |
| D102 | **The April reset is a ledger entry, not a deletion**, written as a compensating ADJUSTMENT per pool and carrying April's `periodMonth` — so the ledger's own unique index makes a second run a no-op, while admin adjustments, which carry a null `periodMonth`, are unaffected. The annual cap applies to what has been CREDITED, not to the balance: leave taken must not earn a further month's credit, and an admin's correction is their decision, not something accrual should quietly undo | DENDO, 2026-10-20; PRD §53 |
| D103 | **Existing employees were moved onto the policy by replaying it**, not by patching balances. `leave/rebase.ts` applies the rules as if they had been in force since 1 April: zero what stood before the year, credit each month from April or from joining, and charge sick leave already approved that was never charged. Every row is the entry the policy would have written on the day, noted as a rebase; nothing is deleted and nothing is invented. Idempotent, with `--dry-run`. Verified on dev: casual-only balances of 10/9/8/7/5 became 7 casual + 7 sick for the full-timers and 5 in one pool for the intern who joined in June, and a second run wrote nothing | DENDO, 2026-10-20 |
| D104 | **A payslip may state the month worked, the leave summary and year-to-date — all entered by HR, all fillable from the records.** `GET /payroll/payslips/suggest` reads attendance, the leave ledger and issued payslips and hands back figures; it never writes. That keeps D78 intact: the system still calculates no pay, and a derived figure written straight onto a payslip would be indistinguishable from one HR approved. Each of the five attendance figures fills individually as well as together, because HR trusts the register for working days while knowing better than it does about an absence (Raj, 2026-10-21) | DENDO, 2026-10-20/21; PRD §117a |
| D105 | **Year-to-date counts issued payslips only, matched by line NAME.** A draft is not a payment, and counting one would make a figure that moves when HR edits something unrelated. Matching by name rather than component id means a renamed component does not merge with its old name — correct, because they were different lines on the payslips that carry them. The first year is partial by construction: DENDO began issuing payslips in October 2026, which DENDO accepted rather than suppressing the column until April 2027 | DENDO, 2026-10-20; PRD §117a |
| D106 | **Absences are counted on a payslip but never deducted.** `paymentDays` is working days less the UNPAID days — Loss of Pay requests in full plus the unpaid portion of a leave the balance could not cover — and not less the absent days. Being marked absent is a matter for HR to price, not an automatic pay cut, which is D78 applied to the one place it would be easiest to breach. A leave straddling the month boundary is counted whole rather than apportioned; splitting it needs the working days of each half, and HR can correct the figure | DENDO, 2026-10-20; PRD §117a |
| D107 | **A pay component carries who it is offered to** — `appliesTo` of ALL, EMPLOYEE or INTERN — and the Generate dialog asks for only that person's components. A full-time employee has a Basic Salary and no stipend; an intern has the reverse, and offering both invited the wrong one onto a payslip. The audience lives on the component rather than being matched on its name, which would break the moment somebody renamed one. It narrows what is *offered*; it changes nothing on a payslip already generated, whose lines were copied onto it | DENDO, 2026-10-21; PRD §117a |
| D108 | **The three records blocks fill themselves when the dialog opens, and are locked until HR presses Edit.** The figures from the records are what HR wants nearly every time, so asking them to press a button for each one made the common case the slow one (Raj, 2026-10-21). Locked-by-default rather than merely pre-filled, because a pre-filled editable field is easy to disturb by accident and these numbers print on a pay document. Pressing Edit unlocks that block and reveals its per-figure re-read buttons. The suggestion still only reads, so D78 and D104 are untouched: nothing reaches a payslip that HR did not submit | DENDO, 2026-10-21; PRD §117a |
| D109 | **The system does payroll's arithmetic; it decides none of its inputs.** This revises D78 rather than overturning it. Working days are a figure HR sets for the month, LOP days are HR's per person, and every component's amount is HR's — the attendance register and the leave ledger PROPOSE each one and settle none of them. What the system now does is the adding up: gross from the components, LOP from the monthly figure over the month's working days, net from the two. D78 existed so that no amount on a payslip was one HR did not choose, and that still holds: `computeLine` is given its inputs and has no access to a database, a clock or a request | DENDO, 2026-10-22; PRD §117d |
| D110 | **Assigning a salary structure COPIES it onto the person.** A structure ("DENDO Full-time", "DENDO Intern") is a template; the person's own breakdown is written onto their `EmployeeSalary` row when it is assigned. So editing a structure in March cannot reach into the payroll of somebody put on it in January, and a per-person adjustment — one allowance raised for one person — is an edit to their own lines rather than a new structure for everybody. People expect the opposite, so the Panel says so on both pages that touch it. Deleting a structure anybody was assigned is refused; retiring it is the answer | DENDO, 2026-10-22; PRD §117d |
| D111 | **EPF Form 11 is recorded and nothing is derived from it.** DENDO deducts no provident fund today (DENDO, 2026-10-22), and holding a joining declaration is not the same as operating a scheme. The record is a document on the employee; no rate, wage ceiling or contribution is written anywhere in the system. The same goes for professional tax and income tax: a deduction is a component an admin configured, and the seeded PF/ESI components sit at zero. A statutory rate in code is a rate nobody reviewed | DENDO, 2026-10-22; PRD §117d |
| D112 | **No LOP divisor is written into the code — neither 25 nor 30.** A day of unpaid leave costs the monthly figure divided by the working days HR set for that month, which is overridable per person because a mid-month joiner has fewer (Raj, 2026-10-22). The divisor is therefore a decision recorded on the run and printed on the payslip, not a constant to be argued with. `workingDays` is required when a run is opened and has no default, because a default would be a hardcoded divisor by another name | DENDO, 2026-10-22; PRD §117d |
| D113 | **A payroll run is frozen by approval, and paying is a separate act.** DRAFT and REVIEWED recalculate freely; APPROVED refuses every change to a figure. Approving is Super Admin only, so the person who entered the figures is not the person who signs them off, and it is refused while any line being paid carries a validation code. A reviewed run that is then edited drops back to DRAFT with `needsReapproval` set, so nobody signs off a version they did not read. PAID is recorded by a Super Admin once the money has actually gone: not by approving, and not by the journal entry existing. One LIVE run per month (a cancelled one frees it), which is what stops somebody being paid twice | DENDO, 2026-10-22; PRD §117d |
| D114 | **Every manual payroll change carries a reason, stored append-only.** `PayrollOverride` keeps the field, the previous value, the new value, who and when — and the reason, which is the only part not recoverable from the database anyway. The run line also carries `overriddenFields`, so a figure HR typed and a figure taken from the records are never displayed as the same thing, and a recalculation keeps the former while refreshing the latter. That exception is the point: a recalculation exists because attendance was corrected after the run opened, and it must not undo the judgement it was asked to preserve | DENDO, 2026-10-22; PRD §117d |
| D115 | **The journal entry is self-contained, and its accounts are named by an admin.** DENDO has no accounting module, so the entry is a record to be read, exported as CSV and keyed into whatever the accountant uses. No chart of accounts ships and none is seeded: inventing account names would put them in an entry somebody keys into real books. A component mapped to nothing posts under a visible `Unmapped — <name>` heading rather than a guess. The entry is earnings as debits against LOP, deductions and net payable as credits, which balances by construction because gross less LOP less deductions IS net pay; an imbalance is refused rather than stored. Making the entry pays nobody and does not advance the run | DENDO, 2026-10-22; PRD §117d |
| D116 | **A payslip from a run carries both references, so the journal entry must exist first.** `PR-…` and `JE-…` are snapshotted onto the payslip and printed on it. A published payslip is locked, so it cannot be reissued later to add a reference — which is why generating payslips is refused until the entry exists. Payslips still arrive as DRAFTS: approving the payroll is a decision about money, not about what the employee may read. A payslip that already existed for that person and month is linked to the run line rather than duplicated, because one payslip per person per month is the rule the whole module leans on | DENDO, 2026-10-22; PRD §117d |
| D117 | **Zod 4's `.partial()` keeps a field's `.default()`**, so every update schema is built from a defaults-free shape rather than from the create schema. `payComponentSchema.partial()` parsed `{ name: 'x' }` into a body that also carried calculation FIXED, appliesTo ALL, defaultValue 0, isActive true and displayOrder 0 — a PATCH meant to rename a component quietly reset five other fields with it. Found 2026-10-22 while building salary structures, where it silently emptied a structure's lines; the same bug was then found in shifts (grace minutes, active), assets (kind, condition) and expense categories (active, order). Nothing in the Panel showed it, because the Panel always sends the whole body | technical, found 2026-10-22 |
| D118 | **Each test file closes both Prisma pools when it finishes**, and the test database URL caps the pool. Each file gets its own module registry, so each builds TWO clients — the helper's and the app's — and nothing ever disconnected the app's. Across twenty-six files that ran past Postgres's `max_connections`, failing with "sorry, too many clients already" in whichever file happened to be running. It had looked like an unrelated flake for weeks because the victim changed every run — though it was only ONE of two causes: a separate, older intermittency survives the fix and is recorded as open in TESTING.md, with a worktree at the previous commit failing at the same rate to show it was not introduced by payroll. A pool that is too small instead queues the parallel reads a payroll run makes until Prisma's own pool timeout fires, which is the same symptom from the other direction — hence `connection_limit=8` with per-file teardown, and `mapWithLimit` bounding the run's own fan-out | technical, found 2026-10-22 |
| D119 | **Loss of pay is priced on a payslip generated by hand, not only on a run.** The month-worked block on the one-off dialog was printed and nothing more, so raising the loss-of-pay days left the net where it was — which reads as the figure being wrong rather than as the block being decorative (Raj, 2026-10-22). It now adds a `Loss of Pay` deduction of monthly gross ÷ working days × unpaid days, through `lossOfPayAmount`, the same function a payroll run uses, so a correction issued by hand and the monthly run cannot disagree. The line is replaced on every edit rather than added to, so lowering the days lowers the deduction and clearing them removes it; the name is reserved for the line the system owns, and HR's own lines are never touched. It is priced from the MONTHLY SALARY ON RECORD rather than from the earnings typed on the payslip, because a day is a fraction of the month's pay | DENDO, 2026-10-22; PRD §117a, §117d |
| D120 | **A run line's payslip can be opened before it exists, as a preview.** HR asked to see the payslip from the run for a draft run as well as an approved one, so a month can be checked before anything is issued (Raj, 2026-10-22). `GET /payroll/run-lines/:id/payslip` returns the generated payslip when there is one and a preview otherwise, from `payslipFieldsFor` — the same function generation uses. That sharing is the whole point: a preview assembled separately would drift, and a preview that differs from the document is worse than none, because HR would be verifying something that is not what goes out. It writes nothing, so previewing a draft creates no payslip and counts towards no year-to-date figure, and its journal-entry reference is null until the entry is made rather than invented | DENDO, 2026-10-22; PRD §117d |
| D121 | **`npx tsc --noEmit` checks nothing in the Admin Panel.** Its root `tsconfig.json` is a project-references stub with `"files": []`, so the command exits 0 having compiled no file; the real check is `tsc -b`, which is what `npm run build` runs. Found 2026-10-22 when a `tsc --noEmit` that had just reported success was followed by an import of a module that does not exist. Verified by reintroducing the bad import: `tsc -b` reports TS2307, `--noEmit` reports nothing. Use `npm run build` or `npx tsc -b` in `apps/admin`; `npx tsc --noEmit` is genuine in `apps/backend`, which has an ordinary tsconfig | technical, found 2026-10-22 |
| D122 | **A run's payslips are issued in one act, and issuing stays separate from generating.** Approving payroll is a decision about money; issuing is a decision about what the employee reads, so approval must not silently publish — but that argues for one deliberate act, not one per person (Raj, 2026-10-23). `POST /payroll/runs/:id/payslips/issue` publishes every draft the run produced, in a single transaction, because half a month's payslips visible is worse than none: nobody can tell which half. Idempotent, since the usual reason for a second call is that the first was interrupted, and excluded people are left out because HR excluded them with a reason. The Panel confirms first, naming how many people will be able to see their pay, which is the part that cannot be undone | DENDO, 2026-10-23; PRD §117d |
| D123 | **Unmarked days are not printed on a payslip.** An unmarked day is a working day the register has no record for — not present, not absent, not leave, simply nothing — and it costs the employee nothing, because only loss-of-pay days are deducted. It is HR's information, not the employee's. It also contradicted the figure beside it: working days are HR's figure for the run while the unmarked count comes from the calendar, so a payslip could read "Working 26, Unmarked 27" and look as though it could not count. Kept on the run and in the generate dialog, where it usefully flags days nobody has recorded | DENDO, 2026-10-23; PRD §117a, §117d |
| D124 | **The bank account number is printed in full, on the payslip and to the employee.** It was masked to the last four from 2026-10-15, on the reasoning that a payslip travels by email and a PDF hands the number to whoever opens it. DENDO decided the opposite on 2026-10-23: the document is expected to carry the whole number, and a partial one is no use to somebody checking a payment against a bank statement. The trade-off has not gone away — a payslip PDF is still forwardable — so this is recorded as a decision rather than a correction. Payslips issued before that date held only the mask, never the number, so they were backfilled from the employee's bank details in a migration; the honest caveat, which DENDO accepted, is that it writes the CURRENT account onto a past payslip, so somebody who changed bank since would see an account they were not paid into. DEPLOYMENT.md carries a query to count those before deploying, and it was zero on dev | DENDO, 2026-10-23; PRD §117a |
| D125 | **Every payslip carries its own reference, and one issued outside a run is booked on its own.** A payslip generated singly reached NO accounting entry at all — an entry was built only from a payroll run's lines — so that money was paid with nothing in the books, and the document printed no reference of any kind, which is what made it look half-finished beside a run's payslip (Raj, 2026-10-26). Every payslip now gets `PS-YYYY-MM-NNN`, a run's included, since the two answer different questions. A payslip with no run behind it gets its own `JournalEntry` when it is ISSUED — not when generated, because a draft can still be deleted and an entry for a payslip that never went out would be a lie in the books. `JournalEntry.runId` became nullable alongside a new `payslipId`, with a CHECK constraint enforcing exactly one of the two, since Prisma cannot express an exclusive-or. No payroll-entry reference is invented for a one-off payslip: there is no run, and printing a month's run number would imply it was part of a run it was not | DENDO, 2026-10-26; PRD §117a, §117d |
| D126 | **A payslip issued outside a run carries all three numbers, and is booked as it is created.** Its payroll entry is a `PE-YYYY-MM-NNN` in its OWN series, not the run's: a `PR-` number means a monthly payroll run, and putting one on a payslip that was never in a run would mislead whoever traces it, the accountant most of all (Raj, 2026-10-26). The journal entry is made at CREATION rather than at issuing, so the number is on the document from the start; that is only safe because deleting the draft takes the entry with it, which the foreign key cascade does, so the books never hold a record of pay that never went out. Editing a draft REBUILDS the entry in place, keeping its `JE-` number — an entry left describing figures that have since changed would put the books out of step with the payslip they explain | DENDO, 2026-10-26; PRD §117a |
| D127 | **An intern's payslip does not print the journal entry number.** The accounting reference is DENDO's record of how the pay was booked; it says nothing about what the intern was paid, and it is not theirs to need (Raj, 2026-10-26). Hidden on the DOCUMENT rather than on one view of it, so a PDF that HR downloads and sends carries no more than the intern sees in the app. This needed the payslip to know who the person was, so `employeeTypeSnapshot` was added — snapshotted like every other value on a payslip, because somebody moving from intern to employee must not change a payslip already issued. **This is the ONLY difference between the two documents** (DENDO, 2026-10-26): there is exactly one branch on employee type in the whole payslip, and a test asserts that an intern's payslip and an employee's are otherwise identical. Anything else an intern's payslip shows differently — a stipend line rather than a salary one, a single leave pool — comes from their salary structure and the leave policy, not from the payslip | DENDO, 2026-10-26; PRD §117a |
| D128 | **A payroll run's journal entry is made with the run and rebuilt as it changes.** It used to be a button pressed after approval, which meant a run carried no journal entry number while HR was checking it and a payslip previewed from that run showed none — the thing Raj reported on 2026-10-26. It is now made when the run is opened, rebuilt on every change to the figures (an override, a recalculation, a change to the month's working days), and DELETED when the run is cancelled, so the books never hold a record of payroll that never happened. `POST /payroll/runs/:id/journal-entry` is gone; there is nothing left to press. A run with every line excluded keeps its entry with zero totals rather than throwing part way through an exclusion — the number is already printed on payslips, and losing it mid-edit would be worse than an empty entry that fills again | DENDO, 2026-10-26; PRD §117d |
| D129 | **A payslip prints the payroll entry and the journal entry, not its own number.** All three existed on the document briefly; printing the payslip's `PS-` number beside the payroll entry told the reader the same thing twice (Raj, 2026-10-26). The `PS-` reference stays on the RECORD, so HR can still quote any payslip by number, and comes off the document. What is printed is the payroll entry — a `PR-` number when a monthly run produced it, its own `PE-` number when it was issued outside one — and, for a full-time employee only, the journal entry | DENDO, 2026-10-26; PRD §117a |
| D130 | **An empty environment variable is not an unset one, and the CSP fallback must test for both.** The deploy passes `CSP_IMG_SRC: ${{ vars.CSP_IMG_SRC }}`; GitHub Actions substitutes an undefined repository variable with an EMPTY STRING rather than leaving it unset. The build used `??`, which falls back only on `undefined`, so the page shipped `img-src ;` — a directive with no source list, which the browser reads as "allow images from nowhere". Every image on production was blocked for a day: the logo, the sign-in artwork, profile pictures. Nothing caught it, because a policy forbidding everything is still a VALID policy, the dev server deliberately gets no policy at all, and no test had ever looked at what the build emits. The policy now lives in `apps/admin/csp.config.ts` so it can be imported and tested, the fallback is `?.trim() || …`, and a test asserts no directive is ever emitted bare — verified by reintroducing `??` and watching three tests fail | technical, found in production 2026-10-27 |
| D131 | **Sick leave stays visible to employees, balance and all.** Raj asked on 2026-10-26 that sick leave not be visible on the employee website, and it was never carried out. Asked again on 2026-10-27 which part to hide — the balance only, the balance and the accrual wording, or the leave type itself — he decided the opposite: leave it as it is. Recorded because it was an instruction given and then reversed, and without this note the next person to read the 2026-10-26 request would hide it. The PRD is the reason it was worth asking rather than assuming: §55–57 give sick leave a real pool employees spend, with a medical certificate over one day, so removing the type would have contradicted the PRD and needed a backend change — while hiding only the balance would have left people applying against an entitlement they could not see | DENDO, 2026-10-27; PRD §55, §56, §57 |
| D132 | **The employee website's list screens are panels, not loose stacks of cards.** Every list screen was a page heading, a button floating at the far right, and a stack of cards below it — each card drawing its own border, so ten rows drew ten boxes and the page read as a pile. A list is now one framed panel: a header naming the list, the count in it, and the button that adds to it, over rows divided by a line with the state's colour down the left edge. The colour never carries meaning alone — the badge beside it says it in words, which is what matters for anyone who cannot tell amber from green. Settled on Leave & requests (D131's screen) and extracted to `apps/admin/src/employee/components/Panel.tsx` rather than copied, so the next screen inherits it. Two traps are recorded in its tests: a bare `p-0` keeps `CardContent`'s own `sm:p-6` above 640px because tailwind-merge resolves each breakpoint group separately, and a row that is a Card makes `closest('div.rounded-xl')` in a test match the whole panel — rows carry `data-panel-row` for that | DENDO, 2026-10-27 |
| D133 | **An admin table carries its own name, count, filters and pager, inside its own frame.** The admin half of D132. A table already draws a frame, so `TablePanel` supplies the header rather than wrapping the table in a second box: the list's name and count, the button that adds to it, the fields that narrow it in a row beneath, and the pager in the footer — where previously the create button sat in the page header, the filters floated above the frame and the pager fell out of the bottom of it. Where the page already names the list — the tab rows on Approvals, Attendance, Payroll and Reimbursement — the panel takes a `heading` instead (Approvals puts the tab row itself in the panel header) or a title that adds the noun rather than repeating the tab. Two cards holding a single dropdown each (task status, salary employee picker) became the control itself; the dashboard's "Needs attention" card no longer stretches to match the four-row card beside it, which left 83px of nothing under two lines | DENDO, 2026-10-27 |
| D65 | Android 13+ notification permission is requested through `PermissionsAndroid`, not `messaging().requestPermission()`. The Firebase method is a stub on Android that resolves AUTHORIZED without prompting, so every Android employee registered a token and then received nothing — invisibly, because FCM reports such sends as delivered | technical, forced by a library stub |
| D63 | `apps/mobile/firebase.json` sets `messaging_ios_foreground_presentation_options` to badge/sound/list. react-native-firebase defaults it to an empty array, which is `UNNotificationPresentationOptionNone` — iOS is told to display nothing, so push arrived and was discarded. `banner` is omitted because the app draws its own ForegroundNotificationBanner and both would show two banners for one notification | technical, forced by the library default |
| D64 | The iOS Release configuration uses `DendoPeopleRelease.entitlements` (`aps-environment: production`). The file existed but was wired to no configuration, so a store build would have shipped the development entitlement and push would fail silently for real users. Xcode clamps entitlements to what the provisioning profile grants, so this has no effect until a distribution profile exists | technical, required before store distribution |
| D62 | Both apps are compiled on the CI runner and only the output is deployed; the production box installs dependencies, migrates and restarts. It is a t3.micro with 1 GiB, where `tsc` was OOM-killed (exit 137) and Vite thrashed for 35+ minutes even with swap. `prisma generate` still runs on the server, because the query engine is platform-specific | technical, forced by the instance size |
| D61 | Leave balance totals are grouped by entry type, not by sign. `consumedTotal` counts `CONSUMPTION` net of `REVERSAL`; it once summed every negative amount, which reported an admin's downward adjustment (D58) to the employee as leave they had taken | technical, required by D58 |
| D60 | Mobile date and time fields accept typing *and* a picker, drawn in JavaScript rather than with `@react-native-community/datetimepicker`. That module's Fabric component does not link against RN 0.87's prebuilt core, and building core from source to fix it produces a modulemap conflict instead. Drawing it ourselves also makes the picker testable, which the native wheel never was. Task "hours worked" keeps free text — it is a duration, so an AM/PM picker would be meaningless there | DENDO, 2026-09-03 |
| D56 | Accepted certificate types are editable in Settings; the employee app offers exactly the configured list, so nobody picks a file that would only be refused after upload | DENDO, 2026-08-24 |
| D46 | Attendance finalisation writes `ABSENT` rows only for unexplained working days; non-working days get no row and are derived from the calendar | technical, avoids ~60 empty rows per employee per year |
| D47 | Scheduled jobs are guarded by an in-process set AND a Postgres advisory lock — advisory locks are session-held and re-entrant, so they cannot prevent same-process overlap | technical, found by test |
| D43 | A partial-day leave consumes 0.5 Casual Leave, regardless of hours | DENDO, 2026-08-21 |
| D44 | Approving leave or WFH writes attendance rows for the covered working days; a day with a real punch is never overwritten | DENDO, 2026-08-21 |
| D45 | `MonthCalendarConfig` records that a month's calendar was configured, distinguishing "no Saturdays off" from "not yet set up" | technical, required by D25 |
| D41 | The last active Super Admin cannot be removed or demoted. DENDO operates a single Super Admin, so this has no in-app recovery path | DENDO, 2026-08-21 |
| D42 | Changing an admin's role, department scope, or password revokes their sessions; a rename does not | DENDO, 2026-08-21 |
| D40 | `Employee.email` is unique among NON-TERMINATED employees only — a consequence of D38, so a rehire can reuse their work email | technical, required to make D38 workable |
| D36 | Dev seed: 3 departments, 2 shifts incl. an overnight one, 1 office location, 3 admins, 5 employees (one an intern) | DENDO, C7 |
| D37 | Office location seeded with DENDO's real coordinates (12.9158, 77.6165). This is an initial database row only — the Admin Panel owns it thereafter, so relocating the office is never a code change | DENDO, 2026-08-21 |
| D66 | **Hold** an employee instead of terminating them: status `INACTIVE`, login refused and sessions revoked, but the department assignment stays open and pending requests stay pending. Accrual and absence marking pause, and paused months are **not** credited back on return. `expectedReturnOn` is informational; nothing reactivates automatically. See [modules/employees-departments.md](modules/employees-departments.md) | DENDO, 2026-09-21 |
| D67 | **Both attendance location controls are switchable.** The geofence (`attendanceGeofenceEnabled`, default on) and the office-network IP check (`attendanceIpCheckEnabled`, default off, with `attendanceAllowedIpRanges`) are each turned on and off at runtime in Admin Panel → Settings. Per the §6 matrix (global settings: HR read, Super Admin R/W), only a Super Admin can change them. When a control is on, an off-site or off-network check-in is refused and a check-out is flagged. Distance and IP are always recorded, whether or not a control is on | DENDO, confirmed by Raj 2026-10-06; resolves OQ-20 |
| D68 | **Casual Leave beyond the balance is one partly-unpaid request**, not a refusal. The days the balance covers are charged to the ledger; the shortfall is recorded as `unpaidDays` (loss of pay) and recomputed at approval. An admin may instead pay the whole absence into a negative balance (D22), which is flagged on the request. A wholly unpaid request writes no ledger row. This amends PRD §55/§100's "requested days ≤ available balance"; the 7-day cap (D59) still applies | Raj, 2026-10-06, confirming the 2026-09-21 change (`2784098`); resolves OQ-19 |

### D12 in practice

This is the single most load-bearing decision in the schema. PRD §98 and §106
require that changing current configuration never rewrites history. Three
mechanisms implement it:

1. **Temporal rows** — `EmployeeDepartmentAssignment` and `ShiftAssignment`
   carry `effectiveFrom`/`effectiveTo`. A transfer closes one row and opens
   another; it never updates a foreign key in place. This is why `Employee` has
   no `departmentId` column: a mutable FK would silently rewrite every historical
   report the moment somebody changed departments.
2. **Value snapshots** — `Attendance` copies the shift name, start/end minutes,
   grace period, office coordinates, radius, and the computed distance onto the
   row at punch time. An admin reviewing a record from March sees the rules that
   were actually applied in March.
3. **Actor snapshots** — `AuditLog` stores the acting admin's name and email
   alongside the FK, so PRD §95 (audit survives admin deletion) holds even if
   the `Admin` row is later hard-deleted.

---

## 4. Invariants the schema cannot express

Prisma cannot declare partial unique indexes or check constraints. These must be
added as raw SQL in the first migration, and each needs a test. Listing them
here so they are not lost between review and implementation.

```sql
-- One open department assignment per employee.
CREATE UNIQUE INDEX employee_open_department_idx
  ON "EmployeeDepartmentAssignment"("employeeId")
  WHERE "effectiveTo" IS NULL;

-- Exactly one active office location (PRD §31).
CREATE UNIQUE INDEX office_location_single_active_idx
  ON "OfficeLocation"(("isActive")) WHERE "isActive";

-- A Department Admin must have a department; other roles must not.
ALTER TABLE "Admin" ADD CONSTRAINT admin_department_scope_chk CHECK (
  ("role" = 'DEPARTMENT_ADMIN' AND "departmentId" IS NOT NULL) OR
  ("role" <> 'DEPARTMENT_ADMIN' AND "departmentId" IS NULL)
);

-- Shift minutes are wall-clock minutes.
ALTER TABLE "Shift" ADD CONSTRAINT shift_minute_range_chk
  CHECK ("startMinute" BETWEEN 0 AND 1439 AND "endMinute" BETWEEN 0 AND 1439);

-- Working-day exception types and their boolean must agree.
ALTER TABLE "WorkingDayException" ADD CONSTRAINT working_day_exception_chk CHECK (
  ("type" = 'COMPENSATORY_WORKING_DAY' AND "isWorkingDay" = true) OR
  ("type" <> 'COMPENSATORY_WORKING_DAY' AND "isWorkingDay" = false)
);

-- A refresh token belongs to exactly one subject.
ALTER TABLE "RefreshToken" ADD CONSTRAINT refresh_token_subject_chk CHECK (
  ("subjectType" = 'EMPLOYEE' AND "employeeId" IS NOT NULL AND "adminId" IS NULL) OR
  ("subjectType" = 'ADMIN'    AND "adminId"    IS NOT NULL AND "employeeId" IS NULL)
);

-- employeeCode is DEN-#### and is never reused, including after a permanent
-- deletion (D27). A Postgres sequence gives this for free: sequences do not
-- roll back, so a deleted employee's number is simply never issued again.
CREATE SEQUENCE employee_code_seq START 1;
-- Application formats as: 'DEN-' || lpad(nextval('employee_code_seq')::text, 4, '0')

-- One baseline rule per weekday per period.
CREATE UNIQUE INDEX work_week_rule_open_idx
  ON "WorkWeekRule"("dayOfWeek") WHERE "effectiveTo" IS NULL;

-- Date ranges point forward.
ALTER TABLE "WfhRequest" ADD CONSTRAINT wfh_date_order_chk
  CHECK ("toDate" >= "fromDate");
ALTER TABLE "LeaveRequest" ADD CONSTRAINT leave_date_order_chk
  CHECK ("toDate" >= "fromDate");

-- Sick leave over one day requires a certificate (PRD §57).
-- Belt and braces: the service layer checks this too, but the constraint means
-- no code path — migration, script, or bug — can create a non-compliant row.
ALTER TABLE "LeaveRequest" ADD CONSTRAINT sick_leave_certificate_chk CHECK (
  NOT ("type" = 'SICK' AND "days" > 1 AND "medicalCertificateFileId" IS NULL)
);
```

Additionally, the audit table is append-only by grant, not merely by convention:

```sql
REVOKE UPDATE, DELETE ON "AuditLog" FROM dendo_app;
```

---

## 5. Key algorithms

### 5.1 Resolving `workDate` (D4)

At check-in the server does **not** use the calendar date. It:

1. Loads the employee's `ShiftAssignment` covering today and yesterday.
2. If yesterday's shift `isOvernight` and the current time is before that
   shift's end minute, `workDate` = yesterday.
3. Otherwise `workDate` = today.

A 22:00–06:00 shift starting on the 5th therefore produces one row with
`workDate = 5th`, `checkInAt` on the 5th, and `checkOutAt` on the 6th. The
`@@unique([employeeId, workDate])` constraint then means "one attendance record
per shift", which is what the break and checkout logic assume.

**Overlap window (D24, confirmed 2026-08-21):** when a punch at e.g. 05:30 could
belong to either yesterday's still-running night shift or today's morning shift,
the still-open earlier shift wins. In practice such a punch is nearly always the
night worker checking out, not the morning worker arriving early.

### 5.2 Casual Leave accrual (D3)

A scheduled job runs monthly and inserts one `ACCRUAL` row of `+1.00` per active
employee, with `periodMonth` set to the first of the month. The unique constraint
on `(employeeId, type, entryType, periodMonth)` makes it idempotent: a retry, a
double-trigger, or a manual re-run cannot double-credit.

Balance is always `SUM(amount)` over the ledger. Approving leave inserts a
negative `CONSUMPTION` row in the same transaction as the status change;
cancelling an approved request inserts a compensating `REVERSAL`. Nothing is ever
updated or deleted, so PRD §54 ("must not incorrectly reset unused CL") is
structurally guaranteed rather than defended by careful coding.

Employees joining mid-month get the full 1.00 for that month (D3).

### 5.3 Forgotten checkout (PRD §39, §87)

A scheduled job finds attendance rows where `checkInAt IS NOT NULL`,
`checkOutAt IS NULL`, and the snapshotted shift end was more than
`forgotCheckoutReminderDelayMinutes` (default 60) ago, then sends one reminder
and raises a `FORGOT_CHECK_OUT` flag.

The job **never writes a checkout time**. PRD §40 is explicit, so the checkout
column is written only by the employee's own punch or by an approved
`AttendanceRequest`.

---

### 5.3a Loss of Pay, and how it relates to negative balances (D22, D26)

> **Superseded by D68 (2026-09-21, confirmed 2026-10-06).** A Casual Leave
> request the balance cannot fully cover is no longer refused at submission. It
> stays one request: the covered days are charged and the shortfall is recorded
> as `unpaidDays`, recomputed at approval. An admin may instead tick "pay it
> all" up front, which pushes the balance negative (D22). See
> [modules/leave-permission-wfh.md](modules/leave-permission-wfh.md). The text
> below describes the design before that change.

D22 and D26 both address "the employee wants leave the balance cannot cover", so
the boundary between them has to be explicit or the two will overlap in code.

**They operate at different moments, and both survive intact (confirmed by DENDO
2026-08-21):**

- **At submission**, the Casual Leave balance check stays hard, satisfying
  PRD §55. An employee with 0 CL applies through the **Loss of Pay section**
  instead — a separate, always-available leave type with no balance and no
  maximum. Admin approves or rejects it like any other request. This is the
  normal path for an absence the balance cannot cover, and it means the employee
  is never stuck: there is always a route to request time off.
- **At approval**, the balance may have fallen since submission because another
  request was approved first. Only there may the admin knowingly override and
  push the balance negative (D22), via an explicit `allowNegativeBalance: true`,
  which stamps `approvedIntoNegativeBalance` on the request so HR can see it.

A negative balance is therefore reachable only through a deliberate admin action
on an already-submitted request — never by an employee over-applying. PRD §55
stands unamended.

**No auto-suggestion (D29).** The employee navigates to Loss of Pay themselves;
the app does not detect a short balance and steer them there. Worth revisiting if
employees turn out not to find it, but that is a UX change, not a rule change.

`LOSS_OF_PAY` writes no ledger rows. An LOP day is not a CL day, and the two must
not net against each other.

### 5.3b Charging working days only (D20)

`LeaveRequest.days` counts only days that resolve to working days under §5.4, so
Friday–Monday across a weekend charges 2, not 4. `calendarDays` stores the full
span alongside it, so the difference is auditable rather than looking like an
arithmetic bug. The client never computes `days` — the server owns it, because
the working-day calendar can change between the client rendering the form and the
request arriving.

### 5.4 Is this date a working day? (D13, D14, D19)

Resolution order, all evaluated in `Asia/Kolkata`:

1. Look for a `WorkingDayException` on that exact date. If one exists, its
   `isWorkingDay` wins — this covers non-working Saturdays, holidays, and
   compensatory working Sundays.
2. Otherwise fall back to the `WorkWeekRule` in effect for that date. Baseline:
   Sunday non-working, Monday–Saturday working.

**Why exceptions are explicit dates, not a recurrence rule.** The requirement is
that HR designates *which* Saturdays are off, month by month. A rule such as "2nd
and 4th Saturday" would be a different system: it silently assumes every month
has the same shape, and it breaks the moment a month has five Saturdays or HR
picks the 1st and 3rd. Storing the actual dates means a five-Saturday month is
not a special case at all — it is just a list with more entries. `GET
/work-calendar/months/{YYYY-MM}` returns that month's real Saturdays so the Admin
Panel renders whatever the month actually contains.

`PUT .../saturday-offs` is a declarative replace rather than an append: the list
you send becomes the truth for that month. That makes the admin screen a simple
"tick the Saturdays that are off, save" with no separate delete flow, and makes
the operation safely repeatable.

**One deliberate consequence:** because `CalendarEvent` no longer carries
`HOLIDAY`/`WEEKLY_OFF`/`WORKING_DAY`, there is exactly one place the system asks
"was this a working day". Two sources would eventually disagree, and attendance
depends on the answer.

**This unblocks `ABSENT`.** A day is `ABSENT` when it resolved to a working day,
the employee had a shift assignment, and no attendance, approved leave, or
approved WFH exists for it. That computation was impossible before D13/D14.

### 5.5 Sessions and immediate revocation (D17)

Access tokens are short-lived and stateless. Refresh tokens are stored as SHA-256
hashes in `RefreshToken` and are revocable, because two PRD rules require killing
a live session on the spot:

- PRD §6.5 — terminating an employee disables login **immediately**.
- PRD §95 — removing an admin revokes their access.

Termination and admin removal therefore both bulk-revoke that subject's tokens in
the same transaction as the status change. A stateless-only scheme would leave a
terminated employee working until their access token expired, which is not what
"immediately" means.

Rotation chains via `replacedById`, so presenting an already-consumed refresh
token is detectable as replay.

### 5.6 Certificate retention and purging (D28)

Medical certificates are kept **1 year from upload**, then purged by a scheduled
job.

Purging deletes the bytes from object storage and stamps `FileObject.purgedAt`.
**The database row is not deleted**, and `LeaveRequest.medicalCertificateFileId`
is `onDelete: Restrict` specifically so the retention job cannot orphan or
silently alter an approved leave record. The request continues to show that a
certificate was supplied and that it has since expired; downloads return 410
`FILE_PURGED`.

This is the one scheduled job that destroys data, so it warrants care:

- It must never touch a certificate attached to a request still `PENDING`.
- It should be introduced with a dry-run mode, and its deletions audited like any
  administrative action (PRD §97).
- 1 year is a configurable setting (`medicalCertificateRetentionDays`), not a
  constant, because retention policy is the kind of thing that changes.

### 5.7 What "not hard-coded" means here (D37)

DENDO's real office coordinates seed the first `OfficeLocation` row. That is not
hard-coding, because no application code reads a coordinate constant: the
geofence check loads the active `OfficeLocation` row at punch time, and
`POST /office-locations` + `/activate` are how it changes. Moving office is an
Admin Panel action.

The same principle holds throughout, and is worth stating because it is easy to
erode:

| Configurable at runtime | Where it lives |
|---|---|
| Office coordinates and radius | `OfficeLocation`, Super Admin |
| Shift names, times, grace period, break length | `Shift`, admin-managed |
| Departments | `Department`, Super Admin |
| Which Saturdays are off | `WorkingDayException`, per month, HR |
| The working week itself | `WorkWeekRule` |
| Grace period, CL cap, accrual, retention, timezone | `SystemSetting` |

The seed writes starting values into these tables and nothing more. No business
rule is expressed as a constant in application code — if one ever needs to be,
that is a signal it belongs in `SystemSetting` instead.

### 5.8 Single Super Admin — recovery risk (D41)

DENDO operates one Super Admin account. D41 stops that account being removed or
demoted, which closes the lockout path that runs through the application.

It does not close the other one: **if that password is lost, nothing in the
system can reset it.** Admins reset employee passwords, and Super Admin resets
other admins — but no role can reset the sole Super Admin, by design.

Three ways to address it, in ascending order of effort:

1. **A second Super Admin account**, credentials held securely. One line of
   operational process, no code.
2. **A break-glass CLI command** run with database access, creating or resetting
   a Super Admin. Auditable, but anyone with server access can use it.
3. **Password reset by email**, which the PRD does not currently describe for
   any role (§6.3 gives employees no self-service reset at all).

**Resolved 2026-08-21 with option (1).** A second Super Admin exists
(`super.backup@dendo.local` in the dev seed). Its credentials should be held
securely and not used for daily work — its purpose is to be the account that can
still reset the other one.

## 6. Authorization matrix

Enforced in the query builder — department scope is applied as a `WHERE` clause,
never as a post-fetch filter, so an unauthorized row is never loaded (PRD §25,
§107). `Dept` = Department Admin, scoped to their own department.

| Area | Employee | Dept Admin | HR Admin | Super Admin |
|---|---|---|---|---|
| Own profile (editable fields) | R/W | – | – | – |
| Employee records | own, read | dept, read | all, R/W | all, R/W |
| Employee credentials | – | – | write | write |
| Terminate employee | – | – | write | write |
| Permanently delete employee | – | – | – | write |
| Departments | – | read | read | R/W |
| Admin accounts | – | – | – | R/W |
| Shifts & assignment | own, read | dept, read | R/W | R/W |
| Office location | – | – | read | R/W |
| Attendance records | own | dept, **read** | all, R/W | all, R/W |
| Attendance flags & requests | own | dept, **read** | all, approve | all, approve |
| Leave / Permission / WFH | own | dept, **read** | all, approve | all, approve |
| Performance tasks | own, R/W until locked | dept, review | all, review | all, review |
| Queries (non-confidential) | own | dept | all | all |
| Queries (confidential) | own | **denied** | all | all |
| Calendar (informational events) | read | read | R/W | R/W |
| Work calendar — Saturday offs, holidays | read | read | R/W | R/W |
| Work calendar — weekly baseline | read | read | read | R/W |
| Notifications | own | own | own | own |
| Audit logs | – | – | – | read |
| Global settings | – | – | read | R/W |

**This matrix is executable.** `apps/backend/tests/permissions.test.ts` asserts
these rules directly, and each feature module adds endpoint-level rows to its own
test file. The policy layer is tested rather than merely documented because this
matrix was wrong once — see the first bullet below.

Three rows deserve emphasis because they are the ones most likely to be softened
by accident during implementation:

- **Department Admin cannot approve anything** (corrected 2026-08-21, C1). PRD
  §24 grants them exactly four capabilities: view department employees, view
  their tasks, review performance records, and give performance feedback. Leave,
  permission, WFH, and attendance-request *administration* are listed under HR
  Admin in §23. An earlier draft of this matrix granted Department Admin
  department-scoped approval rights; that was over-permissive and is now
  read-only. Performance review remains their one write capability.
- **Confidential queries** — Department Admin denial is enforced at the database
  query level and must have a test that calls the API directly with a Dept Admin
  token (PRD §105, §128).
- **Permanent deletion** — Super Admin only, and distinct from termination.

---

## 7. Open questions

All eleven questions raised during design review were answered by DENDO on
2026-08-21 and are recorded as D13–D29 above.

| # | Item | Status |
|---|---|---|
| ~~OQ-8b~~ | ~~Certificate retention period~~ | **RESOLVED** — 1 year, then purge (D28, §5.6). |
| ~~OQ-11~~ | ~~Auto-suggest Loss of Pay~~ | **RESOLVED** — no; the employee finds the section (D29). |
| ~~OQ-12~~ | ~~Removed admin email reuse~~ | **RESOLVED 2026-08-22** — yes. Unique among non-removed admins only, mirroring D40. |
| ~~OQ-13~~ | ~~Sole Super Admin password recovery~~ | **RESOLVED 2026-08-21** — a second Super Admin account now exists (dev seed: `super.backup@dendo.local`). Credentials to be held securely and not used day to day. |
| ~~OQ-14~~ | ~~Shift deactivation guard~~ | **RESOLVED 2026-08-22** — blocked while active employees are rostered now or in future; past assignments never block it. |
| ~~OQ-15~~ | ~~Overall performance rating~~ | **RESOLVED 2026-08-24** — the components stand alone. Attendance %, punctuality %, hours and task completion are shown as four figures; no combined rating is computed. A blended number affects appraisals, and any weighting not given by DENDO would be invented. The report says so on screen. |
| ~~OQ-16~~ | ~~Attendance percentage denominator~~ | **RESOLVED 2026-08-24** — confirmed as built. Holidays, weekly offs and approved leave are excluded from expected days, so an authorised absence never lowers the figure; HALF_DAY counts as 0.5 attended. `expectedDays()` is the single definition shared by the percentage and the "Working days" column. |
| ~~OQ-17~~ | ~~Report retention and access~~ | **RESOLVED 2026-08-24** — no archival copy. Reports are generated on demand and never stored: a stored copy is a second set of employee data to secure and one that can disagree with the live screen. Access is recorded in the audit log instead (D52). |
| ~~OQ-18~~ | ~~Auditing report access~~ | **RESOLVED 2026-08-24** — required by PRD §117 and now implemented as D52. |

### Raised and resolved 2026-10-06

| # | Item | Status |
|---|---|---|
| ~~OQ-19~~ | ~~Casual Leave beyond the balance becomes a partly-unpaid request (`2784098`)~~ | **RESOLVED 2026-10-06** as D68: confirmed as intended. |
| ~~OQ-20~~ | ~~Attendance controls added after the 2026-09-22 penetration test (`914e07a`)~~ | **RESOLVED 2026-10-06** as D67: DENDO wants both the geofence and the IP check switchable. |

Reports (added 2026-08-24) are a client-side composition over existing
endpoints; the API has no `/reports` *data* resource — only
`POST /reports/access`, which records who read what (D52). The three questions
they raised were answered by DENDO on 2026-08-24 and are closed above.
OQ-12 and OQ-13 were resolved on 2026-08-22 and 2026-08-21 respectively — an
earlier revision of this paragraph still described them as open.
Every rule needed to build the modules delivered so far has been
decided by DENDO and recorded above. Anything discovered during
implementation goes back through PRD §132 rather than being resolved in code.

---

## 8. Deferred technical choices

Not blocking, but decide before the relevant module is built:

- **Charts library — confirmed: `react-native-gifted-charts` (D18, D33).** Both
  libraries clear RN 0.87 on paper; the difference is native surface area.
  Victory Native XL requires React Native Skia, Reanimated, and Gesture Handler,
  and Skia's New Architecture support is the historical friction point — three
  native dependencies must each be current for a just-released RN. Gifted Charts
  needs `react-native-svg` plus a linear-gradient package, a materially smaller
  bet on a bleeding-edge RN version. Victory XL wins on large-dataset
  interactive charts, which HR dashboards (attendance trends, leave usage) do not
  need. One task remains: a one-hour spike rendering a single chart on a real
  RN 0.87 build, since neither library publishes an explicit 0.87 compatibility
  statement. If it fails there, Victory XL is the fallback.
- **Scheduler — approved: `node-cron` + PostgreSQL advisory lock (D16).** No
  Redis. The lock (`pg_try_advisory_lock`) means only one backend instance runs a
  given job even after horizontal scaling. The CL ledger's uniqueness constraint
  already makes accrual double-fire harmless; the lock is what protects the jobs
  that are *not* idempotent, chiefly notification sends.
- **Refresh tokens — approved and now in the schema (D17).** See §5.5.
- **Auth parameters (D34, D35)** — 15-minute access tokens, 30-day refresh
  tokens, minimum 8-character passwords with no complexity rules. The relaxed
  password policy is defensible here specifically because admins create every
  password (PRD §6.2) and employees cannot change them — there is no user-chosen
  password to be weak. It would need revisiting if employees ever gain
  self-service password change.
- **Node version** — Node 22 via `nvm use 22`; nvm is already installed on the
  dev machine. The shell currently defaults to Node 20.20.2, so either run
  `nvm use 22` per shell or add an `.nvmrc`.

---

## 8b. Working agreement

- **Every module ships with its tests before the next one starts.** Raj reviews
  decisions, not code — so the tests, not the prose, are what hold the agreed
  business rules in place. A module without tests is an unreviewed module.
- **No invented business rules.** Anything undefined goes to §7 and to DENDO,
  never to a plausible default (PRD §131/§132).
- **"Not hard-coded" means admin-configurable** — see §5.7.

## 9. Suggested review order

1. §3 decisions — confirm nothing contradicts DENDO's intent.
2. §6 authorization matrix — the most expensive thing to get wrong.
3. `schema.prisma`, starting with `Attendance`, `LeaveLedgerEntry`, and the two
   temporal assignment tables. These carry the history guarantees.
4. `openapi.yaml` — skim the tags, then read Leave and Attendance closely; they
   hold the business rules.
5. §7 open questions — route to DENDO.

Once approved: first migration (including the §4 raw SQL), dev seed data, then
the auth and RBAC middleware before any feature module, since every module
depends on both.
