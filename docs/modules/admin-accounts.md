# Module — Admin Accounts

**Status:** implemented and tested (17 tests) · **PRD:** §22–§24, §93–§95
**Code:** `src/admins/` · **Tests:** `tests/admins.test.ts`

Super Admin only, without exception. The role gate sits on the router rather
than each route, so a route added later cannot forget it.

---

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/admins` | `?role=`, `?includeRemoved=true`, paginated |
| POST | `/admins` | create with role and, for Department Admin, a department |
| PATCH | `/admins/:id` | name, role, department, password |
| DELETE | `/admins/:id` | soft removal |

---

## Rules enforced

### Role and department pairing

A Department Admin **must** have a department; every other role **must not**.
Checked in the Zod schema (422 with a field path) and again by the
`admin_department_scope_chk` database constraint.

On update, the pairing is validated against the **resulting** state, not the
request body alone — promoting a Department Admin to HR Admin clears the
department automatically rather than failing.

### Last Super Admin guard (D41)

**DENDO operates a single Super Admin.** Removing or demoting it would lock the
organisation out of admin management with no in-app way back, so:

- **Demotion** of the only active Super Admin → `409 LAST_SUPER_ADMIN`
- **Removal** of your own account → `409 CANNOT_REMOVE_SELF`

Removed and deactivated accounts are not counted as available Super Admins, so
removing a spare re-arms the guard on the original.

A note on reachability: with exactly one Super Admin, the only account that can
issue a removal request *is* that account, so `CANNOT_REMOVE_SELF` is the guard
that actually fires. The last-Super-Admin check still runs behind it as defence
in depth for when a second Super Admin exists.

### Session revocation on change (D42)

Changing **role**, **department scope**, or **password** revokes that admin's
refresh tokens. A rename does not.

This is not closing a privilege hole — the access token carries no role, since
`authenticate` re-reads it per request — it ensures someone demoted mid-session
is actually signed out rather than silently losing abilities mid-task.

### Removal preserves history (PRD §95)

Removal is **soft**: `isActive: false`, `removedAt` stamped. Login is refused
with `ADMIN_INACTIVE`, live sessions die, and the row and every audit entry it
produced remain. Tested by having an admin perform an auditable action, removing
them, and asserting the entry survives with `actorNameSnapshot` intact.

Removed admins are hidden from the default list; `?includeRemoved=true` shows them.

### Passwords

Never audited. The entry records `{ passwordChanged: true, sessionsRevoked: true }`.

---

## Open question

**OQ-12 — admin email reuse.** `Admin.email` is globally unique, and removal is
soft, so a removed admin's address stays occupied. Re-hiring that person as an
admin currently requires a different address.

Employees solved this with a partial unique index over non-terminated rows
(D40). The same treatment could apply here, but admin removal is not the same
event as employee termination and DENDO has not been asked. Currently returns
`ADMIN_EMAIL_TAKEN` with a message distinguishing the removed case.

---

## Not built here

Admin notifications exist in the schema (`Notification` is polymorphic, D32) but
have no delivery path until the Notifications module.
