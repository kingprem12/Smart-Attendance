# Testing

**Status (run locally 2026-10-22):** 1566 automated tests across three apps, all
run in CI.

| App | Runner | Tests | Result | Command |
|---|---|---|---|---|
| Backend | Jest + Supertest | 859 in 26 files | all pass | `cd apps/backend && npm test` |
| Mobile | Jest + React Native Testing Library | 207 in 19 suites | all pass | `cd apps/mobile && npm test` |
| Admin panel | Vitest + Testing Library | 500 in 39 files | all pass | `cd apps/admin && npm test` |

### The suite was exhausting Postgres — one cause of two (22 October)

For weeks the full backend run failed perhaps one time in three, always in a
different file, with a different symptom — a 401 where a 403 was expected, a
socket hang-up, a 403 on a creation that works in isolation. Every suspect was
investigated and cleared: the login throttle (it counts only failures), test
ordering, shared fixtures, the truncate lock.

One real cause was there all along, inside one failing assertion's stack:
`FATAL: sorry, too many clients already`.

Each test file gets its own module registry, so each one builds **two** Prisma
clients — the helper's and the application's. Most files disconnect the
helper's; nothing ever disconnected the application's. Prisma sizes a pool at
(cores × 2 + 1) by default, so across twenty-six files the run went past
Postgres's `max_connections`, and whichever file was running when the limit was
reached is the one that failed.

Two fixes, and a third that is really the same bug:

* `tests/teardown.ts`, via `setupFilesAfterEnv`, closes both pools when each
  file finishes.
* The test database URL carries `connection_limit=8`. Too small is its own
  failure from the other direction: it queues the parallel reads a payroll run
  makes until Prisma's own pool timeout fires, which looks identical.
* `createRun` read every employee with an unbounded `Promise.all` — several
  queries each. `mapWithLimit` bounds it, which production wanted anyway.

**The lesson is about the symptom, not the cause.** A resource limit does not
fail where it was exceeded; it fails wherever the program happens to be. A
non-deterministic failure whose victim changes every run is evidence of a
shared resource, not of a flaky test — and the message naming it may be buried
inside the stack of an assertion that looks unrelated.

### A valid policy that forbids everything (27 October)

The admin panel shipped to production with `img-src ;` in its Content
Security Policy — a directive with no source list, which blocks every image
on the site. The logo, the sign-in artwork and profile pictures were all gone
for a day, and the sign-in page rendered its artwork's alt text instead.

The cause was `process.env.CSP_IMG_SRC ?? fallback`. The deploy passes
`${{ vars.CSP_IMG_SRC }}`, and GitHub Actions substitutes an undefined
repository variable with an **empty string**, not `undefined` — so `??` never
fired.

Three separate things meant no test saw it:

* A policy forbidding everything is still a syntactically valid policy, so
  nothing failed.
* The dev server is deliberately served **without** a policy, because
  `script-src 'self'` would block Vite's react-refresh script — so it cannot
  show up locally by construction.
* No test had ever read the built `index.html`. Every panel test runs against
  components, and the policy is injected at build time.

The policy now lives in `apps/admin/csp.config.ts` rather than inside
`vite.config.ts`, purely so it can be imported and asserted on, and
`src/test/csp.test.ts` covers the empty string, whitespace, unset, a real
value, and a general rule that **no directive is ever emitted without a
value**. The guard was checked by putting `??` back and watching three of them
fail.

**The lesson generalises past CSP:** an environment variable that arrives
empty is not the same as one that is absent, and any `??` reading config from
CI is suspect. `||` after a `trim()` is what "unset or blank" actually means.

### `tsc --noEmit` checks nothing in the Admin Panel (22 October)

`apps/admin/tsconfig.json` is a project-references stub — `"files": []` and two
`references`. `npx tsc --noEmit` therefore compiles no file and exits 0, which
looks exactly like a clean typecheck.

The real check is **`npx tsc -b`**, which is what `npm run build` runs. Verified
rather than assumed: with a deliberate import of a module that does not exist,
`tsc -b` reports TS2307 and `--noEmit` reports nothing.

`apps/backend` has an ordinary tsconfig, so `npx tsc --noEmit` is genuine there.

