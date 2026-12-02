# Commands for Run

Everything needed to go from an empty machine to a running DENDO PEOPLE backend
with test data.

Follow it top to bottom the first time. Section 6 onwards is what you use daily.

> The employee mobile app (`apps/mobile`) is not built yet. This guide covers the
> backend and the admin panel, which is the whole running system today.

---

## 1. Prerequisites

| Tool | Version | Check with |
|---|---|---|
| Node.js | **22** | `node -v` |
| nvm | any | `nvm --version` |
| Docker Desktop | any recent | `docker --version` |
| Git | any | `git --version` |

**Node 22 is required, not a suggestion.** The project uses `--env-file`, which
earlier versions do not support.

```bash
# Install nvm if you do not have it
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
# then restart your terminal

nvm install 22
nvm use 22
node -v          # must print v22.x
```

**Docker Desktop must be running** before step 3 — check for the whale icon in
your menu bar, or run `docker info` and confirm it does not error.

---

## 2. Clone

```bash
git clone https://github.com/Rajkumar-042/dendo-hrms.git
cd dendo-hrms
```

The repository is private, so Git will ask for credentials. Use your GitHub
username and a **Personal Access Token** as the password — GitHub no longer
accepts account passwords. Create one at
**Settings → Developer settings → Personal access tokens → Fine-grained**, with
**Contents: Read and write** on `dendo-hrms`.

---

## 3. Start the databases

```bash
docker compose up -d
```

This starts two containers:

| Service | Port | Purpose |
|---|---|---|
| PostgreSQL 16 | **5433** | application database |
| MinIO | **9010** (console **9011**) | S3-compatible file storage |

Ports are 5433 and 9010, not the usual 5432/9000, so this stack cannot collide
with another Postgres or MinIO already on your machine.

```bash
docker compose ps        # both should read "running"
```

---

## 4. Configure the environment

```bash
cd apps/backend
cp ../../.env.example .env
```

The defaults work for local development as-is. Nothing needs editing to get
started, and `.env` is gitignored — never commit it.

---

## 5. Install, migrate, seed

```bash
npm ci                          # exact versions from package-lock.json
npx prisma migrate deploy       # create the schema
npx prisma generate             # generate the typed database client
npm run db:seed                 # load development data
```

`npm ci` rather than `npm install`: it installs exactly what the lockfile
specifies, so you get the same dependency tree as CI.

Expected seed output:

```text
departments 3 · shifts 2 · officeLocations 1 · admins 4
employees 5 · workWeekRules 7 · ledgerEntries 29
```

The seed is safe to re-run — every write is an upsert.

---

## 6. Run the backend

```bash
npm run dev
```

The API starts at **http://localhost:4000/api/v1** and reloads on file changes.

Check it responds:

```bash
curl http://localhost:4000/api/v1/health
# {"status":"ok"}
```

Log in as the seeded HR admin:

```bash
curl -X POST http://localhost:4000/api/v1/auth/admin/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"hr@dendo.local","password":"DendoDev@123"}'
```

That returns an access token. Use it on any protected endpoint:

```bash
TOKEN="paste-the-accessToken-here"
curl http://localhost:4000/api/v1/employees -H "Authorization: Bearer $TOKEN"
```

Stop the server with `Ctrl+C`.

---

## 6a. Run the admin panel

In a **second terminal** — the backend needs to keep running:

```bash
cd apps/admin
npm ci          # first time only
npm run dev
```

Open **http://localhost:5173** and sign in with any admin account below.

Vite proxies `/api` to `http://localhost:4000`, so the browser sees a single
origin. That means no CORS preflights in development, and the same shape as
production behind one reverse proxy. If the panel loads but every request fails,
the backend is not running.

### Everything, from cold

```bash
cd /Users/raj/Apps/HRMS
docker compose up -d
nvm use 22

# terminal 1
cd apps/backend && npm run dev

# terminal 2
cd apps/admin && npm run dev
```

### Admin panel commands

| Command | Does |
|---|---|
| `npm run dev` | Dev server on :5173 with hot reload |
| `npm run build` | Type-checks **and** builds — what CI runs |
| `npm run preview` | Serves the production build locally |

