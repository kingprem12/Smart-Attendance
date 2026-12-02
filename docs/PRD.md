# DENDO PEOPLE
## Product Requirements Document (PRD)
### Developer-Ready Functional Specification

**Product:** DENDO PEOPLE
**Organization:** DENDO
**Platforms:** Employee Mobile Application + Admin Panel
**Primary Users:** Employees, Interns, Super Admin, HR Admin, Department Admin
**Document Status:** Final Functional Requirements
**Purpose:** Single source of truth for functional product behavior

---

# 1. Document Purpose

This document defines the functional requirements, business rules, workflows, permissions, validations, edge cases, and expected system behavior for DENDO PEOPLE.

The document is intended for:

* Mobile application developers
* Backend developers
* Admin Panel developers
* QA/testing team
* UI/UX designers
* Product/Project managers

The objective is to ensure that development is based on clearly defined business behavior rather than assumptions.

Where a business rule has not been explicitly finalized, it is identified as **TBD** rather than being invented.

---

# 2. Product Overview

DENDO PEOPLE is DENDO's internal Human Resource Management System.

The system consists of:

1. **Employee Mobile Application**
2. **Admin Panel**
3. **Backend/API layer**
4. **Database**
5. **Notification services**
6. **Location/geofencing services**
7. **File/document storage for applicable attachments**

The Employee App is used by both employees and interns.
The Admin Panel is used by authorized administrators to manage employees and HR operations.

---

# 3. Core Product Modules

The system contains the following functional modules.

## Employee App

* Authentication
* Dashboard
* Employee Profile
* Attendance
* Lunch/Dinner Attendance
* Leave
* Permission
* WFH
* Performance Tracker
* Calendar
* Queries & Feedback
* Notifications

## Admin Panel

* Dashboard
* Employee Management
* Employee Profile Management
* Department Management
* Attendance Management
* Attendance Flags
* Shift Management
* Leave Management
* Permission Management
* WFH Management
* Performance Management
* Query/Feedback Management
* Calendar Management
* Office Location Management
* Admin Management
* Notifications
* Audit Logs
* Global System Settings

---

# 4. User Roles

The system supports five user types.

| User Type        | Application  |
| ---------------- | ------------ |
| Employee         | Employee App |
| Intern           | Employee App |
| Super Admin      | Admin Panel  |
| HR Admin         | Admin Panel  |
| Department Admin | Admin Panel  |

Employees and interns use the same application and core workflows.

---

# 5. Role Hierarchy

The administrative hierarchy is:

```text
Super Admin
    │
    ├── HR Admin
    │
    └── Department Admin
```

Super Admin has the highest administrative authority.
HR Admin has organization-wide HR responsibilities.
Department Admin operates within their assigned department.

---

# 6. Authentication

## 6.1 Employee Login

Employees log into the Employee App using their registered login credentials.
The initial credentials are created by Admin.

## 6.2 Initial Password

When creating an employee, Admin manually creates the employee's initial password.
The employee does not create the initial password.

## 6.3 Password Change

Employees cannot change their password.
Only authorized Admin users can change/reset employee passwords.

## 6.4 Login Email

The employee's registered login email is controlled by Admin.
The employee cannot change the login email.
Only authorized Admin can change it.

## 6.5 Terminated Employee Login

When an employee is terminated:

1. Employee status changes to inactive/terminated.
2. Employee login is disabled immediately.
3. The employee can no longer authenticate into the Employee App.
4. Historical records remain available to authorized administrators.

## 6.6 Employee Website and Single Sign-In (added 2026-10-12)

Employees can also use DENDO PEOPLE through a website, served from the same address as the Admin Panel. The Employee App remains available.

There is one login page. An administrator who signs in is shown the Admin Panel; an employee who signs in is shown the employee pages.
A person who holds both an administrator account and an employee account with the same email and password is asked which one to open.
An employee can never reach the Admin Panel, and an administrator's session can never act as an employee; the backend enforces this (§25).

## 6.7 Failed Sign-In Attempts (added 2026-10-12)

Repeated wrong passwords are limited.
After 5 wrong passwords in a row on one account, that account cannot sign in for 15 minutes.
After 10 failed attempts from one network address within 15 minutes, that address cannot sign in for 15 minutes.
Only failed attempts are counted. Super Admin can change all four figures in Settings.

---

## 22a. Organisation Logo (added 2026-10-16)

The organisation's logo shall be uploaded and replaced from the Admin Panel,
and shall not be a file that only a developer can change.

One image serves the whole product. Replacing it shall change, at once:

* the Admin Panel
* the employee website
* every payslip rendered from then on
* the browser tab icon

Accepted formats are PNG, JPEG and WebP, up to 2 MB. **SVG shall not be
accepted**: it is a document that can carry script, and the logo is the one
file the system serves to anyone without signing in.

Only a Super Admin may change the logo. Every change is recorded in the audit
log.

Until a logo is uploaded, the applications shall show the logo they ship with,
so there is never a state with no mark at all. Removing an uploaded logo
returns to that same default rather than leaving a blank space.

A previously uploaded logo shall be kept when a new one replaces it.

Note that the logo on a payslip is the **current** one, not the one in force
when the payslip was issued. Every other value on a payslip is recorded as it
stood at issue (§117a); this is the deliberate exception, because DENDO asked
that changing the logo change it everywhere.

---

# 7. Employee Management

Authorized Admin users can create and manage employee records.
Employee creation includes the required employee information and login credentials.

The system must distinguish between:

* Employee information
* Employment information
* Login/authentication information
* Attendance information
* Leave information
* Performance information
* Historical information

---

# 8. Employee Identification

Employee IDs are generated/managed by the system.
Employees do not manually assign their own IDs.
The system must preserve identification history where required.
Employee IDs should remain unique.

---

# 9. Employee Status

The employee management module supports active/inactive employee management.

The default employee list displays:

> **Active**

A status filter allows Admin to view other statuses.

---

# 10. Employee Termination

Termination is a logical deactivation of an employee.

When an employee is terminated:

* Login is disabled immediately.
* Employee is no longer treated as active.
* Historical records remain.
* Attendance history remains.
* Leave history remains.
* Performance history remains.
* Other applicable historical records remain.

Termination must not physically erase historical employee data.

---

# 11. Permanent Deletion

Permanent deletion is different from termination.

When Admin permanently deletes an employee:

* Employee information is deleted.
* Associated data is permanently erased according to the application's deletion rules.

The exact technical cascade/deletion strategy is a backend implementation decision, provided it satisfies the functional deletion requirement.

---

# 12. Employee Profile

Employees can view their profile.
Employees can modify only information designated as employee-editable.
Employment and account-controlled information remains Admin-managed.

---

# 13. Employee-Editable Information

Confirmed employee-editable information includes:

* Basic permitted personal information
* Mobile number
* Profile picture, where supported
* Emergency contact name
* Emergency contact relationship
* Emergency contact mobile number

The employee must not be allowed to modify employment-controlled or authentication-controlled information.

---

# 14. Employee-Controlled vs Admin-Controlled Information

### Employee-controlled

Permitted personal/profile information.

### Admin-controlled

* Employee ID
* Visible Employee ID
* Department
* Designation/role
* Joining date
* Employment information
* Employment status
* Login email
* Password

The Employee App must not expose editing controls for Admin-controlled fields.
Backend authorization must also reject unauthorized modifications even if a malicious client attempts to submit them.

---

# 15. Emergency Contact

Emergency contact information contains:

1. Name
2. Relationship
3. Mobile number

The employee can update these permitted fields.
The information is available to authorized administrative users where required for employee management.

---

# 16. Department Management

Departments are dynamic.
The system must not depend on a permanently hard-coded department list.

Examples of departments may include:

* HR
* Designing
* Marketing
* Tech
* Customer Support

These are examples of organizational departments and can change.

---

# 17. Department Creation

Super Admin can create a department.

A department should have at minimum:

* Department name
* Department status

Additional technical fields may be used by the implementation.

---

# 18. Department Rename

Super Admin can rename a department.
Renaming a department must not destroy historical references.
Historical records should remain understandable after a department name changes.

---

# 19. Department Deactivation

A department cannot be deactivated while active employees remain assigned to it.

Required workflow:

```text
Department has active employees
        ↓
Move active employees to another active department
        ↓
Department has no active employees
        ↓
Deactivate department
```

Terminated employees do not prevent department deactivation.

---

# 20. Department Reactivation

A previously deactivated department can be reactivated by the authorized administrator.
The department's historical records remain preserved.

---

# 21. Employee Department Transfer

An employee can be transferred from one department to another by an authorized Admin.

Example:

```text
Tech
 ↓
Marketing
```

