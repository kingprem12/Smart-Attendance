# Module — Attendance

**Status:** implemented and tested (86 tests in `attendance.test.ts`, 8 in `network.test.ts`) · **PRD:** §26–§46, §101
**Code:** `src/attendance/`, `src/common/time.ts`, `src/common/geo.ts`
**Tests:** `tests/attendance.test.ts`

The largest module, and the one carrying the PRD's most explicit rules.

---

## Endpoints

| Method | Path | Who |
|---|---|---|
| POST | `/attendance/check-in` · `/check-out` | **employee only** |
| POST | `/attendance/break/out` · `/break/in` | employee only |
| GET | `/attendance/me` | employee (own) |
| GET | `/attendance` | any admin (Dept Admin scoped) |
| GET | `/attendance/flags` | any admin (scoped) |
| POST/GET | `/attendance-requests` | employee submits, all see their scope |
| POST | `/attendance-requests/:id/decision` | Super, HR |

Punching is **employee-only**. An admin cannot check somebody in, because an
attendance time must correspond to the employee's own action (PRD §40). The one
exception is an approved correction request, which is an explicit administrative
act and is stamped as such.

---

## The three rules that shape everything

### 1. `workDate`, not calendar date (D4)

A punch belongs to a **business date**, resolved in `Asia/Kolkata` (D15):

> If yesterday's shift is overnight and the current time is still inside it, the
> punch belongs to yesterday. Otherwise it belongs to today.

A 22:00–06:00 shift starting on the 5th is **one** record with
`workDate = the 5th`, even though check-out lands on the 6th. Without this, an
overnight worker would produce two half-records and every duration would be
wrong. Where both yesterday's night shift and today's shift could claim a
moment, the still-open earlier shift wins (D24) — in practice that punch is the
night worker leaving.

The `@@unique([employeeId, workDate])` constraint then means *one attendance
record per shift*, which the break and checkout logic rely on.

### 2. The geofence decision is the server's (TECH_STACK §56)

The client sends coordinates; the server loads the **active** office location,
computes Haversine distance, and compares it to the configured radius. A client
cannot decide its own result, and a device reporting poor `accuracyMeters` does
not get a wider radius — accuracy is recorded for HR context only.

Outside the radius at **check-in** → `422 OUTSIDE_GEOFENCE`, "You are outside
the permitted attendance location" (PRD §101). At **check-out** the punch is
accepted and flagged `CHECK_OUT_OUTSIDE_GEOFENCE`, because a day with no
check-out is worse data than one recorded from the wrong place.

The geofence can be switched off in Settings (`attendanceGeofenceEnabled`,
on by default; Super Admin only, D67). Off, the clients stop asking for a location at all (D72,
below); the distance is measured and stored only for a punch that still carries coordinates.

#### Coordinates are needed only while the geofence is on (D72)

Decided 2026-10-10. DENDO verifies attendance mainly by the office network
(`attendanceIpCheckEnabled` + `attendanceAllowedIpRanges`), and the geofence is
a switch (`attendanceGeofenceEnabled`).

| Geofence | Coordinates sent | Result |
|---|---|---|
| on | yes | measured and enforced, as above |
| on | no | `422 LOCATION_REQUIRED` — on check-in **and** check-out, so leaving them out is not a way round the radius |
| off | no | accepted; latitude, longitude and distance are stored as null, and no location-anomaly check runs |
| off | yes (an older app) | measured and stored for information, not enforced |

`latitude` and `longitude` travel together; one without the other is a 422.

`GET /dashboard/me` reports the setting as `locationRequired`, so the app and
the website ask the device for a location only when one will be judged.

**With the geofence off and the network check off, a check-in is accepted from
anywhere with nothing recorded about where.** Both are settings an admin
controls; the Settings page says so beside the toggle. Check-in is refused off
the office network; check-out is flagged instead (`CHECK_OUT_OFF_OFFICE_NETWORK`).
The network check gates punches only — sign-in is possible from anywhere.

### 3. The system never invents a checkout (PRD §40)

A day with a check-in and no check-out stays `INCOMPLETE`. Nothing writes
`checkOutAt` except the employee's own punch or an approved correction request
(which sets `isManualEntry = true`). The forgotten-checkout reminder — one hour
after the expected end, PRD §39/§87 — belongs to the scheduler and **sends a
notification only**.

---

## What a punch records

Check-in writes the row *plus six snapshot columns*: shift name, start minute,
end minute, grace period, office coordinates, radius, and the computed distance.
These are written once and never recomputed.

Tested directly: after a check-in, the office is moved and the shift rewritten
with a harsher grace period — the stored row still reports the original shift
name, times, grace, coordinates, radius, and `isLate` verdict (PRD §30, §32, §98).

---

## Evaluation rules

