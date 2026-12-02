# Backlog — what is agreed, and what is still open

Raj's list of 15 October 2026, plus the two features added in the same
conversation. Each entry says what was decided, what I still need, and what it
touches. **Nothing here is built yet unless it says so.**

The rule this document exists for: no business rule gets invented. Where DENDO
has not decided something, it is listed as open rather than filled in with
something plausible.

---


## The backend suite fails about half of full runs (open, 22 October)

Two or three tests, in a file that changes every run, and every file passes on
its own. The failures assert a state TRANSITION and see the earlier state.

Not introduced by payroll: a worktree at the commit before it fails two runs in
five, at the same rate and with the same shape. One real cause was found and
fixed on 22 October — the suite exhausted Postgres's connections because
nothing disconnected the application's Prisma pool — and this survives it.

The symptom is `socket hang up`, and once a `400 Bad Request` on a valid body
— the HTTP layer being disrupted, not the database. The state-transition
failures are knock-on: a test that dies part way never runs its cleanup, so
the next one sees stale data.

TESTING.md carries the full list of what has been ruled out. Two things worth
repeating here: a third leaked Prisma client (the scheduler's advisory-lock
connection) was found and fixed, taking failures from about half of runs to
three in ten; and pointing supertest at one shared server per file — the
obvious next idea — was tried and made it far worse, with files taking up to
911 seconds and failing on hook timeouts. Unknown: what disrupts the HTTP
layer.

Written up in [TESTING.md](TESTING.md). CI is affected, so a red run is worth
re-running before it is believed — which is itself the reason to fix it.

## Done in this round

| # | Item | Where |
|---|---|---|
| 5 | Bank account number had no constraint | Digits only, capped at 18, rule stated, submit blocked until valid |
| 6 | Status filter dead on permission and WFH | The routes stripped `status`; fixed and proven |
| 7 | Delete deactivated shifts | Shifts page, history kept, name reusable |
| 9 | Task creation date | "Created" column on Performance and task detail |
| 10 | Cancelling leave after it was taken | Refused from the first day on |
| 11 | Designation on department transfer | Pre-filled in the transfer dialog, sent only when changed |
| 1 + 8 | Comp-off: a day off for one person or a few | Declared from the work calendar page; not charged, not marked absent, shown on their calendar |
| 4 | Mobile number not editable | Already on the employee website's profile. The **app** is read-only and is being retired, so it is left alone |

---

## 1 + 8. Comp-off — BUILT 2026-10-15

Built as described below. See the leave module doc and D77 for how it works.
Answers given while building: a day off can be taken back **before** the date
only; the reason is **optional** but shown to the employee; an employee who
checks in anyway is **not** blocked or flagged — the punch stands, which is the
honest record of what happened.

### Original specification

**These two items are the same feature.** Raj: an employee works on a
non-working day, HR decides which day they may take instead, and declares that
day off **for that person only** — everybody else works it.

### Decided

- HR picks the date and selects one or more employees or interns.
- **No earned-credit tracking.** The system does not watch who worked a Sunday
  and keeps no comp-off balance. HR's decision is the record.
- Others are unaffected: the day stays a working day for everyone not selected.

### How it has to work

Today a non-working day is **organisation-wide**: `WorkingDayException.date` is
unique, one row per date for everyone. A per-person day off therefore needs its
own table — it cannot be squeezed into that one.

It must also reach the three places that ask "was this a working day":

| Place | What must happen |
|---|---|
| Daily absence job | The person must not be marked `ABSENT` on their comp-off |
| Leave charging | A comp-off day inside a leave range must not be charged |
| The employee's calendar | Shown as their day off, distinct from a company holiday |

### Still open

1. Can HR **revoke** a comp-off before the date? (I would say yes, and refuse
   it once the date has passed — the same shape as the cancellation cut-off.)
2. Is a reason **required**? (I would make it optional but audited.)
3. If an employee checks in anyway on their comp-off, is that fine, or a flag?

---

## Payroll and payslips — ✅ BUILT 2026-10-15

Raj: HR enters each person's monthly salary, HR works out any deduction by
hand, and once HR finalises it the system generates a payslip the employee or
intern can download as a PDF.

### Decided

- **HR enters the monthly salary** per employee or intern. The system does not
  compute pay cuts itself — HR calculates those.