The transfer must not rewrite historical department information.
Historical records must remain associated with the department applicable at that time.

---

# 22. Super Admin Permissions

Super Admin has the highest administrative access.

Super Admin can manage:

* Employees
* Departments
* Admin accounts
* Office location
* Global settings
* Attendance
* Leave
* Permission
* WFH
* Performance
* Employee queries
* Calendar
* Notifications
* Applicable audit information

---

# 23. HR Admin Permissions

HR Admin has organization-wide HR access.

Confirmed HR responsibilities include:

* Employee attendance
* Attendance history
* Attendance locations
* Lunch/dinner timing
* Attendance flags
* Leave administration
* Permission administration
* WFH administration
* Employee queries
* Confidential employee queries
* Performance information

---

# 24. Department Admin Permissions

Department Admin is restricted to their assigned department.

Department Admin can:

* View department employees
* View department employee tasks
* Review department performance records
* Provide performance feedback

Department Admin must not automatically access information outside their department.
Department Admin cannot access confidential employee queries.

---

# 25. Backend Authorization

Role restrictions must be enforced by the backend.
The system must not rely only on frontend UI restrictions.

For example, hiding a button is not sufficient to prevent unauthorized action.
The backend must reject an unauthorized request even if the user manually calls the API.

---

# 26. Attendance Module

Attendance records:

* Check-in
* Check-out
* Attendance date
* Attendance timing
* Attendance location
* Lunch/dinner punch-out
* Lunch/dinner punch-in
* Break duration
* Applicable attendance status
* Applicable attendance flags

---

# 27. Attendance Check-In

When an employee selects **Check In**:

1. The application requests the employee's current location.
2. The location is obtained from the device.
3. The system compares the location against the active DENDO office location.
4. The system checks the configured attendance radius.
5. If the employee is within the permitted radius, check-in is accepted.
6. If outside the permitted radius, check-in is rejected.
7. The attendance record stores the applicable location information.

The exact GPS failure/error UI is a technical/UI requirement and must provide a clear failure message.

---

# 28. Attendance Check-Out

Check-out follows the same location validation principle.

When an employee selects **Check Out**:

1. Obtain device location.
2. Compare with active office location.
3. Validate against allowed radius.
4. Accept if valid.
5. Reject if outside the permitted radius.
6. Record the checkout time and applicable location.

---

# 29. Attendance Geofencing

The system maintains:

* Office coordinates
* Allowed radius

The employee is considered within the attendance zone only when their current location falls within the configured radius.
The system must use the configured office location that is active at the time of the attendance action.

**Compensatory day off for an individual (added 2026-10-15).**
An authorized Admin (HR Admin or Super Admin) can declare a particular date as a day off for one employee or intern, or for several selected at once, while the rest of the organisation continues to work that date.
This is used when a person has worked on a non-working day and the Admin decides which day they may take instead.
The system does not track what was earned and keeps no compensatory balance: the Admin's decision is the record.
On a day declared off for an employee: the employee is not treated as absent, leave covering that date is not charged for it, and the employee sees the day on their calendar with the reason the Admin gave.
A declared day off can be taken back before the date; once the date has arrived it stands, because the attendance record has been written on that basis.

**Office network check and geofence setting (added 2026-10-10).** DENDO mainly verifies attendance by the office network: a check-in can be required to arrive from the office's public IP address, which Super Admin configures in Settings.
The location geofence is a setting that can be switched on or off.
While it is off, the Employee App and website do not ask the employee for their location, no location is recorded for the punch, and §27 steps 1–6 and §28 steps 1–5 do not apply.
While it is on, §27–§30 apply unchanged.
The office network check applies to attendance only; employees can sign in from anywhere.

---

# 30. Attendance Location Record

Each attendance action that uses location must retain the location associated with that action.
This allows HR/Admin to verify attendance.
Historical attendance must not change simply because the office location is changed later.

---

# 31. Office Location

The Admin Panel manages the DENDO office location used for attendance.

The configuration includes:

* Office location
* Office coordinates
* Allowed radius

There is one active office location for attendance at a given time.

---

# 32. Office Location Changes

DENDO may change office location in the future.

When the configured office location changes:

* Future attendance uses the new location.
* Historical attendance remains associated with its historical configuration.

The exact UI for immediate/scheduled changes follows the approved Admin Panel design.

---

# 33. Office Location Permissions

Office location management is controlled by Super Admin.
Other Admin roles cannot independently change the organization's active attendance office location.

---

# 34. Attendance Grace Period

The configured attendance grace period is:

> **10 minutes**

The grace period is used when evaluating an employee's arrival against their assigned shift.

---

# 35. Late Check-In

If the employee checks in beyond the permitted grace period after their scheduled shift start, the system identifies the attendance as late.
The actual check-in time remains unchanged.

Example:

```text
Shift start: 9:00 AM
Grace period: 10 minutes
Check-in: 9:12 AM

Result:
Late attendance
```

---

# 36. Early Check-Out

The system compares checkout against the employee's assigned shift.
If the employee checks out earlier than the applicable expected checkout time, the system can identify the attendance as early checkout.
The actual checkout time must remain stored.

---

# 37. Forgot Check-In

If an employee forgets to check in:

* The attendance issue remains identifiable.
* The employee can submit the applicable manual attendance/correction request.
* The employee must provide a reason.
* The request is reviewed by the authorized Admin.
* HR must be able to identify the relevant issue.

The exact automatic status assignment must follow the final attendance implementation rules.

---

# 38. Forgot Post-Lunch Check-In

If an employee does not complete the required post-lunch punch:

* The attendance issue is identified.
* The employee can submit the applicable correction/manual attendance request.
* The employee must provide a reason.
* The situation can be flagged for HR.

---

# 39. Forgot Check-Out

If an employee forgets to check out:

1. The system does not automatically check them out.
2. The system waits for the defined one-hour period after the expected checkout.
3. The employee receives a reminder.
4. The employee must perform the checkout manually.

The forgotten-checkout event can be visible to HR/Admin.

---

# 40. No Automatic Checkout

The system must not silently generate a checkout time when the employee forgets to check out.
Any actual checkout recorded by the system must correspond to an employee action or an explicitly approved administrative correction.

---

# 41. Manual Attendance / Attendance Correction

Employees can submit a manual attendance/correction request when their attendance is missing or incorrect.

The request must include:

* Relevant date
* Relevant attendance information
* Requested time, where applicable
* Reason

The reason is required.

---

# 42. Attendance Request Review

The appropriate authorized Admin reviews the request.

The Admin can:

* Approve
* Reject

The decision must be stored.
The employee must receive the applicable result.

---

# 43. Attendance Flags

Attendance issues can generate HR-visible flags.

Examples include:

* Late check-in
* Early checkout
* Forgotten check-in
* Forgotten post-lunch check-in
* Forgotten checkout
* Manual attendance request
* Attendance correction request
* Other configured attendance exceptions

The exact complete flag list may be expanded later.

---

# 44. Lunch/Dinner Attendance

Each shift supports one applicable break.

The break is recorded as:

```text
Break Out
    ↓
Break In
```

The system calculates:

```text
Break Duration = Break In Time - Break Out Time
```

The Admin Panel can view the break timing.

---

# 45. Break Monitoring

The system must allow administrators to identify:

* Early break
* Late return
* Excessive break duration

The system stores the actual punch times.

---

# 46. One Break Per Shift

An employee is permitted one applicable lunch/dinner break for their shift.
The exact break name depends on the shift.

Example:

```text
Morning shift → Lunch
Evening shift → Dinner
```

The system must prevent additional standard break punches from being created for the same shift unless an explicitly approved future requirement allows it.

---

# 47. Shift Management

Shifts are configurable.
The system must support different shift schedules.

Examples may include:

* Morning
* Evening
* Night

The examples do not represent a permanently fixed shift list.

**Deleting a shift (added 2026-10-10).** An authorized Admin (HR Admin or Super Admin) can delete a shift that has been deactivated.
A shift that is still active cannot be deleted; it must be deactivated first.
A deleted shift no longer appears in the shift list or in any shift selection, and its name can be used again.
Deleting a shift must not remove historical assignments or attendance: past records continue to show the shift that applied at the time (§49, §98).

---

# 48. Employee-Based Shift Assignment

Shifts are assigned to employees.
Admins can select multiple employees and assign the same shift.

Example:

```text
Employee A
Employee B
Employee C
        ↓
Evening Shift
```

---

# 49. Date-Based Shift Assignment

Shift assignments can be date-specific.

Example:

```text
20 Aug → Morning
21 Aug → Morning
22 Aug → Evening
23 Aug → Evening
24 Aug → Morning
```

