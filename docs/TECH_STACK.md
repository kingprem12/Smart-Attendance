# DENDO PEOPLE
## Technology Stack & System Architecture Document

**Product:** DENDO PEOPLE
**Organization:** DENDO
**Platforms:** Employee Mobile Application + Admin Panel
**Architecture:** Client–Server Architecture
**Development Approach:** TypeScript-first, API-driven, role-based HRMS

---

# 1. Technology Stack Overview

DENDO PEOPLE will use the following technology stack:

| Layer                     | Technology                       |
| ------------------------- | -------------------------------- |
| Employee Mobile App       | React Native 0.87                |
| Mobile Language           | TypeScript                       |
| Admin Panel               | React + TypeScript               |
| Admin Build Tool          | Vite                             |
| Backend                   | Node.js 22 + Express.js          |
| Backend Language          | TypeScript                       |
| Database                  | PostgreSQL 16+                   |
| ORM                       | Prisma                           |
| API                       | REST API                         |
| Authentication            | JWT                              |
| Password Hashing          | bcrypt                           |
| Validation                | Zod                              |
| Mobile State Management   | Redux Toolkit                    |
| Web State Management      | Redux Toolkit                    |
| API/Data Fetching         | RTK Query                        |
| Mobile Styling            | NativeWind                       |
| Admin Styling             | Tailwind CSS                     |
| Admin UI Components       | shadcn/ui                        |
| Mobile Forms              | React Hook Form                  |
| Admin Forms               | React Hook Form                  |
| Mobile Navigation         | React Navigation                 |
| Mobile Storage            | AsyncStorage                     |
| Secure Mobile Storage     | react-native-keychain            |
| Mobile Location           | react-native-geolocation-service |
| Mobile Permissions        | react-native-permissions         |
| Mobile Camera             | react-native-vision-camera       |
| Push Notifications        | Firebase Cloud Messaging         |
| Mobile Date/Time          | date-fns                         |
| Mobile Charts             | Victory Native / Gifted Charts   |
| Admin Tables              | TanStack Table                   |
| Admin Charts              | Recharts                         |
| Admin Calendar            | FullCalendar                     |
| Mobile Icons              | Lucide React Native              |
| Admin Icons               | Lucide React                     |
| Admin Notifications       | React Hot Toast                  |
| File Storage              | AWS S3                           |
| Security Headers          | Helmet                           |
| CORS                      | cors                             |
| Logging                   | Pino / Winston                   |
| Testing                   | Jest + Supertest                 |
| API Documentation         | Swagger / OpenAPI                |
| Version Control           | Git + GitHub                     |
| Containerization          | Docker                           |
| CI/CD                     | GitHub Actions                   |
| Backend Hosting           | AWS EC2 / ECS                    |
| Database Hosting          | AWS RDS PostgreSQL               |
| Reverse Proxy             | Nginx                            |
| Environment Configuration | `.env`                           |

---

# 2. High-Level Architecture

The system follows a client–server architecture.

```text
                         DENDO PEOPLE
                              │
             ┌────────────────┴────────────────┐
             │                                 │
      Employee Mobile App                 Admin Panel
             │                                 │
      React Native 0.87                  React + Vite
        TypeScript                         TypeScript
             │                                 │
      Redux Toolkit                      Redux Toolkit
      RTK Query                           RTK Query
             │                                 │
             └───────────────┬─────────────────┘
                             │
                          HTTPS
                             │
                        Nginx / LB
                             │
                     Node.js 22 + Express
                             │
                         TypeScript
                             │
              ┌──────────────┼──────────────┐
              │              │              │
          PostgreSQL        AWS S3        FCM
            RDS           File Storage   Notifications
              │
            Prisma
```

---

# 3. Frontend Architecture

DENDO PEOPLE has two separate frontend applications.

## 3.1 Employee Mobile Application

The Employee App is built using:

* React Native 0.87
* TypeScript
* React Navigation
* Redux Toolkit
* RTK Query
* NativeWind
* React Hook Form
* Zod

The same Employee App is used by:

* Employees
* Interns

There is no separate intern application.

---

