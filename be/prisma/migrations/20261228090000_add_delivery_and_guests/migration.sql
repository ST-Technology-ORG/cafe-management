-- AlterEnum
ALTER TYPE "OrderType" ADD VALUE 'DELIVERY';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "deliveryAddress" TEXT,
ADD COLUMN "guestCount" INTEGER;

-- A discount the owner puts on a dish
ALTER TABLE "MenuItem" ADD COLUMN "discountPercentage" DECIMAL(5,2) NOT NULL DEFAULT 0;