The system must use the shift assignment applicable to the attendance date.
Historical assignments must not be overwritten.

---

# 50. Rotational Shifts

Rotational shifts are supported.
Different employees can rotate between shifts.

Example:

```text
Week 1:
Employee A → Morning
Employee B → Evening

Week 2:
Employee A → Evening
Employee B → Morning
```

The system must support employee-specific rotation rather than assuming an entire department follows one permanent schedule.

---

# 51. Shift/Attendance Relationship

Attendance evaluation must use the employee's shift assignment applicable to the attendance date.

This determines:

* Expected start
* Expected end
* Applicable break
* Grace-period evaluation
* Late status
* Early-checkout evaluation

---

# 52. Leave Application

Employees can submit leave through the Employee App.

The application contains:

* From date
* From time
* To date
* To time

The same structure supports:

* Full-day leave
* Partial-day leave

---

# 53. Leave Allocation (revised 2026-10-20)

**This section replaces the earlier rule of one Casual Leave a month carried
forward indefinitely, and the rule that Sick Leave had no allowance at all.**

A **full-time employee** is credited, each month:

> **1 Casual Leave and 1 Sick Leave**

each capped at **12 for the leave year**.

An **intern** is credited:

> **1 leave a month, into a single pool**

also capped at 12, which they spend as casual OR sick as they choose. An
intern does not have two separate allowances.

### The leave year

The leave year runs **April to March**. On 1 April every balance is reset to
zero and the new year begins accruing — **unused leave is not carried
forward**.

```text
March balance  = 4 casual, 6 sick
1 April        = 0 casual, 0 sick     (reset)
April credit   = 1 casual, 1 sick
```

### Beyond the balance

An absence longer than the balance is **not refused**. The part the balance
covers is paid and charged; the rest is recorded as unpaid (§54a). This was
already true of Casual Leave and now applies to Sick Leave too.

The balances are displayed in the Employee App, on the employee website, and
in the Admin Panel, where an authorized administrator may also correct them
(§22, §58).

---

# 54. Leave Balance Calculation

The system must maintain a balance per pool: Casual and Sick for a full-time
employee, one for an intern.

A balance is affected by:

* The monthly credit, capped at 12 a year per pool
* The April reset
* Approved leave usage
* An administrator's correction

The balance is derived from an append-only ledger and is never a stored
counter. The April reset is recorded as an entry, not by deleting history —
an employee looking back sees what they had and that the year reset it.

---

# 55. Casual Leave Maximum Request

A Casual Leave request cannot exceed:

> **7 days**

Example:

```text
Available CL = 10
Requested CL = 8

Result:
Request exceeds the 7-day CL request limit.
```

If the available balance is less than the requested amount, the request must also respect the available balance.

---

# 56. Sick Leave

Sick Leave has no fixed maximum **duration**: a single request may be as long
as the illness requires.

It does, since 2026-10-20, have a **balance** (§53). An absence beyond the
balance is recorded as unpaid rather than refused — nobody is turned away when
they are actually ill.

The employee must provide a reason.
The request is reviewed by the authorized administrator.

---

# 57. Sick Leave Medical Certificate

If Sick Leave exceeds one day:

```text
Medical Certificate = Mandatory
```

The system must prevent submission if the required certificate is missing.
The employee must also provide the sick-leave reason.

---

# 58. Medical Certificate Storage

The medical certificate must be attached to the applicable Sick Leave request.
Authorized administrators must be able to access the attachment when reviewing the request.
Unauthorized users must not be able to access it.

The exact storage provider and file-size/type restrictions are technical requirements to be finalized by development.

---

# 59. Permission

Permission is handled individually/case-by-case.
There is no fixed maximum permission duration.

The employee provides:

* Date
* Start time
* End time/requested duration
* Reason

The administrator decides whether the requested duration is acceptable.

---

# 60. Permission Approval/Rejection

The authorized administrator can:

* Approve
* Reject

The decision is recorded.
The employee receives the applicable notification.

---

# 61. Permission Reapplication

If the employee needs a shorter permission duration after the original request:

```text
Original Permission Request
        ↓
Cancel Entire Request
        ↓
Create New Request
        ↓
Submit New Duration
```

The original request is not partially edited into the new duration.

---

# 62. WFH Request

Work From Home requires administrator approval.
The employee must submit the request before working remotely.

The request contains:

* From date
* To date
* Reason — optional

The request remains pending until reviewed.

---

# 63. WFH Decision

The authorized administrator can:

* Approve
* Reject

If rejected, the rejection reason field is available.
The employee receives the result.

---

# 64. Request Cancellation

Where cancellation is applicable, the employee cancels the complete original request.
The employee cannot reduce a multi-day request by directly editing only part of it.

Example:

```text
Original:
25 Aug – 27 Aug

Required:
25 Aug only

Process:
Cancel 25–27 Aug
        ↓
Create new 25 Aug request
```

**Cancellation cut-off (added 2026-10-10).** An approved Leave, Permission or WFH request can be cancelled by the employee only before its first day.
Once the first day of an approved request has arrived, the employee can no longer cancel it; any correction after that is handled by HR.
A request that is still pending can be cancelled at any time.

---

# 65. Business Requirement Rejection

An administrator may reject a request because of business requirements.

Example:

```text
Employee:
Requests 3 days

Admin:
Rejects because of business requirement

Admin message:
3 days is not available due to business needs.
You can apply for 2 days.
```

The employee must cancel the original request and submit a new request for the desired duration.

---

# 66. Rejection Reason

The Admin Panel provides a rejection-reason field for applicable requests.
The rejection reason is optional.
If provided, it must be stored with the request decision.

---

# 67. Request History

The system must preserve request history.

A request must retain its relevant lifecycle information, including:

* Original request
* Decision
* Rejection reason where supplied
* Cancellation where applicable
* Subsequent request, where applicable

The exact database history implementation is a technical decision.

---

# 68. Performance Tracker

The Performance Tracker follows:

```text
Verbal Task Assignment
        ↓
Employee Creates Task
        ↓
Employee Adds Subtasks
        ↓
Employee Updates Status
        ↓
Employee Records Hours
        ↓
Admin Reviews
        ↓
Admin Provides Feedback/Comments
```

The employee is responsible for entering the task.
Administrators do not initially create tasks.

---

# 69. Task Creation

An employee creates the task corresponding to work assigned to them.
The employee can add subtasks where applicable.
The employee updates task status and records time spent.

---

# 70. Task Status

The employee must be able to update the task's progress/status.
The exact complete status list should follow the approved application design.
At minimum, the system must represent that a task can progress from incomplete work to completed work.

---

# 71. Hours Spent

Employees record hours spent on tasks.
The system must preserve the recorded hours as part of the task history.
The exact time-entry granularity is a technical/product detail to be finalized if not already defined.

---

# 72. Multi-Day Tasks

Tasks may continue across multiple days.
The task must remain a single logical task rather than requiring a separate task for every day.
Progress and time information must remain associated with the same task.

---

# 73. Task Review

Administrators can review employee tasks.
They can provide feedback/comments.
The review must be retained as part of the task's history.
The Admin Panel shows the date on which the employee created each task (added 2026-10-10).

---

# 74. Task Locking

Once an administrator reviews the task:

> **The task becomes locked for employee editing.**

The employee can still view the task and its review/feedback.
The employee cannot modify the locked task unless an explicitly approved future workflow provides an unlock mechanism.

---

# 75. Performance Visibility

Super Admin has organization-wide visibility.
HR Admin has applicable organization-wide performance visibility.
Department Admin has performance visibility for their assigned department.

Department Admin can:

* View department employee tasks
* Review performance records
* Provide feedback

---

# 76. Employee Queries & Feedback

Employees can raise queries or provide feedback through the Employee App.

The system supports matters such as:

* HR queries
* Workplace concerns
* General feedback
* Questions regarding HR processes
* Other employee concerns

---

# 77. Query Submission

The employee submits a query/feedback item through the Employee App.
The query is sent to the appropriate administrative side.
The Admin Panel provides tools to review and manage submissions.

---

# 78. Query Status Lifecycle

The query workflow is:

```text
Pending
   ↓
In Review
   ↓
Resolved
   ↓
Closed
```

The employee can request reopening after resolution if the issue has not been satisfactorily addressed.

---

# 79. Pending Query

The query has been submitted but has not yet been actively handled.
The appropriate Admin can begin reviewing it.

---

# 80. In Review

The query is actively being handled by an authorized Admin.
The Admin can communicate/respond as applicable.

---

# 81. Resolved

The Admin has provided a resolution.
The employee can review the resolution.

---

# 82. Closed

