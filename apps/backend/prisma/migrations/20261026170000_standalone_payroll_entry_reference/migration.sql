-- A payslip issued outside a run gets its own payroll entry number
-- (DENDO, 2026-10-26), e.g. PE-2027-03-001.
--
-- Its own series rather than the PR- one: a PR- number means a monthly
-- payroll run, and putting one on a payslip that was never part of a run
-- would mislead anybody tracing it — the accountant most of all.
ALTER TABLE "Payslip" ADD COLUMN "payrollEntryReference" TEXT;
CREATE UNIQUE INDEX "Payslip_payrollEntryReference_key"
  ON "Payslip"("payrollEntryReference");

-- Backfilled for the payslips that already exist outside a run, numbered by
-- month, oldest first, so the series reads in the order they were created.
WITH numbered AS (
  SELECT
    id,
    to_char("month", 'YYYY-MM') AS ym,
    row_number() OVER (PARTITION BY "month" ORDER BY "createdAt", id) AS n
  FROM "Payslip"
  WHERE "payrollRunReference" IS NULL
)
UPDATE "Payslip" p
SET "payrollEntryReference" = 'PE-' || numbered.ym || '-' || lpad(numbered.n::text, 3, '0')
FROM numbered
WHERE numbered.id = p.id;
