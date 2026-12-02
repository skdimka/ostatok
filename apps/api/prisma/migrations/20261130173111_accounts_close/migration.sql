-- CreateEnum
CREATE TYPE "ReconciliationMethod" AS ENUM ('manual', 'operations', 'skip');

-- DropIndex
DROP INDEX "PlanItem_budget_period_category_article_key";

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "transferId" UUID;

-- CreateTable
CREATE TABLE "Reconciliation" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "periodKey" DATE,
    "method" "ReconciliationMethod" NOT NULL,
    "expected" BIGINT NOT NULL,
    "actual" BIGINT,
    "adjustmentTransactionId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reconciliation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeriodClose" (
    "budgetId" UUID NOT NULL,
    "periodKey" DATE NOT NULL,
    "income" BIGINT NOT NULL,
    "expense" BIGINT NOT NULL,
    "money" BIGINT NOT NULL,
    "carried" BIGINT NOT NULL,
    "saved" BIGINT NOT NULL DEFAULT 0,
    "carry" JSONB NOT NULL,
    "closedById" UUID NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PeriodClose_pkey" PRIMARY KEY ("budgetId","periodKey")
);

-- CreateIndex
CREATE INDEX "Reconciliation_accountId_createdAt_idx" ON "Reconciliation"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "Transaction_transferId_idx" ON "Transaction"("transferId");

-- AddForeignKey
ALTER TABLE "Reconciliation" ADD CONSTRAINT "Reconciliation_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reconciliation" ADD CONSTRAINT "Reconciliation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeriodClose" ADD CONSTRAINT "PeriodClose_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Перевод: две строки с общим transferId, без категории и типа дохода.
ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_kind_check";
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_kind_check" CHECK (
  ("transferId" IS NULL AND "amount" < 0 AND "categoryId" IS NOT NULL AND "incomeTypeId" IS NULL)
  OR ("transferId" IS NULL AND "amount" > 0 AND "incomeTypeId" IS NOT NULL AND "categoryId" IS NULL)
  OR ("transferId" IS NOT NULL AND "amount" <> 0 AND "categoryId" IS NULL AND "incomeTypeId" IS NULL AND "articleId" IS NULL)
);