# 4. Employee Mobile App Technology

## 4.1 React Native

**Technology:** React Native 0.87

Purpose:

* Cross-platform mobile development
* Android application
* iOS application
* Native device capability integration

The application will use the React Native CLI-based workflow.

---

# 5. Mobile Language

**Technology:** TypeScript

TypeScript will be used throughout the mobile application.

Benefits:

* Type safety
* Better maintainability
* Safer API integration
* Better IDE support
* Reduced runtime errors
* Shared interfaces/models where appropriate

---

# 6. Mobile Navigation

**Technology:** React Navigation

React Navigation will manage application navigation.

Expected navigation areas include:

```text
Authentication
    ↓
Home
    ├── Profile
    ├── Attendance
    ├── Leave
    ├── Permission
    ├── WFH
    ├── Performance
    ├── Calendar
    ├── Queries
    └── Notifications
```

Protected screens must only be accessible after successful authentication.

---

# 7. Mobile State Management

**Technology:** Redux Toolkit

Redux Toolkit will manage global application state.

Potential state domains include:

* Authentication
* Current employee
* Attendance
* Leave
* Requests
* Performance
* Notifications
* Application configuration

Local component state should be used for temporary UI state where global state is unnecessary.

---

# 8. API Communication

**Primary Technology:** RTK Query

RTK Query will be the primary API communication/data-fetching layer.

Responsibilities:

* API requests
* Caching
* Request lifecycle
* Loading states
* Error states
* Cache invalidation
* Refetching
* Mutation handling

Axios should not be used unnecessarily alongside RTK Query.
If a specific low-level HTTP requirement requires Axios, it may be introduced selectively.

---

# 9. Mobile Styling

**Technology:** NativeWind

NativeWind provides Tailwind-style styling for React Native.

It will be used for:

* Layout
* Spacing
* Typography
* Colors
* Responsive styling
* Component styling

---

# 10. Mobile Forms

**Technology:** React Hook Form

React Hook Form will handle forms such as:

* Leave application
* Permission application
* WFH application
* Employee profile updates
* Emergency contact
* Query/feedback
* Task creation
* Task updates

---

# 11. Mobile Validation

**Technology:** Zod

Zod will validate user input before API submission.

Validation should occur at:

```text
User Input
    ↓
React Hook Form
    ↓
Zod Validation
    ↓
API Request
    ↓
Backend Zod Validation
    ↓
Business Logic
```

Frontend validation must not replace backend validation.

---

# 12. Mobile Icons

**Technology:** Lucide React Native

Used for consistent application icons.

---

# 13. Mobile Local Storage

**Technology:** AsyncStorage

AsyncStorage can be used for non-sensitive local application data.

Examples:

* UI preferences
* Non-sensitive cached values
* Temporary application state

Sensitive authentication information must not be stored in AsyncStorage.

---

# 14. Secure Mobile Storage

**Technology:** react-native-keychain

Used for sensitive authentication information such as:

* Authentication tokens
* Refresh tokens, if implemented
* Other sensitive credential-related information

Passwords should not be stored locally in plain text.

---

# 15. Location Services

**Technology:** react-native-geolocation-service

Used for attendance location functionality.

The Employee App obtains the employee's device location during:

* Check-in
* Check-out

The backend validates the location against the configured DENDO office location and permitted radius.

---

# 16. Mobile Permissions

**Technology:** react-native-permissions

Used for runtime permissions including:

* Location
* Camera
* Other required device permissions

The application must clearly communicate why a permission is required.

---

# 17. Camera

**Technology:** react-native-vision-camera

Used for:

* Profile photographs
* Verification-related photography
* Future camera-based requirements

Camera access must be permission-controlled.

---

# 18. Push Notifications

**Technology:** Firebase Cloud Messaging

FCM will be used for push notifications.

Expected notification events include:

* Leave approval/rejection
* Permission approval/rejection
* WFH approval/rejection
* Attendance reminders
* Forgotten checkout reminder
* Performance feedback
* Query response
* Query reopening result
* Shift changes
* Other approved HR notifications

---

# 19. Mobile Date/Time

**Technology:** date-fns