There are no frontend tests yet; `npm run build` is the check, since it fails on
a type error.

## 7. Seeded accounts

All use the password **`DendoDev@123`** (set by `SEED_PASSWORD` in `.env`).
Local development only.

| Email | Role |
|---|---|
| `super@dendo.local` | Super Admin |
| `super.backup@dendo.local` | Super Admin (break-glass; do not use day to day) |
| `hr@dendo.local` | HR Admin |
| `techadmin@dendo.local` | Department Admin — Tech |
| `asha@dendo.local` and 4 others | Employees (one is an intern) |

Employees log in at `/auth/employee/login`, admins at `/auth/admin/login`. The
two are separate: an employee token is rejected by every admin endpoint and vice
versa.

---

## 8. Running the tests

```bash
npm test
```

**305 tests should pass.** They create and migrate their own `dendo_test`
database automatically — your development data is never touched.

Run one file, or one test:

```bash
npm test -- attendance                  # a single suite
npm test -- -t "geofence"               # tests matching a name
```

Every test is self-contained: running one in isolation must pass exactly as it
does in a full run. If a test passes only as part of the suite, it is depending
on another test's leftovers — fix it rather than working around it.

---

## 9. Before you push

Run what CI runs, so you find problems locally rather than in a pull request:

```bash
npm run typecheck                       # from apps/backend
npm test
node ../../scripts/check-api-parity.mjs # OpenAPI spec matches the routes
```

The last one fails if you added an endpoint without updating
`docs/openapi.yaml`. That check exists because the spec drifted from the code
within weeks the first time.

---

## 10. Daily commands

```bash
# Start work
docker compose up -d
nvm use 22
cd apps/backend && npm run dev     # and apps/admin && npm run dev in a second terminal

# Reset the database to a clean seeded state
npm run db:reset && npm run db:seed

# After someone changes the schema
git pull
npm ci                       # in case dependencies changed
npx prisma migrate deploy
npx prisma generate

# Stop everything
# Ctrl+C to stop the server, then:
docker compose down          # add -v to also delete the data
```

---

## 11. Inspecting the database

```bash
# Prisma's browser UI
cd apps/backend && npx prisma studio

# Or psql
docker compose exec postgres psql -U dendo -d dendo_dev
```

MinIO's console is at **http://localhost:9011** — user `dendo`, password
`dendo-local-dev`.

---

## 12. When something goes wrong

| Symptom | Cause and fix |
|---|---|
| `ECONNREFUSED ... 5433` | Docker is not running, or the containers are down. `docker compose up -d` |
| `Invalid environment configuration` | No `.env`. `cp ../../.env.example .env` |
| `--env-file` unrecognised / odd syntax errors | Wrong Node version. `nvm use 22` |
| `@prisma/client did not initialize` | `npx prisma generate` |
| `The table ... does not exist` | `npx prisma migrate deploy` |
| Tests fail on file upload | MinIO is down. `docker compose ps`, then `docker compose up -d` |
| Panel loads but every request fails | The backend is not running. Start it in another terminal |
| Panel shows the login page repeatedly | Session expired or tokens cleared. Sign in again |
| `EADDRINUSE :5173` | Another Vite server is running. `pkill -f vite` |
| `port is already allocated` | Something else holds 5433 or 9010. `lsof -i :5433` to find it |
| Seed says data already exists | Not an error — the seed is idempotent |
| A test fails once, then passes | Report it. The suite is meant to be deterministic; an intermittent failure is a bug, not noise |
| `Invalid username or token` on push | Token expired, or lacks Contents: Read and write |

**A note on `nvm use 22`:** it applies to the current terminal only. Open a new
tab and you are back on your default Node. If most of your work is here, run
`nvm alias default 22`.

---

## 13. Where to read next

| Document | For |
|---|---|
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Branching, pull requests, review |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the backend is organised, how to add a module |
| [DATABASE.md](DATABASE.md) | Schema patterns and safe migrations |
| [TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md) | Every business decision and why |
| [openapi.yaml](openapi.yaml) | The API contract |
| [modules/](modules/) | One reference per feature module |
