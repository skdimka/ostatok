-- CreateTable
CREATE TABLE "SheetSync" (
    "budgetId" UUID NOT NULL,
    "url" TEXT,
    "secret" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "lastOkAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SheetSync_pkey" PRIMARY KEY ("budgetId")
);

-- CreateTable
CREATE TABLE "SheetSyncJob" (
    "id" BIGSERIAL NOT NULL,
    "budgetId" UUID NOT NULL,
    "transactionId" UUID NOT NULL,
    "old" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SheetSyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SheetSyncJob_nextAt_idx" ON "SheetSyncJob"("nextAt");

-- AddForeignKey
ALTER TABLE "SheetSync" ADD CONSTRAINT "SheetSync_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SheetSyncJob" ADD CONSTRAINT "SheetSyncJob_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "Budget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Любое изменение операции → задача синхронизации, если у бюджета включена таблица.
CREATE FUNCTION sheet_sync_enqueue() RETURNS trigger AS $$
DECLARE
  b uuid := COALESCE(NEW."budgetId", OLD."budgetId");
  t uuid := COALESCE(NEW.id, OLD.id);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "SheetSync" s WHERE s."budgetId" = b AND s.enabled) THEN
    RETURN NULL;
  END IF;
  -- Переводы между своими счетами в таблицу не пишем
  IF COALESCE(NEW."transferId", OLD."transferId") IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.date = OLD.date AND NEW.amount = OLD.amount
     AND NEW."categoryId" IS NOT DISTINCT FROM OLD."categoryId"
     AND NEW."articleId" IS NOT DISTINCT FROM OLD."articleId"
     AND NEW."incomeTypeId" IS NOT DISTINCT FROM OLD."incomeTypeId"
     AND NEW.comment IS NOT DISTINCT FROM OLD.comment
     AND NEW."deletedAt" IS NOT DISTINCT FROM OLD."deletedAt" THEN
    RETURN NULL;
  END IF;
  INSERT INTO "SheetSyncJob" ("budgetId", "transactionId", "old")
  VALUES (
    b, t,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE jsonb_build_object(
      'date', OLD.date, 'amount', OLD.amount, 'categoryId', OLD."categoryId",
      'articleId', OLD."articleId", 'incomeTypeId', OLD."incomeTypeId",
      'deleted', OLD."deletedAt" IS NOT NULL
    ) END
  );
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER transaction_sheet_sync
AFTER INSERT OR UPDATE OR DELETE ON "Transaction"
FOR EACH ROW EXECUTE FUNCTION sheet_sync_enqueue();
