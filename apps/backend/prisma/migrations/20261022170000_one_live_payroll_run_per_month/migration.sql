-- One LIVE payroll run per month, enforced by the database.
--
-- The service already refused a second run, but that check and the insert were
-- two statements: two requests arriving together — an impatient double-click on
-- "Open the run" is enough — could both pass the check and both insert, and the
-- month would hold two runs. Being paid twice for one month is the expensive
-- failure in a payroll module, so the rule belongs where it cannot be raced.
--
-- A partial index, because a CANCELLED run must leave the month free:
-- abandoning an attempt is not the same as having paid. Prisma's schema
-- language cannot express a WHERE clause on an index, which is why this
-- migration is written by hand and `PayrollRun.month` carries only a plain
-- index in schema.prisma.
CREATE UNIQUE INDEX "PayrollRun_one_live_per_month"
  ON "PayrollRun" ("month")
  WHERE "status" <> 'CANCELLED';