Used for:

* Date formatting
* Time formatting
* Date calculations
* Leave-duration calculations
* Attendance calculations
* Calendar-related operations

All critical date/time business rules must ultimately be validated by the backend.

---

# 20. Mobile Charts

**Technology:** Victory Native / Gifted Charts

Used where visual analytics are required.

Potential use cases:

* Attendance trends
* Leave usage
* Performance statistics
* Task progress

The final charting library should be standardized during implementation rather than unnecessarily maintaining both libraries for the same purpose.

---

# 21. Admin Panel

The Admin Panel is a web application.

Technology:

* React
* TypeScript
* Vite
* Tailwind CSS
* shadcn/ui
* Redux Toolkit
* RTK Query
* React Hook Form
* Zod

---

# 22. Admin Framework

**Technology:** React

React provides the component-based architecture for the Admin Panel.

---

# 23. Admin Language

**Technology:** TypeScript

TypeScript will be used throughout the Admin Panel.

---

# 24. Admin Build Tool

**Technology:** Vite

Vite will provide:

* Development server
* Fast builds
* Production bundling
* Modern frontend development workflow

---

# 25. Admin Styling

**Technology:** Tailwind CSS

Tailwind CSS will be used for:

* Layout
* Responsive design
* Spacing
* Typography
* Colors
* Utility styling

---

# 26. Admin UI Components

**Technology:** shadcn/ui

shadcn/ui will provide reusable UI components.

Potential components include:

* Buttons
* Dialogs
* Dropdowns
* Inputs
* Selects
* Tabs
* Cards
* Modals
* Alerts
* Tables
* Form components

---

# 27. Admin State Management

**Technology:** Redux Toolkit

Used for global application state such as:

* Authenticated Admin
* Admin role
* Department scope
* Application settings
* UI state where appropriate

---

# 28. Admin API/Data Layer

**Technology:** RTK Query

RTK Query will handle:

* Employee data
* Attendance data
* Leave requests
* Permission requests
* WFH requests
* Performance data
* Queries
* Departments
* Shifts
* Notifications
* Admin management

---

# 29. Admin Forms

**Technology:** React Hook Form

Used for:

* Employee creation
* Employee editing
* Department creation
* Shift configuration
* Office location configuration
* Leave administration
* Request decisions
* Admin management
* Query management

---

# 30. Admin Validation

**Technology:** Zod

Used for client-side form validation.
Backend validation remains authoritative.

---

# 31. Admin Tables

**Technology:** TanStack Table

Used for data-heavy modules including:

* Employees
* Attendance
* Leave
* Permissions
* WFH
* Tasks
* Queries
* Audit logs

Expected functionality includes:

* Sorting
* Filtering
* Pagination
* Column visibility where required
* Search
* Row actions

---

# 32. Admin Charts

**Technology:** Recharts

Used for dashboards and analytics.

Potential data:

* Attendance trends
* Leave statistics
* Employee counts
* Department statistics
* Performance metrics

---

# 33. Admin Calendar

**Technology:** FullCalendar

Used for:

* Leave calendar
* Attendance calendar
* Shift visualization
* Applicable company calendar information

---

# 34. Admin Icons

**Technology:** Lucide React

Provides consistent iconography throughout the Admin Panel.

---

# 35. Admin Notifications

**Technology:** React Hot Toast

Used for immediate UI feedback.

Examples:

* Employee created successfully
* Employee updated
* Leave approved
* Leave rejected
* Department updated
* Office location saved
* Operation failed

Toast notifications are not a replacement for persistent system notifications.

---

# 36. Backend

The backend will be a REST API.

Technology:

* Node.js 22
* Express.js
* TypeScript
* PostgreSQL 16+
* Prisma
* JWT
* bcrypt
* Zod
* Helmet
* CORS
* Pino/Winston
* Jest
* Supertest
* Swagger/OpenAPI

---

# 37. Node.js

**Technology:** Node.js 22

Node.js provides the backend runtime.

---

# 38. Express.js

**Technology:** Express.js

Express will provide the REST API layer.

Responsibilities include:

