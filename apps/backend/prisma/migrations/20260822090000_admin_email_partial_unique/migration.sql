-- Admin removal is soft (PRD §95), so a global unique constraint would keep a
-- departed admin's email address occupied permanently. Uniqueness now applies
-- only among admins who have not been removed — the same treatment employees
-- received in the employee_email_active_unique_idx migration (OQ-12).
DROP INDEX IF EXISTS "Admin_email_key";

CREATE UNIQUE INDEX "admin_email_active_unique_idx"
  ON "Admin"("email")
  WHERE "removedAt" IS NULL;
