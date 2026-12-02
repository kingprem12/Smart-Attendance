-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "bloodGroup" TEXT;

-- Only the eight ABO/Rh types, enforced in the database rather than only in
-- Zod: this is the field somebody reads in an emergency, and a typo in it is
-- worse than a blank. Prisma cannot express a CHECK, so it lives here.
ALTER TABLE "Employee"
  ADD CONSTRAINT employee_blood_group_chk
  CHECK ("bloodGroup" IS NULL OR "bloodGroup" IN
    ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'));
