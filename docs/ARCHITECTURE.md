# DENDO PEOPLE — Backend Architecture

How the backend is put together and why. Read this before adding a module.

Companion docs: [PRD.md](PRD.md) (what the system must do) ·
[TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md) (decisions and data model) ·
[DATABASE.md](DATABASE.md) (schema patterns) · [modules/](modules/) (per-module reference)

---

## 1. Layout

```text
apps/backend/src/
├── config/env.ts          Environment, validated once at startup
├── database/prisma.ts     Prisma client singleton
├── common/                errors, logger, pagination, path params
├── middleware/            authenticate, authorize, validate, errorHandler
├── audit/                 audit writer
├── auth/                  login, refresh, logout, me
├── employees/             lifecycle, hold/resume, termination, bank details
├── departments/           department management
├── me/                    employee self-service
├── admins/                admin accounts and roles
├── shifts/                shifts and date-ranged assignments
├── office-locations/      the geofence
├── attendance/            punches, breaks, flags, corrections, office-network check
├── work-calendar/         working week, Saturday offs, holidays
├── calendar/              informational events
├── leave/                 leave, permission, WFH, the Casual Leave ledger
├── performance/           tasks, subtasks, time entries, reviews
├── queries/               employee queries and replies
├── notifications/         in-app notifications and FCM push
├── files/                 private uploads, signed downloads, retention purge
├── dashboard/             employee and admin dashboards
├── reports/               report-access auditing
├── settings/              SystemSetting (runtime configuration)
├── audit/                 audit writer and audit-log endpoint
└── scheduler/             the four cron jobs
```

The frontends are `apps/admin` (React + Vite + RTK Query) and `apps/mobile`
(bare React Native 0.87). Each has one RTK Query `api` slice with
per-feature `injectEndpoints`, and one shared token-refresh wrapper.

Each business module is a folder of four files, in this order of dependency:

| File | Responsibility |
|---|---|
| `*.schemas.ts` | Zod input contracts. The only place request shapes are defined. |
| `*.service.ts` | Business rules and database access. Knows nothing about HTTP. |
| `*.controller.ts` | Thin translation between HTTP and the service. Often inlined into routes for small modules. |
| `*.routes.ts` | Router, middleware chain, role gates. |

Services never touch `req`/`res`. That keeps the business rules testable without HTTP and stops authorization decisions leaking into query code by accident.

---

## 2. The request pipeline

Every protected request runs this order, and the order is not negotiable
(TECH_STACK §69):

```text
authenticate  →  requireAdmin / requireEmployee  →  validate  →  service  →  database
     │                      │                          │            │
  who are you?        may you do this?           is the input    business
                                                  well-formed?    rules
```

**`authenticate`** verifies the JWT *and* re-reads the subject from the database.
The extra round-trip is deliberate: PRD §6.5 requires termination to disable
login immediately, and a 15-minute access token issued before termination would
otherwise stay valid. Revoking refresh tokens alone does not achieve this.

**`authorize`** exposes role gates plus `departmentScopeWhere()`, which returns a
Prisma `where` fragment rather than a boolean. Scope is applied *inside the
query*, so an out-of-scope row is never loaded — there is no moment where it
exists in memory to be logged, counted, or returned by mistake (PRD §107).

**`validate`** replaces `req.body` with the *parsed* value. Unknown keys are
stripped, so a field the schema does not declare cannot reach a service. Where a
field must be actively refused rather than dropped — employee self-service, per
PRD §14 — the schema is `.strict()` and the request fails with 422.

---

## 3. Conventions

### Errors

Every failure is an `AppError` carrying a stable `code` alongside a
human-readable message (TECH_STACK §78):

```json
{ "success": false, "message": "...", "code": "DEPARTMENT_HAS_ACTIVE_EMPLOYEES" }
```

Messages may be reworded freely; **codes are a contract** the clients branch on.
Unrecognised errors are logged in full and returned as a bare `INTERNAL_ERROR` —
a stack trace or driver message can disclose schema details.

Status codes in use: `401` not authenticated · `403` authenticated but not
permitted · `404` absent *or* out of scope · `409` conflicts with current state ·
`422` validation or business-rule failure.

`404` for out-of-scope records is deliberate: `403` would confirm the record
exists to someone not entitled to know that.

### Transactions

Anything that mutates state and audits it does **both in one transaction**.
Auditing a change that then rolls back is worse than not auditing it. Pass the
`tx` client through to `recordAudit`.

Termination is the reference example: status change, session revocation,
closing the department assignment, and cancelling pending requests all commit
together or not at all.

### Audit

`recordAudit` snapshots the actor's name and email beside the foreign key, so
the trail stays readable after an admin account is removed (PRD §95). Never
audit secrets — the credentials endpoint records `{ passwordChanged: true }`,
never the password.

### Logging

Pino, with `authorization`, `password`, `passwordHash`, `refreshToken`, and
`tokenHash` redacted at the logger rather than at call sites, so redaction
cannot be forgotten (TECH_STACK §51).

---

## 4. Adding a module

1. Write the Zod schemas first — they are the contract, and `.strict()` is how
   you refuse fields rather than ignore them.
2. Write the service. Take `AuthSubject` as the first argument and derive scope
   from it; never accept a `departmentId` from the client as authority.
3. Mount routes with explicit role gates. Use `ORG_WIDE_ROLES` and
   `REQUEST_APPROVER_ROLES` rather than listing roles inline, so a matrix change
   lands in one place.
4. **Write the tests before moving on.** Every module ships with tests asserting
   the PRD rules it implements, including the authorization-matrix rows for its
   endpoints. This is how the rules are reviewed — see [modules/](modules/).
5. Add a module doc under `docs/modules/`.

---

## 5. Running it

```bash
docker compose up -d          # Postgres :5433, MinIO :9010
nvm use 22
cd apps/backend
npm run dev                   # tsx watch, loads .env natively
npm test                      # jest + supertest, against the dev database
npm run typecheck
```

Ports are 5433/9010 rather than the defaults because another local stack on this
machine uses 5432/9000.

### Tests

Tests run against a **dedicated `dendo_test` database**, never the development
one. `tests/globalSetup.ts` creates it if missing and applies migrations with
`prisma migrate deploy`; `resetDatabase()` truncates every table before each test
file.

This matters beyond tidiness: an earlier arrangement ran the suite against
`dendo_dev` and cleaned up by hand, which left orphaned rows behind whenever a
run failed and made parallel execution impossible. Truncation also means tests
can use fixed email addresses instead of per-run unique suffixes, so failures
are reproducible.

`TRUNCATE ... CASCADE` is used rather than per-model `deleteMany` so that adding
a model never breaks teardown through foreign-key ordering. `employee_code_seq`
is reset separately, because `RESTART IDENTITY` does not touch standalone
sequences.

Override the target with `TEST_DATABASE_URL` if needed.
