import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import {
  onboardingSchema,
  updateBudgetSchema,
  updateScheduleSchema,
  type OnboardingInput,
  type UpdateBudgetInput,
  type UpdateScheduleInput,
} from '@ostatok/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { BudgetAccess } from './budget-access.service';
import { PrismaService } from '../prisma.service';
import { ScheduleService } from './schedule.service';

@Controller('budgets/:budgetId')
export class BudgetsController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly schedule: ScheduleService,
    private readonly prisma: PrismaService,
  ) {}

  /** Название и часовой пояс бюджета. */
  @Patch()
  async update(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(updateBudgetSchema)) body: UpdateBudgetInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'owner');
    if (body.timezone) await this.schedule.setTimezone(budgetId, body.timezone);
    if (body.name || body.currency)
      await this.prisma.budget.update({
        where: { id: budgetId },
        data: { name: body.name, currency: body.currency },
      });
    const b = await this.prisma.budget.findUniqueOrThrow({ where: { id: budgetId } });
    return {
      id: b.id,
      name: b.name,
      timezone: b.timezone,
      today: await this.schedule.today(budgetId),
    };
  }

  @Get('schedule')
  async getSchedule(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.schedule.get(budgetId);
  }

  @Put('schedule')
  async putSchedule(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(updateScheduleSchema)) body: UpdateScheduleInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'owner');
    return this.schedule.update(budgetId, body.schedule, body.effectiveFrom);
  }

  @Post('onboarding')
  async onboarding(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(onboardingSchema)) body: OnboardingInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'owner');
    return this.schedule.onboard(budgetId, user.id, body);
  }
}
