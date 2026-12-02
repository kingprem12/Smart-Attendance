-- AlterTable
ALTER TABLE "Payslip" ADD COLUMN     "absentDays" DECIMAL(5,2),
ADD COLUMN     "grossYearToDate" DECIMAL(12,2),
ADD COLUMN     "lossOfPayDays" DECIMAL(5,2),
ADD COLUMN     "paymentDays" DECIMAL(5,2),
ADD COLUMN     "unmarkedDays" DECIMAL(5,2),
ADD COLUMN     "workingDays" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "PayslipLine" ADD COLUMN     "yearToDate" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "PayslipLeaveLine" (
    "id" UUID NOT NULL,
    "payslipId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "allocated" DECIMAL(6,2) NOT NULL,
    "used" DECIMAL(6,2) NOT NULL,
    "balance" DECIMAL(6,2) NOT NULL,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PayslipLeaveLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayslipLeaveLine_payslipId_idx" ON "PayslipLeaveLine"("payslipId");

-- AddForeignKey
ALTER TABLE "PayslipLeaveLine" ADD CONSTRAINT "PayslipLeaveLine_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
