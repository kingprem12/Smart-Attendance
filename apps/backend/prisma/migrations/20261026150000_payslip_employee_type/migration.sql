-- A payslip records whether the person was an employee or an intern
-- (DENDO, 2026-10-26).
--
-- What the document shows depends on it: an intern's payslip does not print
-- the journal entry number, because the accounting reference is not theirs to
-- need. Snapshotted rather than read from the employee, like every other value
-- on a payslip — somebody moving from intern to employee must not change a
-- payslip already issued.
ALTER TABLE "Payslip" ADD COLUMN "employeeTypeSnapshot" "EmployeeType";

-- Backfilled from the person as they are now. The alternative is defaulting
-- everything to EMPLOYEE, which would silently relabel every intern's payslip.
UPDATE "Payslip" p
SET "employeeTypeSnapshot" = e."type"
FROM "Employee" e
WHERE e.id = p."employeeId";

-- Anything left has no employee row at all, which the foreign key makes
-- impossible; the fallback is here so the NOT NULL below cannot fail.
UPDATE "Payslip" SET "employeeTypeSnapshot" = 'EMPLOYEE' WHERE "employeeTypeSnapshot" IS NULL;

ALTER TABLE "Payslip" ALTER COLUMN "employeeTypeSnapshot" SET NOT NULL;
ALTER TABLE "Payslip" ALTER COLUMN "employeeTypeSnapshot" SET DEFAULT 'EMPLOYEE';