* Routing
* Middleware
* Authentication
* Authorization
* Request handling
* Error handling
* Validation integration

---

# 39. Backend TypeScript

All backend application code will use TypeScript.

This provides:

* Strong typing
* Safer database interaction
* Better API contracts
* Improved maintainability

---

# 40. REST API

The backend exposes REST APIs consumed by:

* Employee Mobile App
* Admin Panel

Example API domains:

```text
/api/auth
/api/employees
/api/departments
/api/attendance
/api/shifts
/api/leaves
/api/permissions
/api/wfh
/api/performance
/api/queries
/api/notifications
/api/calendar
/api/office-location
/api/admins
/api/audit-logs
```

These are logical API groupings; final endpoint names should be standardized during backend implementation.

---

# 41. Database

**Technology:** PostgreSQL 16+

PostgreSQL will be the primary transactional database.

It will store:

* Employees
* Departments
* Admins
* Authentication-related records
* Shifts
* Attendance
* Attendance locations
* Leave
* Permissions
* WFH
* Performance tasks
* Subtasks
* Queries
* Notifications
* Calendar data
* Office configuration
* Audit logs

---

# 42. ORM

**Technology:** Prisma

Prisma will provide:

* Database access
* Type-safe queries
* Schema definition
* Relations
* Migrations
* Database client generation

---

# 43. Database Migrations

**Technology:** Prisma Migrate

Database schema changes must be version controlled through Prisma migrations.
Developers should not make uncontrolled production database schema modifications.

---

# 44. Authentication

**Technology:** JWT

JWT will be used for authentication.

Authentication flow:

```text
Login
  ↓
Credentials validated
  ↓
Password verified
  ↓
JWT issued
  ↓
Client securely stores token
  ↓
Token sent with protected API requests
  ↓
Backend validates token
```

The exact access-token/refresh-token strategy is a technical security decision to be finalized.

---

# 45. Authorization

Authentication and authorization are separate.

JWT identifies the user.
Authorization determines whether the user is allowed to perform an operation.

The backend must implement:

* Role-based access control
* Department-level access control
* Resource-level access where required

---

# 46. RBAC

Roles:

```text
Super Admin
HR Admin
Department Admin
Employee
Intern
```

Each role has defined permissions.
Department Admin permissions additionally depend on their assigned department.

---

# 47. Password Security

**Technology:** bcrypt

Passwords must be hashed using bcrypt.
Plain-text passwords must never be stored in PostgreSQL.
The initial employee password is created by Admin but must be securely hashed before storage.

---

# 48. Backend Validation

**Technology:** Zod

Backend APIs validate incoming requests.

Example:

```text
Request
   ↓
Authentication
   ↓
Authorization
   ↓
Zod Validation
   ↓
Business Rules
   ↓
Database
```

A client must never be trusted simply because it passed frontend validation.

---

# 49. Security Headers

**Technology:** Helmet

Helmet will provide HTTP security-related middleware.

---

# 50. CORS

**Technology:** cors

CORS will restrict API access to approved frontend origins.
Production origins must be explicitly configured.

---

# 51. Logging

**Technology:** Pino / Winston

The backend must maintain structured application logs.

Logs may include:

* API requests
* Errors
* Authentication events
* Important system events
* Background jobs
* Infrastructure-related failures

Sensitive information such as passwords and authentication secrets must never be logged.

---

# 52. Testing

**Technology:** Jest + Supertest

Jest will be used for backend unit/integration testing.
Supertest will be used for API endpoint testing.

Critical business rules must have automated tests.

Particularly important tests include:

* Authentication
* RBAC
* Department access
* Attendance geofencing
* Leave balance
* 7-day CL limit
* Sick leave certificate requirement
* Permission workflow
* WFH workflow
* Query confidentiality
* Query reopening
* Termination
* Audit logging

---

# 53. API Documentation

**Technology:** Swagger / OpenAPI

The backend API must be documented.

Documentation should include:

* Endpoint
* HTTP method
* Authentication requirements
* Request body
* Parameters
* Response
* Error responses
* Authorization requirements

---

# 54. File Storage

**Technology:** AWS S3

S3 will be used for files such as:

