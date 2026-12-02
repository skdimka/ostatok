-- CreateEnum
CREATE TYPE "GoalKind" AS ENUM ('goal', 'jar', 'debt');

-- CreateTable
CREATE TABLE "Goal" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "kind" "GoalKind" NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "target" BIGINT,
    "deadline" DATE,
    "accountId" UUID,
    "categoryId" UUID,
    "articleId" UUID,
    "spendCategoryId" UUID,
    "spendArticleId" UUID,
    "startedAt" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Goal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Goal_budgetId_idx" ON "Goal"("budgetId");

-- AddForeignKey
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
