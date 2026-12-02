-- CreateTable
CREATE TABLE "EmployeeDayOff" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT,
    "grantedByAdminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeDayOff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeDayOff_date_idx" ON "EmployeeDayOff"("date");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeDayOff_employeeId_date_key" ON "EmployeeDayOff"("employeeId", "date");

-- AddForeignKey
ALTER TABLE "EmployeeDayOff" ADD CONSTRAINT "EmployeeDayOff_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
