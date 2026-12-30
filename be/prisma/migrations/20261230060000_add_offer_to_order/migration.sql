-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "offerAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "offerCode" TEXT,
ADD COLUMN     "offerId" TEXT;

-- CreateIndex
CREATE INDEX "Order_offerId_idx" ON "Order"("offerId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