* Medical certificates
* Employee profile images
* Other approved employee documents

Private documents must not be exposed through public buckets.
Access should be controlled through backend authorization and appropriate signed/private access mechanisms.

---

# 55. Push Notification Architecture

The notification architecture is:

```text
Backend
   ↓
Firebase Cloud Messaging
   ↓
Employee/Admin Device
   ↓
Push Notification
```

The backend determines when a notification should be generated.
The mobile application handles device-level notification presentation.

---

# 56. Location Architecture

Attendance location flow:

```text
Employee Mobile App
        ↓
Device GPS
        ↓
Current Coordinates
        ↓
Backend API
        ↓
Active DENDO Office Coordinates
        ↓
Radius Calculation
        ↓
Inside / Outside
        ↓
Attendance Accepted / Rejected
```

The backend must be authoritative for the final attendance decision.

---

# 57. Office Location Configuration

Office location data is stored in PostgreSQL.

Configuration includes:

* Latitude
* Longitude
* Allowed radius
* Active configuration

The Admin Panel provides the management interface.

---

# 58. Historical Location Integrity

When office coordinates or radius change, existing attendance records must not be recalculated using the new configuration.
Historical attendance must retain the information required to explain the original attendance decision.

---

# 59. Environment Configuration

Environment-specific values must be stored through environment variables.

Examples include:

```text
DATABASE_URL
JWT_SECRET
AWS_ACCESS_KEY_ID
AWS_SECRET_ACCESS_KEY
AWS_S3_BUCKET
FCM configuration
API URL
CORS origins
```

Secrets must not be committed to GitHub.

---

# 60. `.env` Management

Environment files should be separated by environment where required.

Examples:

```text
.env.development
.env.test
.env.production
```

Actual production secrets must be managed through secure infrastructure/secret-management mechanisms rather than committing `.env` files to source control.

---

# 61. Version Control

**Technology:** Git + GitHub

All source code must be maintained in Git repositories.

Recommended repository separation:

```text
dendo-people-mobile
dendo-people-admin
dendo-people-backend
```

The final repository strategy can be either:

* Separate repositories
* Monorepo

provided that build/deployment ownership remains clear.

---

# 62. Containerization

**Technology:** Docker

Docker will provide consistent backend runtime environments.
The backend should have a production-ready Docker image.

The Docker image should contain:

* Node.js runtime
* Application
* Production dependencies
* Required configuration interface

Secrets should not be baked into the image.

---

# 63. CI/CD

**Technology:** GitHub Actions

GitHub Actions will automate:

* Installation
* Linting
* Type checking
* Testing
* Build validation
* Docker image building
* Deployment

Production deployment should require appropriate protection/approval controls.

---

# 64. AWS Infrastructure

The backend may be hosted using:

* AWS EC2
* AWS ECS

The final choice will be made during infrastructure design.
The application architecture should avoid unnecessary coupling to either option.

---

# 65. Database Hosting

**Technology:** AWS RDS PostgreSQL

RDS will host the production PostgreSQL database.

Expected considerations include:

* Automated backups
* Monitoring
* Encryption
* Access control
* Recovery strategy
* Network isolation

---

# 66. Reverse Proxy

**Technology:** Nginx

Nginx can provide:

* Reverse proxy
* HTTPS termination
* Request routing
* Static/admin application delivery where applicable
* Security-related configuration
* Rate limiting where required

---

# 67. HTTPS

All production communication must use HTTPS.

Expected architecture:

```text
Employee App
      │
      │ HTTPS
      ↓
Backend/API
```

and:

```text
Admin Browser
      │
      │ HTTPS
      ↓
Admin API
```

JWT credentials must never be transmitted over plain HTTP in production.

---

# 68. Recommended Production Architecture

```text
                       Internet
                           │
                    HTTPS / TLS
                           │
                    ┌──────▼──────┐
                    │    Nginx    │
                    └──────┬──────┘
                           │
                  ┌────────▼────────┐
                  │ Node.js /       │
                  │ Express API     │
                  │ Docker          │
                  └───────┬─────────┘
                          │
             ┌────────────┼────────────┐
             │            │            │
        PostgreSQL       S3           FCM
          RDS          Storage     Notifications
             │
          Prisma
```

