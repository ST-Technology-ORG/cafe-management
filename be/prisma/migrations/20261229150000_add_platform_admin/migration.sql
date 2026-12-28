-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN "isPlatform" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "suspendReason" TEXT,
ADD COLUMN "suspendedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PlatformActivity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "tenantId" TEXT,
    "tenantName" TEXT,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformActivity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlatformActivity_createdAt_idx" ON "PlatformActivity"("createdAt");

-- CreateIndex
CREATE INDEX "PlatformActivity_tenantId_createdAt_idx" ON "PlatformActivity"("tenantId", "createdAt");

-- Sign-up only ever made the starter plan, so there was nothing to upgrade a cafe to.
INSERT INTO "Plan" ("id", "slug", "name", "branchesLimit", "seatsLimit", "menuItemsLimit", "updatedAt")
VALUES ('7d0f7c52-54c1-4b0e-9a57-3c1f2f6f0a11', 'growth', 'Growth', 5, 30, 500, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