The matter is considered completed.
The query history remains available according to the system's retention rules.

---

# 83. Query Reopening

If the employee is not satisfied with the resolution:

1. Employee requests reopening.
2. Employee provides a reason.
3. Admin reviews the request.
4. Admin approves or rejects reopening.

If approved:

```text
Resolved → In Review
```

If rejected:

```text
Resolved → Remains Resolved
```

The employee cannot automatically reopen the query simply by responding.

---

# 84. Confidential Queries

The employee can identify a query as confidential.

Confidential queries can be accessed by:

* Super Admin
* HR Admin

Department Admin cannot access confidential queries.

---

# 85. Query Department Scope

Normal employee queries can be made available to the appropriate administrative side.
Department Admin access must remain limited to their permitted departmental scope.
The exact routing algorithm for a query is a product/technical configuration detail and must follow the final implementation design.

---

# 86. Notifications

The system must provide notifications for important workflow events.

Notifications are relevant to both:

* Employees
* Administrators

Examples include:

* Attendance reminders
* Leave decisions
* Permission decisions
* WFH decisions
* Attendance correction decisions
* Performance feedback
* Query responses
* Query reopening decisions
* Shift changes

---

# 87. Forgotten Checkout Notification

A specific reminder requirement is confirmed:

If an employee has not checked out one hour after the expected checkout:

> Send a reminder.

The system does not automatically checkout the employee.

---

# 88. Notification History

Notifications must remain available in notification history.
Users should be able to distinguish notifications that have been read/unread according to the application design.
The exact retention period is a technical/product detail to be finalized if required.

---

# 89. Calendar

DENDO PEOPLE includes a company calendar.
Employees can view the calendar through the Employee App.
The calendar can represent DENDO's applicable working/non-working calendar information.
The exact complete calendar-event taxonomy is to follow the approved calendar design.

---

# 90. Admin Calendar

Authorized administrators can manage calendar information according to their role.
The exact scope of Department Admin calendar editing must follow the finalized permission matrix.

---

# 91. Admin Dashboard

The Admin Panel dashboard should provide role-relevant operational information.

The dashboard may include information such as:

* Employee counts
* Attendance information
* Pending requests
* Attendance flags
* Performance activity
* Employee queries

The exact dashboard UI is not a business-rule requirement and can be defined by UI/UX design.

---

# 92. Employee Dashboard

The Employee App dashboard should provide the employee with quick access to their current information.

Confirmed information includes:

* Today's attendance
* Assigned shift
* Casual Leave balance
* Performance/task information
* Notifications
* Calendar information
* Queries

The exact visual arrangement is a UI/UX decision.

---

# 93. Admin Account Management

Only Super Admin can manage Admin accounts.

Super Admin can:

* Create Admin
* Assign Admin role
* Assign Department Admin department
* Edit Admin
* Change Admin role
* Change Admin department
* Reset/change Admin password
* Remove Admin

HR Admin and Department Admin cannot manage other Admin accounts.

---

# 94. Admin Profile

Admin accounts contain the information required to identify and authorize the administrator.

At minimum, the system must associate:

* Admin identity
* Login credentials
* Admin role
* Department where applicable

Exact additional Admin profile fields follow the approved Admin design.

---

# 95. Admin Deletion

When a Super Admin removes an Admin account:

* The Admin loses login access.
* The Admin no longer has administrative permissions.
* Historical administrative actions remain in the audit history.

Deleting an Admin account must not erase the historical actions performed by that Admin.

---

# 96. Audit Logs

The system maintains audit records for important administrative actions.
The purpose is to provide accountability.

An audit record should identify:

* Who performed the action
* What action was performed
* When it happened
* What entity was affected

Where appropriate, the system should preserve before/after values.

---

# 97. Audited Operations

Important operations that should be audited include:

* Employee creation
* Employee modification
* Employee termination
* Employee permanent deletion
* Department changes
* Shift changes
* Attendance decisions
* Leave decisions
* Permission decisions
* WFH decisions
* Performance reviews
* Query administration
* Office location changes
* Admin account changes
* Global setting changes

The implementation may extend this list where necessary for security/accountability.

---

# 98. Historical Data

Current configuration must not rewrite historical records.

Examples:

### Department

If employee moves from Tech to Marketing:

> Old records remain associated with the historical department.

### Shift

If an employee's shift changes:

> Previous attendance uses the historical shift applicable at that time.

### Office

If office location changes:

> Previous attendance retains its historical location configuration.

### Employee

If employee is terminated:

> Historical employee records remain.

### Admin

If Admin account is removed:

> Historical audit actions remain.

---

# 99. Search and Filtering

Admin modules should support appropriate search and filtering.

Confirmed requirement for employee management:

* Active employees shown by default
* Status filter available

Other modules should provide filtering appropriate to their records.
The exact filter list for each Admin module should follow the approved UI specification.

---

# 100. Validation Principles

The system must validate business rules before accepting an operation.

Examples:

### Casual Leave

```text
Requested days <= 7
```

and

```text
Requested days <= applicable available balance
```

### Sick Leave

```text
Days > 1
→ Medical certificate required
```

### Attendance

```text
Employee location inside permitted radius
→ Attendance accepted
```

```text
Employee location outside permitted radius
→ Attendance rejected
```

### Password

```text
Employee attempts password change
→ Reject
```

### Login email

```text
Employee attempts email change
→ Reject
```

### Department

```text
Department has active employees
→ Cannot deactivate
```

---

# 101. Error Handling

The system must clearly communicate why an action cannot be completed.

Examples:

### Outside Geofence

> "You are outside the permitted attendance location."

### Missing Medical Certificate

> "A medical certificate is required for sick leave exceeding one day."

### CL Limit

> "Casual Leave requests cannot exceed 7 days."

### Unauthorized Password Change

The Employee App must not expose password-change functionality.
Backend authorization must also reject unauthorized attempts.

Exact UI wording can be finalized during UI/UX implementation.

---

# 102. Loading and Empty States

Every list-based Admin/App module should handle:

* Loading
* Empty state
* Error state
* Successful action
* Failed action

The exact UI presentation is a design requirement rather than a business rule.

---

# 103. File Attachments

The system must support file attachment where a business process requires it.

The confirmed mandatory attachment is:

> Medical certificate for Sick Leave exceeding one day.

Other attachment use cases must follow the final module requirements.
File type, file size, storage provider, encryption, and retention must be defined during technical design.

---

# 104. Data Security

The backend must enforce:

* Authentication
* Authorization
* Role-based access
* Department-level access restrictions
* Confidential query restrictions
* Protected employee information
* Protected medical documents
* Auditability of administrative operations

Sensitive data must not be exposed through unauthorized API endpoints.

---

# 105. Confidentiality

Confidential employee queries must only be visible to:

* Super Admin
* HR Admin

Department Admin must not be able to access them.
This restriction must be enforced at the backend level.

---

# 106. Historical Integrity

The system must maintain historical correctness.
Changing current configuration must not modify historical records.

This applies to:

* Departments
* Shifts
* Office locations
* Employee status
* Administrative assignments
* Attendance
* Leave
* Performance

---

# 107. API Authorization Requirement

For every protected operation, backend authorization must validate:

1. User identity
2. User role
3. Department scope, where applicable
4. Resource ownership/access
5. Requested operation

Example:
A Department Admin attempting to request another department's employee record directly through an API must receive an authorization failure.

---

# 108. Employee App Functional Navigation

The Employee App should provide access to:

```text
Home
Profile
Attendance
Leave & Requests
Performance
Calendar
Payslips
Reimbursement
My Assets
Queries & Feedback
Notifications
```

The final UI/navigation arrangement can be changed without changing the functional requirements.

---

# 109. Admin Panel Functional Navigation

The Admin Panel should provide access to the modules appropriate to the administrator's role:

```text
Dashboard
Employees
Departments
Attendance
Shifts
Leave & Requests
Performance
Payroll
Reimbursement
Assets
Queries
Calendar
Office Location
Admin Management
Notifications
Audit Logs
Settings
```

Unauthorized modules must not be accessible through either UI or API.

---

# 110. Employee Lifecycle

The overall employee lifecycle is:

```text
Admin Creates Employee
        ↓
Admin Creates Login Credentials
        ↓
Employee Logs In
        ↓
Employee Works as Active Employee
        ↓
Attendance / Leave / Performance / Queries
        ↓
Employee May Change Departments
        ↓
Employee May Be Terminated
        ↓
Login Disabled
        ↓
Historical Records Retained
```

Permanent deletion is a separate administrative action.

---

# 111. Attendance Lifecycle