---

# 69. Application Security Architecture

The security model is:

```text
Authentication
      ↓
JWT Verification
      ↓
Role Verification
      ↓
Department Scope Verification
      ↓
Resource Authorization
      ↓
Validation
      ↓
Business Logic
      ↓
Database
```

This order must be respected for protected operations.

---

# 70. Employee Data Security

Employee information must be protected according to role.

Examples:

```text
Employee
   ↓
Can access own permitted data

Department Admin
   ↓
Can access assigned department data

HR Admin
   ↓
Can access authorized organization-wide HR data

Super Admin
   ↓
Highest administrative access
```

---

# 71. Confidential Query Security

Confidential employee queries:

```text
Super Admin → Allowed
HR Admin    → Allowed
Department Admin → Denied
Employee → Own query only
```

The backend must enforce these restrictions.

---

# 72. Medical Document Security

Medical certificates are sensitive employee documents.

Requirements:

* Private storage
* Authenticated access
* Role-based authorization
* No public bucket access
* No exposure through unauthorized endpoints
* Access should be auditable where appropriate

---

# 73. Audit Architecture

Important administrative actions should flow through:

```text
Admin Action
    ↓
Authorization
    ↓
Business Operation
    ↓
Database Update
    ↓
Audit Record
```

Audit records should identify:

* Actor
* Action
* Resource
* Timestamp
* Relevant before/after information where required

---

# 74. Backend Module Structure

The backend should be organized by business domain rather than creating one extremely large controller/service.

Recommended logical structure:

```text
src/
├── auth/
├── employees/
├── departments/
├── admins/
├── attendance/
├── shifts/
├── leave/
├── permissions/
├── wfh/
├── performance/
├── queries/
├── notifications/
├── calendar/
├── office-location/
├── audit/
├── files/
├── middleware/
├── validation/
├── database/
└── common/
```

The exact folder structure can be adjusted by the backend team.

---

# 75. Frontend Domain Structure

The Employee App should similarly be organized by feature/domain.

Example:

```text
src/
├── app/
├── navigation/
├── features/
│   ├── auth/
│   ├── profile/
│   ├── attendance/
│   ├── leave/
│   ├── permission/
│   ├── wfh/
│   ├── performance/
│   ├── queries/
│   ├── calendar/
│   └── notifications/
├── components/
├── services/
├── hooks/
├── utils/
└── types/
```

---

# 76. Admin Panel Domain Structure

Recommended structure:

```text
src/
├── app/
├── features/
│   ├── auth/
│   ├── dashboard/
│   ├── employees/
│   ├── departments/
│   ├── attendance/
│   ├── shifts/
│   ├── leave/
│   ├── permissions/
│   ├── wfh/
│   ├── performance/
│   ├── queries/
│   ├── calendar/
│   ├── office-location/
│   ├── admins/
│   ├── notifications/
│   └── audit/
├── components/
├── layouts/
├── services/
├── hooks/
└── types/
```

---

# 77. API Design Principles

The REST API should follow:

* Consistent URL naming
* Correct HTTP methods
* Standard status codes
* Consistent error structure
* Authentication middleware
* Authorization middleware
* Request validation
* Pagination for large datasets
* Filtering for administrative tables
* Appropriate API versioning

---

# 78. Error Response Standard

The backend should return a consistent error structure.

Conceptually:

```text
{
  success: false,
  message: "...",
  code: "...",
  errors: [...]
}
```

The exact schema should be finalized in the API specification.

---

# 79. Pagination

Large datasets should use server-side pagination.

Important modules include:

* Employees
* Attendance
* Leave
* Permissions
* WFH
* Performance tasks
* Queries
* Audit logs

The Admin Panel must not unnecessarily load thousands of records into the browser.

---

# 80. Filtering

Filtering should be performed server-side for large datasets.

Examples:

```text
Employees:
Active / Inactive / Terminated

Attendance:
Date
Employee
Department
Status

Leave:
Date
Employee
Department
Status

Queries:
Status
Priority/category where applicable
Confidentiality
Date
```

