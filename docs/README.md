# DENDO PEOPLE — Documentation

DENDO People is a custom HRMS built for DENDO alone. The PRD and the decision
log define it; generic HRMS conventions do not.

## Start here
- **[BACKLOG.md](BACKLOG.md)** — what is agreed and what is still open for comp-off, payroll, reimbursement and asset management. Read before building any of them.
- **[CHANGELOG_2026-10.md](CHANGELOG_2026-10.md)** — everything built and changed in October 2026: the employee website, the sign-in limits, the rule changes, and how it was verified. Not yet pushed or deployed.

## Product
- **[PRD.md](PRD.md)** — functional source of truth. Business rules, workflows, acceptance criteria. Changes go through §132.
- **[TECH_STACK.md](TECH_STACK.md)** — approved technology stack and system architecture.

## Engineering
- **[TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md)** — the decisions log (D1–D68), authorization matrix, key algorithms, open questions. **Start here.**
- **[ARCHITECTURE.md](ARCHITECTURE.md)** — backend structure, request pipeline, conventions, how to add a module.
- **[DATABASE.md](DATABASE.md)** — schema patterns, history guarantees, constraints, how to migrate safely.
- **[DEPLOYMENT.md](DEPLOYMENT.md)** — how production runs, how the Deploy workflow ships to it, and the release procedure.
- **[openapi.yaml](openapi.yaml)** — REST contract. Lints clean under Redocly.
- **[EMPLOYEE_WEB.md](EMPLOYEE_WEB.md)** — the employee website: one login, role-based areas, sign-in limits, what is built so far.
- **[MOBILE_APP.md](MOBILE_APP.md)** — the employee app: screens, token storage, location handling, native configuration.
- **[PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md)** — FCM on both platforms: setup, identifiers, the silent-failure traps.
- **[TESTING.md](TESTING.md)** — what each layer tests, the regressions now pinned, and the environment traps.

## Modules
- **[modules/employees-departments.md](modules/employees-departments.md)** — employee lifecycle, departments, self-service.
- **[modules/admin-accounts.md](modules/admin-accounts.md)** — admin roles, department scope, last-Super-Admin guard.
- **[modules/shifts-office-location.md](modules/shifts-office-location.md)** — shift config, date-ranged assignment, geofence configuration.
- **[modules/attendance.md](modules/attendance.md)** — punches, geofencing, workDate resolution, breaks, flags, corrections.
- **[modules/leave-permission-wfh.md](modules/leave-permission-wfh.md)** — working calendar, CL ledger, Loss of Pay, permission, WFH.
- **[modules/performance.md](modules/performance.md)** — employee-created tasks, subtasks, hours, review locking.
- **[modules/dashboards-audit.md](modules/dashboards-audit.md)** — employee/admin dashboards, calendar warning, audit trail endpoint.
- **[modules/queries.md](modules/queries.md)** — queries, confidentiality, status lifecycle, reopen flow.
- **[modules/notifications-scheduler.md](modules/notifications-scheduler.md)** — notifications, FCM stub, the four cron jobs, ABSENT finalisation.
- **[modules/reports.md](modules/reports.md)** — individual and monthly reports, window rules, department scoping, PDF export.
- **[modules/payroll.md](modules/payroll.md)** — pay components, monthly salary with history, payslip draft/issue, the printable payslip.
- **[modules/assets.md](modules/assets.md)** — the asset register, handing out and taking back, confirmation of receipt, the leaving checklist.
- **[modules/reimbursement.md](modules/reimbursement.md)** — expense categories, claims with bills, approve/pay, who can see spending.
- **[modules/files.md](modules/files.md)** — private uploads, signed downloads, certificate validation, retention purge.

## Working agreement
- **Release order: local → GitHub → deploy → distribute.** Each step needs Raj's go-ahead. Nothing is pushed, deployed or distributed without it.
- **Don't assume.** If the docs and code don't give a clear answer, ask Raj, with a recommendation.
- Every module ships with tests before the next one starts. Tests, not prose, hold the business rules in place.
- No invented business rules. Undefined behaviour goes to TECHNICAL_DESIGN §7 and to DENDO (PRD §131/§132).
- "Not hard-coded" means admin-configurable at runtime — see TECHNICAL_DESIGN §5.7.

## Build order
1. ~~Data model + API contract~~ ✅
2. ~~Auth + RBAC~~ ✅
3. ~~Employees + Departments~~ ✅
4. ~~Admin accounts~~ ✅
5. ~~Shifts + Office location~~ ✅
6. ~~Attendance~~ ✅
7. ~~Leave / Permission / WFH + Working calendar~~ ✅
8. ~~Performance~~ ✅
9. ~~Queries~~ ✅
10. ~~Notifications + Scheduler, Dashboards / Audit, Reports~~ ✅
11. ~~Admin panel~~ ✅
12. ~~Employee mobile app~~ ✅ (v1.0.2)
13. **Employee website** — on the Admin Panel's own domain, one login, role-based
    areas. Home, attendance, corrections, leave, tasks, queries, notifications
    and profile are built; see [EMPLOYEE_WEB.md](EMPLOYEE_WEB.md).

Added after the first build: bank details, employee hold, bulk attendance
decisions, the office-network check, location anomaly flags, the cancellation
cut-off, shift deletion, and failed sign-in limits.
