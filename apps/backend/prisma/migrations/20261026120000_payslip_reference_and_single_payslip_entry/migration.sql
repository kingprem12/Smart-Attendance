-- Every payslip gets a reference, and a payslip issued outside a run gets its
-- own journal entry (DENDO, 2026-10-26).
--
-- Until now an accounting entry could only be made from a payroll RUN, so a
-- payslip generated on its own — a correction, a late joiner — was money paid
-- with no accounting record at all. And it printed no reference of any kind,
-- which is what made it look half-finished beside a run's payslip.

-- 1. The payslip's own reference, e.g. PS-2026-10-004.
ALTER TABLE "Payslip" ADD COLUMN "reference" TEXT;
CREATE UNIQUE INDEX "Payslip_reference_key" ON "Payslip"("reference");

-- Backfilled by month, oldest first, so the numbering reads in the order the
-- payslips were actually created rather than by id.
WITH numbered AS (
  SELECT
    id,
    to_char("month", 'YYYY-MM') AS ym,
    row_number() OVER (PARTITION BY "month" ORDER BY "createdAt", id) AS n
  FROM "Payslip"
)
UPDATE "Payslip" p
SET "reference" = 'PS-' || numbered.ym || '-' || lpad(numbered.n::text, 3, '0')
FROM numbered
WHERE numbered.id = p.id;

-- 2. A journal entry may now book one payslip instead of a whole run.
ALTER TABLE "JournalEntry" ALTER COLUMN "runId" DROP NOT NULL;
ALTER TABLE "JournalEntry" ADD COLUMN "payslipId" UUID;
CREATE UNIQUE INDEX "JournalEntry_payslipId_key" ON "JournalEntry"("payslipId");
ALTER TABLE "JournalEntry"
  ADD CONSTRAINT "JournalEntry_payslipId_fkey"
  FOREIGN KEY ("payslipId") REFERENCES "Payslip"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactly one of the two, never both and never neither. Prisma cannot express
-- an exclusive-or, so it is written by hand and must be kept in step with the
-- comment on JournalEntry in schema.prisma.
ALTER TABLE "JournalEntry"
  ADD CONSTRAINT "JournalEntry_books_exactly_one"
  CHECK (("runId" IS NOT NULL) <> ("payslipId" IS NOT NULL));
