-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AttendanceFlagType" ADD VALUE 'CHECK_OUT_OFF_OFFICE_NETWORK';
ALTER TYPE "AttendanceFlagType" ADD VALUE 'SUSPICIOUS_LOCATION';

-- AlterTable
ALTER TABLE "Attendance" ADD COLUMN     "checkInIpAddress" TEXT,
ADD COLUMN     "checkOutIpAddress" TEXT;