### A second intermittency remains, and it is older than this (22 October)

Fixing the connections removed the `too many clients` failures and nothing
else. A full backend run still fails roughly half the time, with two or three
failures in a file that changes every run, and **every file passes on its own**.

The remaining failures have a consistent shape: a test asserting a state
TRANSITION sees the state it expected to have changed. "Resuming an employee
twice should be refused" gets a success; "holding someone who has left should
be refused" gets a 200. The fixture the test is asserting against is not in the
state the test before it left it in.

**This predates the payroll work**, which was established rather than assumed:
a worktree at the commit before it, against its own database, fails two runs in
five at the same rate and with the same character. So it is not something the
payroll module introduced, and it is not what the connection fix was hiding.

Ruled out so far: connection exhaustion (fixed, and the message is gone), two
Jest processes sharing the test database (a real cause of one investigation's
worth of noise, and avoidable — never run a second suite while a loop is
running), the login throttle, and token issuance (instrumented over eight runs;
logins never failed).

**The symptom is an HTTP one, not a database one** (found 2026-10-26). The
captured failures say `socket hang up`, and in one run a request with a
perfectly valid body came back `400 Bad Request` — a half-written request that
Express's parser rejected. The misleading part is the knock-on: a test that
dies part way never runs the cleanup on its last line, so the NEXT test sees
data that should have been deleted. That is why it kept looking like "a
committed transaction did not stick" — those were consequences, not causes.

A third leaked connection was found and fixed the same day: the scheduler's
advisory-lock Prisma client, whose own `closeJobLocks` says it is for shutdown
"and test teardown", and which nothing was calling. Three files call jobs
directly, so each leaked a connection for the rest of the run. That took
failures from about half of runs to three in ten — an improvement, not a cure.

### What has been ruled out, so it is not retried

* Connection exhaustion of the main pools (fixed; the message is gone).
* Two Jest processes sharing the test database — a real cause of one
  investigation's worth of noise. Never run a second suite while a loop runs.
* The login throttle, and token issuance (instrumented over eight runs; logins
  never failed).
* The scheduler — `startScheduler` is called in `server.ts`, never in tests.
* Background timers — there are none in application code.
* The fire-and-forget push dispatch — it returns before touching the database
  when FCM is not configured, which is always in tests.
* The file-descriptor limit — 1,048,576 on this machine.
* Ephemeral-port exhaustion — measured: TIME_WAIT peaks near 1,900 against a
  16,384-port range.
* Floating promises in the tests — the bare `request(app)` lines are arrow
  bodies that return their promise.
* The 40-way parallel burst in `login.test.ts` — the suite still failed with
  that file excluded.
* **One shared server per file instead of one per request. This was TRIED and
  REVERTED.** It is the obvious next idea, so it is written down: handing
  supertest an already-listening server stopped the socket hang ups and
  replaced them with something far worse — files that normally take 2–11
  seconds took 186s, 209s and 911s, failing on 30-second hook timeouts. Three
  of nine runs were affected. Whatever stalls there is worth understanding
  before anybody tries it again.

Still unknown: what disrupts the HTTP layer in the first place. The honest
status is that this is open, and the suite should not be described as green
until it is.

### A unit test cannot tell you whether anything is on the page (16 October)

The payslip PDF was wrong twice in two days. First it printed halfway down an
otherwise blank sheet — positioned against the dialog rather than the page.
Then, after the rewrite, it printed completely blank: `index.css` hides
everything when printing so the attendance report can stand alone, and the new
rules never undid it for the payslip.

Both were found by Raj saving a PDF. Neither was catchable by the suite: jsdom
has no layout and no print, so no assertion there can answer "is anything on
the sheet".

**`cd apps/admin && npm run verify:print`** now drives a real Chrome —
`puppeteer-core` against the browser already on the machine, so there is no
Chromium download. It signs in as an employee and as HR, opens a payslip,
clicks Download, and asserts the payslip is visible, starts at the top of the
sheet, carries its own words, fits on one page, and is not a blank kilobyte.

It needs the preview server and the API running:

