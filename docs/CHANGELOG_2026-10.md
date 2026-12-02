# What changed — October 2026

Everything below is **on the `test` branch and not yet deployed**. The starting
point is `dc86416` (mobile app 1.0.2, the last release on GitHub); 40 commits
sit on top of it, across 126 files, and the payroll work of 15 October is
committed locally on top of those. Promoting `test` to `main` is what deploys,
and needs Raj's go-ahead.

Written for Raj, as the record of this body of work. Each entry says what
changed, why, and where the detail lives.

---

## 1. The employee website — new

Employees can now use DENDO PEOPLE in a browser, on the **Admin Panel's own
domain** (`dendosuperadmin.in`). No second domain was bought. The mobile app
stays available as the backup.

One login page serves everyone: an admin lands on the Admin Panel at `/`, an
employee on the employee pages at `/my`. Somebody who holds both accounts is
asked which to open.

| Screen | Path | What it does |
|---|---|---|
| Home | `/my` | today's shift, check in / out / break, leave balance, open tasks, days off |
| Attendance | `/my/attendance` | own history with times, breaks and HR-visible flags |
| Corrections | `/my/attendance/requests` | ask HR to record or fix a day |
| Leave & requests | `/my/leave` | balance, leave, permission, work from home |
| Tasks | `/my/tasks` | own tasks, subtasks, hours; locked once reviewed |
| Calendar | `/my/calendar` | working days, holidays, events, own approved time off |
| Payslips | `/my/payslips` | issued payslips, with the breakdown and a PDF download |
| Reimbursement | `/my/reimbursement` | file a claim with the bill, see where each stands |
| Queries | `/my/queries` | raise a query, confidential or not; ask to reopen |
| Notifications | `/my/notifications` | the stored history, mark read |
| Profile | `/my/profile` | own fields, picture, bank details |

Full detail: **[EMPLOYEE_WEB.md](EMPLOYEE_WEB.md)**.

Nothing new was added to the API for any of this — every screen calls an
endpoint the mobile app already used, so an employee on the web can do exactly
what the same employee can do in the app, because the same server decides.

---

## 1b. Payroll and payslips — new (15 October)

HR can now run payroll from the Panel and employees collect their payslips from
the website. Full detail: **[modules/payroll.md](modules/payroll.md)**, PRD
§117a, decisions D78–D85.

**The rule it is built on:** the system calculates no pay. Every figure on a
payslip is one you entered or accepted. A pay cut for unauthorised leave stays
your judgement — nothing is derived from the attendance or leave records, so no
amount on a payslip is one you did not choose.

| Screen | Path | What it does |
|---|---|---|
| Payslips | `/payroll` | the month's payslips, generate, edit, issue, discard |
| Salaries | `/payroll/salaries` | each person's monthly figure, with its history |
| Components | `/payroll/components` | create and remove the earnings and deductions |

**How a month runs:** set the monthly figure once per person → generate a draft
for the month, picking the components that apply and typing the pay date →
correct every figure by hand → issue. The employee sees it only after that.

| Decision | Why |
|---|---|
| Components are a library you own, chosen per payslip | One library serves salaries and stipends — you pick "Basic Salary" or "Basic Stipend" for the person, rather than the system guessing from their employment type |
| A payslip's lines are **copies**, not references | Renaming or removing a component afterwards cannot alter a payslip already issued |
| Monthly salary is kept with history | A payslip for July uses July's figure, resolved at that month's end, however many revisions came later |
| **The pay date is always typed, never defaulted** | You said the real pay date differs every month, so there is no date the system could offer that would not sometimes be wrong on a document stating when somebody was paid |
| Issued is final — no edit, no delete, no re-issue | An editable payslip that someone has already been paid against is worse than a correction made outside the system. Drafts can be discarded and regenerated |
| Everything is snapshotted onto the payslip | A transfer, a rename, a pay rise or a new company address cannot rewrite one already issued |
| The account number is masked to `••••4207` before it is stored | A payslip gets forwarded and printed; the full number should not travel with it |
| **A Department Admin sees no payroll at all** | Stricter than anywhere else in the Panel, where they can read their own department. Being in charge of people does not entitle an administrator to their salaries |
| Company name, address and closing note live in **Settings** | They are not code's business. Blank by default and left off the page while blank — an invented address on a pay document is worse than none |

