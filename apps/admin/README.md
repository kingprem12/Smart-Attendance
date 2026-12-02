# DENDO PEOPLE — Admin Panel

React + TypeScript + Vite. Talks to the backend at `/api/v1`.

```bash
nvm use 22
npm ci
npm run dev      # http://localhost:5173
```

The backend must be running (`cd ../backend && npm run dev`). Vite proxies
`/api` to `http://localhost:4000`, so the browser sees a single origin — no CORS
preflights in development, and the same shape as production behind one reverse
proxy.

## Structure

```text
src/
├── app/          store, RTK Query base, shared types, router
├── components/ui shadcn-style primitives
├── features/     one folder per domain, each owning its API slice
├── layouts/      app shell
├── lib/          formatting helpers
└── pages/        route components
```

## Conventions

**Navigation mirrors the authorization matrix** (`docs/TECHNICAL_DESIGN.md` §6).
Hiding a link is convenience, not security — the backend rejects unauthorised
requests regardless (PRD §25). The point is not showing an admin a screen that
would only refuse them.

**Token handling** lives in `app/api.ts`. A 401 triggers one refresh and a
retry; concurrent 401s share a single refresh, since otherwise parallel requests
would each rotate the refresh token and all but one would be rejected as replay.

**The cache is reset on login and logout.** RTK Query caches per endpoint, not
per user, so without this the next person signing in briefly sees the previous
user's data.

**Every list screen needs loading, empty, and error states** (PRD §102).
`components/ui` provides `Spinner`, `EmptyState`, and `ErrorState` so pages do
not reinvent them.

## Built so far

- Login, session handling, refresh
- App shell with role-aware navigation
- Dashboard, including the unconfigured-working-calendar warning
- **Employees** — list with search, status and department filters, pagination;
  detail with department history; create, transfer, credential reset, terminate
- **Departments** — list, create, activate/deactivate
- **Attendance** — register with date/status/department filters, HR flag queue
  with resolution, and correction requests with approve/reject
- **Work calendar** — the baseline week, per-month Saturday off-days, holidays
  and compensatory working days
- **Approvals** — leave, permission and WFH queues with approve/reject, showing
  the Casual Leave balance and requiring an explicit override to approve a
  request the balance no longer covers
- **Shifts** — shift configuration and bulk date-ranged assignment
- **Performance** — tasks employees record in the app, with hours logged,
  subtask progress and admin review (which locks the task)
- **Queries** — list and conversation thread, status lifecycle, and reopen
  requests. Confidential queries never appear for a Department Admin, including
  ones raised inside their own department
- **Admin accounts** — create, edit role and department scope, reset password,
  remove; warns when only one Super Admin remains
- **Settings** — the runtime values, editable by Super Admin
- **Audit log** — read-only, filtered by action prefix
- **Reports** — an individual employee report (personal, employment, attendance,
  leave, permission, WFH, tasks and derived performance figures) and an
  all-employee monthly attendance report, both with month or date-range filters
  and printable to PDF. Composed in the client from the existing endpoints;
  there is no `/reports` API, so the backend's scoping applies unchanged

**Every screen in the navigation is now built.** No placeholders remain.

## Why write actions look the way they do

Destructive or far-reaching actions state what they will do before you confirm.
Terminating an employee, for example, also ends their sessions and cancels their
pending requests — behaviour a confirmation saying only "are you sure?" would
hide.

Errors show the server's own message. The API writes them for users
(`DEPARTMENT_HAS_ACTIVE_EMPLOYEES` becomes "Move the 2 active employee(s) to
another department before deactivating this one"), so replacing them with
something generic would lose the part that tells the admin what to do next.
