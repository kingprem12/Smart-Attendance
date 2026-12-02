# Module — Payroll & Payslips

**Status:** implemented and tested (30 backend tests, 51 web tests) · **PRD:** §117a
**Code:** `src/payroll/`, `apps/admin/src/features/payroll/`, `apps/admin/src/pages/Payroll*.tsx`,
`apps/admin/src/pages/PayComponentsPage.tsx`, `apps/admin/src/components/PayslipDocument.tsx`,
`apps/admin/src/employee/pages/PayslipsPage.tsx` · **Tests:** `tests/payroll.test.ts`,
`src/pages/__tests__/Payslips*.test.tsx`, `src/components/__tests__/PayslipDocument.test.tsx`,
`src/employee/__tests__/PayslipsPage.test.tsx`

Built 2026-10-15 at DENDO's request: HR records what each person is paid,
prepares a monthly payslip, and issues it for the employee or intern to read
and download.

---

## The one rule the whole module rests on

**The system calculates no pay.** It formats, stores and serves payslips.

Every figure on a payslip is one HR entered or accepted. A pay cut for
unauthorised leave is HR's judgement — nothing is derived from the attendance
or leave records, deliberately, so no amount on a payslip is one HR did not
choose (D78).

What the components give is a *starting* figure, so a draft arrives prefilled
rather than blank.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/payroll/components` | Super, HR |
| POST/PATCH/DELETE | `/payroll/components`, `/:id` | Super, HR |
| GET | `/payroll/salaries/:employeeId` | Super, HR |
| PUT | `/payroll/salaries/:employeeId` | Super, HR |
| POST | `/payroll/payslips` | Super, HR |
| PATCH/DELETE | `/payroll/payslips/:id` | Super, HR |
| POST | `/payroll/payslips/:id/publish` | Super, HR |
| GET | `/payroll/payslips` | Super, HR — **and an employee, narrowed to their own issued** |
| GET | `/payroll/payslips/:id` | the same |

**A Department Admin reaches none of it**, including the component library.
The two employee-reachable endpoints cannot be gated by role at the route — an
employee has to pass through them — so the check is in the service. A live
check on 2026-10-15 caught `GET /payroll/payslips` missing it and returning
everybody's pay to a Department Admin; the route-gated endpoints had all been
tested and all passed. Both now have their own test.
That is stricter than everywhere else in the Panel, where they may read their
own department: being in charge of people does not entitle an administrator to
their salaries (D84).

---

## Rules enforced

### A payslip never changes under the person it is about

Everything the document states is copied onto it at generation — name, code,
department, designation, monthly gross, bank name and account, the company
letterhead, and every line. A transfer, a rename, a pay rise or a new
registered address therefore cannot rewrite a payslip somebody has already been
paid against (D81). A test changes each of those afterwards and asserts the
payslip did not move.

### Draft, then issue, and issued is final

Publishing locks the payslip against edit, delete and a second publish
(`PAYSLIP_PUBLISHED`, `ALREADY_PUBLISHED`), and only then can the employee see
it. An editable payslip that someone has already been paid against is a worse
failure than a correction made outside the system (D82).

An edit replaces the lines wholesale rather than merging, so a line HR deleted
stays deleted.

### One per person per month

`@@unique([employeeId, month])`; a second attempt is `PAYSLIP_EXISTS`. A draft
can be discarded and a fresh one generated for the same month.

### The month's own salary, not today's

`EmployeeSalary` is temporal. Generation resolves the figure in force at the
**end** of the month being paid, so a mid-month revision applies to that month
and a payslip for July still finds July's figure years later (D80).

No salary on record for that month is `NO_SALARY_SET`, not a payslip of zero.

### The pay date is always typed

Required, with no default, in the schema and in the dialog. DENDO credits
salaries on a different date each month, so any date the system offered would
sometimes be wrong on a document stating when somebody was paid (D83).

### A percentage cannot exceed 100

`PERCENT_OUT_OF_RANGE`. A component at 150% of gross would quietly pay more
than the gross it is a share of.

### Amounts are non-negative, to two places

A negative deduction is an earning written in a way nobody would spot on a
payslip.

### The account number is masked before it is stored

`••••4207` is what goes onto the payslip, so a leaked or forwarded PDF cannot
carry the full number — and the admin panel, which does hold the full number
for making the transfer, is not where the payslip gets it from.

### A draft is invisible, not forbidden

An employee asking for a draft, or for somebody else's payslip, gets 404. A 403
would confirm that the payslip exists.

---

## The payslip itself

`PayslipDocument` renders one for the screen and for print, and lives in
`components/` with a structural prop type: the admin panel and the employee
website both use it, and the employee bundle must not import from the admin
side (D76).

"Download" is the browser's print-to-PDF of that same markup (D85). One copy of
the layout serves screen and document, so they cannot drift, and there is no
second renderer to keep in step with the first.

The net pay is stated in words as well as figures, grouped the Indian way —
lakh and crore, not million.

---

## The month worked, the leave summary and year to date (added 2026-10-20)

Three optional blocks, all entered by HR and all fillable from the records
(D104). `GET /payroll/payslips/suggest` reads attendance, the leave ledger and
issued payslips and hands back figures; **it never writes**. That is what
keeps D78 intact — a derived figure written straight onto a payslip would be
indistinguishable from one HR approved.

| Block | What the suggestion offers |
|---|---|
| The month worked | working, payment, absent, loss-of-pay and unmarked days |
| Leave summary | each pool's allocated, used and balance |
| Year to date | the gross and each line, from issued payslips |

All three blocks fill **as the dialog opens** and stay locked until HR presses
that block's Edit — the records are what HR wants nearly every time, and a
pre-filled editable field is easy to disturb by accident on a pay document
(Raj, 2026-10-21; D108). Unlocking a block reveals a re-read button beside
each figure, so each of the five attendance figures can be refreshed
**individually** as well as all at once: HR trusts the register for working
days while knowing better than it does about a particular absence. The reading
is cached per person and month, so filling five fields one at a time asks the
server once.

The leave rows are printed under **Type / Allocated / Used / Balance**
headings, and a full-timer's two pools differ from an intern's one — the same
split the policy draws (§53).

### Payment days, and what is not deducted

`paymentDays` is working days less the **unpaid** days — Loss of Pay requests
in full, plus the unpaid portion of a leave the balance could not cover. It is
**not** less the absent days (D106). Being marked absent is a matter for HR to
price; deducting it automatically is exactly what D78 forbids, and this is the
easiest place to breach it by accident.

A leave straddling the month boundary is counted whole rather than
apportioned. Splitting it needs the working days of each half, and HR can
correct the figure — which is the point of a suggestion.

### What is left off

A figure HR does not fill in is omitted rather than printed as a zero nobody
chose, and a block with nothing in it is not printed at all. The year-to-date
columns appear only when the lines carry them: DENDO began issuing payslips in
October 2026, so the first year is partial (D105), and a column of blanks
would be worse than no column.

---

## Configurable, not constant

| Thing | Where |
|---|---|
| Which earnings and deductions exist | `PayComponent`, from the Panel |
| What each starts at | the same |
| Which apply to a person | chosen per payslip, from the ones offered to their kind (`PayComponent.appliesTo`: everyone, full-time only, interns only) |
| Each person's monthly figure | `EmployeeSalary`, with history |
| Company name, address, closing note | Settings → **Payslip letterhead**, Super Admin only (`payslipCompanyName`, `payslipCompanyAddress`, `payslipFooterNote`) |
| PAN and GSTIN | the same card. Left off the payslip while empty — an invented number on a pay document is worse than none |
| A second address, and what to call it | the same card, behind an on/off toggle (`payslipSecondAddressEnabled`, `payslipCompanySecondAddress`, `payslipSecondAddressLabel`) |
| What each breakdown line starts at | the component library **or** the Generate dialog, per payslip — changing it there leaves the library's default alone |

The address and note are blank by default and left off the page while blank: an
invented address on a pay document is worse than none. They are edited on the
Settings page and recorded on each payslip as it is issued, so filling them in
changes every payslip issued from then on and none that already went out.

---

## Open question

None open. Reimbursement — an employee claiming money they spent for the
company — is a separate module DENDO asked for on 2026-10-15 and is not built
here; see BACKLOG.md.

---

## Not built here

- No bank file or payment instruction. The system records what was paid; paying
  it happens in the bank.
- No tax computation. TDS, PT, PF and ESI are components HR fills in by hand.
  The CTC, declaration and annual-taxable figures on the reference payslip Raj
  supplied are deliberately absent: nothing computes them, and printing numbers
  nobody derived beside amounts HR chose would invite the two to disagree on
  the document.
- No arrears or proration. HR expresses both by setting the line amounts.
- No notification on issue. The employee sees the payslip when they open the
  page (PRD §88 is the record of truth for notifications, and payslips were not
  added to it).

---

# Payroll Management (added 2026-10-22)

PRD §117d. The monthly run, the salary structures, the accounting entry and the
EPF Form 11 record. Everything above this line still stands — the payslip, the
component library and the one-off generation flow are unchanged.

## The one rule, restated

§117a said the system calculates no pay. The honest version is narrower: **the
system does the arithmetic and decides none of the inputs** (D109).

`src/payroll/calculate.ts` holds all of it, as pure functions over plain
numbers — no database, no clock, no request. That is deliberate: it is the part
of the module that would be hardest to trust if it could only be exercised
through an HTTP call, and it is unit-tested in `tests/payroll-calculate.test.ts`.

```
grossEarnings   = Σ earnings            (a percentage is of monthly gross, so
                                         the order of components cannot matter)
