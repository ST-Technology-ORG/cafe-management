-- AlterTable
ALTER TABLE "Plan" ADD COLUMN     "withoutFeatures" TEXT[] DEFAULT ARRAY[]::TEXT[];
