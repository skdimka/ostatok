import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { PrismaModule } from '../prisma.module';
import { SheetSyncController } from './sheet-sync.controller';
import { SheetSyncService } from './sheet-sync.service';

@Module({
  imports: [PrismaModule, BudgetsModule],
  controllers: [SheetSyncController],
  providers: [SheetSyncService],
  exports: [SheetSyncService],
})
export class SheetSyncModule {}