- **Components are configurable from the admin panel.** HR defines them: name,
  earning or deduction, and either a fixed amount or a percentage of gross — so
  "Basic = 50% of gross" fills itself. Generating a month prefills from those
  rules and HR can override any figure.
- Starting components: **Basic (50% of gross), HRA, Special Allowance** as
  earnings; **no deductions yet**, but PF and ESI must be definable, and a
  component with nothing to pay is simply entered as zero.
- **Draft, then publish.** The employee sees nothing until HR publishes. A
  published payslip is locked; a correction is a visible revision, not a quiet
  edit.
- **Visibility: HR, Super Admin, and the person.** A Department Admin sees no
  pay at all, not even their own team's — enforced on the server, like
  confidential queries.

### How it has to work

- Nothing pay-related exists today. `BankDetail` records *where* to pay; there
  is no salary field anywhere.
- A published payslip must **snapshot** the components and amounts it used, so
  changing a component later cannot rewrite a payslip already issued. Same
  principle as the attendance snapshots.
- Salary changes need history, so a payslip can explain itself months later.
- Interns are paid a **stipend**; same mechanism, and the wording should follow.

### Built, and how the open questions were settled

Shipped 2026-10-15. PRD §117a, decisions D78–D85,
**[modules/payroll.md](modules/payroll.md)**.

1. **What the PDF shows** — Raj supplied a Canva layout as a reference for the
   arrangement only, with the instruction not to take any figures from it. The
   document carries the company letterhead, the person's name, code,
   designation and department, the month, the pay date and payment mode, the
   bank name and the account's last four, earnings beside deductions, the
   totals, and the net in figures and in words. It is the browser's
   print-to-PDF of the page itself (D85).
2. **Per calendar month only.** One payslip per person per month. No chosen
   period was asked for, so none was invented.
3. **Loss of Pay day count is not shown.** Raj's rule is that the system
   calculates no pay; printing a day count the system derived, beside amounts
   HR chose, would invite the two to disagree on the document. Not built, and
   easy to add if DENDO wants it.
4. **Publishing does not notify.** PRD §88 is the record of truth for
   notifications and payslips were not added to it. Open to change.
5. **An issued payslip cannot be deleted**, and no revision mechanism was
   built: a mistake is corrected outside the system (D82). A *draft* can be
   discarded and regenerated.

Two things that went further than this entry anticipated:

- The pay date is **required and never defaulted**, on Raj's instruction that
  the real pay date differs every month (D83).
- The letterhead (company name, address, closing note) became **Settings**
  rather than constants, and is snapshotted onto each payslip (D81).

### Not built here

No bank payment file, no tax computation, no arrears or proration — HR
expresses all of those by setting the line amounts.

---

## Reimbursement — ✅ BUILT 2026-10-16

Raj: employees claim what they spent for the company.

### Decided

- The employee submits a claim; HR approves or rejects; the system records it
  as paid when HR marks it paid.
- **Paid separately from salary.** It does not appear on the payslip, so salary
  and expenses stay apart.

### Built, and how the open questions were settled

Shipped 2026-10-16. PRD §117b, decisions D86–D91,
**[modules/reimbursement.md](modules/reimbursement.md)**.

1. **Categories are configurable**, like the payslip components. Raj: the
   employee selects a category, then types what exactly they spent on, then
   uploads the bill. A claim keeps its own copy of the category name, so
   renaming or removing one leaves filed claims alone. A category can also be
   *retired*, which is usually what HR wants.
2. **A bill is mandatory above 100** (Raj, 2026-10-15), and the amount is a
   setting. Accepted formats are wider than a medical certificate's: PDF, JPEG,
   PNG, WebP and HEIC, because a bill is normally a phone photograph and HEIC
   is what an iPhone produces.
3. **No limit of any kind** (Raj, 2026-10-16) — not per claim, not per month.
   HR's approval is the gate. A cap in code would not stop spending that had
   already happened; it would stop the claim being recorded.
4. **HR and Super Admin only** — and they are also the only ones who can *see*
   claims. A Department Admin reaches nothing here, not even their own
   department's, which follows payroll's line rather than leave's: a claim says
   what somebody spent and what DENDO owes them.
5. **Yes, before it is decided**, and not after. The same rule as a leave
   request (PRD §64, D70).

