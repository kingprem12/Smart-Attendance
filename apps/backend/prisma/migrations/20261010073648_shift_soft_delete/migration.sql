-- DropIndex
DROP INDEX "Shift_name_key";

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- Deleting a shift hides it rather than removing the row, because past
-- ShiftAssignment rows reference it and PRD §49 forbids overwriting them. A
-- global unique name would then keep a deleted shift's name occupied for good,
-- so uniqueness applies only among shifts that have not been deleted — the
-- same treatment as admin_email_active_unique_idx.
CREATE UNIQUE INDEX "shift_name_live_unique_idx"
  ON "Shift"("name")
  WHERE "deletedAt" IS NULL;
