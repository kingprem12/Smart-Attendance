# DENDO PEOPLE — Employee website

**Status:** sign-in, routing and the home page are built and tested. The other
employee pages are not built yet — see the end of this file.
**Code:** `apps/admin/src/employee/`, `apps/admin/src/app/router.tsx`,
`apps/backend/src/auth/` · **Decisions:** D74, D75, D76 · **PRD:** §6.6, §6.7

Employees use the same website as administrators, at the same address
(`dendosuperadmin.in`). No second domain. The mobile app stays available as a
backup and is what employees use until this is finished.

---

## One login page, the account decides

| Who signs in | What opens |
|---|---|
| An administrator | the Admin Panel, at `/` |
| An employee or intern | the employee pages, at `/my` |
| Someone whose email and password open one of each | a choice between the two |

The page sends an email and a password to `POST /auth/login` and nothing else.
The server looks in both account tables and answers with the session and its
`subjectType`; the page goes where that says. It never decides the account
itself.

Admins and employees are still separate accounts (D10). A person can hold both
— an HR admin who also checks in. If the same credentials open an active
account of each kind, the server issues nothing and answers
`{ accountChoice: [ADMIN, EMPLOYEE] }`; the page shows two buttons and repeats
the request with `as`. If the two accounts have different passwords, the
password already says which one, and nobody is asked.

---

## What keeps the two sides apart

**The server.** Every request is authorised from the token: an employee's
session is refused on every admin endpoint and an admin's on every employee
one. This is the only thing that is actually security; the rest is what makes
the website behave sensibly.

**`as` cannot escalate.** It chooses between accounts the password already
opened. Sent with credentials that open only an employee account, it is
ignored and the employee account opens.

**Nothing is revealed before the password is right.** An unknown email, a wrong
employee password and a wrong admin password get the same answer, and take the
same time — both hashes are always compared, against a dummy when there is no
account. "This account is no longer active" is said only to someone who gave
the correct password.

**Two bundles.** `AdminArea` and `EmployeeArea` are loaded separately, after
sign-in, so an employee's browser never downloads the admin screens.
`src/employee/__tests__/boundary.test.ts` reads the employee sources and fails
if one imports from the admin side — a single stray import would otherwise ship
the admin code to everyone with nothing to show for it.

**The stored account kind is routing, not permission.** `dendo.subjectType` in
the browser decides which screens open. Editing it shows the other screens with
every request in them refused. A session from before this existed has no value
stored and is treated as an admin, so nobody was signed out by the change.

**Wrong address, right home.** An employee who types an admin address is taken
to `/my`, and an admin who opens `/my` is taken to `/`.

---

## Failed sign-in attempts (D75)

| Counter | Default | Result |
|---|---|---|
| Wrong passwords in a row on one email | 5 | that email is locked for 15 minutes |
| Failed attempts from one address in 15 minutes | 10 | that address is locked for 15 minutes |

While locked the answer is `429 TOO_MANY_ATTEMPTS` with the minutes remaining,
whether or not the password is right. All three login routes share the counts.

**The account is counted before the password is checked** (revised 2026-10-15,
after a security review). The increment and the decision happen in one SQL
statement, so Postgres' row lock serialises concurrent attempts: a burst of 40
parallel guesses gets 5 password checks and 35 refusals, where before the fix
all 40 were answered. Verified live at exactly 5 and 35.

The attempt that reaches the limit still has its password checked, which is
deliberate: an employee who mistypes four times and gets it right on the fifth
must still get in. Only the attempts behind it are turned away. The per-address
counter stays failure-only and is never reserved up front, because everyone at
the office shares one public address and reserving would lock the building out
on an ordinary morning.

Only **failures** count. Everyone at the office arrives from the same public
address, so counting successful sign-ins would lock the building out every
morning. For the same reason the per-address figure needs headroom: if the
office address is locked, nobody there can sign in until it clears. A Super
Admin changes all four figures under **Settings → Sign-in security**; the
server refuses values low enough to cause that by accident.

Two things that are true and worth knowing:

- An email nobody has is locked exactly like a real one. Otherwise which
  emails lock would say which are real.
- Anyone can lock a colleague's sign-in for 15 minutes by entering their email
  with five wrong passwords. That is the price of a per-account limit.

---

## The home page

`src/employee/pages/HomePage.tsx`. Today's shift, check-in and check-out times,
the Casual Leave balance, open tasks, and upcoming days off — one request,
`GET /dashboard/me`, the same one the app uses.