perDayRate      = monthlyGross / workingDays
lopAmount       = perDayRate × lopDays
otherDeductions = Σ deductions
netPay          = grossEarnings − lopAmount − otherDeductions
payableDays     = workingDays − lopDays
```

Every figure is rounded to the paisa as it is produced and the totals are summed
from those rounded figures, so the printed lines add up to the printed total.
Rounding at the end instead is how a payslip ends up a paisa out from its own
breakdown.

**Absent days are not an input to any of it.** The engine cannot deduct for an
absence because it is never told about one (D106).

## Endpoints

| Method | Path | Who | What |
|---|---|---|---|
| GET/POST | `/payroll/structures` | HR, Super | The reusable breakdowns |
| GET/PATCH/DELETE | `/payroll/structures/{id}` | HR, Super | Delete refused while anybody was assigned it |
| GET/POST | `/payroll/accounts` | HR, Super | Ledger accounts. **None ship or are seeded** |
| PATCH/DELETE | `/payroll/accounts/{id}` | HR, Super | A rename leaves entries already made alone |
| GET/POST | `/payroll/runs` | HR, Super | `workingDays` required, no default |
| GET | `/payroll/runs/{id}` | HR, Super | The run with every person's figures |
| PATCH | `/payroll/runs/{id}` | HR, Super | The month's working days; re-prices every line |
| POST | `/payroll/runs/{id}/recalculate` | HR, Super | Re-reads the records, keeps the overrides |
| PATCH | `/payroll/run-lines/{id}` | HR, Super | One person, **reason required** |
| POST | `/payroll/runs/{id}/review` | HR, Super | From draft only |
| POST | `/payroll/runs/{id}/approve` | **Super only** | From reviewed only. Freezes it |
| POST | `/payroll/runs/{id}/mark-paid` | **Super only** | After the payslips exist |
| POST | `/payroll/runs/{id}/cancel` | HR, Super* | *Super only once approved. Reason required |
| GET/POST | `/payroll/runs/{id}/journal-entry` | HR, Super | From an approved run |
| GET | `/payroll/runs/{id}/journal-entry.csv` | HR, Super | A download link, not a fetch |
| POST | `/payroll/runs/{id}/payslips` | HR, Super | Needs the entry first |
| POST | `/payroll/runs/{id}/payslips/issue` | HR, Super | Issues them all, in one transaction |
| GET | `/payroll/run-lines/{id}/payslip` | HR, Super | The payslip, or a preview of it |
| GET/PUT | `/payroll/epf-form-11/{employeeId}` | HR, Super | A document. No pay derives from it |

A line is addressed at `/payroll/run-lines/{id}` rather than under the run, so
nothing can be read as a run whose id happens to be "lines".

## The rules enforced

| Rule | How it is refused |
|---|---|
| One live run per month | `RUN_EXISTS`, naming the run that holds it. A cancelled run frees the month |
| One line per person per run | the `(runId, employeeId)` unique index |
| A change needs a reason | the schema requires it; `PayrollOverride` stores it |
| A change needs to change something | `NOTHING_CHANGED` |
| Only HR's own components | `COMPONENT_NOT_ON_LINE` |
| Approval after review only | `NOT_REVIEWED` |
| Approval by a Super Admin | `SUPER_ADMIN_ONLY` |
| Nothing unresolved at approval | `RUN_HAS_PROBLEMS`, naming the people |
| Nothing changes once approved | `RUN_NOT_EDITABLE` |
| Paid only after the payslips | `PAYSLIPS_NOT_ISSUED` |
| A paid run cannot be cancelled | `RUN_PAID` |
| An entry from an approved run only | `RUN_NOT_APPROVED` |
| One entry per run | `ENTRY_EXISTS` |
| An entry must balance | `ENTRY_UNBALANCED` — refused, not stored |
| Payslips after the entry | `NO_JOURNAL_ENTRY` |

## Seeing the payslip before it exists

`GET /payroll/run-lines/{id}/payslip` returns the generated payslip once there
is one, and before that a **preview** of the one the line will produce —
`isPreview` says which. HR asked for both, so a month can be checked while the
run is still a draft (Raj, 2026-10-22).

The preview is built by `payslipFieldsFor`, the function generation itself
uses. That sharing is the point: a preview assembled separately would drift
from what generation writes, and a preview that differs from the document is
worse than none, because HR would be verifying something that is not what goes
out. A test asserts the two match line for line.

It writes nothing. Previewing a draft run creates no payslip and counts towards
no year-to-date figure, and the journal-entry reference is null until the entry
is made rather than invented.

## Loss of pay on a payslip generated by hand

The one-off flow of §117a prices loss of pay too (D119). Sending the unpaid
days with the working days adds a `Loss of Pay` deduction of
`monthlyGross ÷ workingDays × lopDays` — the same `lossOfPayAmount` a run uses,
so a correction issued by hand and the monthly run cannot disagree.

| | |
|---|---|
| Replaced, not added to | lowering the days lowers the deduction; clearing them removes the line |
| Priced from the monthly figure | not from the earnings typed on the payslip — a day is a fraction of the month's pay |
| `Loss of Pay` is reserved | the system owns that line and no other; HR's own lines are never touched |
| No working days, no price | there is no divisor, and inventing one is what this module refuses to do everywhere else |

Until 22 October those days were printed and nothing more, so raising them left
the net where it was.

## Generating, and then issuing

Two acts, deliberately — approving payroll is a decision about money, issuing
is a decision about what the employee reads, and approval must not silently
publish. But each is **one** act, not one per person (D122):

| Step | What it does |
|---|---|
| Generate payslips | Creates a draft payslip for everybody in the run. The employee sees nothing yet |
| Issue all payslips | Publishes every one of those drafts, in a single transaction. Now they can read it |

Issuing is in one transaction because half a month's payslips visible is worse
than none: nobody can tell which half. It is idempotent — the usual reason for
a second call is that the first was interrupted — and an excluded person is
left out, because HR excluded them with a reason.

Issuing one payslip at a time remains, from the Payslips tab, for a correction
or a late joiner.

## References on a payslip

| Reference | On which payslips | Printed? | What it answers |
|---|---|---|---|
| `PS-YYYY-MM-NNN` | **every** payslip | no | Which payslip is this |
| `PR-YYYY-MM-NNN` | one from a monthly run | yes | Which run produced it |
| `PE-YYYY-MM-NNN` | one issued outside a run | yes | Which standalone payroll entry it is |
| `JE-YYYY-MM-NNN` | every payslip | employees only | Which accounting entry covers it |

The `PS-` number is on the record but not on the document (D129): beside the
payroll entry it told the reader the same thing twice. HR can still quote any
payslip by it.

`PE-` is its own series rather than more `PR-` numbers, so a `PR-` number
always means a real monthly run (D126). The document prints one "Payroll
entry" line, showing whichever of the two applies.

**An intern's payslip prints no journal entry number** (D127) — the accounting
reference is DENDO's record of how the pay was booked, not something the
intern needs. It is hidden on the document rather than on one view of it, so a
PDF HR sends carries no more than the intern sees in the app.

That is the **only** difference between the two documents (DENDO,
2026-10-26). There is exactly one branch on employee type in the payslip, and
a test holds it to that. An intern's payslip does show a stipend line rather
than a salary one, and one leave pool rather than two — but those come from
their salary structure and the leave policy, not from the payslip.

**A run's entry is made when the run is opened** (D128), rebuilt on every
change to its figures, and deleted if the run is cancelled — so HR checking a
draft run, or previewing a payslip from it, sees the number straight away.
There is no button: `POST /payroll/runs/:id/journal-entry` no longer exists.

A payslip issued **outside** a run gets its own journal entry when it is
**created** (D125, D126), so the number is on the document from the start.
Before this it reached no entry at all: money paid with nothing in the
accounts.

Booking that early is safe only because the entry follows the draft:

| What HR does | What happens to the entry |
|---|---|
| Creates the payslip | The entry is made, and its `JE-` number stamped on the payslip |
| Edits the draft | Rebuilt in place, keeping its number — the figures changed |
| Deletes the draft | Deleted with it, by the foreign key cascade |
| Issues the payslip | Nothing; it is already booked |

`JournalEntry` therefore books either a run or a single payslip, never both
and never neither, enforced by a CHECK constraint because Prisma cannot
express an exclusive-or.

## The bank account

Printed in full, and shown in full to the employee in the app (D124). It was
masked to the last four until 2026-10-23.

The number lives on the payslip as a snapshot, like everything else on it, so
changing bank details later does not rewrite a payslip already issued. The
payslips that predate the change held only the mask — the full number was
never written onto them — so a migration backfilled them from the employee's
bank details.

## What the employee is not shown

Unmarked days — working days the register has no record for — are **not
printed on a payslip** (D123). They cost the employee nothing, since only
loss-of-pay days are deducted, and the figure contradicted the one beside it:
working days are HR's figure for the run, the unmarked count comes from the
calendar, so a payslip could read "Working 26, Unmarked 27".

HR still sees it on the run and in the generate dialog, where it flags days
nobody has recorded.

## Automatic against manual

The distinction is the thing the module is built around, so it is stored, not
inferred:

* `PayrollRunLine.overriddenFields` — which figures HR typed. A recalculation
  keeps these and re-reads everything else, because a recalculation exists for a
  corrected attendance record and must not undo HR's judgement on top of it.
* `PayrollRunLineComponent.isOverridden` — an amount HR typed for this month.
* `PayrollOverride` — append-only: field, before, after, who, when, and the
  reason. The reason is the only part not recoverable from the database anyway,
  which is exactly why it is required.

The Panel marks an overridden figure "edited" and lists the reasons on the
correction dialog, rather than burying them in an audit log nobody opens.

## Configurable, not constant

| Thing | Where |
|---|---|
| The salary structures, and who each suits | `SalaryStructure`, from the Panel |
| A person's own breakdown | `EmployeeSalaryLine`, copied on assignment and editable per person |
| The month's working days — and so the LOP divisor | on each run, and per line |
| The ledger accounts, and which component posts where | `PayrollAccount` + `PayComponent.accountId` |
| The two accounts an entry needs beyond the components' | Settings — `payrollNetPayableAccount`, `payrollLopAccount` |
| Any statutory deduction | a pay component an admin created. **No rate ships** |

## What is not built

* **No chart of accounts.** The entry names accounts; it does not maintain a
  ledger, a trial balance or a posting period. DENDO asked for a self-contained
  record to export (DENDO, 2026-10-22).
* **No external accounting integration.** The CSV is the hand-off.
* **No TDS projection.** Income tax, if it ever applies, is a figure HR enters
  per person per month.
* **No frequency but monthly.** `PayrollFrequency` is an enum so a weekly run
  would be an addition rather than a rewrite.
* **No automatic payment.** Marking a run paid records that money moved; the
  system never moves it.
