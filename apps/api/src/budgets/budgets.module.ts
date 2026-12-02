import { Module } from '@nestjs/common';
import { Clock, SystemClock } from '../common/clock';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { BudgetAccess } from './budget-access.service';
import { CategoriesController } from './categories.controller';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { CloseService } from './close.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { SharingController } from './sharing.controller';
import { SharingService } from './sharing.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';
import { ExportController } from './export.controller';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';
import { BudgetsController } from './budgets.controller';
import { PlanController } from './plan.controller';
import { PlanService } from './plan.service';
import { ScheduleService } from './schedule.service';
import { TransactionsService } from './transactions.service';

@Module({
  controllers: [
    BudgetsController,
    PlanController,
    AccountsController,
    ExportController,
    GoalsController,
    CategoriesController,
    TemplatesController,
    SharingController,
    AnalyticsController,
    ReportsController,
  ],
  providers: [
    BudgetAccess,
    ScheduleService,
    PlanService,
    TransactionsService,
    AccountsService,
    CloseService,
    GoalsService,
    TemplatesService,
    SharingService,
    AnalyticsService,
    ReportsService,
    { provide: Clock, useClass: SystemClock },
  ],
  exports: [BudgetAccess, ScheduleService],
})
export class BudgetsModule {}
