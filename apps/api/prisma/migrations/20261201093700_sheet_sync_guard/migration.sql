-- Не ставить задачи, когда операции удаляются вместе с бюджетом.
CREATE OR REPLACE FUNCTION sheet_sync_enqueue() RETURNS trigger AS $$
DECLARE
  b uuid := COALESCE(NEW."budgetId", OLD."budgetId");
  t uuid := COALESCE(NEW.id, OLD.id);
BEGIN
  -- Бюджет удаляется каскадом — синхронизировать уже некуда
  IF NOT EXISTS (SELECT 1 FROM "Budget" WHERE id = b) THEN
    RETURN NULL;
  END IF;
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