The payslip layout follows the Canva design you sent, used for the arrangement
only; no figure from it is in the code. The PDF is the browser's print-to-PDF
of the page itself, so the screen and the document are the same markup and
cannot drift apart.

**One bug of mine, found and fixed the same day.** `GET /payroll/payslips`
returned everybody's pay to a Department Admin. That route also serves an
employee their own payslips, so it cannot be gated by role the way the others
are, and the guard belonged in the service — where I had left it out. Every
route-gated endpoint had been tested and had passed; a live run as the four
real roles is what caught it. Both employee-reachable endpoints now have their
own test.

**Not built, deliberately:** no bank payment file, no tax computation, no
arrears or proration, and no notification when a payslip is issued. The
Loss of Pay day count is not printed either — it is a figure the system
derived, and beside amounts you chose it would invite the two to disagree on
the document. Each is easy to add if DENDO wants it.

---

## 1c. Reimbursement — new (16 October)

Employees claim back what they spent for DENDO; you approve it and record when
it was paid. Full detail: **[modules/reimbursement.md](modules/reimbursement.md)**,
PRD §117b, decisions D86–D91.

**It is not salary.** A claim never appears on a payslip and is paid
separately, as you asked — nothing in payroll touches anything here.

| Screen | Path | What it does |
|---|---|---|
| Claims | `/reimbursement` | the queue: approve, reject, mark paid, with totals |
| Categories | `/reimbursement/categories` | create, retire and remove the categories |

**How a claim runs:** the employee picks a category, writes what exactly they
spent on, enters the amount and date, attaches the bill → you approve or reject
it, with a reason the employee reads → you mark it paid once the money has gone.

| Decision | Why |
|---|---|
| Categories are yours to create and remove | And a claim keeps its own copy of the name, so renaming or removing one leaves filed claims alone. A category can also be *retired* — out of the employee's picker, still visible to you |
| A bill is required above ₹100 | Your figure, and it is a setting rather than a constant. Bills take PDF, JPEG, PNG, WebP and HEIC — wider than a medical certificate, because a bill is normally a phone photo and HEIC is what an iPhone makes |
| **No limit of any kind** | Per your answer. A cap in code would not stop spending that already happened — it would stop the claim being recorded, which is worse. Your approval is the gate |
| Approving and paying are separate | Approving says DENDO owes it; paying says the money has gone. Only you know when the transfer happened, and the gap between the two is shown as its own total — nothing else would tell you what is outstanding |
| An unapproved claim cannot be marked paid | So an approval is always on record before money moves |
| Withdrawing is allowed only before you decide | Same rule as a leave request, for the same reason |
| **A Department Admin sees no claims**, not even their own team's | A claim says what somebody spent and what DENDO owes them, so it follows payroll's line rather than leave's |
| A bill opens through a short-lived signed link, and every read is recorded | Same handling as a medical certificate |

The payroll leak of 15 October was the lesson here: the three endpoints an
employee must also reach carry their role check in the service rather than on
the route, and each has its own test — including a Department Admin refused one
of their own department's claims.