The main button does whatever the server's `nextAction` says, so the punch
rules are not re-derived in the browser. Checking out is confirmed on the page
first. A break can be started between check-in and check-out.

A punch asks the browser for a location only when `locationRequired` is true
(the geofence setting, D72). With the geofence off, the request goes straight
out and the office-network check decides it; the server's refusal — "Attendance
can only be recorded on the office network" — is shown as it is.

---

## Attendance history

`pages/AttendancePage.tsx` — `GET /attendance/me`, the same rows the app shows.
Each day carries its times, worked hours, every break and **its flags**: those
are what HR sees on the employee's record, so hiding them would leave somebody
arguing about a day nobody told them was flagged. Nothing is editable —
a correction goes through HR, and the request screen for that is not built yet.

---

## Leave, permission and work from home

`pages/LeavePage.tsx`. The balance, the three request lists, and a form for
each. No rule is re-implemented in the browser:

- **Working days** are the server's count; the page shows the gap against the
  calendar span rather than letting it look like an arithmetic error.
- **The per-request cap, the balance and the certificate rule** are all the
  server's refusals, shown as written.
- **A sick leave of more than one day** carries the certificate on the form,
  uploaded first and attached by id, because the server refuses it otherwise
  (PRD §57) and discovering that through a rejection is worse.
- **An intern whose balance runs short** is offered unpaid leave rather than
  refused, on the server's own working-day count (D57). They choose a reason,
  not a leave type, so there is no Loss of Pay option to pick.
- **Cancel is whole-request only**, and offered only while the server would
  accept it: pending always, approved until its first day (D70).
- **A permission's hours** are read out of the stored clock time, never
  converted through a timezone — that would shift 14:00 to 19:30 and invent a
  change nobody made.

Dates use the browser's own date and time fields rather than the app's typed
DD-MM-YYYY, so there is no parsing of a display format and the value sent is
already ISO.

### One thing this found

An admin calling `GET /leaves/balance` without naming an employee used to get a
zero balance for their own id — a figure that reads as "no leave left" for an
account that has no balance at all. It now answers 422 `EMPLOYEE_ID_REQUIRED`.
Every admin caller already named the employee, so nothing else changed.

---

## Tasks

`pages/TasksPage.tsx` and `pages/TaskDetailPage.tsx`. The employee enters the
work assigned to them (PRD §68) — there is no admin-side create, here or
anywhere.

Hours are typed in **hours** and stored in **minutes**: a decimal (`1.5`) or an
h:mm figure (`2:45`), since people write both. They are attributed to the
server's `workDate` from `GET /dashboard/me`, not the browser's calendar day —
on a 22:00–06:00 shift those differ — and the form says which date it will use.

**A reviewed task is locked** (PRD §74). The page then offers no status
control, no subtask box and no hours field: every one of them would be refused
at the server, which reads as a broken page rather than a locked task. The
task, its hours and the feedback stay readable. There is no unlock.

---

## Queries

`pages/QueriesPage.tsx` and `pages/QueryDetailPage.tsx`. A query can be marked
confidential, and the form says who that keeps it from: HR and the Super Admin
can read it, a Department Admin never can (PRD §84, §105).

**Replying to a resolved query does not reopen it** (PRD §83). The page says so
and offers the real route — a reopen request with a reason, which an admin
approves or rejects. Only one may be pending, so a second is not offered while
one is with HR. A closed query takes no further messages.

---

## Payslips

`pages/PayslipsPage.tsx` (added 2026-10-15). The months HR has issued, each
with its net pay and the date it was credited. Opening one shows the whole
payslip — earnings beside deductions, the totals, and the net in figures and in
words — and "Download or print" saves it as a PDF through the browser.

Only issued payslips ever appear, and the **server** decides that, not the
page: it narrows the list to this person and to PUBLISHED, and a draft asked
for directly answers 404. So a figure HR is still working on cannot be seen
early.

The bank account is shown as its last four digits only. The employee knows
their own number; a payslip that gets forwarded or printed should not carry it
(PRD §117a).

The document itself is `components/PayslipDocument.tsx`, shared with the Admin
Panel. It takes a plain prop type rather than either side's API type, so the
boundary above still holds.

---

## Reimbursement