Exact filters follow the module-specific UI requirements.

---

# 81. API Performance

The backend should avoid:

* N+1 database queries
* Unnecessary large responses
* Loading unrelated relations
* Repeated database requests
* Unbounded list queries

Prisma queries should select only the data required by the endpoint.

---

# 82. Database Integrity

The database should enforce appropriate:

* Primary keys
* Foreign keys
* Unique constraints
* Not-null constraints
* Check constraints where appropriate
* Indexes

Business logic should not depend exclusively on frontend validation.

---

# 83. Database Indexing

Indexes should be considered for frequently queried fields such as:

* Employee ID
* Login email
* Department ID
* Employee status
* Attendance date
* Employee ID + attendance date
* Request status
* Request date
* Query status
* Task employee ID
* Audit timestamp

The final index strategy should be based on actual query patterns.

---

# 84. Backup and Recovery

Production PostgreSQL must have an appropriate backup strategy.

The deployment design must define:

* Backup frequency
* Retention
* Point-in-time recovery where applicable
* Disaster recovery process

---

# 85. Monitoring

Production infrastructure should provide monitoring for:

* API availability
* CPU
* Memory
* Database health
* Application errors
* Request latency
* Failed authentication attempts
* Storage failures

The exact monitoring service can be selected during infrastructure implementation.

---

# 86. Scalability

The architecture should allow the backend to scale independently of the mobile application and Admin Panel.
The API should be designed as stateless where practical so that multiple backend instances can be introduced later.

---

# 87. Caching

Redis is **not required for the initial implementation** unless a concrete performance requirement justifies it.
If future traffic requires caching or background job processing, Redis can be introduced without changing the core architecture.

---

# 88. Background Jobs

Some operations may eventually be processed asynchronously.

Potential examples:

* Notifications
* Reminder generation
* Scheduled attendance checks
* Email/push processing
* Large report generation

The initial implementation should avoid unnecessary infrastructure complexity unless required.

---

# 89. Mobile Build & Release

The React Native application will require separate production builds for:

* Android
* iOS

The Android development environment should use:

* Android Studio
* Android SDK
* Android emulator/device
* React Native CLI tooling

The iOS development environment requires the appropriate Apple/Xcode environment.

---

# 90. Environment Separation

At minimum, the system should distinguish:

```text
Development
Testing/Staging
Production
```

Each environment should have separate:

* Database
* API configuration
* Secrets
* Storage configuration
* Notification configuration where appropriate

Production data must not be used casually in development.

---

# 91. Development Workflow

Recommended workflow:

```text
Developer
   ↓
Git Branch
   ↓
Code
   ↓
Lint / Type Check
   ↓
Unit Tests
   ↓
Pull Request
   ↓
Code Review
   ↓
CI
   ↓
Staging
   ↓
QA
   ↓
Production
```

---

# 92. Definition of Done

A feature should not be considered complete merely because the UI works.

A feature is complete when:

* UI implemented
* API implemented
* Database changes completed
* Validation implemented
* Authorization implemented
* Error handling implemented
* Loading/empty states implemented
* Audit requirements implemented where applicable
* Tests implemented
* API documentation updated
* Mobile/Admin integration completed
* QA acceptance criteria passed

---

# 93. Technology Selection Principle

The chosen technologies should remain consistent unless a technical limitation is discovered.

Any technology replacement should be evaluated based on:

* Security
* Maintainability
* Performance
* Developer experience
* Community support
* Long-term compatibility
* Existing project architecture

Technology changes should not alter approved business requirements.

---

# 94. Final Technology Stack

## 📱 Employee Mobile App

