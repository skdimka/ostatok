import { Module } from '@nestjs/common';
import { BudgetsModule } from '../budgets/budgets.module';
import { PrismaModule } from '../prisma.module';
import { ImportService } from './import.service';
import { StatementsController } from './statements.controller';
import { StatementsService } from './statements.service';
import { UnsortedService } from './unsorted.service';

@Module({
  imports: [PrismaModule, BudgetsModule],
  controllers: [StatementsController],
  providers: [ImportService, StatementsService, UnsortedService],
})
export class ImportModule {}
