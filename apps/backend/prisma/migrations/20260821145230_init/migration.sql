-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('SUPER_ADMIN', 'HR_ADMIN', 'DEPARTMENT_ADMIN');

-- CreateEnum
CREATE TYPE "EmployeeType" AS ENUM ('EMPLOYEE', 'INTERN');

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'TERMINATED');

-- CreateEnum
CREATE TYPE "DepartmentStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'LEAVE', 'WFH', 'HOLIDAY', 'WEEKLY_OFF', 'HALF_DAY', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "AttendanceFlagType" AS ENUM ('LATE_CHECK_IN', 'EARLY_CHECK_OUT', 'FORGOT_CHECK_IN', 'FORGOT_BREAK_IN', 'FORGOT_CHECK_OUT', 'EARLY_BREAK_OUT', 'LATE_BREAK_IN', 'EXCESSIVE_BREAK', 'MANUAL_ATTENDANCE_REQUEST', 'ATTENDANCE_CORRECTION_REQUEST');

-- CreateEnum
CREATE TYPE "BreakType" AS ENUM ('LUNCH', 'DINNER');

-- CreateEnum
CREATE TYPE "AttendanceRequestType" AS ENUM ('MANUAL_ATTENDANCE', 'CORRECTION');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveType" AS ENUM ('CASUAL', 'SICK', 'LOSS_OF_PAY');