| Area           | Technology                       | Purpose                           |
| -------------- | -------------------------------- | --------------------------------- |
| Language       | TypeScript                       | Type-safe development             |
| Framework      | React Native 0.87                | Cross-platform mobile application |
| Navigation     | React Navigation                 | Screen navigation                 |
| State          | Redux Toolkit                    | Global state                      |
| API/Data       | RTK Query                        | API communication, caching        |
| Styling        | NativeWind                       | Tailwind-style styling            |
| Forms          | React Hook Form                  | Form management                   |
| Validation     | Zod                              | Input validation                  |
| Icons          | Lucide React Native              | Icons                             |
| Storage        | AsyncStorage                     | Non-sensitive local storage       |
| Secure Storage | react-native-keychain            | Secure token/credential storage   |
| Location       | react-native-geolocation-service | Attendance location               |
| Permissions    | react-native-permissions         | Device permissions                |
| Camera         | react-native-vision-camera       | Camera/profile/verification       |
| Notifications  | Firebase Cloud Messaging         | Push notifications                |
| Date/Time      | date-fns                         | Date/time handling                |
| Charts         | Victory Native / Gifted Charts   | Analytics/charts                  |

---

## 🌐 Admin Panel

| Area          | Technology      | Purpose                   |
| ------------- | --------------- | ------------------------- |
| Framework     | React           | Admin web application     |
| Language      | TypeScript      | Type-safe development     |
| Build Tool    | Vite            | Build/development         |
| UI Styling    | Tailwind CSS    | Styling                   |
| Components    | shadcn/ui       | UI components             |
| State         | Redux Toolkit   | Global state              |
| API/Data      | RTK Query       | API fetching/cache        |
| Forms         | React Hook Form | Admin forms               |
| Validation    | Zod             | Form validation           |
| Tables        | TanStack Table  | Data tables               |
| Charts        | Recharts        | Analytics                 |
| Icons         | Lucide React    | Icons                     |
| Notifications | React Hot Toast | UI feedback               |
| Calendar      | FullCalendar    | Calendar/leave/attendance |

---

## ⚙️ Backend

| Area           | Technology       | Purpose              |
| -------------- | ---------------- | -------------------- |
| Runtime        | Node.js 22       | Backend runtime      |
| Framework      | Express.js       | REST API             |
| Language       | TypeScript       | Backend development  |
| Database       | PostgreSQL 16+   | Primary database     |
| ORM            | Prisma           | Database access      |
| Migrations     | Prisma Migrate   | Schema versioning    |
| Authentication | JWT              | Authentication       |
| Password       | bcrypt           | Password hashing     |
| Validation     | Zod              | API validation       |
| Security       | Helmet           | HTTP security        |
| CORS           | cors             | Cross-origin control |
| Logging        | Pino / Winston   | Server logging       |
| Testing        | Jest + Supertest | Backend/API testing  |
| API Docs       | Swagger/OpenAPI  | API documentation    |

---

## ☁️ Deployment / DevOps

| Area             | Technology              | Purpose                            |
| ---------------- | ----------------------- | ---------------------------------- |
| Version Control  | Git + GitHub            | Source control                     |
| Containerization | Docker                  | Consistent runtime                 |
| CI/CD            | GitHub Actions          | Automated testing/build/deployment |
| Backend Hosting  | AWS EC2 / ECS           | Backend hosting                    |
| Database         | AWS RDS PostgreSQL      | Managed PostgreSQL                 |
| File Storage     | AWS S3                  | Documents/images                   |
| Reverse Proxy    | Nginx                   | Reverse proxy/HTTPS                |
| API Security     | HTTPS + JWT             | Secure communication               |
| Environment      | `.env` / secure secrets | Configuration                      |

---

# 95. Final Architecture Decision

The approved baseline architecture is:

**React Native 0.87 + TypeScript** for the Employee Mobile App.
**React + TypeScript + Vite** for the Admin Panel.
**Node.js 22 + Express.js + TypeScript** for the backend.
**PostgreSQL 16+ + Prisma** for persistent data.
**JWT + bcrypt + RBAC** for authentication and authorization.
**RTK Query + Redux Toolkit** for frontend state/API management.
**AWS S3** for private document/file storage.
**Firebase Cloud Messaging** for push notifications.
**Docker + GitHub Actions + AWS** for deployment and CI/CD.
**Nginx + HTTPS** for secure API access.

This technology stack is designed to support the complete DENDO PEOPLE functional scope defined in the PRD while keeping the system maintainable, secure, scalable, and suitable for future expansion.
