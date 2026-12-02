-- CreateEnum
CREATE TYPE "PayrollFrequency" AS ENUM ('MONTHLY');

-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'REVIEWED', 'APPROVED', 'PAID', 'CANCELLED');

-- AlterTable
ALTER TABLE "EmployeeSalary" ADD COLUMN     "structureId" UUID;

-- AlterTable
ALTER TABLE "PayComponent" ADD COLUMN     "accountId" UUID;

-- AlterTable
ALTER TABLE "Payslip" ADD COLUMN     "journalEntryReference" TEXT,
ADD COLUMN     "payrollRunReference" TEXT;

-- CreateTable
CREATE TABLE "SalaryStructure" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "appliesTo" "PayComponentAudience" NOT NULL DEFAULT 'ALL',
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalaryStructure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryStructureLine" (
    "id" UUID NOT NULL,
    "structureId" UUID NOT NULL,
    "componentId" UUID NOT NULL,
    "calculation" "PayComponentCalculation" NOT NULL DEFAULT 'FIXED',
    "value" DECIMAL(12,2) NOT NULL,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SalaryStructureLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeSalaryLine" (
    "id" UUID NOT NULL,
    "employeeSalaryId" UUID NOT NULL,
    "componentId" UUID,
    "name" TEXT NOT NULL,
    "type" "PayComponentType" NOT NULL,
    "calculation" "PayComponentCalculation" NOT NULL DEFAULT 'FIXED',
    "value" DECIMAL(12,2) NOT NULL,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EmployeeSalaryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollAccount" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "frequency" "PayrollFrequency" NOT NULL DEFAULT 'MONTHLY',
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "workingDays" DECIMAL(5,2) NOT NULL,
    "payDate" DATE NOT NULL,
    "note" TEXT,
    "totalGross" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalLop" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalNet" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "preparedByAdminId" UUID,
    "reviewedByAdminId" UUID,
    "reviewedAt" TIMESTAMP(3),
    "approvedByAdminId" UUID,
    "approvedAt" TIMESTAMP(3),
    "paidByAdminId" UUID,
    "paidAt" TIMESTAMP(3),
    "cancelledByAdminId" UUID,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "needsReapproval" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRunLine" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "employeeCodeSnapshot" TEXT NOT NULL,
    "employeeNameSnapshot" TEXT NOT NULL,
    "employeeTypeSnapshot" "EmployeeType" NOT NULL,
    "departmentSnapshot" TEXT,
    "designationSnapshot" TEXT,
    "workingDays" DECIMAL(5,2) NOT NULL,
    "workedDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "paidLeaveDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "lopDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "absentDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "unmarkedDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "payableDays" DECIMAL(5,2) NOT NULL,
    "overriddenFields" TEXT[],
    "monthlyGross" DECIMAL(12,2) NOT NULL,
    "grossEarnings" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lopAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "otherDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalDeductions" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "netPay" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "validationCodes" TEXT[],
    "isExcluded" BOOLEAN NOT NULL DEFAULT false,
    "excludeReason" TEXT,
    "payslipId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollRunLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRunLineComponent" (
    "id" UUID NOT NULL,
    "runLineId" UUID NOT NULL,
    "componentId" UUID,
    "name" TEXT NOT NULL,
    "type" "PayComponentType" NOT NULL,
    "calculation" "PayComponentCalculation" NOT NULL DEFAULT 'FIXED',
    "value" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "isOverridden" BOOLEAN NOT NULL DEFAULT false,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PayrollRunLineComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollOverride" (
    "id" UUID NOT NULL,
    "runLineId" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "previousValue" TEXT NOT NULL,
    "newValue" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "changedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "runId" UUID NOT NULL,
    "entryDate" DATE NOT NULL,
    "narration" TEXT,
    "totalDebit" DECIMAL(14,2) NOT NULL,
    "totalCredit" DECIMAL(14,2) NOT NULL,
    "createdByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntryLine" (
    "id" UUID NOT NULL,
    "journalEntryId" UUID NOT NULL,
    "accountName" TEXT NOT NULL,
    "accountCode" TEXT,
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "description" TEXT,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "JournalEntryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EpfForm11" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "wasEpfMember" BOOLEAN NOT NULL DEFAULT false,
    "wasPensionMember" BOOLEAN NOT NULL DEFAULT false,
    "uan" TEXT,
    "previousPfNumber" TEXT,
    "previousPensionNumber" TEXT,
    "dateOfExitPrevious" DATE,
    "isInternationalWorker" BOOLEAN NOT NULL DEFAULT false,
    "passportNumber" TEXT,
    "passportValidFrom" DATE,
    "passportValidTo" DATE,
    "declaredOn" DATE,
    "note" TEXT,
    "documentFileId" UUID,
    "recordedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EpfForm11_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalaryStructure_name_key" ON "SalaryStructure"("name");

-- CreateIndex
CREATE INDEX "SalaryStructure_isActive_name_idx" ON "SalaryStructure"("isActive", "name");

-- CreateIndex
CREATE INDEX "SalaryStructureLine_structureId_displayOrder_idx" ON "SalaryStructureLine"("structureId", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryStructureLine_structureId_componentId_key" ON "SalaryStructureLine"("structureId", "componentId");

-- CreateIndex
CREATE INDEX "EmployeeSalaryLine_employeeSalaryId_displayOrder_idx" ON "EmployeeSalaryLine"("employeeSalaryId", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollAccount_name_key" ON "PayrollAccount"("name");

-- CreateIndex
CREATE INDEX "PayrollAccount_isActive_name_idx" ON "PayrollAccount"("isActive", "name");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_reference_key" ON "PayrollRun"("reference");

-- CreateIndex
CREATE INDEX "PayrollRun_month_status_idx" ON "PayrollRun"("month", "status");

-- CreateIndex
CREATE INDEX "PayrollRun_status_idx" ON "PayrollRun"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRunLine_payslipId_key" ON "PayrollRunLine"("payslipId");

-- CreateIndex
CREATE INDEX "PayrollRunLine_runId_idx" ON "PayrollRunLine"("runId");

-- CreateIndex
CREATE INDEX "PayrollRunLine_employeeId_idx" ON "PayrollRunLine"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRunLine_runId_employeeId_key" ON "PayrollRunLine"("runId", "employeeId");

-- CreateIndex
CREATE INDEX "PayrollRunLineComponent_runLineId_displayOrder_idx" ON "PayrollRunLineComponent"("runLineId", "displayOrder");

-- CreateIndex
CREATE INDEX "PayrollOverride_runLineId_createdAt_idx" ON "PayrollOverride"("runLineId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_reference_key" ON "JournalEntry"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_runId_key" ON "JournalEntry"("runId");

-- CreateIndex
CREATE INDEX "JournalEntryLine_journalEntryId_displayOrder_idx" ON "JournalEntryLine"("journalEntryId", "displayOrder");

-- CreateIndex
CREATE UNIQUE INDEX "EpfForm11_employeeId_key" ON "EpfForm11"("employeeId");

-- AddForeignKey
ALTER TABLE "PayComponent" ADD CONSTRAINT "PayComponent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PayrollAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSalary" ADD CONSTRAINT "EmployeeSalary_structureId_fkey" FOREIGN KEY ("structureId") REFERENCES "SalaryStructure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryStructureLine" ADD CONSTRAINT "SalaryStructureLine_structureId_fkey" FOREIGN KEY ("structureId") REFERENCES "SalaryStructure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryStructureLine" ADD CONSTRAINT "SalaryStructureLine_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "PayComponent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSalaryLine" ADD CONSTRAINT "EmployeeSalaryLine_employeeSalaryId_fkey" FOREIGN KEY ("employeeSalaryId") REFERENCES "EmployeeSalary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSalaryLine" ADD CONSTRAINT "EmployeeSalaryLine_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "PayComponent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRunLine" ADD CONSTRAINT "PayrollRunLine_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRunLine" ADD CONSTRAINT "PayrollRunLine_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRunLine" ADD CONSTRAINT "PayrollRunLine_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRunLineComponent" ADD CONSTRAINT "PayrollRunLineComponent_runLineId_fkey" FOREIGN KEY ("runLineId") REFERENCES "PayrollRunLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollRunLineComponent" ADD CONSTRAINT "PayrollRunLineComponent_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "PayComponent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollOverride" ADD CONSTRAINT "PayrollOverride_runLineId_fkey" FOREIGN KEY ("runLineId") REFERENCES "PayrollRunLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayrollRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EpfForm11" ADD CONSTRAINT "EpfForm11_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