`pages/ReimbursementPage.tsx` (added 2026-10-16). Claim back what you spent for
DENDO: pick a category, write what it was actually spent on, enter the amount
and the date, attach the bill. A bill is required above ₹100 — the form says so
as the amount is typed, and the server refuses it either way.

The bill is uploaded first and its id then goes on the claim, the same two steps
a medical certificate takes, so the server can check the file belongs to this
employee and is not already attached to another claim.

Each claim shows where it stands: waiting with HR, approved, paid (with the date
and how), rejected (with HR's reason), or withdrawn. Three totals at the top say
what is waiting, what is approved but not yet paid, and what has been paid.

A claim can be withdrawn only while HR has not yet decided it — after that the
decision is the record, the same rule as a leave request.

---

## My assets

`pages/AssetsPage.tsx` (added 2026-10-16). What DENDO has given you — a laptop,
a SIM, a tool login — with the date you were given it and whether you have
confirmed receiving it.

**Confirming is the point of the page, and only you can do it.** Not HR, not a
Super Admin: the server refuses the acknowledgement from anybody else. It is
the record that matters on the day an item cannot be found, and one an admin
could set on your behalf would be worth nothing.

Returned items are hidden by default — the list is about what you hold now —
and "Show returned" brings them back, with the condition each came back in.

---

## Notifications

`pages/NotificationsPage.tsx`. The history that is the record of truth
(PRD §88) — push is a prompt to look here, never the only copy. Unread ones are
marked, singly or all at once, and the home page's unread count follows.

---

## Profile and bank details

`pages/ProfilePage.tsx`. PRD §13 and §14 split this in two, and so does the
page: mobile number, blood group, emergency contact and picture carry controls;
department, designation, joining date, sign-in email and status are plain text
with nothing to type in. That is not only tidiness — the server's self-update
schema is `.strict()`, so an admin-controlled field is **refused outright**
rather than dropped, and an editable-looking box would be one whose save always
fails.

The blood group offers the eight ABO/Rh types and "not set", because this is
the field somebody reads in an emergency: `O positive` looks answered while
being unusable. Clearing it sends null, not an empty string.

The picture is two calls: `POST /files` with `purpose=PROFILE_IMAGE`, then the
returned id on `PATCH /me/profile`. The server re-checks on the second that the
file exists, was uploaded by this employee, and is an image, so nobody can set
someone else's photo or point an avatar at a medical certificate.

`pages/BankDetailCard.tsx` holds the bank account (2026-09-21). Submitted
**once** — afterwards only HR can change it, because an account number is where
payroll fraud aims and a transfer to the wrong account is hard to recall. The
number is typed twice and **the confirmation box refuses a paste**: pasting the
same typo twice is not a confirmation. Both boxes take **digits only, capped at
18**, and the field states the 9–18 rule and counts up while the number is too
short — the server always enforced that, but the form used to accept anything
of any length and only say so on submit (fixed 2026-10-15). The IFSC is
upper-cased in the value, not merely by CSS, which had made it look upper case
while submitting whatever was typed. What comes back is masked to the last
four digits; HR sees it in full because they have to put it into a payroll run.
The passbook uploads as `BANK_PROOF`, stored privately like a medical
certificate.

---

## Attendance corrections

`pages/AttendanceRequestsPage.tsx`, reached from the attendance page — it is
what you want once you have looked at a day and found it wrong. The reason is
mandatory (PRD §41) and it is what HR decides on.

Nothing here writes attendance. An approval does, stamped as a manual entry,
which is the only route to a time the employee did not punch (PRD §40).

The times are typed as a clock time and sent as an instant built **in
`Asia/Kolkata`**, not the browser's zone: a laptop set to London would
otherwise file a 09:00 punch at 14:30, which can be a different day. The date
picker offers nothing after today, which the server refuses anyway.

---

## Calendar

`pages/CalendarPage.tsx`. PRD §89 asks for a company calendar employees can
see; neither the app nor the website had one until now.

A month grid, **Monday first** because the working week is Monday to Saturday
with Sunday off (D13) — a Sunday-first grid would split the week across two
rows. Non-working days are shaded and named where the calendar says why
(holiday, Saturday off). The employee's own **approved** leave and work from
home are drawn on top, because "when am I off" and "when is the office closed"
are the two questions a calendar gets opened for.

Whether a day is worked comes from `/work-calendar` and nowhere else (D19).
Company events are listed beside the grid and never change a day's status; an
event spanning a month boundary still appears in both months' lists.

When HR has not configured a month's Saturdays, the page says so (D25) —
otherwise a Saturday somebody expected off just shows as a working day with no
explanation.

### The day colours

Four states have to be told apart at a glance, so each gets its own hue, a
colour bar down the left edge of the day, **and** its own words:

| State | Hue | Token |
|---|---|---|
| Your leave | blue | `--cal-leave` |
| Your work from home | aqua | `--cal-wfh` |
| Company event | orange | `--cal-event` |
| Non-working day | neutral grey | `--border-strong` |

The three hues were **validated as a set** against the white card surface, not
picked by eye: worst all-pairs colour-blind separation ΔE 9.2 and
normal-vision ΔE 24.0, both clear of the floors. Grey is deliberately not one
of them — a non-working day is a background condition, not a fourth identity.
Re-run the validator rather than substituting a hue by eye.

Aqua sits below 3:1 against white, which is only allowed because every state is
also named — on the day itself and in the legend — so nothing is identified by
colour alone. The day number and the label wear ink tokens, not the state's
hue; the bar carries the identity. Every label clears WCAG AA on its fill
(day numbers 15–17:1, labels 4.8–5.3:1).

A personal state wins the fill, because "am I working that day" outranks
"something is on". An event on the same day still shows as its own dot with
its title, so neither hides the other, and several events on one day collapse
to a count rather than overflowing the cell.

Verified live that an employee can read both endpoints and is refused (403) on
creating an event or setting Saturday off-days.

---

## Content Security Policy

Injected into the **built** page by a Vite plugin (`apps/admin/vite.config.ts`),
so it travels with the build and stays in version control — which a header set
only in nginx would not:

```
default-src 'self'; script-src 'self';
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
font-src 'self' https://fonts.gstatic.com;
img-src 'self' data: blob: https:;
connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
```

It matters because the tokens are in `localStorage`: a script that should not
be running could read them, and `script-src 'self'` is what says which scripts
may run. The built bundle has no inline script, no `eval` and no worker — all
three checked against `dist/` — so nothing is loosened for it.

**Build-time, not written into `index.html`** (changed 2026-10-15). The static
meta tag was also served by the Vite dev server, which injects its own inline
react-refresh script; `script-src 'self'` blocked it, so local development
would have broken with a blank page and no failing test. The plugin is
`apply: 'build'`, so development gets no policy and production gets the strict
one. Dropping `http:` came free with that — it only existed for the local
MinIO.

Two entries remain concessions, named rather than hidden:

- `style-src 'unsafe-inline'` — React writes `style=""` attributes for the
  dashboard charts, which this directive covers. Unavoidable without rewriting
  those to classes.
- `img-src ... https:` — profile pictures arrive as signed links from whatever
  storage is configured, so the host is not known at build time. This leaves
  the one route an injected script would have to exfiltrate a token (through an
  image URL) even though `connect-src 'self'` blocks fetch. **`CSP_IMG_SRC`
  closes it**: set the `CSP_IMG_SRC` repository variable to the storage origin
  the API signs with and the deploy pins it, e.g.
  `'self' data: https://s3.ap-south-2.amazonaws.com`. Unset is safe and keeps
  the old behaviour.

**Two things a meta tag cannot do**, so nginx must set them on the server
(`/etc/nginx/sites-available/default`, inside the HTTPS `server` block — note
certbot put that block FIRST, so a header added to the "first server block"
lands on the unused port-80 redirect):

```nginx
add_header Content-Security-Policy "frame-ancestors 'none'" always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

`frame-ancestors 'none'` stops the site being framed, and HSTS stops a
downgrade to http. Neither is honoured in a meta tag. The rest of the policy is
enforced from the page itself, so these two are additions, not duplicates.

**Verified in a browser on 15 October 2026.** The employee website and the
Admin Panel both load and sign in from `http://localhost:4173`, which serves
the built output with the policy in force. That check mattered because a
directive that is too tight shows as a blank panel rather than a failing test,
so no suite would have caught it.

Re-check it after any change to the policy, to `index.html`, or to where
images and fonts are loaded from.

---

## Not built yet

- Push notifications in the browser (the app has them; the website does not).
  The in-app notification history is the record of truth (PRD §88), so this is
  a convenience rather than a gap in the requirements.
- A calendar in the **mobile app**. The website now has one; the app still does
  not, so PRD §89 is satisfied on the web only.

A link appears in the employee navigation when its page exists, not before.
