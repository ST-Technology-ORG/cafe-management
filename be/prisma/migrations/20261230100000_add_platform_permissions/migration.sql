-- AlterTable
ALTER TABLE "User" ADD COLUMN     "platformPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Support admins keep what they could do so far.
UPDATE "User" SET "platformPermissions" = ARRAY['support'] WHERE "platformRole" = 'SUPPORT';