One thing that went beyond this entry: **approving and paying are separate
steps**. Approving says DENDO owes the money; marking it paid says the money
has gone, with the mode recorded. The gap between the two is shown as its own
total, because nothing else would tell HR what is outstanding.

### Not built here

No bank payment file, no retention purge for bills (medical certificates have
one; nobody asked for the same on a bill, and a paid claim's evidence is what
an audit wants), and no editing a claim — it is withdrawn and re-filed.

---

## 2. Asset management — ✅ BUILT 2026-10-16

### Decided

- **Physical items and digital accounts**: laptops, phones, SIMs, keys; plus
  things assigned to a person such as an email account or a tool login.
- Register an asset, assign it to an employee, record its return, keep the
  history of who held it when.
- Software licences with renewal reminders are **out of scope** for now.

### Built, and how the open questions were settled

Shipped 2026-10-16. PRD §117c, decisions D94–D99,
**[modules/assets.md](modules/assets.md)**.

1. **DENDO's own asset tag**, required and unique, with the serial optional —
   because a SIM or a Canva seat has none. The same field holds the login for a
   digital asset. Tags are case-insensitive, so `DEN-001` and `den-001` cannot
   both exist.
2. **Purchase date, cost, condition and notes.** Raj left **warranty expiry
   out**, so it is not built.
3. **Yes.** The employee's own page carries an "Assets held" card listing what
   has to come back, marking anything they never confirmed receiving. The
   termination dialog says plainly that assets are not returned automatically.
   Termination is *not* blocked by outstanding items — that would mean somebody
   who has already left cannot be marked as having left.
4. **They see them and confirm receipt** — and only they can. An admin
   attempting the acknowledgement is refused.
5. **HR and Super Admin manage it; a Department Admin reads what their own team
   holds**, read-only, and not the pool of unassigned equipment. Looser than
   payroll and reimbursement, deliberately: a laptop is not sensitive the way a
   salary is.

One thing beyond the entry: an asset with any history cannot be deleted, only
**retired** with a reason — the pattern already used for shifts and pay
components, so the record of who held it survives.

### Not built here

No warranty expiry, no licence renewal reminders (out of scope from the
start), no bulk import, and no depreciation — purchase date and cost are
recorded, and nothing is computed from them.

---

## 12. Performance PDF

Partly built already: the individual report lists tasks and prints to PDF.

Missing:

- A **department-wide** version, not just one employee.
- "All tasks past to present", rather than the chosen reporting window.

### Still open

Should the department PDF list every person's tasks in full, or a summary per
person with totals? A department of ten with a year of tasks is a long document.

---

## 3. Security enhancements

Too broad to act on. Done in this round: sign-in attempt limits, one login door
for both account types, a Content Security Policy, and a review that found two
real bugs (a cross-department leave-balance leak and a parallel-guess hole),
both fixed.

**Open:** what specifically concerns you? Worth considering, roughly in order of
value:

1. **Two-factor sign-in** for admins. Admin accounts can read everyone's data,
   and today a password is all that stands in front of that.
2. **Session list and remote sign-out**, so an admin can end a session they do
   not recognise.
3. **Tokens out of browser storage** into httpOnly cookies. Closes the
   token-theft route a cross-site script would use, but needs CSRF protection
   adding at the same time.
4. **A login audit** for admins — the audit log records admin logins, but
   failures and lockouts are only in the application log.

Payroll and reimbursement make all of these worth more: the system now holds
salaries and spending.

---

## Browser push notifications — ❌ NOT WANTED (Raj, 2026-10-20)

Dropped. Employees get push only on the mobile app, so once it is retired the
website tells them nothing until they open it — Raj has accepted that.

The in-app notification history remains the record of truth (PRD §88), which is
what makes this liveable: nothing is lost, it just has to be looked at.

Reopen only if employees start missing decisions.

---

## Suggested order

1. ~~**Comp-off** (1 + 8)~~ — built 2026-10-15
2. ~~**Payroll**~~ — built 2026-10-15
3. ~~**Reimbursement**~~ — built 2026-10-16
4. ~~**Asset management**~~ — built 2026-10-16
5. **Performance department PDF** (12)
6. ~~**Browser push**~~ — not wanted (2026-10-20)
7. **Security**, once you have said which parts