```text
Employee Arrives
      ↓
Check In
      ↓
Location Validation
      ↓
Attendance Accepted
      ↓
Work Period
      ↓
Lunch/Dinner Punch Out
      ↓
Lunch/Dinner Punch In
      ↓
Work Period
      ↓
Check Out
      ↓
Location Validation
      ↓
Attendance Completed
```

Exception paths include:

```text
Forgot Check-In
Forgot Post-Lunch Check-In
Forgot Checkout
Late Check-In
Early Checkout
Manual Attendance Request
Attendance Correction Request
```

---

# 112. Leave Lifecycle

```text
Employee Creates Leave Request
        ↓
Request Pending
        ↓
Admin Reviews
        ↓
Approved / Rejected
        ↓
Employee Notified
```

For a rejected duration that needs to be reduced:

```text
Rejected
   ↓
Cancel Original Request
   ↓
Create New Request
   ↓
Submit
```

---

# 113. Permission Lifecycle

```text
Employee Creates Permission Request
        ↓
Admin Reviews
        ↓
Approved / Rejected
```

If the employee needs a shorter duration:

```text
Cancel Original Permission
        ↓
Create New Permission Request
```

---

# 114. WFH Lifecycle

```text
Employee Creates WFH Request
        ↓
Pending
        ↓
Admin Review
        ↓
Approved / Rejected
        ↓
Employee Notified
```

---

# 115. Performance Lifecycle

```text
Work Assigned Verbally
        ↓
Employee Creates Task
        ↓
Adds Subtasks
        ↓
Updates Status
        ↓
Records Hours
        ↓
Admin Reviews
        ↓
Admin Adds Feedback
        ↓
Task Locked
```

---

# 116. Query Lifecycle

```text
Employee Creates Query
        ↓
Pending
        ↓
In Review
        ↓
Admin Responds
        ↓
Resolved
        ↓
Closed
```

If employee is dissatisfied:

```text
Resolved
   ↓
Employee Requests Reopen
   ↓
Admin Reviews
   ├── Approve → In Review
   └── Reject → Remains Resolved
```

---

# 117. Reports

The Admin Panel shall provide a Reports module that allows authorized admins to view, filter, generate, and download employee and attendance reports.

Individual Employee Report

Employee personal information
Employment details
Attendance summary
Present, absent, WFH, late and early checkout counts
Leave summary and leave count
Permission details
WFH details
Performance summary
Overall performance summary
Filter by date/month/year
Download the report in PDF format

Overall Monthly Attendance Report

Select month and year
Display all employees
Employee ID
Employee name
Department
Total working days
Present count
Absent count
WFH count
Leave count
Late count
Attendance percentage
Filter by department and employee
Download the complete report in PDF format

Report Access

Super Admin: Full access
HR Admin: Full employee and attendance report access
Department Admin: Access limited to employees within their department

Report Generation

Reports shall use the latest available data from the respective Admin Panel modules.
PDF downloads shall contain the selected filters, employee/report details, summary information, and generated date.
Report generation and downloads shall be recorded in the audit log where applicable.


---

# 117a. Payroll and Payslips (added 2026-10-15)

Numbered 117a rather than renumbering the sections after it, which other
documents reference by number.

The Admin Panel shall provide a Payroll module through which HR records what
each employee or intern is paid, prepares a monthly payslip, and issues it for
that person to read and download.

### What the system does and does not decide

The system formats, stores and serves payslips. It does **not** calculate pay.

Every figure on a payslip is one HR entered or accepted. Where the HRMS already
holds the answer — the month worked, the leave summary, the year to date — the
dialog fills it in as it opens and keeps it locked until HR presses Edit, so
the figures are offered rather than demanded and cannot be disturbed by
accident. Accepting them is still HR's act: nothing is written until HR
submits. In particular, a pay
cut for unauthorised leave is HR's judgement: the system does not derive any
deduction from the attendance or leave records. This is deliberate, so that no
amount on a payslip is one HR did not choose.

### Pay components

Pay components are configurable. HR shall be able to create a component and
remove one that is not needed, and shall choose per payslip which components
appear in that person's breakdown.

Each component has a name, a kind (earning or deduction), and a starting
figure which is either a fixed amount or a share of the monthly gross.
The starting figure is only what the payslip opens with; HR sets the final
amount on the payslip itself.

One library serves everybody, and each component records who it is offered
to: everyone, full-time employees only, or interns only. "Basic Salary" and
"Basic Stipend" both live in the library, and the Generate dialog offers only
the ones that suit the person being paid — a full-time employee has a Basic
Salary and no stipend; an intern has the reverse. This narrows what is offered
and nothing else: a component offered to neither still prints on every payslip
that already carries it.

Removing a component shall not alter any payslip already generated. Each line
is copied onto the payslip when it is generated, name and amount both.

### Monthly salary

HR shall record a monthly gross figure for each employee and intern, with the
date it takes effect from.

A revision shall not overwrite the figure before it. A payslip for a past
month shall use the figure that was in force at the end of that month, so the
earlier figures must remain on record.

### Pay date

The pay date is the date the company actually credits the salary or stipend to
the employee's or intern's account.

It differs every month and shall always be entered by hand. The system shall
not default it to the first of a month or to any other date.

### Preparing and issuing a payslip

1. HR generates a draft for one person and one month. The draft is prefilled
   from the monthly gross on record and the components HR chose.
2. HR sets the final amount on every line, adds or removes lines, and saves.
3. HR issues the payslip.

A payslip shall exist at most once for a person and a month.
A payslip cannot be generated for a month in which no monthly gross is on
record for that person.

Once issued, a payslip shall not be changed or deleted by anyone. A mistake in
an issued payslip is corrected outside the system. A draft may be discarded,
and a fresh one generated for the same month afterwards.

### The month worked (added 2026-10-20)

A payslip may state the month it covers: **working days, payment days, absent
days, loss-of-pay days and unmarked days**.

Every figure is entered by HR. The system shall offer what the attendance
register and the leave ledger say, for each figure individually or for all of
them at once, and HR may accept or replace any of it.

Payment days means working days less the unpaid ones. **Absences are counted
but never deducted**: being marked absent is a matter for HR, not an automatic
pay cut, which follows from the rule that the system calculates no pay.

A figure HR does not fill in is left off the payslip rather than printed as a
zero nobody chose. The whole block may be left off.

### The leave summary (added 2026-10-20)

A payslip may carry a table of leave: type, allocated, used and balance.

It is entered by HR and may be filled from the leave ledger. For an intern the
single pool is shown as "Leave" rather than "Casual Leave".

### Year to date (added 2026-10-20)

A payslip may show, beside each line and for the gross, what has been earned
so far in the leave year.

The figure shall be taken from payslips **already issued** — a draft is not a
payment — and HR may replace it. DENDO began issuing payslips in October 2026,
so figures for the 2026–27 year are partial by construction, which DENDO has
accepted.

### What a payslip shows

A payslip shall carry, as recorded when it was issued: the employee's name,
code, designation and department; the month it covers; the pay date and how
payment was made; the bank name and account; every earning and deduction line;
the totals; and the net pay in figures and in words.

The bank account shall be shown in part only — the last four digits — because a
downloaded payslip may be forwarded or printed.

Company name, address, **PAN, GSTIN** and closing note shall be configurable in
Settings, and are recorded on each payslip as they stood when it was issued. A
**second address** — an operations or admin office — may be switched on, with
its own label.

A statutory identifier that has not been set is left off the payslip: an
invented number on a pay document is worse than none. The address and
note are left off the page while they are unset, rather than printed empty.

### Download

An employee or intern shall be able to read any payslip issued to them and save
it as a PDF.

### Access

| Role | Payroll |
|---|---|
| Super Admin | Full |
| HR Admin | Full |
| Department Admin | **None** — not even their own department's, and not the component library |
| Employee / Intern | Their own issued payslips only |

Pay is organisation-wide sensitive. This is stricter than the rest of the
Panel, where a Department Admin may read their own department: being in charge
of people does not entitle an administrator to their salaries.

A draft shall not be visible to the employee it concerns, and a request for one
shall be answered as though it does not exist rather than as a refusal.

Generating, editing, issuing and discarding a payslip, and every change to a
pay component or a monthly salary figure, shall be recorded in the audit log.

---

# 117b. Reimbursement (added 2026-10-16)

Employees and interns claim back what they spent for the company. HR approves
or rejects the claim, and records separately when the money was actually paid.

### Not salary

A claim never appears on a payslip and is paid separately from salary
(DENDO, 2026-10-15), so pay and expenses stay apart. Nothing in payroll reads
or writes anything here.

### Filing a claim

The employee shall choose a **category**, write **what exactly they spent on**,
enter the **amount** and the **date spent**, and attach the **bill**.

