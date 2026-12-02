import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { goalInputSchema, type GoalData } from '@ostatok/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { BudgetAccess } from './budget-access.service';
import { GoalsService } from './goals.service';

@Controller('budgets/:budgetId/goals')
export class GoalsController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly goals: GoalsService,
  ) {}

  @Get()
  async list(@Param('budgetId', ParseUUIDPipe) budgetId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(budgetId, user.id);
    return this.goals.list(budgetId);
  }

  @Post()
  async create(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(goalInputSchema)) body: GoalData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.goals.create(budgetId, body);
  }

  @Put(':id')
  async update(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(goalInputSchema)) body: GoalData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.goals.update(budgetId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async archive(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.goals.archive(budgetId, id);
  }
}
