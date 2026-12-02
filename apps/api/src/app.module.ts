import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { BudgetsModule } from './budgets/budgets.module';
import { HealthController } from './health.controller';
// Выписки банков (HTTP) и импорт таблицы (серверная команда).
import { ImportModule } from './import/import.module';
import { PrismaModule } from './prisma.module';
// Выгрузка операций в Google Таблицу пользователя.
import { SheetSyncModule } from './sheet-sync/sheet-sync.module';

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 300 }],
      // В e2e-тестах лимиты мешают; отдельный тест включает их обратно.
      skipIf: () => process.env.THROTTLE_OFF === '1',
    }),
    PrismaModule,
    AuthModule,
    BudgetsModule,
    ImportModule,
    SheetSyncModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
