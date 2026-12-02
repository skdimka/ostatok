-- CreateEnum
CREATE TYPE "BudgetKind" AS ENUM ('personal', 'shared');

-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('owner', 'editor', 'viewer');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('card', 'cash', 'savings', 'credit');

-- CreateEnum
CREATE TYPE "ScheduleKind" AS ENUM ('monthly', 'semiMonthly', 'calendarMonth');

-- CreateEnum
CREATE TYPE "PaydayShift" AS ENUM ('before', 'after', 'none');

-- CreateEnum
CREATE TYPE "TransactionSource" AS ENUM ('manual', 'statement', 'reconciliation', 'import');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Budget" (
    "id" UUID NOT NULL,
    "kind" "BudgetKind" NOT NULL DEFAULT 'personal',
    "name" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'RUB',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Budget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BudgetMember" (
    "budgetId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "MemberRole" NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BudgetMember_pkey" PRIMARY KEY ("budgetId","userId")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'RUB',
    "initialBalance" BIGINT NOT NULL DEFAULT 0,
    "initialDate" DATE NOT NULL,
    "includeInRemainder" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "payOrder" INTEGER NOT NULL,
    "carryOver" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Article" (
    "id" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "Article_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncomeType" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "guaranteed" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "IncomeType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeriodScheduleVersion" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "kind" "ScheduleKind" NOT NULL,
    "day1" INTEGER,
    "day2" INTEGER,
    "shift" "PaydayShift" NOT NULL DEFAULT 'before',
    "calendar" TEXT NOT NULL DEFAULT 'RU',
    "effectiveFrom" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PeriodScheduleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeriodOverride" (
    "budgetId" UUID NOT NULL,
    "nominalDate" DATE NOT NULL,
    "actualDate" DATE NOT NULL,

    CONSTRAINT "PeriodOverride_pkey" PRIMARY KEY ("budgetId","nominalDate")
);

-- CreateTable
CREATE TABLE "Holiday" (
    "calendar" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "isWorkday" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Holiday_pkey" PRIMARY KEY ("calendar","date")
);

-- CreateTable
CREATE TABLE "PlanItem" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "periodKey" DATE NOT NULL,
    "categoryId" UUID NOT NULL,
    "articleId" UUID,
    "amount" BIGINT NOT NULL,
    "carriedOver" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "PlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncomePlanItem" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "periodKey" DATE NOT NULL,
    "incomeTypeId" UUID NOT NULL,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "IncomePlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transaction" (
    "id" UUID NOT NULL,
    "budgetId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "categoryId" UUID,
    "articleId" UUID,
    "incomeTypeId" UUID,
    "comment" TEXT,
    "source" "TransactionSource" NOT NULL DEFAULT 'manual',
    "authorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_refreshTokenHash_key" ON "Session"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "BudgetMember_userId_idx" ON "BudgetMember"("userId");

-- CreateIndex
CREATE INDEX "Account_budgetId_idx" ON "Account"("budgetId");

-- CreateIndex
CREATE INDEX "Category_budgetId_payOrder_idx" ON "Category"("budgetId", "payOrder");

-- CreateIndex
CREATE INDEX "Article_categoryId_idx" ON "Article"("categoryId");

-- CreateIndex
CREATE INDEX "IncomeType_budgetId_idx" ON "IncomeType"("budgetId");

-- CreateIndex
CREATE UNIQUE INDEX "PeriodScheduleVersion_budgetId_effectiveFrom_key" ON "PeriodScheduleVersion"("budgetId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "PlanItem_budgetId_periodKey_idx" ON "PlanItem"("budgetId", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "IncomePlanItem_budgetId_periodKey_incomeTypeId_key" ON "IncomePlanItem"("budgetId", "periodKey", "incomeTypeId");

-- CreateIndex
CREATE INDEX "Transaction_budgetId_date_idx" ON "Transaction"("budgetId", "date");

-- CreateIndex
CREATE INDEX "Transaction_budgetId_updatedAt_idx" ON "Transaction"("budgetId", "updatedAt");

-- CreateIndex
CREATE INDEX "Transaction_accountId_idx" ON "Transaction"("accountId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetMember" ADD CONSTRAINT "BudgetMember_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetMember" ADD CONSTRAINT "BudgetMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Article" ADD CONSTRAINT "Article_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncomeType" ADD CONSTRAINT "IncomeType_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeriodScheduleVersion" ADD CONSTRAINT "PeriodScheduleVersion_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeriodOverride" ADD CONSTRAINT "PeriodOverride_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncomePlanItem" ADD CONSTRAINT "IncomePlanItem_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncomePlanItem" ADD CONSTRAINT "IncomePlanItem_incomeTypeId_fkey" FOREIGN KEY ("incomeTypeId") REFERENCES "IncomeType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_incomeTypeId_fkey" FOREIGN KEY ("incomeTypeId") REFERENCES "IncomeType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Добавлено вручную: то, что не выражается в schema.prisma ───

-- Одна строка плана на (период, категория, статья); статья может быть NULL (план на всю категорию).
CREATE UNIQUE INDEX "PlanItem_budget_period_category_article_key"
  ON "PlanItem" ("budgetId", "periodKey", "categoryId", "articleId") NULLS NOT DISTINCT;

-- Операция — либо расход (amount < 0, категория), либо доход (amount > 0, тип дохода).
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_kind_check" CHECK (
  ("amount" < 0 AND "categoryId" IS NOT NULL AND "incomeTypeId" IS NULL)
  OR ("amount" > 0 AND "incomeTypeId" IS NOT NULL AND "categoryId" IS NULL)
);

-- Дни выплат соответствуют виду графика.
ALTER TABLE "PeriodScheduleVersion" ADD CONSTRAINT "PeriodScheduleVersion_days_check" CHECK (
  ("kind" = 'monthly' AND "day1" BETWEEN 1 AND 31 AND "day2" IS NULL)
  OR ("kind" = 'semiMonthly' AND "day1" BETWEEN 1 AND 31 AND "day2" BETWEEN 1 AND 31 AND "day1" <> "day2")
  OR ("kind" = 'calendarMonth' AND "day1" IS NULL AND "day2" IS NULL)
);

ALTER TABLE "PlanItem" ADD CONSTRAINT "PlanItem_amount_check" CHECK ("amount" >= 0 AND "carriedOver" >= 0);
ALTER TABLE "IncomePlanItem" ADD CONSTRAINT "IncomePlanItem_amount_check" CHECK ("amount" >= 0);
