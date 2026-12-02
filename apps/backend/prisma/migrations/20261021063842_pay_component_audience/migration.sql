-- CreateEnum
CREATE TYPE "PayComponentAudience" AS ENUM ('ALL', 'EMPLOYEE', 'INTERN');

-- AlterTable
ALTER TABLE "PayComponent" ADD COLUMN     "appliesTo" "PayComponentAudience" NOT NULL DEFAULT 'ALL';