- The bill may be an image or a PDF — a photograph of a paper bill is the
  ordinary case.
- A bill is **mandatory above 100** (DENDO, 2026-10-15). The amount is
  configurable in Settings.
- There is **no maximum claim**. HR's approval is the gate; the system shall not
  refuse an amount.
- The date spent cannot be in the future.

### Categories

Categories are configurable. HR shall be able to create one and remove one, and
the employee chooses from those in use.

A claim records the category name as it was when the claim was filed, so
renaming or removing a category afterwards shall not alter claims already
filed.

A category may be **retired** instead of removed: it then stops being offered
to employees while staying visible to HR. Removing a category is refused while
any claim under it is still awaiting a decision.

### Deciding and paying

1. A submitted claim is **waiting**.
2. HR **approves** or **rejects** it. A rejection requires a reason, and the
   reason is sent to the employee.
3. HR **marks it paid** once the money has left the account, recording how it
   was paid.

Approving and paying are separate steps: approving says the company owes the
money, and only HR knows when the transfer actually happened. A claim that was
never approved shall not be marked paid.

A claim shall be decided once. The employee shall be told the outcome of the
decision and of the payment.

### Withdrawing

The employee may withdraw a claim **only while it is still waiting**. Once HR
has decided, the decision is the record — the same rule as a leave request
(§64).

### Access

| Role | Reimbursement |
|---|---|
| Super Admin | Full |
| HR Admin | Full |
| Department Admin | **None** — not even their own department's claims |
| Employee / Intern | Their own claims only |

A claim says what somebody spent and what the company owes them, so it follows
the line payroll draws (§117a) rather than the one leave draws. A Department
Admin approves nothing (§25) and so has no decision to make here.

A bill is a private document: readable by the employee who uploaded it and by
Super Admin and HR Admin, through a short-lived link, and every read is
recorded.

Filing, approving, rejecting and paying a claim, and every change to a category,
shall be recorded in the audit log.

---

# 117c. Asset Management (added 2026-10-16)

The Admin Panel shall provide a register of what DENDO owns and who is holding
it — physical items and digital accounts alike: laptops, phones, SIMs and keys
beside tool logins and mailboxes.

Software licences with renewal reminders are **out of scope** (DENDO).

### Identifying an asset

Every asset has an **asset tag** that DENDO assigns, e.g. `DEN-LAP-001`. It is
required and unique, and is treated as the same tag whatever its case.

A **serial number is optional**, because a SIM card or a Canva seat has none.
The same field holds the login or account name for a digital asset: it answers
the same question, which is *which particular thing is this*.

### What is recorded

Name, kind (physical or digital), category, purchase date, purchase cost,
condition, and notes.

Condition is New, Good, Fair or Damaged. It is set when the asset is registered
and again when it comes back.

A warranty-expiry date was considered and **not** included (DENDO, 2026-10-16).

### Handing out and taking back

1. HR assigns the asset to an employee, with the date it was handed over.
2. The employee is told, and **confirms they received it**.
3. HR records its return, with the date and the condition it came back in.

An asset shall be with at most one person at a time: assigning one that is
already out is refused. An asset shall not be handed to somebody who has left.

The condition recorded on return becomes the asset's own, so an item returned
damaged reads as damaged from then on.

Returning an asset **closes** the assignment; it is never deleted. The register
keeps every hand an asset has passed through, with the dates (§98).

### Confirmation of receipt

Only the employee the asset was assigned to may confirm it, and only once.
Neither HR nor a Super Admin may confirm on their behalf.

This is the record that matters on the day an item cannot be found, which is
why it cannot be given by anyone else.

### Retiring

An asset that is no longer in service is **retired**, with a reason. It leaves
the pool and cannot be assigned, and its history is kept — the same treatment
as a deactivated shift (§47).

An asset somebody is still holding shall not be retired; its return is recorded
first.

An asset shall be deleted outright only if nobody has ever held it. Anything
with history is retired instead, so the record of who had it survives.

### The leaving checklist

An employee's page shall show what they are currently holding, and shall mark
anything they never confirmed receiving.

On termination the system shall **not** return assets automatically, and shall
not block the termination. The outstanding items are shown so they can be
collected; recording each return stays a deliberate act.

### Access

| Role | Assets |
|---|---|
| Super Admin | Full |
| HR Admin | Full |
| Department Admin | **Read-only**, and only what their own team currently holds |
| Employee / Intern | Their own, and confirming receipt of them |

A Department Admin does not see the pool of unassigned equipment: their scope
is what their people hold, not everything DENDO owns.

Registering, assigning, returning, retiring and deleting an asset shall be
recorded in the audit log.

# 117d. Payroll Management (added 2026-10-22)

The module that turns a salary structure, a month's working days and HR's
judgement about leave into a payslip and an accounting entry. It sits on top of
§117a, which stays as written: the payslip, the component library and the
one-off generation flow are unchanged.

## What a payslip prints

A payslip shall print the **payroll entry** number — the monthly run's where a
run produced it, its own standalone number otherwise — and the **journal
entry** number. It shall not print its own payslip number: that is kept on the
record so HR can quote any payslip, but printed beside the payroll entry it
says the same thing twice (DENDO, 2026-10-26).

## What an intern's payslip does not show

An intern's payslip shall not print the journal entry number (DENDO,
2026-10-26). The accounting reference is DENDO's record of how the pay was
booked and says nothing about what the intern was paid. It is hidden on the
document itself, so a copy HR sends carries no more than the intern would see
in the app; HR continues to see it on the payroll run and on the payslip
record.

**This is the only difference between an employee's payslip and an intern's**
(DENDO, 2026-10-26). The two documents are otherwise identical, and any other
difference an intern's payslip shows — a stipend line rather than a salary
line, one leave pool rather than two — comes from their salary structure and
the leave policy, not from the payslip treating them differently.

## Every payslip has a number, and every payslip is booked

Each payslip shall carry its own reference, whether it came from a payroll run
or was generated on its own, so that any payslip can be quoted by number
(DENDO, 2026-10-26). A payslip from a run carries that reference as well as the
run's own.

A payslip issued outside a payroll run shall carry a payroll entry number of
its own — a separate series from the monthly runs, so that a run's number
always means a run — and shall produce its own accounting entry, so that pay
never leaves the company without an accounting record.

A payroll run's accounting entry shall likewise be made when the run is
**opened**, rebuilt whenever its figures change, and deleted if the run is
cancelled — so that HR checking a run, or previewing a payslip from it, can
see the entry number from the start.

An entry for a standalone payslip shall be made when the payslip is
**created**, so its number is on the document from the start. Deleting the draft shall delete the entry with
it, and editing the draft shall rebuild the entry while keeping its number:
the books must never describe a payslip that no longer exists, nor one that
was never issued.

## The bank account on a payslip

A payslip shall print the employee's bank account number **in full**, and the
employee shall see it in full in the app as well (DENDO, 2026-10-23). It was
shown as the last four digits until that date.

The reason for the earlier choice stands on the record rather than being
erased: a payslip is a document people email and forward, and a PDF carrying a
full account number hands it to anyone who opens it. DENDO weighed that and
decided the document is expected to carry the whole number — a partial one
cannot be checked against a bank statement, which is what an employee uses it
for.

## Loss of pay, wherever a payslip is made

A payslip made one at a time (§117a) prices loss of pay the same way a run
does: the unpaid days, together with the month's working days, shall produce a
Loss of Pay deduction of the monthly figure divided by the working days, times
the unpaid days. The same shall be shown while HR is entering it, not only
after the draft is saved.

It is priced from the monthly salary or stipend on record, not from the
earnings typed onto that payslip, because a day is a fraction of the month's
pay.

## Seeing a payslip before it is issued

HR shall be able to open the payslip for anybody in a payroll run, both once it
has been generated and before — as a preview of the one that will be produced
— so that a month can be checked before anything is issued. A preview shall be
identifiable as one, shall be produced by the same means as the payslip itself
so that it cannot differ from it, and shall record nothing.

## What the system decides, and what it does not

§117a said the system calculates no pay. That is now narrower and more honest:
**the system does the arithmetic and decides none of the inputs** (D109).

Working days are a figure HR sets for the month. Loss-of-pay days are HR's, per
person. Every component's amount is HR's. The attendance register and the leave
ledger *propose* each of those and settle none of them. What the system does is
add up: gross from the components, the loss-of-pay deduction from the monthly
figure over the month's working days, net from the two.

The point of the original rule was that no amount on a payslip should be one HR
did not choose, and that still holds. A figure HR typed and a figure taken from
the records are stored differently, displayed differently, and behave
differently when a run is recalculated.

