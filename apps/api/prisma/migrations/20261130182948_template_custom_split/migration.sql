-- AlterEnum
ALTER TYPE "MonthSplit" ADD VALUE 'custom';

-- AlterTable
ALTER TABLE "PlanTemplate" ADD COLUMN     "firstAmount" BIGINT;
