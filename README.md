# DENDO PEOPLE

Internal HRMS for DENDO — an employee mobile app and an admin panel over a
shared REST API.

**Built for DENDO only.** This is not a general-purpose HRMS product. It does
what DENDO's PRD asks and nothing more, so it deliberately has no payroll, no
multi-company support and no self-service password reset, and some rules are
specific to DENDO. Judge it against [docs/PRD.md](docs/PRD.md) and the
decision log, not against what HRMS products usually do.

**Status (2026-10-06):** all three apps are built and in use.

| App | State |
|---|---|
| Backend API | 104 endpoints, 497 tests · production at `https://dendosuperadmin.in/api/v1` |
| Admin panel | 24 pages, 53 tests · production at `https://dendosuperadmin.in` |
| Employee app | v1.0.2 (Android versionCode 3, iOS build 5), 197 tests |

---

## Quick start

```bash
docker compose up -d          # Postgres :5433, MinIO :9010
nvm use 22
cd apps/backend
cp ../../.env.example .env
npm ci && npx prisma migrate deploy && npx prisma generate
npm run db:seed
npm run dev                   # http://localhost:4000/api/v1
npm test
```

Ports are 5433/9010 rather than the defaults so this stack cannot collide with
another Postgres on the same machine.

Seeded accounts use `SEED_PASSWORD` (default `DendoDev@123`, local only):
`super@dendo.local`, `super.backup@dendo.local`, `hr@dendo.local`,
`techadmin@dendo.local`, and five employees.

---

## Layout

```text
apps/backend/     Node 22 · Express · Prisma · PostgreSQL 16
apps/admin/       React 19 · Vite · RTK Query · Tailwind/shadcn
apps/mobile/      React Native 0.87 (bare) · RTK Query · Firebase messaging
packages/brand/   Logo and app icon sources
docs/             PRD, tech stack, design, API spec, module references
```

---

## Documentation

Start with **[docs/README.md](docs/README.md)**.

| Document | What it holds |
|---|---|
| [PRD.md](docs/PRD.md) | Functional source of truth — business rules and acceptance criteria |
| [TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md) | the decision log (D1–D68), authorization matrix, algorithms, open questions |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Backend structure, request pipeline, how to add a module |
| [DATABASE.md](docs/DATABASE.md) | History guarantees, ledger design, SQL invariants, migration procedure |
| [openapi.yaml](docs/openapi.yaml) | REST contract — CI fails if it drifts from the routes |
| [docs/modules/](docs/modules/) | One reference per module |

---

## How this project works

**No invented business rules.** Anything the PRD leaves undefined is recorded in
[TECHNICAL_DESIGN.md §7](docs/TECHNICAL_DESIGN.md) and taken to DENDO, never
resolved by a plausible default (PRD §130/§131). Every decision is logged with
its source.

**Tests are the review mechanism.** Each module ships with tests asserting the
PRD rules it implements before the next module starts. The authorization matrix
is executable — `tests/permissions.test.ts` fails if a role gains a permission
the PRD does not grant it.

**Nothing is hard-coded that DENDO should control.** Office coordinates, shifts,
departments, which Saturdays are non-working, grace periods, leave limits, and
document retention are all runtime configuration, not constants. Relocating the
office is an Admin Panel action.

**History is never rewritten.** Changing a department name, a shift, or the
office does not alter past records — attendance snapshots the configuration that
applied at the time, and department and shift membership are temporal rows.

---

## How a change ships

Every step happens only when Raj says so. Nothing is pushed, deployed or
distributed on anyone's own initiative.

1. **Local.** Develop and verify on the local stack (Quick start above, plus
   `npm run dev` in `apps/admin` and the app on a simulator or device).
2. **GitHub.** Push to `dendoapp/dendo-hrms`.
3. **Deploy.** A push to `main` *is* a deploy. CI runs, and if it passes the
   Deploy workflow ships the API and admin panel to production. See
   [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
4. **Distribute.** Mobile builds go to the Play Store and App Store separately
   (see [store-assets/](store-assets/)).

## CI

`.github/workflows/ci.yml` runs on every push and pull request to `main` and
`test`:

- **backend:** typecheck and tests against real Postgres and MinIO.
- **admin:** build and tests.
- **mobile:** typecheck, lint and tests.
- **contract:** OpenAPI lint; the spec matches the routes; every admin endpoint
  has a panel caller and every employee endpoint has a screen.
- **database:** migrations apply from empty, with no schema drift.
- **image:** the Docker image builds and answers `/health`.

`.github/workflows/deploy.yml` runs only after CI passes on `main`.

---

## Licence

Proprietary — DENDO internal.
