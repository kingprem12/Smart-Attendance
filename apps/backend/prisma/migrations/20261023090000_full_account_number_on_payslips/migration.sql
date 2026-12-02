-- Payslips carry the full bank account number (DENDO, 2026-10-23).
--
-- From 2026-10-15 a payslip stored only the last four digits, on the reasoning
-- that it travels by email and a PDF hands the number to whoever opens it.
-- DENDO has decided the opposite: the full number is what the document is
-- expected to carry, and a masked one is no use to an employee checking a
-- payment against a bank statement.
--
-- New payslips are written unmasked by the application. This backfills the
-- ones already issued, which never held the full number at all — only the
-- mask — so there is nothing to un-mask and the number has to come from the
-- employee's bank details.
--
-- Two deliberate limits:
--
--  * Only rows that are actually masked are touched, so running this twice
--    changes nothing the second time.
--  * Only people who still have bank details on record can be filled in. A
--    payslip for somebody whose details were removed keeps its mask, which is
--    better than blanking a document.
--
-- The honest caveat, which DENDO accepted: this writes the CURRENT account
-- onto a past payslip. If somebody changed bank since, their old payslip will
-- show an account they were not actually paid into. DEPLOYMENT.md carries a
-- query to count those before deploying; it was zero on dev.
UPDATE "Payslip" AS p
SET "bankAccountSnapshot" = bd."accountNumber"
FROM "BankDetail" AS bd
WHERE bd."employeeId" = p."employeeId"
  AND p."bankAccountSnapshot" LIKE '%' || U&'\2022' || '%';
