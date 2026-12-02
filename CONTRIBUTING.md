# Working on DENDO PEOPLE

## Branches

```text
test  ──────────────►  main
work lands here        promoted at end of day, once green
```

- **`test`** is the working branch. All day-to-day work is pushed here.
- **`main`** is the protected, known-good branch. It only receives work that has
  already passed CI on `test`.

Nothing is pushed straight to `main`.

### Promoting `test` to `main`

`main` is protected by the `protect-main` ruleset: direct pushes are rejected,
CI must be green, and a review is required. Promotion is therefore a pull
request, not a push.

At the end of the day, once CI on `test` is green:

1. **Pull requests → New pull request**
2. base: **`main`** ← compare: **`test`**
3. Create, wait for the three checks, approve, **Merge**

The rejection you get from `git push origin main` is the rule working, not a
misconfiguration. It names its own reason, e.g.
`3 of 3 required status checks are in progress`.

### Contributing a change, start to finish

**First time only** — set up the environment:

```bash
git clone https://github.com/Rajkumar-042/dendo-hrms.git
cd dendo-hrms
docker compose up -d                  # Postgres :5433, MinIO :9010
nvm use 22
cd apps/backend
cp ../../.env.example .env
npm ci
npx prisma migrate deploy && npx prisma generate
npm run db:seed
npm test                              # 305 tests should pass
```

If those tests pass, the environment is correct. If they do not, fix that before
writing anything — a failure here is environmental, not something you caused.

**Every change:**

```bash
# 1. Branch from test — never from main, never work on test directly
git checkout test && git pull
git checkout -b fix/short-description

# 2. Work. Add tests for the rules you touch.

# 3. Run what CI will run, before CI does
npm run typecheck
npm test
node ../../scripts/check-api-parity.mjs

# 4. Push
git add -A
git commit -m "Fix rounding on partial-day leave balance"
git push -u origin fix/short-description
```

Then open a pull request against **`test`** (the push output prints a link).
Describe what changed and why.

**Responding to review** — push more commits to the same branch; the pull
request updates itself:

```bash
git commit -am "Address review: round half-up, add test"
git push
```

**If `test` has moved on** while you were working:

```bash
git checkout test && git pull
git checkout fix/short-description
git rebase test
git push --force-with-lease
```

`--force-with-lease` rather than `--force`: it refuses if someone else has
pushed to your branch, instead of silently discarding their work.

**If CI fails**, open the Actions tab, click the red job, and read the failing
step. Fix, push to the same branch, and CI re-runs on its own.

Pushing a branch requires **Write** access. Without it, fork the repository and
open the pull request from your fork.

### Where the rules live

| What | Where |
|---|---|
| Who has access, and at what level | Settings → Collaborators and teams |
| The protection rule | Settings → Rules → Rulesets → `protect-main` |
| Who may bypass it | The same ruleset → Bypass list |

---

## Before pushing

```bash
cd apps/backend
npm run typecheck
npm test
node ../../scripts/check-api-parity.mjs
```

CI runs the same three things, plus a migration check against an empty database.

---

## Rules that are not negotiable

These come from the PRD and are the reason the tests exist.

1. **No invented business rules.** If the PRD does not define it, record it in
   [docs/TECHNICAL_DESIGN.md §7](docs/TECHNICAL_DESIGN.md) and ask DENDO
   (PRD §130/§131). Do not pick a plausible default.
2. **Every module ships with tests** asserting the rules it implements, before
   the next module starts.
3. **Nothing DENDO should control is hard-coded** — office location, shifts,
   departments, working days, leave limits, retention are all runtime
   configuration.
4. **History is never rewritten.** Current configuration must not change past
   records. See [docs/DATABASE.md](docs/DATABASE.md) §1.
5. **Authorization is enforced in the query**, not by hiding UI controls
   (PRD §25).

## Adding an endpoint

Update `docs/openapi.yaml` in the same commit. CI fails if the spec and the
routes disagree — that check exists because the spec drifted within weeks the
first time.