## Nothing statutory is built in

DENDO deducts no provident fund, professional tax or income tax today (DENDO,
2026-10-22). The system therefore contains **no statutory rate, wage ceiling or
slab of any kind** (D111). A deduction is a pay component an admin configured
and nothing else.

EPF Form 11 — the declaration a joiner fills about previous provident-fund
membership — shall be recorded against the employee and editable. It is a
joining document and no pay is derived from it: holding a declaration is not the
same as operating a scheme.

Neither is the loss-of-pay divisor built in. It is not 25 and not 30 (D112). A
day of unpaid leave costs the monthly figure divided by the working days HR set
for that month, overridable for one person because somebody who joined
mid-month has fewer.

## Salary structures

A salary structure is a reusable breakdown — "DENDO Full-time", "DENDO Intern"
— so an intern's stipend and an employee's salary need not share one shape. HR
shall be able to create, edit, retire and delete structures, and each structure
records who it is meant for so the wrong one is not offered.

Assigning a structure to somebody **copies** it onto them, with the date it
takes effect from (D110). Three consequences, all intended:

* Editing a structure later applies to whoever is assigned it next, and changes
  nothing for anybody already on it.
* A per-person adjustment — one allowance raised for one person — is an edit to
  their own breakdown, not a new structure for everybody.
* No change to a structure can alter payroll already approved.

The salary in force for a month is the latest one starting on or before the END
of that month, so a revision taking effect mid-month applies to that month.

## The payroll run

One run covers one month for everybody — DENDO's payroll entry. Frequency is
monthly; there is no start and end date to enter, only the month.

Opening a run shall retrieve, for each active employee and intern, their salary
structure, their monthly figure, the attendance register, the leave ledger, the
work calendar, the weekly offs and the holidays, and present:

| Figure | Where it comes from |
|---|---|
| Working days | HR's figure for the month, per person after that |
| Days worked | the register. Informational: no pay comes off it |
| Paid leave | approved leave the balance covered |
| Loss of pay | Loss-of-Pay requests plus the unpaid part of leave the balance could not cover — proposed, settled by HR |
| Absent, unmarked | the register. **Counted and never deducted** (§117a, D106) |
| Payable days | working days less loss-of-pay days |

HR shall be able to correct any of these, and any component's amount for that
month, and to exclude somebody from the run. **Every manual change requires a
reason**, and the system records the field, the previous value, the new value,
who, when and that reason (D114). A corrected figure is marked as HR's: it
survives a recalculation, while everything HR did not touch is re-read from the
records.

Changing a component's amount on a run applies to that month only. The library
default and the person's structure are both left alone.

## Approval, and what approval is not

A run moves through draft, reviewed, approved, paid — and cancelled (D113).

* HR prepares and reviews.
* **Only a Super Admin approves**, so the person who entered the figures is not
  the person who signs them off.
* Approval is refused while any line being paid has an unresolved problem — no
  monthly figure, no breakdown, a negative net, more loss-of-pay days than
  working days.
* Approval **freezes** the run: no figure may change afterwards.
* A reviewed run that is then edited returns to draft and is flagged as changed
  since it was read.
* **Paid is a separate act**, recorded by a Super Admin once the money has
  actually gone. A run is not paid because it was approved, and not because its
  journal entry exists.
* Only one live run may cover a month. A cancelled run frees the month and keeps
  its own reference, so no two runs ever share one.

## The journal entry

An approved run shall produce one accounting entry (D115). DENDO has no
accounting module, so it is a self-contained record to read, export as CSV and
key into whatever the accountant uses.

The accounts are a list an admin keeps, with the names and codes their
accountant uses. **None ship with the system and none are seeded**: a chart of
accounts is the accountant's to decide and ours to record. A component mapped to
no account posts under a visible "Unmapped" heading rather than a guess.

The entry is the earnings as debits, and the loss of pay, the other deductions
and the net payable as credits. It balances by construction, because gross less
loss of pay less deductions is exactly net pay; an entry that did not balance is
refused rather than stored. Making the entry pays nobody and does not advance
the run.

## Payslips from a run

Payslips are generated from an approved run, after its journal entry exists, and
carry both references printed on the document — the run that produced them and
the entry that booked them (D116). The journal entry has to come first because
an issued payslip is locked and cannot be reissued to add a reference later.

They arrive as drafts. Issuing them is still HR's deliberate act, as it is for a
one-off payslip: approving the payroll is a decision about money, not about what
the employee may read.

HR shall be able to issue every payslip a run produced **in one act**, with a
confirmation saying how many people will be able to see their pay as a result.
A run of fifty must not be fifty separate acts before anybody can read their
payslip. Issuing one at a time remains, for a correction or a late joiner.

Unmarked days — working days the attendance register has no record for — shall
not be printed on a payslip. They cost the employee nothing, since only
loss-of-pay days are deducted, and they are HR's information rather than the
employee's. HR continues to see them on the payroll run and when generating a
payslip, where they flag days nobody has recorded.

The single-person generation flow of §117a remains, for a correction or a late
joiner. One payslip per person per month holds either way — a payslip that
already exists is linked to the run rather than duplicated.

## Who may reach any of it

Payroll is organisation-wide sensitive (§117a): a Department Admin reaches none
of it, not even their own team's. Approving, marking paid and cancelling an
approved run are Super Admin only; everything else is HR Admin and Super Admin.

---

# 118. Critical Business Rules

The following rules are considered particularly important and must not be changed during development without product approval.

### Assets

* An asset is with at most one person at a time (§117c)
* Only the employee it was given to may confirm they received it
* Returning closes the assignment; the history of who held it is never deleted
* An asset with history is retired, never deleted
* Termination does not return assets automatically, and is not blocked by them

### Reimbursement

* A claim is never part of salary and never appears on a payslip (§117b)
* A bill is mandatory above the configured amount; there is no maximum claim
* Approving and paying are separate; an unapproved claim is never paid
* A claim can be withdrawn only before it is decided
* A Department Admin sees no claims

### Payroll

* The system calculates no pay **input**. It does the arithmetic — gross, loss
  of pay, net — from figures HR entered or accepted; working days, loss-of-pay
  days and every component amount are HR's (§117a, §117d)
* No statutory rate, wage ceiling or salary divisor is written into the system.
  Payroll rules are configurable and reviewable (§117d)
* Approved payroll is frozen, and approving it is not paying it (§117d)
* A payslip, once issued, is never changed or deleted
* The pay date is always entered by hand, never defaulted
* A Department Admin sees no part of payroll

### Leave

* 1 Casual Leave and 1 Sick Leave per month for a full-time employee, 12 each a year
* 1 leave a month for an intern, in a single pool spent as either, 12 a year
* The leave year runs April to March and everything resets on 1 April — nothing carries forward
* An absence beyond the balance is unpaid, never refused
* Balances visible to the employee and to Admin, and correctable by an authorized Admin
* Maximum CL request = 7 days
* Sick Leave has no fixed maximum duration, but it does have a balance
* Medical certificate mandatory for Sick Leave exceeding one day

### Permission

* No fixed maximum duration
* Admin decides approval
* Shorter reapplication requires cancellation of original request

### Attendance

* Location-based check-in/check-out
* Configured office location
* Configured radius
* 10-minute grace period
* Forgotten checkout does not automatically checkout
* Reminder after one hour
* Lunch/dinner punch included in attendance
* One applicable break per shift

### Authentication

* Admin creates initial password
* Employee cannot change password
* Employee cannot change login email
* Admin controls credentials

### Employee

* Termination disables login
* Termination preserves history
* Permanent deletion is separate

### Performance

* Employee creates task
* Employee can add subtasks
* Employee records hours
* Admin reviews
* Admin provides feedback
* Reviewed task becomes locked

### Queries

* Employees can raise queries/feedback
* Confidential queries restricted to Super Admin and HR Admin
* Employee can request reopening after resolution
* Reopening requires a request to Admin

---

# 119. Acceptance Criteria — Employee Account

The employee account feature is complete when:

* Admin can create an employee.
* Admin can create the initial password.
* Employee can log in.
* Employee cannot change password.
* Employee cannot change login email.
* Admin can change/reset password.
* Admin can change login email.
* Termination disables login.
* Historical employee records remain after termination.

---

# 120. Acceptance Criteria — Attendance

The attendance feature is complete when:

* Employee can check in.
* Location is validated.
* Outside-radius attendance is rejected.
* Valid attendance is recorded.
* Employee can check out.
* Checkout location is validated.
* Late attendance can be identified.
* Early checkout can be identified.
* Forgotten checkout does not create automatic checkout.
* Reminder is generated after one hour.
* Lunch/dinner punch-out is recorded.
* Lunch/dinner punch-in is recorded.
* Break duration is recorded.
* Manual attendance/correction request can be submitted.
* Reason is required for the request.
* Admin can review the request.
* HR can identify relevant attendance flags.

