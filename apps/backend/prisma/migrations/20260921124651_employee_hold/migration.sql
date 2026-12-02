-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "expectedReturnOn" DATE,
ADD COLUMN     "heldAt" TIMESTAMP(3),
ADD COLUMN     "holdReason" TEXT;