| Rule | Behaviour |
|---|---|
| Late (PRD §35) | check-in later than `shiftStart + grace`. Flag `LATE_CHECK_IN`. The actual time is stored unchanged. |
| Early checkout (§36) | before the **snapshotted** shift end. Flag `EARLY_CHECK_OUT`. |
| Overnight comparison | normalised onto a 0–2879 timeline, so leaving at 04:00 on a 22:00–06:00 shift is 2 hours early, not 22. |
| Worked minutes | elapsed time minus break duration. |
| One break per shift (§46) | `AttendanceBreak.attendanceId` is unique — a database invariant, not a remembered rule. Second attempt → `409 BREAK_ALREADY_TAKEN`. |
| Break naming (§46) | follows the shift: lunch on mornings, dinner on nights. |
| Excessive break (§45) | duration beyond the shift's allowance → flag. |
| Checkout during a break | refused (`BREAK_IN_PROGRESS`) — end the break first. |

---

## Correction requests (PRD §41, §42)

Reason is mandatory. Future dates and duplicate pending requests are refused.
Submitting against an existing record also raises an HR-visible flag (§43).

Approval writes or amends the attendance row with `isManualEntry = true` —
the single legitimate path to an attendance time the employee did not punch.
Rejection stores the reason and writes nothing. Decisions are audited and cannot
be made twice.

---

## A bug this module surfaced

An invalid UUID in a path (`/attendance-requests/undefined/decision`) reached
Prisma and surfaced as **500** — a client mistake reported as a server fault,
with a driver message in the logs. Path ids now validate their shape first and
return `422 INVALID_PATH_PARAMETER`. Applied across every module; regression
test in `tests/permissions.test.ts`.

---

## Office network check (added 2026-09-24)

Added after a penetration test on 2026-09-22 rewrote the coordinates in a punch
with an intercepting proxy and was recorded as present. The server computing
the distance doesn't help when the numbers it computes from come from the
phone.

| Setting | Default | Meaning |
|---|---|---|
| `attendanceIpCheckEnabled` | `false` | require punches to come from the office's public address. Switched in Settings by a Super Admin (D67) |
| `attendanceAllowedIpRanges` | `[]` | plain IPs or CIDR ranges, IPv4 or IPv6. **Empty means the check is skipped**, so turning it on before filling the list in can't lock everyone out |

- Checked **before** the geofence. Off-network at check-in → refused
  (`OFF_OFFICE_NETWORK`). At check-out → accepted and flagged
  `CHECK_OUT_OFF_OFFICE_NETWORK`.
- The address is `req.ip` with `trust proxy` set to one hop, matching Nginx's
  `$proxy_add_x_forwarded_for`. A forged `X-Forwarded-For` lands on the left
  and is ignored. `network.test.ts` covers this through HTTP.
- `checkInIpAddress` / `checkOutIpAddress` are stored whether or not the check
  is on.
- Most Indian business broadband has a dynamic address. Without a static IP the
  list needs updating whenever the ISP rotates it.

## Location anomaly flags

`SUSPICIOUS_LOCATION` is raised, never refused, when:

- the reported accuracy is zero or negative;
- the coordinates match the previous check-in to six decimal places;
- the implied travel since the last punch is faster than about 900 km/h.

Each has an innocent explanation often enough that blocking on it would strand
real employees, so HR decides. This does **not** stop a modified app. Only
device attestation would, and that is not built.

## Bulk decisions

Correction requests can be decided in bulk with `POST
/attendance-requests/decision`, and flags resolved in bulk with `POST
/attendance/flags/resolve`. Each takes either a list of ids (up to 200 requests
or 500 flags) or `all: true`, never both. `all` works in batches, and the
response says how many are left. HR Admin and Super Admin only.

## Resolving flags (PRD §43)

`POST /attendance/flags/:flagId/resolve` clears a flag from the HR queue.
Without it the queue only ever grew and "unresolved" stopped meaning anything.

**HR Admin and Super Admin only** (D50). A Department Admin sees their
department's flags but cannot clear them — clearing one is an attendance
decision, which PRD §23 places with HR.

The original detail is kept and the note appended, so the record still explains
what happened rather than only that somebody closed it. Resolution is audited
and cannot be repeated.

## Flags: which are raised today

| Flag | Raised by |
|---|---|
| `LATE_CHECK_IN`, `EARLY_CHECK_OUT`, `EXCESSIVE_BREAK` | the punch itself |
| `CHECK_OUT_OUTSIDE_GEOFENCE`, `CHECK_OUT_OFF_OFFICE_NETWORK`, `SUSPICIOUS_LOCATION` | the punch itself |
| `MANUAL_ATTENDANCE_REQUEST`, `ATTENDANCE_CORRECTION_REQUEST` | submitting a correction request |
| `FORGOT_CHECK_OUT` | the scheduler's forgotten-checkout job (PRD §39, §87) |
| `FORGOT_CHECK_IN`, `FORGOT_BREAK_IN`, `EARLY_BREAK_OUT`, `LATE_BREAK_IN` | **nothing yet**. They are in the enum, but no code raises them |

`ABSENT` rows are written by the daily finalisation job (D46). `HALF_DAY`,
`LEAVE` and `WFH` rows are written when leave or WFH is approved (D23, D44).