-- CreateEnum
CREATE TYPE "LeaveLedgerEntryType" AS ENUM ('ACCRUAL', 'CONSUMPTION', 'REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "QueryStatus" AS ENUM ('PENDING', 'IN_REVIEW', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "QueryReopenStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CalendarEventType" AS ENUM ('COMPANY_EVENT', 'ANNOUNCEMENT');

-- CreateEnum
CREATE TYPE "WorkingDayExceptionType" AS ENUM ('SATURDAY_OFF', 'HOLIDAY', 'COMPENSATORY_WORKING_DAY');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('ATTENDANCE_REMINDER', 'FORGOT_CHECKOUT_REMINDER', 'LEAVE_DECISION', 'PERMISSION_DECISION', 'WFH_DECISION', 'ATTENDANCE_REQUEST_DECISION', 'PERFORMANCE_FEEDBACK', 'QUERY_RESPONSE', 'QUERY_REOPEN_DECISION', 'SHIFT_CHANGE', 'GENERAL');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('ADMIN', 'EMPLOYEE', 'SYSTEM');

-- CreateEnum
CREATE TYPE "DevicePlatform" AS ENUM ('ANDROID', 'IOS');

-- CreateEnum
CREATE TYPE "FileVisibility" AS ENUM ('PRIVATE', 'INTERNAL');

-- CreateTable
CREATE TABLE "Admin" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "AdminRole" NOT NULL,
    "departmentId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "removedAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Admin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Employee" (
    "id" UUID NOT NULL,
    "employeeCode" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "type" "EmployeeType" NOT NULL DEFAULT 'EMPLOYEE',
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "designation" TEXT,
    "joiningDate" DATE NOT NULL,
    "dateOfBirth" DATE,
    "mobileNumber" TEXT,
    "profileImageId" UUID,
    "emergencyName" TEXT,
    "emergencyRelation" TEXT,
    "emergencyMobile" TEXT,
    "terminatedAt" TIMESTAMP(3),
    "terminationReason" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "createdByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Department" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "DepartmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeDepartmentAssignment" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeDepartmentAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "isOvernight" BOOLEAN NOT NULL DEFAULT false,
    "breakType" "BreakType" NOT NULL,
    "breakDurationMinutes" INTEGER NOT NULL,
    "graceMinutes" INTEGER NOT NULL DEFAULT 10,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftAssignment" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "assignedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShiftAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeLocation" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "radiusMeters" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfficeLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attendance" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "shiftId" UUID,
    "shiftNameSnapshot" TEXT,
    "shiftStartMinuteSnapshot" INTEGER,
    "shiftEndMinuteSnapshot" INTEGER,
    "graceMinutesSnapshot" INTEGER,
    "checkInAt" TIMESTAMP(3),
    "checkInLatitude" DECIMAL(9,6),
    "checkInLongitude" DECIMAL(9,6),
    "checkInAccuracyMeters" INTEGER,
    "checkInDistanceMeters" INTEGER,
    "checkOutAt" TIMESTAMP(3),
    "checkOutLatitude" DECIMAL(9,6),
    "checkOutLongitude" DECIMAL(9,6),
    "checkOutAccuracyMeters" INTEGER,
    "checkOutDistanceMeters" INTEGER,
    "officeLocationId" UUID,
    "officeLatSnapshot" DECIMAL(9,6),
    "officeLngSnapshot" DECIMAL(9,6),
    "officeRadiusSnapshot" INTEGER,
    "isLate" BOOLEAN NOT NULL DEFAULT false,
    "lateByMinutes" INTEGER,
    "isEarlyCheckOut" BOOLEAN NOT NULL DEFAULT false,
    "earlyByMinutes" INTEGER,
    "workedMinutes" INTEGER,
    "totalBreakMinutes" INTEGER,
    "isManualEntry" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceBreak" (
    "id" UUID NOT NULL,
    "attendanceId" UUID NOT NULL,
    "type" "BreakType" NOT NULL,
    "breakOutAt" TIMESTAMP(3) NOT NULL,
    "breakInAt" TIMESTAMP(3),
    "durationMinutes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceBreak_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceFlag" (
    "id" UUID NOT NULL,
    "attendanceId" UUID NOT NULL,
    "type" "AttendanceFlagType" NOT NULL,
    "detail" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRequest" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "attendanceId" UUID,
    "workDate" DATE NOT NULL,
    "type" "AttendanceRequestType" NOT NULL,
    "requestedCheckInAt" TIMESTAMP(3),
    "requestedCheckOutAt" TIMESTAMP(3),
    "requestedBreakOutAt" TIMESTAMP(3),
    "requestedBreakInAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByAdminId" UUID,
    "decisionAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "type" "LeaveType" NOT NULL,
    "fromDate" DATE NOT NULL,
    "fromTime" TIME(0),
    "toDate" DATE NOT NULL,
    "toTime" TIME(0),
    "days" DECIMAL(4,2) NOT NULL,
    "calendarDays" INTEGER NOT NULL,
    "balanceAtDecision" DECIMAL(6,2),
    "approvedIntoNegativeBalance" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "medicalCertificateFileId" UUID,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByAdminId" UUID,
    "decisionAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveLedgerEntry" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "type" "LeaveType" NOT NULL DEFAULT 'CASUAL',
    "entryType" "LeaveLedgerEntryType" NOT NULL,
    "amount" DECIMAL(6,2) NOT NULL,
    "periodMonth" DATE,
    "leaveRequestId" UUID,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionRequest" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TIME(0) NOT NULL,
    "endTime" TIME(0) NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByAdminId" UUID,
    "decisionAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WfhRequest" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "fromDate" DATE NOT NULL,
    "toDate" DATE NOT NULL,
    "reason" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByAdminId" UUID,
    "decisionAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WfhRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "startDate" DATE,
    "dueDate" DATE,
    "completedAt" TIMESTAMP(3),
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subtask" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subtask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskTimeEntry" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "workDate" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskTimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskReview" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "feedback" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Query" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isConfidential" BOOLEAN NOT NULL DEFAULT false,
    "status" "QueryStatus" NOT NULL DEFAULT 'PENDING',
    "departmentIdSnapshot" UUID,
    "departmentNameSnapshot" TEXT,
    "handlingAdminId" UUID,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Query_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QueryMessage" (
    "id" UUID NOT NULL,
    "queryId" UUID NOT NULL,
    "authorType" "ActorType" NOT NULL,
    "authorAdminId" UUID,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QueryMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QueryReopenRequest" (
    "id" UUID NOT NULL,
    "queryId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "QueryReopenStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByAdminId" UUID,
    "decisionAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QueryReopenRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkWeekRule" (
    "id" UUID NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "isWorkingDay" BOOLEAN NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkWeekRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkingDayException" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "type" "WorkingDayExceptionType" NOT NULL,
    "isWorkingDay" BOOLEAN NOT NULL,
    "reason" TEXT,
    "createdByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkingDayException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarEvent" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "type" "CalendarEventType" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "description" TEXT,
    "createdByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "recipientType" "ActorType" NOT NULL,
    "employeeId" UUID,
    "adminId" UUID,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "payload" JSONB,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceToken" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeviceToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileObject" (
    "id" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "visibility" "FileVisibility" NOT NULL DEFAULT 'PRIVATE',
    "uploadedByType" "ActorType" NOT NULL,
    "uploadedById" UUID,
    "purgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FileObject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorType" "ActorType" NOT NULL,
    "actorAdminId" UUID,
    "actorNameSnapshot" TEXT,
    "actorEmailSnapshot" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "beforeData" JSONB,
    "afterData" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" UUID NOT NULL,
    "subjectType" "ActorType" NOT NULL,
    "employeeId" UUID,
    "adminId" UUID,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" UUID,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "Admin_email_key" ON "Admin"("email");

-- CreateIndex
CREATE INDEX "Admin_role_idx" ON "Admin"("role");

-- CreateIndex
CREATE INDEX "Admin_departmentId_idx" ON "Admin"("departmentId");

-- CreateIndex
CREATE INDEX "Admin_email_idx" ON "Admin"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_employeeCode_key" ON "Employee"("employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_email_key" ON "Employee"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_profileImageId_key" ON "Employee"("profileImageId");

-- CreateIndex
CREATE INDEX "Employee_status_idx" ON "Employee"("status");

-- CreateIndex
CREATE INDEX "Employee_email_idx" ON "Employee"("email");

-- CreateIndex
CREATE INDEX "Employee_employeeCode_idx" ON "Employee"("employeeCode");

-- CreateIndex
CREATE INDEX "Employee_joiningDate_idx" ON "Employee"("joiningDate");

-- CreateIndex
CREATE UNIQUE INDEX "Department_name_key" ON "Department"("name");

-- CreateIndex
CREATE INDEX "Department_status_idx" ON "Department"("status");

-- CreateIndex
CREATE INDEX "EmployeeDepartmentAssignment_employeeId_effectiveFrom_idx" ON "EmployeeDepartmentAssignment"("employeeId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "EmployeeDepartmentAssignment_departmentId_idx" ON "EmployeeDepartmentAssignment"("departmentId");

-- CreateIndex
CREATE INDEX "EmployeeDepartmentAssignment_employeeId_effectiveTo_idx" ON "EmployeeDepartmentAssignment"("employeeId", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_name_key" ON "Shift"("name");

-- CreateIndex
CREATE INDEX "Shift_isActive_idx" ON "Shift"("isActive");

-- CreateIndex
CREATE INDEX "ShiftAssignment_employeeId_effectiveFrom_idx" ON "ShiftAssignment"("employeeId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "ShiftAssignment_shiftId_idx" ON "ShiftAssignment"("shiftId");

-- CreateIndex
CREATE INDEX "OfficeLocation_isActive_idx" ON "OfficeLocation"("isActive");

-- CreateIndex
CREATE INDEX "Attendance_workDate_idx" ON "Attendance"("workDate");

-- CreateIndex
CREATE INDEX "Attendance_status_idx" ON "Attendance"("status");

-- CreateIndex
CREATE INDEX "Attendance_employeeId_workDate_idx" ON "Attendance"("employeeId", "workDate");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_employeeId_workDate_key" ON "Attendance"("employeeId", "workDate");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceBreak_attendanceId_key" ON "AttendanceBreak"("attendanceId");

-- CreateIndex
CREATE INDEX "AttendanceFlag_attendanceId_idx" ON "AttendanceFlag"("attendanceId");

-- CreateIndex
CREATE INDEX "AttendanceFlag_type_idx" ON "AttendanceFlag"("type");

-- CreateIndex
CREATE INDEX "AttendanceFlag_resolvedAt_idx" ON "AttendanceFlag"("resolvedAt");

-- CreateIndex
CREATE INDEX "AttendanceRequest_employeeId_workDate_idx" ON "AttendanceRequest"("employeeId", "workDate");

-- CreateIndex
CREATE INDEX "AttendanceRequest_status_idx" ON "AttendanceRequest"("status");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveRequest_medicalCertificateFileId_key" ON "LeaveRequest"("medicalCertificateFileId");

-- CreateIndex
CREATE INDEX "LeaveRequest_employeeId_fromDate_idx" ON "LeaveRequest"("employeeId", "fromDate");

-- CreateIndex
CREATE INDEX "LeaveRequest_status_idx" ON "LeaveRequest"("status");

-- CreateIndex
CREATE INDEX "LeaveRequest_type_idx" ON "LeaveRequest"("type");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_employeeId_type_idx" ON "LeaveLedgerEntry"("employeeId", "type");

-- CreateIndex
CREATE INDEX "LeaveLedgerEntry_createdAt_idx" ON "LeaveLedgerEntry"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveLedgerEntry_employeeId_type_entryType_periodMonth_key" ON "LeaveLedgerEntry"("employeeId", "type", "entryType", "periodMonth");

-- CreateIndex
CREATE INDEX "PermissionRequest_employeeId_date_idx" ON "PermissionRequest"("employeeId", "date");

-- CreateIndex
CREATE INDEX "PermissionRequest_status_idx" ON "PermissionRequest"("status");

-- CreateIndex
CREATE INDEX "WfhRequest_employeeId_fromDate_idx" ON "WfhRequest"("employeeId", "fromDate");

-- CreateIndex
CREATE INDEX "WfhRequest_status_idx" ON "WfhRequest"("status");

-- CreateIndex
CREATE INDEX "Task_employeeId_createdAt_idx" ON "Task"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "Task_status_idx" ON "Task"("status");

-- CreateIndex
CREATE INDEX "Task_isLocked_idx" ON "Task"("isLocked");

-- CreateIndex
CREATE INDEX "Subtask_taskId_idx" ON "Subtask"("taskId");

-- CreateIndex
CREATE INDEX "TaskTimeEntry_taskId_workDate_idx" ON "TaskTimeEntry"("taskId", "workDate");

-- CreateIndex
CREATE INDEX "TaskReview_taskId_idx" ON "TaskReview"("taskId");

-- CreateIndex
CREATE INDEX "Query_employeeId_idx" ON "Query"("employeeId");

-- CreateIndex
CREATE INDEX "Query_status_idx" ON "Query"("status");

-- CreateIndex
CREATE INDEX "Query_isConfidential_idx" ON "Query"("isConfidential");

-- CreateIndex
CREATE INDEX "Query_departmentIdSnapshot_isConfidential_idx" ON "Query"("departmentIdSnapshot", "isConfidential");

-- CreateIndex
CREATE INDEX "Query_createdAt_idx" ON "Query"("createdAt");

-- CreateIndex
CREATE INDEX "QueryMessage_queryId_createdAt_idx" ON "QueryMessage"("queryId", "createdAt");

-- CreateIndex
CREATE INDEX "QueryReopenRequest_queryId_idx" ON "QueryReopenRequest"("queryId");

-- CreateIndex
CREATE INDEX "QueryReopenRequest_status_idx" ON "QueryReopenRequest"("status");

-- CreateIndex
CREATE INDEX "WorkWeekRule_dayOfWeek_effectiveFrom_idx" ON "WorkWeekRule"("dayOfWeek", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "WorkingDayException_date_key" ON "WorkingDayException"("date");

-- CreateIndex
CREATE INDEX "WorkingDayException_date_idx" ON "WorkingDayException"("date");

-- CreateIndex
CREATE INDEX "WorkingDayException_type_idx" ON "WorkingDayException"("type");

-- CreateIndex
CREATE INDEX "CalendarEvent_startDate_endDate_idx" ON "CalendarEvent"("startDate", "endDate");

-- CreateIndex
CREATE INDEX "CalendarEvent_type_idx" ON "CalendarEvent"("type");

-- CreateIndex
CREATE INDEX "Notification_employeeId_createdAt_idx" ON "Notification"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_adminId_createdAt_idx" ON "Notification"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_employeeId_readAt_idx" ON "Notification"("employeeId", "readAt");

-- CreateIndex
CREATE INDEX "Notification_adminId_readAt_idx" ON "Notification"("adminId", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceToken_token_key" ON "DeviceToken"("token");

-- CreateIndex
CREATE INDEX "DeviceToken_employeeId_idx" ON "DeviceToken"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "FileObject_storageKey_key" ON "FileObject"("storageKey");

-- CreateIndex
CREATE INDEX "FileObject_visibility_idx" ON "FileObject"("visibility");

-- CreateIndex
CREATE INDEX "FileObject_purgedAt_createdAt_idx" ON "FileObject"("purgedAt", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_actorAdminId_idx" ON "AuditLog"("actorAdminId");

-- CreateIndex
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshToken_employeeId_revokedAt_idx" ON "RefreshToken"("employeeId", "revokedAt");

-- CreateIndex
CREATE INDEX "RefreshToken_adminId_revokedAt_idx" ON "RefreshToken"("adminId", "revokedAt");

-- CreateIndex
CREATE INDEX "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "Admin" ADD CONSTRAINT "Admin_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_profileImageId_fkey" FOREIGN KEY ("profileImageId") REFERENCES "FileObject"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDepartmentAssignment" ADD CONSTRAINT "EmployeeDepartmentAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDepartmentAssignment" ADD CONSTRAINT "EmployeeDepartmentAssignment_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftAssignment" ADD CONSTRAINT "ShiftAssignment_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_officeLocationId_fkey" FOREIGN KEY ("officeLocationId") REFERENCES "OfficeLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceBreak" ADD CONSTRAINT "AttendanceBreak_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceFlag" ADD CONSTRAINT "AttendanceFlag_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRequest" ADD CONSTRAINT "AttendanceRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRequest" ADD CONSTRAINT "AttendanceRequest_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRequest" ADD CONSTRAINT "AttendanceRequest_reviewedByAdminId_fkey" FOREIGN KEY ("reviewedByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_reviewedByAdminId_fkey" FOREIGN KEY ("reviewedByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_medicalCertificateFileId_fkey" FOREIGN KEY ("medicalCertificateFileId") REFERENCES "FileObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveLedgerEntry" ADD CONSTRAINT "LeaveLedgerEntry_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "LeaveRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionRequest" ADD CONSTRAINT "PermissionRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionRequest" ADD CONSTRAINT "PermissionRequest_reviewedByAdminId_fkey" FOREIGN KEY ("reviewedByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WfhRequest" ADD CONSTRAINT "WfhRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WfhRequest" ADD CONSTRAINT "WfhRequest_reviewedByAdminId_fkey" FOREIGN KEY ("reviewedByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subtask" ADD CONSTRAINT "Subtask_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTimeEntry" ADD CONSTRAINT "TaskTimeEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskReview" ADD CONSTRAINT "TaskReview_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskReview" ADD CONSTRAINT "TaskReview_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Query" ADD CONSTRAINT "Query_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Query" ADD CONSTRAINT "Query_handlingAdminId_fkey" FOREIGN KEY ("handlingAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueryMessage" ADD CONSTRAINT "QueryMessage_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "Query"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueryMessage" ADD CONSTRAINT "QueryMessage_authorAdminId_fkey" FOREIGN KEY ("authorAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueryReopenRequest" ADD CONSTRAINT "QueryReopenRequest_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "Query"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueryReopenRequest" ADD CONSTRAINT "QueryReopenRequest_reviewedByAdminId_fkey" FOREIGN KEY ("reviewedByAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Admin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceToken" ADD CONSTRAINT "DeviceToken_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorAdminId_fkey" FOREIGN KEY ("actorAdminId") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- Invariants Prisma cannot express (docs/TECHNICAL_DESIGN.md §4).
-- These are part of the data model, not optional hardening: several of them
-- are the only thing enforcing a confirmed business rule.
-- ===========================================================================

-- One open department assignment per employee (PRD §21).
CREATE UNIQUE INDEX "employee_open_department_idx"
  ON "EmployeeDepartmentAssignment"("employeeId")
  WHERE "effectiveTo" IS NULL;

-- Exactly one active office location (PRD §31).
CREATE UNIQUE INDEX "office_location_single_active_idx"
  ON "OfficeLocation"(("isActive")) WHERE "isActive";

-- One open baseline rule per weekday (D13).
CREATE UNIQUE INDEX "work_week_rule_open_idx"
  ON "WorkWeekRule"("dayOfWeek") WHERE "effectiveTo" IS NULL;

-- A Department Admin must have a department; other roles must not (PRD §24).
ALTER TABLE "Admin" ADD CONSTRAINT "admin_department_scope_chk" CHECK (
  ("role" = 'DEPARTMENT_ADMIN' AND "departmentId" IS NOT NULL) OR
  ("role" <> 'DEPARTMENT_ADMIN' AND "departmentId" IS NULL)
);

-- Shift times are wall-clock minutes.
ALTER TABLE "Shift" ADD CONSTRAINT "shift_minute_range_chk"
  CHECK ("startMinute" BETWEEN 0 AND 1439 AND "endMinute" BETWEEN 0 AND 1439);

-- Date ranges point forward.
ALTER TABLE "WfhRequest" ADD CONSTRAINT "wfh_date_order_chk"
  CHECK ("toDate" >= "fromDate");
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "leave_date_order_chk"
  CHECK ("toDate" >= "fromDate");

-- Sick leave over one day requires a certificate (PRD §57). Belt and braces:
-- the service layer checks this too, but the constraint means no code path --
-- migration, script, or bug -- can create a non-compliant row.
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "sick_leave_certificate_chk" CHECK (
  NOT ("type" = 'SICK' AND "days" > 1 AND "medicalCertificateFileId" IS NULL)
);

-- Working-day exception type and its boolean must agree (D14).
ALTER TABLE "WorkingDayException" ADD CONSTRAINT "working_day_exception_chk" CHECK (
  ("type" = 'COMPENSATORY_WORKING_DAY' AND "isWorkingDay" = true) OR
  ("type" <> 'COMPENSATORY_WORKING_DAY' AND "isWorkingDay" = false)
);

-- A refresh token belongs to exactly one subject (D17).
ALTER TABLE "RefreshToken" ADD CONSTRAINT "refresh_token_subject_chk" CHECK (
  ("subjectType" = 'EMPLOYEE' AND "employeeId" IS NOT NULL AND "adminId" IS NULL) OR
  ("subjectType" = 'ADMIN'    AND "adminId"    IS NOT NULL AND "employeeId" IS NULL)
);

-- A notification belongs to exactly one recipient (D32).
ALTER TABLE "Notification" ADD CONSTRAINT "notification_recipient_chk" CHECK (
  ("recipientType" = 'EMPLOYEE' AND "employeeId" IS NOT NULL AND "adminId" IS NULL) OR
  ("recipientType" = 'ADMIN'    AND "adminId"    IS NOT NULL AND "employeeId" IS NULL)
);

-- employeeCode is DEN-#### and is never reused, including after a permanent
-- deletion (D27). Sequences do not roll back, so a deleted employee's number
-- is simply never issued again.
CREATE SEQUENCE "employee_code_seq" START 1;
