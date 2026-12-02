import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { AnalyticsService } from './analytics.service';
import { BudgetAccess } from './budget-access.service';

const querySchema = z.object({
  periods: z.coerce.number().int().min(2).max(12).default(6),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

@Controller('budgets/:budgetId/analytics')
export class AnalyticsController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly analytics: AnalyticsService,
  ) {}

  @Get()
  async get(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Query(new ZodPipe(querySchema)) q: z.output<typeof querySchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.analytics.build(budgetId, q.periods, q.month);
  }
}