```bash
cd apps/admin && npm run build && npm run preview   # one terminal
cd apps/admin && npm run verify:print               # another
```

Confirmed by removing the fix and watching it report the payslip hidden, zero
characters and a 1 KB sheet on both sides.

### A mock will answer a request the real server refuses (16 October)

Four employee pickers — the payslip generator, the payroll salary picker, the
claims filter and the comp-off picker — asked for `pageSize: 200`. The server
caps it at 100 and **rejects** a larger value with a 422 rather than clamping
it, so all four rendered an empty list with no error anyone would see.

Every page test passed throughout, because they mock `useEmployeesQuery`: a
mock returns five employees for a request the real server would refuse. The
live checks were blind in the same place — they called the endpoints I had
written by hand, not the ones the pages actually send.

Two things came out of it:

- **`src/lib/__tests__/employeePicker.test.ts`** reads the panel's sources and
  fails on any `pageSize` above the server's maximum. Verified by reintroducing
  the bug and watching it fail — a guard nobody has seen fail is not a guard.
- **A live page-request check** that calls each screen's own requests with the
  parameters that screen sends, rather than ones written fresh for the test.

The general lesson: a mocked query proves the component's behaviour and says
nothing about whether the request is one the server will accept. Something has
to see the real parameters.

### Fixed: a test that depended on today's date

`tests/employees.test.ts`, *"Hold … pauses the monthly leave accrual"*, hard-coded
October and November 2026 as the held and returning months. Creating an
employee back-fills accrual up to the **current** month, so once October came
round, October was already credited and the test failed. The product code was
fine; the clock had moved. The months are now picked relative to today. A
sibling test, *"brings them back with the balance they left with"*, had the same
fixed date and was passing only by accident: an accrual run for an
already-credited month adds nothing whether or not the hold works. Both were
shown to fail when accrual is made to credit held employees.

**Don't hard-code a date that will become "now".** If a test needs a month the
system hasn't reached yet, compute it from `new Date()`.

---

## What each layer is for

**Backend tests hit a real PostgreSQL.** No mocked database, no stubbed
Prisma. Every rule that matters — the CL ledger, geofencing, the working-day
calendar, the authorization matrix — is asserted against real SQL, because
several of the guarantees live in the database itself (partial unique indexes,
CHECK constraints) and a mock would assert nothing about them.

**Frontend tests cover the logic a screenshot cannot.** Rendering correctly in
one screenshot proves nothing about the branch that fires when a task is
locked, a permission is blocked, or a leave request spans a Sunday. Those
branches are where the bugs were.

**Neither replaces driving the app.** Every bug listed below was found by
using the software, not by a test. The tests exist so that those specific bugs
cannot come back.

---

## Regressions now pinned by tests

Each of these shipped, was found by hand, and now has a test that fails if the
fix is reverted. The fix was reverted once for each to confirm the test bites.

| Bug | Where | Pinned by |
|---|---|---|
| `z.coerce.boolean()` turns `"false"` into `true`, so `?resolved=false` returned nothing | backend query parsing | `tests/attendance.test.ts`, and `booleanQuery` in `src/common/pagination.ts` |
| RTK Query cache is not user-scoped — a Department Admin saw the previous HR Admin's org-wide figures | admin panel and mobile | `apps/admin/src/features/auth/__tests__/authApi.test.ts` |
| A working-week change re-priced past leave, because the ruleset was read once instead of per date (PRD §98) | `work-calendar.service.ts` | `tests/work-calendar.test.ts` |
| Department Admin held approval rights the PRD never grants | authorization matrix | `tests/permissions.test.ts` |
| Concurrent 401s each started their own refresh, rotating the token and signing the user out | mobile `api.ts` | `apps/mobile/src/app/__tests__/api.test.ts` |
| A failed sign-out threw an unhandled rejection instead of ending the session | both frontends | `authApi` tests in each app |
| `BLOCKED` collapsed into `DENIED` would leave an employee re-tapping a prompt the OS will never show | mobile `location.ts` | `apps/mobile/src/lib/__tests__/location.test.ts` |
| A report filtered tasks by due date instead of overlap, dropping work done in the month from the month's report | admin `reportsApi.ts` | `apps/admin/src/features/reports/__tests__/reportsApi.test.ts` |
| Report summed each task's lifetime minutes, so a two-month task billed all its hours to whichever month was opened | admin `ReportIndividualPage.tsx` | same |
| Permission times rendered as "1970-" — a Postgres `time` arrives epoch-dated and the first five characters were sliced | admin `lib/utils.ts` | `apps/admin/src/features/reports/__tests__/reportsApi.test.ts` |
| The audit log would have accepted a report claim about an employee the caller cannot see | backend `report.service.ts` | `apps/backend/tests/reports.test.ts` |
| A physical device resolved the API host to `localhost` — itself — because `Platform.OS` cannot distinguish hardware from a simulator | mobile `config.ts` | `apps/mobile/src/lib/__tests__/config.test.ts` |

