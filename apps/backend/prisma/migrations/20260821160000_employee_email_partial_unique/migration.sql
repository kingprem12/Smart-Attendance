-- Termination is permanent and a rehire is a new employee record (D38).
-- A returning employee must therefore be able to reuse their work email, which
-- a global unique constraint would prevent. Uniqueness now applies only among
-- employees who have not been terminated.
DROP INDEX IF EXISTS "Employee_email_key";

CREATE UNIQUE INDEX "employee_email_active_unique_idx"
  ON "Employee"("email")
  WHERE "status" <> 'TERMINATED';
