# Deployment

Target: **AWS**, source of truth **GitHub** (`dendoapp/dendo-hrms`, private).
This covers how production runs today, how a release reaches it, and what the
application expects from its environment.

---

## Release procedure

Each step happens only when Raj says so.

1. **Local.** Build and verify on the local stack: Docker Postgres and MinIO,
   the API, the admin panel, and the app on a simulator or device.
2. **GitHub.** Push the commits.
3. **Deploy.** Pushing to `main` deploys, because the Deploy workflow fires
   whenever CI passes on `main`. There is no separate "deploy" button.
4. **Distribute.** Mobile builds are uploaded to the Play Store and App Store
   separately. The server never builds or serves the app.

---

## Production today

| Piece | What it is |
|---|---|
| Domain | `https://dendosuperadmin.in` serves the admin panel at `/` and the API at `/api/v1` (Let's Encrypt certificate) |
| Server | One EC2 **t3.micro** (1 GiB RAM, 2 GiB swap), Ubuntu |
| API process | PM2, app name `dendo-backend`, from `~/dendo-hrms/apps/backend` |
| Admin panel | Static files in `/var/www/html`, served by Nginx; the previous release is kept in `/var/www/html.previous` |
| Reverse proxy | Nginx: TLS, `/api` → `:4000`, `client_max_body_size 20M` |
| Database | PostgreSQL |
| Files | S3 bucket in `ap-south-2` (Hyderabad), private, path-style URLs |
| Push | Firebase project `hrms-dendo`; the service account key lives outside the checkout |
| Production `.env` | `~/dendo-hrms/apps/backend/.env` on the server. Never in the repo; deploys exclude it |

Use the hostname, never the raw IP. The certificate is issued for the name, and
both iOS ATS and React Native reject a mismatch.

---

## How a deploy runs (`.github/workflows/deploy.yml`)

Triggered by `workflow_run` after **CI** completes on `main`. It runs only if CI
succeeded, one deploy at a time, and checks out the exact SHA CI tested.

1. Build the API (`npm ci`, `prisma generate`, `tsc`) and the admin panel
   (`vite build`) **on the GitHub runner**.
2. rsync the source to the server, excluding `.git`, `node_modules`, `dist`,
   `apps/mobile` and `.env*`.
3. rsync the two `dist/` folders.
4. Over SSH: `npm install`, `prisma generate`, `prisma migrate deploy`, then
   `pm2 restart dendo-backend --update-env`.
5. Copy the admin panel into `/var/www/html`, keeping the old copy in
   `html.previous`.
6. Check `/api/v1/health` and that the panel answers HTTP 200.

Secrets used: `EC2_SSH_KEY`, `EC2_HOST`, `EC2_USER`, `DEPLOY_HEALTH_URL`,
in the `production` environment. Required reviewers can be added to that
environment later without editing the workflow.

**Rollback.** The panel can be restored from `/var/www/html.previous`. The API
has no automatic rollback: revert the commit and deploy again. A migration that
has already run is not undone by that.

**A red CI means no deploy.** On 2026-09-24 CI failed on `main` because the
runner was refused the MinIO image (`unauthorized`), not because of the code. So
`e390530` (R8 on Android) never deployed, and production is still on `5a76a14`.
Check `gh run list -w CI -b main` before assuming what is live.

---

## What exists

| Piece | State |
|---|---|
| Production Docker image | `apps/backend/Dockerfile` — built and run-tested |
| CI | Tests, OpenAPI contract, migrations, image build on every push |
| Migrations | Versioned, apply from empty, drift-checked in CI |
| Config | Entirely environment variables; nothing environment-specific in code |
| Graceful shutdown | SIGTERM closes the server and disconnects Prisma |
| Health endpoint | `GET /api/v1/health` |

---

## The image

Multi-stage, so compilers and dev dependencies never reach the running
container. Runs as the unprivileged `node` user. `dumb-init` is PID 1 so
`SIGTERM` reaches Node and graceful shutdown actually happens — without it a
container stop is a hard kill mid-request.

```bash
docker build -t dendo-backend apps/backend
docker run -p 4000:4000 --env-file .env dendo-backend
```

Verified: boots, serves, authenticates against Postgres, starts the scheduler in
`Asia/Kolkata`, and stops cleanly on SIGTERM.

**The image does not run migrations.** That is deliberate — see below.

---

## Migrations are a release step, not a boot step

```bash
npx prisma migrate deploy
```

Run this **once per release, before new tasks start**, from the same image that
will serve traffic — so what migrated and what runs can never disagree.

Running it on container start would mean every task racing to migrate the same
database on every scale-out. Prisma takes an advisory lock so it would not
corrupt anything, but tasks would serialise behind each other on boot, and a
failed migration would crash-loop the whole service instead of failing one
visible release step.

On ECS this is a one-off task; on EC2, a step in the deploy script.

---

## Environment variables

| Variable | Notes |
|---|---|
| `DATABASE_URL` | RDS PostgreSQL 16. Include `?schema=public&connection_limit=…` sized to the instance |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | **Must differ from each other and from every other environment** |
| `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL` | Default `15m` / `30d` |
| `STORAGE_ENDPOINT` | Omit for real S3; only set for MinIO |
| `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | Prefer an **IAM role** over static keys on AWS |
| `STORAGE_REGION` | e.g. `ap-south-1` |
| `CORS_ORIGINS` | Admin panel origin. Empty means same-origin only |
| `PORT` | Default 4000 |
| `NODE_ENV` | `production` |
| `FCM_SERVICE_ACCOUNT_JSON` | Firebase service account, as the JSON itself or a path to it. Unset means push is off and in-app notifications still work |

Secrets belong in **AWS Secrets Manager** or SSM Parameter Store, never in the
task definition, the image, or the repository (TECH_STACK §59).

---

## AWS resources needed

| Service | Purpose | Notes |
|---|---|---|
| **RDS PostgreSQL 16** | Database | Private subnet, no public access. Automated backups and PITR (TECH_STACK §65, §84) |
| **S3** | Medical certificates, profile images | **Block all public access.** The app serves files only through signed URLs (PRD §72) |
| **ECS Fargate or EC2** | Runs the image | See the open decision below |
| **ECR** | Image registry | CI pushes here once credentials exist |
| **ALB or Nginx** | TLS termination, routing | HTTPS only (TECH_STACK §67) |
| **Secrets Manager** | JWT secrets, database URL | |
| **CloudWatch** | Logs and metrics | Logs are JSON via Pino, so they parse without extra config |

Choose one region and keep everything in it — `ap-south-1` (Mumbai) matches the
`Asia/Kolkata` business timezone and keeps latency low for DENDO's staff.

---

## Things that will bite if overlooked

**The scheduler runs in every instance.** Four cron jobs start with the app. A
Postgres advisory lock plus an in-process guard means only one instance executes
a given run (D16, D47), so horizontal scaling is safe — but only because of
those guards. Do not remove them to "simplify" the scheduler.

**Timezone is application-level, not server-level.** All business dates resolve
in `Asia/Kolkata` from the `organizationTimezone` setting. Servers should still
be UTC; do not "fix" this by changing the container timezone.

**S3 must not be public.** Every file is fetched through an authorised endpoint
that mints a short-lived signed URL. A public bucket would bypass that entirely
and expose medical certificates.

**Session revocation depends on the database.** Terminating an employee kills
their session by revoking refresh tokens and re-checking the subject on every
request (PRD §6.5). A read-replica or cache in front of those reads would
reintroduce the delay that design removes.

**Nothing is compiled on the production box.** Both apps are built on the
GitHub runner and only the output is shipped; the server installs runtime
dependencies, runs migrations, and restarts. This is not a preference — the
instance is a **t3.micro with 1 GiB of RAM**, and building there killed the
deploy:

```
> tsc
Killed        # exit 137: the OOM killer
```

The API was left half-updated, because `set -euo pipefail` aborted before the
pm2 restart. Adding 2 GiB of swap stopped the kill, but the admin panel's Vite
build then thrashed for 35+ minutes against a normal runtime of seconds. The
swap is worth keeping as headroom for `npm install` and `prisma generate`; it
is not a substitute for building elsewhere.

`prisma generate` still runs on the server as well as the runner. The runner
needs it so `tsc` can typecheck against the generated client; the server needs
it because the query engine is a **platform-specific binary**. Only TypeScript
output travels, and that is plain JavaScript with no native parts, so it cannot
disagree with the server's `node_modules`.

If a deploy ever fails at a build step again, check `free -h` and
`sudo dmesg -T | grep -i "killed process"` before anything else.

**Certificate purge deletes data.** It runs daily and permanently removes
certificate bytes after the retention period. Verify the retention setting in
production before the first run, and confirm backups are working.

---

## Decided, and still open

| Item | State |
|---|---|
| ECS Fargate vs EC2 | **EC2**, one t3.micro |
| How CI deploys | **SSH key in GitHub secrets**. OIDC would remove the long-lived key; not done |
| Environments | Production only. A `test` branch exists in CI's trigger list but is behind `main` and not used as a staging step |
| Certificate renewal | Let's Encrypt; confirm certbot's renewal timer is active before the certificate expires |
| Backup and recovery targets | Not yet set as a policy (TECH_STACK §84) |

---

## Rebuilding production from nothing

1. Provision RDS, S3, ECR, and the secrets
2. Push the image to ECR
3. Run `prisma migrate deploy` once against RDS
4. Seed **only** the first Super Admin — never the development seed, which
   contains known passwords
5. Start the service behind TLS
6. Verify `GET /api/v1/health`, then log in and configure the office location,
   shifts, departments, and the working calendar through the Admin Panel

Step 6 matters: production starts empty by design. Office coordinates, shifts,
and departments are configuration an administrator enters, not values baked into
a seed (TECHNICAL_DESIGN §5.7).


---

## STORAGE_PUBLIC_ENDPOINT

Two endpoints, because the server and the client do not resolve storage the
same way.

| Variable | Who uses it |
|---|---|
| `STORAGE_ENDPOINT` | the API, server to server |
| `STORAGE_PUBLIC_ENDPOINT` | baked into presigned URLs handed to a browser or phone |

A presigned URL **embeds the endpoint it was signed against**. Sign with an
internal address and a phone receives `http://localhost:9010/...`, which on a
phone is the phone — the image loads blank with no error to explain it. This
was found on a physical device, not in a simulator, because a simulator shares
the host's network and `localhost` happens to work there.

Locally set it to the developer machine's LAN address. In production it is the
public S3 or CDN hostname, while the API may still reach the bucket over a VPC
endpoint. Unset, it falls back to `STORAGE_ENDPOINT`, which is correct for a
browser on the same machine as the server.


---

## The server refuses to start on an unsafe production config

`src/config/env.ts` validates the environment once, at boot. In production it
additionally refuses values that work in development and must not ship:

| Guard | Why |
|---|---|
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` ≥ 32 chars | the schema previously accepted one character |
| `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_BUCKET` not at their dev defaults | each has a working default that would otherwise deploy |
| `STORAGE_ENDPOINT` not `localhost` | a presigned URL embeds the endpoint it was signed against, so localhost hands every client its own machine |
| `CORS_ORIGINS` non-empty | an empty list blocks every browser request |

Every problem is reported at once, so a deployment is fixed in one pass rather
than one failure per attempt. Development is untouched — the guards would be a
daily obstruction rather than a deployment check.

`FCM_SERVICE_ACCOUNT_JSON` now goes through the same schema instead of being
read straight from `process.env`. Push is the one subsystem whose failure mode
is silence, so it is the last that should be able to misconfigure itself
quietly.

---

## One-off: the leave policy rebase (2026-10-20)

**This must be run once, the first time the 2026-10-20 leave policy reaches an
environment**, and never needs running again.

Sick leave gained a balance and the leave year now resets in April (PRD §53).
Employees already in the system have history under the old rules, so the new
policy has to be applied to them:

### Where to run it

**On the EC2 server, not on your laptop.** Your laptop talks to a local test
database with made-up employees; the real balances are only on the server.

From a terminal on your Mac:

```bash
ssh -i <your-key>.pem ubuntu@dendosuperadmin.in
cd ~/dendo-hrms/apps/backend
```

The same key and user the deploy uses — `EC2_SSH_KEY` and `EC2_USER` in the
repository's `production` environment.

### The four commands

```bash
npm run leave:report -- --csv       # 1. what everybody has NOW
npm run leave:rebase -- --dry-run   # 2. what the change would do
npm run leave:rebase                # 3. do it
npm run leave:report -- --csv       # 4. the new numbers
```

Steps 1 and 2 change nothing, so they are safe to run as often as you like.
Step 3 is the only one that writes, and running it twice does nothing the
second time.

## Before deploying the full account number (once, 2026-10-23)

The migration `20261023090000_full_account_number_on_payslips` rewrites the
account number on payslips already issued, from each employee's current bank
details — they only ever held the mask, so there is nothing to un-mask and the
number has to come from somewhere (D124).

That writes the CURRENT account onto a past payslip. If anybody changed bank
since their payslip was issued, theirs will then show an account they were not
actually paid into. **Count them first**, on the server:

A heredoc, so the quoting stays readable — the bullet is written as a Unicode
escape rather than pasted, because a literal `•` does not survive every
terminal:

```bash
psql "$DATABASE_URL" <<'SQL'
SELECT count(*) AS would_change_account
FROM "Payslip" p
JOIN "BankDetail" bd ON bd."employeeId" = p."employeeId"
WHERE p."bankAccountSnapshot" LIKE '%' || U&'\2022' || '%'
  AND right(bd."accountNumber", 4) <> right(p."bankAccountSnapshot", 4);
SQL
```

Zero means every backfilled payslip keeps the account it was paid into, and
the migration is safe to let run. It was zero on dev. If it is not zero, say
so before deploying — those payslips are the ones to look at by hand.

The migration runs automatically with the deploy; this query is only so you
know what it will do first.

The CSVs are written into `~/dendo-hrms/apps/backend`. To read them on your
own machine, from a terminal **on your Mac**:

```bash
scp -i <your-key>.pem 'ubuntu@dendosuperadmin.in:~/dendo-hrms/apps/backend/leave-balances-*.csv' ~/Desktop/
```

These scripts run from the compiled build (`dist/`), which the deploy puts on
the server — deliberately, so they do not depend on `tsx`, a dev dependency
that may not be installed there. If `dist/src/scripts` is missing, the deploy
did not finish; do not work around it by installing anything.

Step 1 matters. It writes a dated CSV of every active person's balances
before anything moves, so a figure that looks wrong afterwards can be checked
against what it was rather than argued about. Steps 1 and 4 are read-only.

Anything you disagree with after step 3 is corrected from the employee's
profile — **Leave balance**, one Edit per pool. The correction is recorded in
the ledger with your reason beside the rebase entry it corrects, so the
history stays readable.

It replays the policy from 1 April rather than patching balances: zero what
stood before the leave year, credit each month from April or from joining, and
charge sick leave already approved that was never charged. Nothing is deleted.

Safe to run twice — a second run writes nothing, which was verified on the
development database before this shipped.

Run it **after** the migrations and **before** telling anyone the new balances
are live, or an employee will see a casual-only balance that is about to
change under them.