---

## Conventions

**A green suite does not mean the assertions still describe what you want.**
Moving task time from minutes to hours turned a passing test —
*"refuses a non-integer duration"* — into a wrong one, because `1.5` hours is
now exactly what an employee should be able to enter. It had to be replaced,
not repaired. When behaviour changes deliberately, re-read the tests that
still pass.

**Never wait for something to disappear.** The punch test waited for
"Getting your location…" to vanish and failed on CI twice, months apart, for
the same reason: that text is on screen for as long as the GPS fix takes, which
on a loaded runner is as long as the event loop feels like. Wait for the
*arrival* of the next state instead — here the button's label returning, which
IS the idle state, because the button shows a spinner in place of its title
while busy. (Fixed again 2026-10-15; the first fix, in September, missed this
one occurrence.)

**Assert the rule, not the implementation.** A test named *"reports BLOCKED
without prompting, and points at Settings"* says what the software owes the
user. A test named *"calls check() once"* says what the code happens to do
today.

**Comment the why, not the what.** Where a test encodes a business rule, the
comment cites the PRD section or the decision it comes from. When someone
deletes the test in three months, the comment is what tells them what they are
giving up.

**Prove a new test bites.** Break the code it covers, watch it fail, restore
the code. A test that has never failed has never been shown to work.

**A rule about dates can strand tests written before it.** Three cancellation
tests cancelled approved leave dated in the past. When approved requests became
cancellable only before their first day (D70), that was exactly what the rule
forbids, and they failed for the right reason. They now use dates years ahead.

**Fixtures must match the wire format.** The API returns `days` as `"4"`, not
`"4.00"` — Prisma's Decimal normalises trailing zeros on serialisation. A
fixture that invents a format tests something that never happens.

---

## Environment traps

**Node's ICU differs from the device's.** `Intl.DateTimeFormat('en-IN')`
renders September as `Sept` under Node and `Sep` on the simulator. Assert
loosely (`/10 Sept? 2026/`) rather than pinning one platform's spelling.

**Jest hoists `jest.mock()` above the file.** A factory may only reference
names prefixed with `mock`. `const myFn = jest.fn()` referenced inside a mock
factory is a `ReferenceError`, not a subtle bug.

**Node's `fetch` rejects relative URLs.** The admin panel calls `/api/v1`,
which the Vite proxy resolves in development. Under jsdom, node's `fetch` will
not. `apps/admin/src/test/setup.ts` resolves relative URLs against the jsdom
origin so tests exercise the real base URL.

**Vitest config stays out of `vite.config.ts`.** Importing `vitest/config`
into the app config drags Vitest's bundler types into `tsc -b`, where they
clash with Vite's and break the production build. `vitest.config.ts` merges
the app config instead.

---

## CI

`.github/workflows/ci.yml` runs six jobs on every push and pull request to
`main` and `test`:

| Job | What it proves |
|---|---|
| `backend` | typecheck, then the full suite against real PostgreSQL and MinIO |
| `admin` | `tsc -b && vite build`, then Vitest. Lint is not run here |
| `mobile` | typecheck, lint, Jest |
| `contract` | OpenAPI lints; routes match `docs/openapi.yaml`; every admin endpoint has a panel caller, every employee endpoint has a screen, every mobile screen with back navigation uses `BackButton` |
| `database` | migrations apply cleanly from empty; the schema matches the migrations |
| `image` | the backend container builds and answers `/api/v1/health` |

