import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { reportQuerySchema } from '@ostatok/shared';
import type { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { BudgetAccess } from './budget-access.service';
import { ReportsService } from './reports.service';

@Controller('budgets/:budgetId/reports')
export class ReportsController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly reports: ReportsService,
  ) {}

  @Get()
  async get(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Query(new ZodPipe(reportQuerySchema)) q: z.output<typeof reportQuerySchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.reports.build(budgetId, q.from, q.to, q.group);
  }
}
