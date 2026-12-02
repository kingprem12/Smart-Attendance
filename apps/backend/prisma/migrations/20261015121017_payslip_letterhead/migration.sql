-- AlterTable
ALTER TABLE "Payslip" ADD COLUMN     "companyAddressSnapshot" TEXT,
ADD COLUMN     "companyNameSnapshot" TEXT NOT NULL DEFAULT 'DENDO',
ADD COLUMN     "footerNoteSnapshot" TEXT;