---

# 121. Acceptance Criteria — Leave (revised 2026-10-20)

The leave system is complete when:

* A full-time employee receives 1 Casual and 1 Sick leave per month, 12 each a year.
* An intern receives 1 leave per month into a single pool, 12 a year.
* Every balance resets to zero on 1 April, and nothing carries forward.
* Balances are visible in the Employee App, on the employee website and in the Admin Panel.
* An authorized administrator can correct any balance from the employee's profile.
* A CL request cannot exceed 7 days.
* Leave usage is reflected in the right pool — an intern's sick leave spends their single one.
* An absence beyond the balance is recorded as unpaid, not refused.
* Multi-day leave can be cancelled as a complete request.
* Employee can create a new request after cancellation.

---

# 122. Acceptance Criteria — Sick Leave

The feature is complete when:

* Employee can apply for Sick Leave.
* There is no fixed maximum duration.
* Employee must provide a reason.
* Requests exceeding one day require medical certificate.
* Submission is blocked when the mandatory certificate is missing.
* Authorized Admin can review the request.

---

# 123. Acceptance Criteria — Permission

The feature is complete when:

* Employee can submit permission.
* Employee specifies date and duration/time.
* There is no fixed maximum duration.
* Admin can approve/reject.
* Employee can see the decision.
* Employee must cancel the original request before reapplying with a shorter duration.

---

# 124. Acceptance Criteria — WFH

The feature is complete when:

* Employee can submit WFH.
* From/to dates are captured.
* Reason is optional.
* Request remains pending until reviewed.
* Authorized Admin can approve/reject.
* Employee receives the decision.

---

# 125. Acceptance Criteria — Performance

The feature is complete when:

* Employee can create a task.
* Employee can add subtasks.
* Employee can update status.
* Employee can record hours.
* Task can continue across multiple days.
* Admin can review.
* Admin can add feedback/comments.
* Reviewed task becomes locked for employee editing.

---

# 126. Acceptance Criteria — Employee Queries

The feature is complete when:

* Employee can create a query.
* Employee can provide feedback.
* Query reaches Admin Panel.
* Admin can review/respond.
* Confidential query is visible only to Super Admin/HR Admin.
* Query can become Resolved.
* Employee can request reopening.
* Employee must provide reopening reason.
* Admin can approve/reject reopening.
* Approved reopening changes the query back to In Review.

---

# 127. Acceptance Criteria — Departments

The department module is complete when:

* Super Admin can create departments.
* Super Admin can rename departments.
* Super Admin can deactivate departments.
* Active employees prevent department deactivation.
* Employees can be moved between departments.
* Historical department information remains available.

---

# 128. Acceptance Criteria — Office Location

The feature is complete when:

* Authorized Super Admin can configure office location.
* Coordinates can be configured.
* Radius can be configured.
* Attendance uses the active location.
* Historical attendance remains correct after location changes.
* Unauthorized Admin roles cannot modify the office location.

---

# 129. Acceptance Criteria — Role-Based Access

The authorization system is complete when:

* Super Admin has highest access.
* HR Admin has organization-wide HR access.
* Department Admin is restricted to their department.
* Department Admin cannot access confidential queries.
* Department Admin cannot access unauthorized departments.
* Employee cannot access Admin APIs.
* Backend authorization prevents unauthorized direct API access.

---

# 130. Acceptance Criteria — Audit

The audit system is complete when:

* Important administrative actions are recorded.
* Actor identity is recorded.
* Action is recorded.
* Date/time is recorded.
* Affected entity is identifiable.
* Historical audit records remain after an Admin account is removed.
* Unauthorized users cannot modify audit records.

---

# 131. Development Principle

The development team must implement the business rules in this document exactly as defined.

The following must not happen without product approval:

* Changing a confirmed business rule
* Adding a new approval authority
* Changing employee permissions
* Changing leave calculation
* Automatically modifying employee requests
* Automatically checking out employees
* Allowing employees to edit Admin-controlled information
* Giving Department Admin organization-wide access
* Exposing confidential queries
* Deleting historical records because of a current configuration change

---

# 132. Handling Future Requirements

If DENDO later changes a requirement:

1. The requirement must be documented.
2. The affected PRD section must be identified.
3. The existing rule must be updated.
4. Development must implement the updated rule.
5. QA must update the applicable test cases.

Developers should not silently introduce business behavior to resolve an undefined requirement.

---

# 133. Technical Design Boundary

This PRD defines **functional and business requirements**.

The following should be documented separately in the Technical Design Document:

* Database schema
* API endpoint specifications
* Request/response schemas
* Authentication token implementation
* Encryption implementation
* Cloud architecture
* Storage architecture
* Push notification provider
* GPS library/provider
* React Native implementation
* Backend framework implementation
* Caching strategy
* Queue architecture
* Logging infrastructure
* Deployment architecture
* CI/CD
* Monitoring
* Backup strategy

Technical implementation must satisfy the functional requirements defined here.

---

# 134. Final Source-of-Truth Rule

This document is the functional source of truth for DENDO PEOPLE.

The development team should use it to determine:

* What the system must do
* Who can perform an action
* What information must be captured
* What happens after an action
* What happens when an action fails
* What historical information must remain
* What restrictions apply

Where a technical implementation detail is not defined here, the technical team may select an appropriate implementation provided that it does not alter the approved business behavior.

Where a business behavior is genuinely undefined, it must be clarified with DENDO before implementation rather than being assumed.

---

# 135. Final Product Scope

The currently defined DENDO PEOPLE scope consists of:

```text
EMPLOYEE MANAGEMENT
        │
        ├── Employee / Intern Accounts
        ├── Profile
        ├── Departments
        ├── Employee Status
        └── Termination / Deletion

ATTENDANCE
        │
        ├── Check-In
        ├── Check-Out
        ├── Geofencing
        ├── Late / Early
        ├── Lunch / Dinner
        ├── Forgot Check-In
        ├── Forgot Checkout
        ├── Manual Attendance
        └── HR Flags

SCHEDULING
        │
        ├── Shifts
        ├── Employee Assignment
        ├── Date-Based Assignment
        └── Rotational Shifts

LEAVE & REQUESTS
        │
        ├── Casual Leave
        ├── Sick Leave
        ├── Medical Certificate
        ├── Permission
        ├── WFH
        ├── Approval / Rejection
        └── Cancellation / Reapplication

PERFORMANCE
        │
        ├── Tasks
        ├── Subtasks
        ├── Status
        ├── Hours
        ├── Multi-Day Tasks
        ├── Admin Review
        └── Feedback / Locking

ASSETS
        │
        ├── Register (physical and digital)
        ├── Assign / Confirm Receipt
        ├── Return with Condition
        ├── Retire
        └── Leaving Checklist

REIMBURSEMENT
        │
        ├── Expense Categories
        ├── Claim with Bill
        ├── Approval / Rejection
        └── Payment Recording

PAYROLL
        │
        ├── Pay Components
        ├── Monthly Salary (with history)
        ├── Payslip Draft
        ├── Payslip Issue
        └── Employee Download

EMPLOYEE COMMUNICATION
        │
        ├── Queries
        ├── Feedback
        ├── Confidential Queries
        └── Query Reopening

ADMINISTRATION
        │
        ├── Super Admin
        ├── HR Admin
        ├── Department Admin
        ├── Office Location
        ├── Calendar
        ├── Notifications
        ├── Audit Logs
        └── Global Settings
```

---

# 136. Final Statement

DENDO PEOPLE is intended to provide DENDO with a centralized, configurable HRMS where employees and interns use a single Employee App and authorized administrators manage organizational HR operations through the Admin Panel.

The most important implementation principles are:

1. **Role-based access must be enforced.**
2. **Employee-controlled and Admin-controlled information must remain separate.**
3. **Attendance must respect geofencing and the configured office location.**
4. **Historical records must remain intact when current organizational settings change.**
5. **Leave and request workflows must follow the defined cancellation/reapplication rules.**
6. **Employees cannot change their login email or password.**
7. **Termination must not be treated as permanent deletion.**
8. **Performance tasks become locked after Admin review.**
9. **Confidential employee queries are restricted to Super Admin and HR Admin.**
10. **Query reopening requires an explicit request to Admin.**
11. **Business rules must not be silently invented during development.**
12. **Any future business-rule change must be reflected in the PRD before implementation.**

**This document should be used as the functional baseline for development, QA, and product review of DENDO PEOPLE.**