When CI passes on `main`, `.github/workflows/deploy.yml` deploys. See
[DEPLOYMENT.md](DEPLOYMENT.md).

**The panel coverage check matches URL paths, not methods or hook use.** A
`GET` on a path counts as coverage for a `PATCH` on the same path, and a hook
that is defined but used by no page still counts. Today
`PATCH /employees/{id}` and `DELETE /employees/{id}` have hooks in
`employeesApi.ts` but no page that calls them.

**What CI does not do:** build the native iOS or Android apps. That needs a
macOS runner and the Android SDK. A native-only breakage — a Podfile change, a
manifest permission — will not be caught until someone builds locally. This is
a known gap, not an oversight.

---

## The unexplained failure, now explained (2026-10-15)

The flake recorded below finally reproduced, and the mechanism is not the
TRUNCATE lock contention that was hypothesised. It is **connection
exhaustion**, and it comes in two steps:

1. Under load — three dev servers running alongside the suite — one file
   breached the 30-second `testTimeout`. The attendance suite took 32 seconds
   in that run and 2 seconds on its own immediately afterwards.
2. A timed-out run **cannot exit cleanly**; Jest said so ("did not exit one
   second after the test run has completed"). It left **71 connections** open
   on `dendo_test`.
3. The next run therefore started at 77 of Postgres' 100 and failed with
   `FATAL: sorry, too many clients already` — **339 failures across 11
   suites**, every one a database error rather than a logic fault.

So a single timeout cascades into a catastrophic-looking second run. The giveaway
is the *shape*: hundreds of failures with `res.body.find is not a function` or
similar, meaning endpoints returned an error object rather than data.

**What to do.** Check the connection count before concluding anything:

```bash
docker compose exec -T postgres psql -U dendo -d postgres \
  -Atc "select count(*) || ' of ' || current_setting('max_connections') from pg_stat_activity"
```

and clear the strays:

```bash
docker compose exec -T postgres psql -U dendo -d postgres \
  -Atc "select pg_terminate_backend(pid) from pg_stat_activity
        where datname in ('dendo_test','dendo_dev') and pid <> pg_backend_pid()"
```

A clean run leaves **zero** behind, which is how you know the leak came from
the timeout and not from the suite itself. Each test file builds its own Prisma
pool, so the ceiling is reached quickly once a run fails to tear down.

Don't run the suite with the dev and preview servers up. That is what pushed a
2-second file past 30 seconds.

---

## One unexplained failure, recorded rather than dismissed

On 2026-08-24 the backend suite twice reported **exactly 4 failures across 2
suites**, once before the reports work and once after. It has not recurred in
more than a dozen runs since, including one deliberately made under concurrent
load with the mobile and admin suites running alongside it, and a replay of the
exact multi-app command shape that produced it. Both times the output was piped
through `grep`, so the detail was discarded and *which* four failed is unknown.

Two plausible causes were checked and **ruled out**:

- **Shared database** — tests run against a dedicated `dendo_test` created by
  `tests/globalSetup.ts`, never the dev database, so the running dev server
  could not have written into them.
- **The cron scheduler** — `startScheduler()` returns early when
  `NODE_ENV === 'test'`, and the suite imports `app.ts` rather than
  `server.ts`, so no job runs during tests.

One mechanism remains **plausible but unproven**. `resetDatabase()` retries a
blocked `TRUNCATE` five times with a 4-second `lock_timeout` and a rising
backoff — a worst case of roughly 22 seconds against a 30-second
`testTimeout`. On a loaded machine that headroom is thin. This is a hypothesis,
not a diagnosis: it would explain a whole suite failing in `beforeAll`, and
what was actually seen was four individual tests across two files, which fits
data interference better.

It is recorded because an unreproduced flake is a real gap, not a non-event: a
suite that fails twice without explanation may fail in CI, and the next person
to see it should know what has already been eliminated.

**If it recurs, log the full output first** — `npm test > /tmp/bt.log 2>&1`,
never piped through `grep`. Losing the detail twice is what turned a
diagnosable failure into an open question.
