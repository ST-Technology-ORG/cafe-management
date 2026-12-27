-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "loyaltyEventId" TEXT,
ADD COLUMN     "rewardAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT,
    "userId" TEXT,
    "userName" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionChange" (
    "tenantId" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "permission" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL,

    CONSTRAINT "PermissionChange_pkey" PRIMARY KEY ("tenantId","role","permission")
);

-- CreateTable
CREATE TABLE "PrintSettings" (
    "branchId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "paperWidth" INTEGER NOT NULL DEFAULT 80,
    "billName" TEXT,
    "billAddress" TEXT,
    "billPhone" TEXT,
    "billFooter" TEXT,
    "billShowLogo" BOOLEAN NOT NULL DEFAULT false,
    "billShowCustomer" BOOLEAN NOT NULL DEFAULT true,
    "billShowQr" BOOLEAN NOT NULL DEFAULT true,
    "billAutoPrint" BOOLEAN NOT NULL DEFAULT false,
    "billCopies" INTEGER NOT NULL DEFAULT 1,
    "kotAutoPrint" BOOLEAN NOT NULL DEFAULT true,
    "kotLargeText" BOOLEAN NOT NULL DEFAULT true,
    "kotShowCustomer" BOOLEAN NOT NULL DEFAULT true,
    "kotCopies" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrintSettings_pkey" PRIMARY KEY ("branchId")
);

-- CreateTable
CREATE TABLE "LoyaltyProgram" (
    "tenantId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "stampsNeeded" INTEGER NOT NULL DEFAULT 10,
    "minSpend" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "rewardType" TEXT NOT NULL DEFAULT 'ITEM',
    "rewardValue" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "rewardItem" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoyaltyProgram_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "LoyaltyCard" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "stamps" INTEGER NOT NULL DEFAULT 0,
    "rewardsUsed" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoyaltyCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoyaltyEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "earned" INTEGER NOT NULL DEFAULT 0,
    "used" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "userId" TEXT,
    "undoneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityLog_tenantId_createdAt_idx" ON "ActivityLog"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "PrintSettings_tenantId_idx" ON "PrintSettings"("tenantId");

-- CreateIndex
CREATE INDEX "LoyaltyCard_tenantId_updatedAt_idx" ON "LoyaltyCard"("tenantId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyCard_tenantId_phone_key" ON "LoyaltyCard"("tenantId", "phone");

-- CreateIndex
CREATE INDEX "LoyaltyEvent_cardId_createdAt_idx" ON "LoyaltyEvent"("cardId", "createdAt");

-- CreateIndex
CREATE INDEX "LoyaltyEvent_tenantId_idx" ON "LoyaltyEvent"("tenantId");

-- CreateIndex
CREATE INDEX "Order_loyaltyEventId_idx" ON "Order"("loyaltyEventId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_loyaltyEventId_fkey" FOREIGN KEY ("loyaltyEventId") REFERENCES "LoyaltyEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionChange" ADD CONSTRAINT "PermissionChange_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrintSettings" ADD CONSTRAINT "PrintSettings_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrintSettings" ADD CONSTRAINT "PrintSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyProgram" ADD CONSTRAINT "LoyaltyProgram_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyCard" ADD CONSTRAINT "LoyaltyCard_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyEvent" ADD CONSTRAINT "LoyaltyEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyEvent" ADD CONSTRAINT "LoyaltyEvent_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "LoyaltyCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