**Not built, deliberately:** no bank payment file, no retention purge for bills
(a paid claim's evidence is what an audit wants), and no editing a claim — it is
withdrawn and re-filed.

---

## 1d. The logo is yours to change (16 October)

DENDO's own mark replaces the placeholder everywhere — the Admin Panel
sidebar, the employee website, the sign-in page, the payslip and the browser
tab — and **Settings → Logo** lets you replace it yourself from then on.

Upload one there and it changes in all of those places at once. Remove it and
everything goes back to the mark that ships with the apps, so there is never a
blank space where a logo belongs.

| Decision | Why |
|---|---|
| One component reads the logo everywhere | Three `<img>` tags with three paths would have been three things to remember when the logo changed |
| Reading the logo needs no sign-in | The sign-in page shows it, and nobody has a token there. It is its own route for that reason, and a new PUBLIC file visibility marks the one file that is |
| **SVG is refused** | An SVG is a document that can carry script, and this is the single file served to anyone who opens the site. PNG, JPEG or WebP, up to 2 MB |
| Super Admin only, and audited | It is the organisation's face; HR sees the card and cannot change it |
| Replacing it gives a new address | The file's id is in the URL, so no browser shows yesterday's logo from its cache |
| The old image is kept | An address already saved or cached does not break |

**One thing worth knowing:** the logo on a payslip is the *current* one, not
the one in force when that payslip was issued. Everything else on a payslip is
frozen at issue so it can never be rewritten — this is the deliberate
exception, because you asked that changing the logo change it everywhere,
payslips included.

The mobile app still carries the old mark in its app icon: that lives in the
build, not on the server, and the app is being retired.

---

## 1e. Asset management — new (16 October)

What DENDO owns and who is holding it: laptops, phones, SIMs and keys beside
tool logins and mailboxes. Full detail:
**[modules/assets.md](modules/assets.md)**, PRD §117c, decisions D94–D99.

| Screen | Path | What it does |
|---|---|---|
| Assets | `/assets` | the register — hand out, take back, retire, with every hand an asset has passed through |
| My assets | `/my/assets` | what an employee holds, and the button only they can press |
| Assets held | on each employee's page | the leaving checklist |

**How it runs:** register an asset with your own tag → hand it to somebody with
the date → they confirm they received it → you record its return, with the
condition it came back in.

| Decision | Why |
|---|---|
| Your own tag identifies it; the serial is optional | A SIM or a Canva seat has no serial. The same field holds the login for a digital asset. `DEN-001` and `den-001` are the same tag |
| **Only the employee can confirm receipt** | Not HR, not you. It is the record that matters on the day something cannot be found, and one an admin could set on their behalf would be worth nothing |
| One holder at a time | Two open rows would mean nobody knows who actually has it |
| A return closes the assignment, never deletes it | The register answers who held what, and when, years later |
| The condition it came back in becomes the asset's own | So a damaged laptop reads as damaged without anybody remembering to edit it |
| Retire, don't delete | An asset with history keeps it. One somebody is still holding cannot be retired at all |
| **Termination is not blocked by outstanding assets** | Blocking it would mean somebody who has already left cannot be marked as having left. The items are listed instead, and the dialog says they are not returned automatically |
| A Department Admin reads what their team holds | Read-only, and not the pool of spares. Looser than payroll and reimbursement on purpose — a laptop is not sensitive the way a salary is |

**Not built, deliberately:** no warranty expiry (you left it out), no licence
renewal reminders (out of scope from the start), no bulk import, and no
depreciation.

One thing moved while building: the leaving checklist lives at
`GET /employees/{id}/assets`, beside that person's bank detail, rather than
under `/assets`. The spec linter pointed out that `/assets/employees/{id}` and
`/assets/{id}/assign` are the same shape, and a path that can be read two ways
is one somebody eventually reads the wrong way.

---

## 1f. The leave policy changed (20 October)

**This replaces rules that had been in place since the system was built**, on
Raj's instruction. PRD §53, decisions D100–D103.

| | Before | Now |
|---|---|---|
| Full-time employee | 1 casual a month, carried forward for ever | **1 casual AND 1 sick a month**, 12 of each a year |
| Intern | the same as an employee | **1 a month into one pool**, spent as casual or sick |
| Sick leave | no allowance at all | has a balance, and the excess is unpaid rather than refused |
| Year end | nothing happened | **everything resets to zero on 1 April** |

Balances are shown and editable on each employee's profile — one block per
pool, each with its own Edit. An intern's pool is called **"Leave"**, not
"Casual Leave", because they spend it as either.

The employee's own leave page was telling them *"unused days carry forward"*,
which stopped being true. It now shows each pool and says the year resets in
April.

**Your existing people are already moved over.** `npm run leave:rebase`
replays the policy from 1 April rather than patching balances — zero what
stood before the year, credit each month from April or from joining, charge
sick leave already approved that was never charged. Nothing is deleted, and a
second run writes nothing. On the development data, casual-only balances of
10, 9, 8, 7 and 5 became 7 casual + 7 sick for the full-timers and 5 in one
pool for the intern who joined in June.

**This has to be run once against production when you deploy** — it is in
DEPLOYMENT.md.

---

## 1g. The payslip, finished (20–21 October)

Built from the three-page payslip Raj's friend supplied, keeping what makes
sense for DENDO and leaving out what only makes sense inside the system that
produced it. PRD §117a, decisions D104–D108.

| Added | What it does |
|---|---|
| **PAN, GSTIN and a second address** | in Settings → Payslip letterhead; the second one behind an on/off toggle with its own label |
| **Per-line figures at generation** | set what a line starts at for THIS payslip, fixed or a percentage, without touching the library default that applies to everybody |
| **The month worked** | working, payment, absent, loss-of-pay and unmarked days |
| **The leave summary** | a table of allocated, used and balance |
| **Year to date** | beside each line and on the gross |

| **A different breakdown for a full-timer and an intern** | each component says who it is offered to, so a full-timer is never offered a stipend and an intern never a salary |

**Every figure is typed by HR, and the records fill it in.** The three blocks
fill themselves as the dialog opens and stay locked until HR presses that
block's Edit — the records are right nearly every time, and these numbers print
on a pay document. Unlocking a block reveals a re-read button beside each
figure, so each of the five attendance figures can be refreshed on its own as
well as all together: HR trusts the register for working days while knowing
better than it does about a particular absence. The leave rows print under
Type / Allocated / Used / Balance headings.

| Decision | Why |
|---|---|
| The suggestion **never writes** | The system still calculates no pay. A derived figure written straight onto a payslip would be indistinguishable from one HR approved |
| **Absences are counted, never deducted** | Payment days is working days less the UNPAID days. Being marked absent is yours to price |
| Year to date counts **issued** payslips only | A draft is not a payment, and counting one would make a figure that moves when something unrelated is edited |
| A figure left blank is **left off** | Rather than printed as a zero nobody chose |

The year-to-date figures for 2026–27 are partial, because DENDO began issuing
payslips in October. Raj accepted that rather than hiding the column until
April 2027.

**Not built, from the reference payslip:** the CTC, declaration and
annual-taxable block — nothing computes those, and printing numbers nobody
derived beside amounts HR chose would invite the two to disagree on the
document. Also none of the "(Company Currency)" duplicates, which exist only
because that system supports multiple currencies.

---

## 2. Security — new and changed

| Change | Why |
|---|---|
| **Failed sign-in attempts are limited** (D75) — 5 wrong in a row per account, 10 failures per address in 15 minutes, both locking for 15 minutes, all four adjustable in Settings | Nothing stopped a caller asking the login endpoints to check passwords without end |
| **A parallel burst is bounded** (D75, revised) | A security review showed 40 simultaneous guesses each got a password check. Now 5 do and 35 are refused before bcrypt. Measured |
| **Leave balance is department-scoped** | A Department Admin could read any employee's balance in any department. Found by the same review; a gap I introduced on 12 October |
| **A Content Security Policy** on the built site | The tokens live in browser storage; this says which scripts may run |
| **No account enumeration** | Unknown email, wrong employee password and wrong admin password are identical in body and in timing |
| **Admin and employee code are separate bundles** | An employee's browser never downloads the admin screens; a test fails if employee code imports from the admin side |

Two findings from the review were not code problems:

- **The forged-header bypass is not exploitable in production** (checked
  15 October 2026). The per-address limit relies on nginx reporting the real
  caller, which a direct caller to the API's own port could lie about. Tested
  from outside: `18.61.86.119:4000` does not answer, while
  `https://dendosuperadmin.in/api/v1/health` does — so nginx is the only route
  in and the address the limiter sees is the real one. Worth re-checking if the
  security group is ever edited.
- **`img-src` still allows any https host**, so an injected script could
  exfiltrate a token through an image URL. Closing it is one repository
  variable — see "Still open".

---

## 3. Business rules — changed

Each of these changed behaviour employees or admins will notice, and each is
recorded in the PRD as well as here.

| Rule | Before | Now | Where |
|---|---|---|---|
| Cancelling an approved request | Any time, even after the leave was taken — which refunded the Casual Leave and wiped the days from the register | Only before its first day; after that it is HR's to correct | PRD §64, D70 |
| Deleting a shift | Impossible; retired shifts stayed on the page for good and their names stayed taken | A deactivated shift can be deleted. The row is kept so the roster history survives, and the name becomes reusable | PRD §47, D71 |
| Location on a punch | Every check-in and check-out waited on a GPS fix, up to 20 seconds, even with the geofence off | Required only while the geofence setting is on. With it off the clients ask for nothing and the office-network check decides | PRD §29, D72 |
| Task creation date | Not shown anywhere | A "Created" column on the admin Performance page and on the task detail | PRD §73, D73 |
| Employee website and sign-in | Not in the PRD | §6.6 (website, one login, role-based) and §6.7 (sign-in attempt limits) | PRD §6.6, §6.7 |

---

## 4. Bugs fixed

| Fix | What was wrong |
|---|---|
| Cancelled leave refund | Reversed the days *requested* rather than the days *charged*, so the unpaid part of a partly-unpaid leave came back as paid balance |
| Night-shift flags | The scheduler flagged night workers mid-shift |
| GPS accuracy | The app sent `0` when the phone reported no accuracy, which the server flags as fraud — turning honest punches into flags |
| Leave balance for an admin | Returned a zero balance for the admin's own id when no employee was named, reading as "this person has no leave left" |
| Non-UUID employee id | Reached the database and surfaced as a 500 with a driver message |
| Hold-accrual test | Hard-coded October 2026 as a future month, so it failed once October arrived |

---

## 5. Decisions recorded

New entries in **[TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md)**:

- **D70** — approved requests cannot be cancelled once started
- **D71** — a deactivated shift can be deleted, history kept
- **D72** — punch coordinates only while the geofence is on
- **D73** — the task API returns `createdAt`
- **D74** — one sign-in for both kinds of account
- **D75** — failed sign-in attempts are limited (revised 15 October)
- **D76** — the employee website shares the Admin Panel's app and domain
- **D77** — a day off for one person or a few (comp-off)
- **D78** — payroll calculates nothing; every figure is HR's
- **D79** — pay components are a library HR owns; a payslip's lines are copies
- **D80** — monthly salary is temporal, resolved at the paid month's end
- **D81** — everything a payslip states is snapshotted onto it
- **D82** — draft then issue, and issued is final
- **D83** — the pay date is required and never defaulted
- **D84** — a Department Admin reaches no payroll endpoint
- **D85** — the payslip PDF is the browser printing the page it is read on
- **D86** — a reimbursement claim is not salary, and shares nothing with payroll
- **D87** — expense categories are a library HR owns; a claim copies the name
- **D88** — a bill above a configurable amount, and no maximum claim
- **D89** — a bill accepts wider formats than a medical certificate
- **D90** — approving and paying are separate steps
- **D91** — withdraw only before a decision; a Department Admin sees no claims
- **D92** — the logo is uploaded from Settings and read from one place
- **D93** — a payslip shows the current logo, the one exception to its snapshots
- **D94** — one register for physical items and digital accounts
- **D95** — an assignment is closed, never deleted
- **D96** — only the employee may confirm they received an asset
- **D97** — retire an asset, don't delete it
- **D98** — termination neither returns assets nor is blocked by them
- **D99** — a Department Admin reads what their team holds, and nothing else
- **D100** — sick leave has a balance; the leave year resets in April
- **D101** — an intern's single pool is stored under casual, and read as "Leave"
- **D102** — the April reset is a ledger entry, not a deletion
- **D103** — existing people were moved over by replaying the policy
- **D104** — the month, leave and year-to-date blocks: HR types, records suggest
- **D105** — year to date counts issued payslips, matched by line name
- **D106** — absences are counted on a payslip but never deducted
- **D107** — a pay component carries who it is offered to
- **D108** — the records blocks fill on opening and lock until Edit

D68 (partly-unpaid Casual Leave) was recorded from earlier work in the same
pass.

---

## 1h. Payroll Management (22 October)

A monthly payroll run, salary structures, an accounting entry, and the EPF
Form 11 record. PRD §117d, decisions D109–D118.

| Added | What it does |
|---|---|
| **Salary structures** | "DENDO Full-time" and "DENDO Intern" as reusable breakdowns, so a stipend and a salary stop having to share one shape. Assigning one **copies** it onto the person |
| **The payroll run** | One run per month for everybody, built from each person's structure, the attendance register and the leave ledger |
| **Automatic arithmetic** | Gross, the loss-of-pay deduction and net, worked out in decimal rather than floating point, with the lines summing to the total |
| **HR overrides with reasons** | Any figure correctable, a reason required, and the before/after kept append-only |
| **Review → approve → paid** | HR reviews, a **Super Admin** approves, and paid is recorded separately once the money has gone |
| **The journal entry** | Debits, credits, a CSV for the accountant, and account names an admin chose |
| **Payslips from a run** | Carrying both references, printed on the document |
| **EPF Form 11** | Recorded against the employee, editable, and wired to nothing |

**The system now does payroll's arithmetic and still decides none of its
inputs.** That revises D78 rather than overturning it: working days are HR's
figure for the month, loss-of-pay days are HR's per person, and every
component's amount is HR's. The records propose each one and settle none of
them. `calculate.ts` is pure functions over plain numbers — no database, no
clock, no request — so what it does can be read in one sitting.

**Nothing statutory is in the system.** No provident-fund rate, no professional
tax slab, no income tax, and no loss-of-pay divisor — not 25 and not 30. A day
of unpaid leave costs the monthly figure over the working days HR set for that
month, overridable per person because a mid-month joiner has fewer. A deduction
is a component an admin configured, and the seeded PF and ESI components sit at
zero. No chart of accounts ships or is seeded either: inventing account names
would put them in an entry somebody keys into real books.

**Approving is not paying.** Approval freezes the run and is Super Admin only,
so the person who entered the figures is not the person who signs them off. It
is refused while any line has an unresolved problem. Marking the run paid is a
separate act by a Super Admin, after the payslips exist — not a consequence of
approving, and not of the journal entry existing. One live run per month is what
stops somebody being paid twice; a cancelled run frees the month and keeps its
own reference.

### Three bugs found on the way, none of them in payroll

- **`.partial()` kept the defaults.** Zod 4 makes a field optional but keeps its
  `.default()`, so a PATCH carrying one field arrived carrying every defaulted
  field too. Renaming a pay component reset its calculation, its audience, its
  figure and its order; renaming a shift reset its grace minutes; renaming an
  asset reset its condition; renaming an expense category reset its order.
  Shipped and invisible, because the Panel always sends the whole body. Found
  when it silently emptied a salary structure's lines. Fixed in all four
  modules, with a test that pins it (D117).
- **The test suite exhausted Postgres.** Each test file builds two Prisma
  clients and nothing ever disconnected the app's, so across twenty-six files
  the run went past `max_connections` and failed with "sorry, too many clients
  already" in whichever file happened to be running. It had looked like an
  unrelated flake for weeks, because the victim changed every run. Both pools
  now close per file and the pool is capped (D118). This removed the
  `too many clients` failures and nothing else: a separate, **older**
  intermittency remains, and a worktree at the previous commit fails at the
  same rate, so it is not something payroll introduced. It is written up as
  open in TESTING.md rather than left to be rediscovered.
- **An unbounded fan-out.** Opening a run read every employee in parallel —
  several queries each — which is what pushed the above over the edge and would
  have been worse with a hundred people. Bounded with `mapWithLimit`.

### Two things Raj found the same day

- **Raising the loss-of-pay days did not change the pay.** On the one-off
  payslip dialog the month-worked block was printed and nothing more, which
  reads as the net being wrong rather than as the block being decorative. It
  now adds a Loss of Pay deduction by the same formula a run uses, the dialog
  shows what a day costs and what the net comes to as HR types, and the figure
  comes off the monthly salary on record rather than the earnings typed above
  it (D119).
- **The payslip could not be seen from the run.** It can now, in both
  states — the document once generated, and before that a preview of the one
  that will be, built by the same code so it cannot quietly differ. Previewing
  writes nothing (D120).

### Two more, after Raj used it (23 October)

- **Issuing a run's payslips was one click per person.** Generating was
  already one click for everybody, but each payslip then had to be issued
  separately before the employee could see it — five clicks for five people,
  fifty for fifty. There is now an **Issue all payslips** button on the run,
  which publishes every draft in one transaction, confirms first by naming how
  many people will be able to see their pay, and is idempotent. Generating and
  issuing stay separate acts: approval is about money, issuing is about what
  the employee reads (D122).
- **Unmarked days are off the payslip.** They cost the employee nothing — only
  loss-of-pay days are deducted — and the figure contradicted the one beside
  it, because working days are HR's figure for the run while the unmarked
  count comes from the calendar. A payslip could read "Working 26, Unmarked
  27" and look as though it could not count. HR still sees it where it is
  useful (D123).

### The bank account is printed in full (23 October)

Payslips showed the last four digits. DENDO decided the document should carry
the whole number — a partial one cannot be checked against a bank statement,
which is what an employee uses it for — and that the employee should see it in
full in the app too.

The earlier reasoning stays on the record rather than being erased: a payslip
is emailed and forwarded, and a PDF carrying a full account number hands it to
whoever opens it. That has not stopped being true; DENDO weighed it and chose
the other way (D124).

Payslips already issued held only the mask — the number was never written onto
them — so a migration backfills them from each employee's bank details. It
writes the current account onto a past payslip, so anybody who changed bank
since would see one they were not paid into; DEPLOYMENT.md carries a query to
count those before deploying, and it was zero on dev.

### A payslip issued on its own was missing from the books (26 October)

Raj noticed a payslip generated separately looked thinner than one from a run:
no payroll entry, no journal entry. The missing references turned out to be
pointing at something worse — **a one-off payslip reached no accounting entry
at all**, because an entry is built from a payroll run's lines and a one-off
payslip has none. A correction or a late joiner paid that way was money out
with nothing in the books.

Every payslip now carries its own `PS-` reference, a run's included, and a
payslip with no run behind it gets its own journal entry when it is **issued**
— not when generated, since a draft can still be deleted. No payroll-entry
number is invented for it: there is no run, and printing the month's run would
imply it belonged to one (D125).

### All three numbers, and what an intern is not shown (26 October)

A payslip created on its own now carries the same three numbers as one from a
run: its own `PS-`, a payroll entry `PE-` in its own series, and a journal
entry `JE-`. The `PE-` series is separate from `PR-` on purpose — a `PR-`
number means a monthly run, and one on a payslip that was never in a run would
mislead whoever traces it.

The journal entry is now made when the payslip is **created** rather than when
it is issued, so the number is on the document from the start. That is only
safe because the entry follows the draft: editing it rebuilds the entry in
place keeping its number, and deleting the draft deletes the entry with it. The
books never describe a payslip that no longer exists, nor one that never went
out (D126).

**An intern's payslip prints no journal entry number** (D127). The accounting
reference is DENDO's record of how the pay was booked and says nothing about
what the intern was paid. Hidden on the document rather than on one view of
it, so a PDF HR sends carries no more than the intern sees in the app. This
needed the payslip to record who the person was, so it now snapshots the
employee type.

DENDO confirmed on 26 October that this is the **only** difference between an
employee's payslip and an intern's. The two documents are otherwise identical;
anything else an intern's shows differently comes from their salary structure
and the leave policy, not from the payslip.

### The run's entry comes with the run now (26 October)

Raj opened a new payroll run to check the journal entry number and there
wasn't one — because it was still a button you pressed after approving. A run
now gets its entry when it is **opened**, rebuilt whenever a figure changes
and deleted if the run is cancelled, so the number is there while HR is still
checking and a payslip previewed from a draft run already carries it. The
button is gone (D128).

The payslip itself prints two references, not three: the payroll entry and —
for full-time employees only — the journal entry. Its own `PS-` number stays
on the record so HR can quote any payslip, but printed beside the payroll
entry it said the same thing twice (D129).

### Decisions

- **D109** — the system does payroll's arithmetic and decides none of its inputs
- **D110** — assigning a salary structure copies it onto the person
- **D111** — EPF Form 11 is recorded and nothing is derived from it
- **D112** — no loss-of-pay divisor is written into the code
- **D113** — approval freezes a run, and paying is a separate act
- **D114** — every manual payroll change carries a reason, append-only
- **D115** — the journal entry is self-contained, its accounts admin-named
- **D116** — a payslip from a run carries both references
- **D117** — Zod 4's `.partial()` keeps a field's `.default()`
- **D118** — each test file closes both Prisma pools
- **D119** — loss of pay is priced on a payslip generated by hand, not only on a run
- **D120** — a run line's payslip can be opened as a preview before it exists
- **D121** — `tsc --noEmit` checks nothing in the Admin Panel; `tsc -b` is the check
- **D122** — a run's payslips are issued in one act, still separate from generating
- **D123** — unmarked days are not printed on a payslip
- **D124** — the bank account number is printed in full, on the payslip and in the app
- **D125** — every payslip has its own reference, and one issued outside a run is booked on its own
- **D126** — a payslip outside a run carries all three numbers, and is booked as it is created
- **D127** — an intern's payslip does not print the journal entry number
- **D128** — a run's journal entry is made with the run and rebuilt as it changes
- **D129** — a payslip prints the payroll entry and the journal entry, not its own number

D78 is marked as revised rather than rewritten, because every payslip issued
before 22 October was produced under the original wording.

---

## 6. Documents added and updated

| Document | Change |
|---|---|
| **[EMPLOYEE_WEB.md](EMPLOYEE_WEB.md)** | New. The website: one login, what keeps the two sides apart, every screen, the security policy, what is not built |
| [PRD.md](PRD.md) | §6.6, §6.7, §19a, §22a, §117a, §117b, §117c, §117d added; §53, §54, §56, §121 rewritten for the new leave policy; §29, §47, §64, §73, §108, §109, §118, §135 amended |
| [TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md) | D70–D129; D75 and D78 revised |
| [openapi.yaml](openapi.yaml) | `POST /auth/login`, `DELETE /shifts/:id`, the 429 response, `locationRequired`, the new settings, optional punch coordinates, the nine payroll endpoints, the eleven reimbursement ones, the five branding ones and the eleven asset ones |
| [TESTING.md](TESTING.md) | Counts refreshed (1566 across three apps); two lessons about tests that depend on the clock, and one about a resource limit that failed wherever the program happened to be |
| [DATABASE.md](DATABASE.md) | The nine payroll-management tables and why each is its own (22 October); `LoginThrottle`, the shift name index that allows reuse after deletion, the four payroll tables with why so much is copied onto a payslip, and the two reimbursement tables with why each of their three foreign keys behaves differently |
| **[modules/payroll.md](modules/payroll.md)** | New. The one rule, every endpoint, the rules enforced, what is configurable, what is not built. Extended 22 October with the payroll run, the structures, the journal entry and the arithmetic |
| **[modules/assets.md](modules/assets.md)** | New. The register, handing out and taking back, confirmation of receipt, the leaving checklist |
| **[modules/reimbursement.md](modules/reimbursement.md)** | New. Categories, the bill rules, approve-then-pay, who can see spending |
| [modules/](modules/) | leave-permission-wfh rewritten for the new policy; attendance, performance, shifts-office-location |
| [BACKLOG.md](BACKLOG.md) | Payroll and reimbursement marked built, each with how its five open questions was settled |
| [README.md](README.md) | The website added to the build order; the payroll module added to the index |

---

## 7. How it was verified

Run on 15 October 2026 against the local stack.

| Check | Result |
|---|---|
| Backend tests | **766** pass (23 suites) |
| Website tests | **464** pass (36 files) |
| Mobile tests | **207** pass (19 suites) |
| Typecheck — backend, web, mobile | clean |
| Mobile lint | clean (20 pre-existing warnings, unchanged) |
| Web production build | succeeds |
| API parity against the spec | 149 endpoints match |
| Spec lint (Redocly) | valid, 5 warnings — 4 pre-existing, 1 for a public endpoint that genuinely has no 4xx |
| Panel / mobile / back-control coverage | all pass |
| Schema matches migrations | no drift |
| Live end-to-end, as real users | **43 of 43** |

The live pass signed in as an employee, an HR Admin, a Department Admin and the
Super Admin and checked: role separation across six admin endpoints, the
cross-department balance refusal, all fourteen employee reads, the three writes
an employee must not have, the shift delete rules, the cancellation cut-off, the
task creation date, and the geofence on and off. Test data created along the way
was removed afterwards.

### In a browser

**Checked by Raj on 15 October 2026 at `http://localhost:4173`** — the built
app, with the Content Security Policy in force. Both the employee website and
the Admin Panel load and sign in. That was the one thing the tests could not
prove: a policy directive that is too tight shows as a blank panel, not a
failing test.

CI is green on the `test` branch across all six jobs.

---

## 8. Still open

| Item | Needs |
|---|---|
| Pinning `img-src` to the storage host | Set the `CSP_IMG_SRC` repository variable. Until then an injected script could exfiltrate through an image URL |
| nginx: `frame-ancestors` and HSTS | Two headers a meta tag cannot set — snippet in EMPLOYEE_WEB.md |
| Deploy to production | Raj's go-ahead. The work is on the `test` branch with CI green; promoting `test` to `main` is what deploys |
| `docker-compose.yml` still pulls MinIO | MinIO's image went behind authentication, so a fresh clone cannot start local storage. CI moved to S3Mock; the local swap is a judgement call because MinIO gives a console and on-disk persistence |

Deliberately not built: **browser push notifications** — Raj dropped these on
20 October, accepting that the website tells an employee nothing until they
open it; the in-app history stays the record of truth (PRD §88). Also no
calendar in the mobile app — §89 is satisfied on the web only.
