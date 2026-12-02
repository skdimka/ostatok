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
import {
  isoDateSchema,
  templateInputSchema,
  type TemplateData,
  type TemplateSharesResponse,
} from '@ostatok/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { BudgetAccess } from './budget-access.service';
import { PlanService } from './plan.service';
import { ScheduleService } from './schedule.service';
import { TemplatesService } from './templates.service';

@Controller('budgets/:budgetId')
export class TemplatesController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly templates: TemplatesService,
    private readonly schedule: ScheduleService,
    private readonly plan: PlanService,
  ) {}

  @Get('templates')
  async list(@Param('budgetId', ParseUUIDPipe) budgetId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(budgetId, user.id);
    return this.templates.list(budgetId);
  }

  @Post('templates')
  async create(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(templateInputSchema)) body: TemplateData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.templates.save(budgetId, body);
  }

  @Put('templates/:id')
  async update(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(templateInputSchema)) body: TemplateData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.templates.save(budgetId, body, id);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  async remove(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.templates.remove(budgetId, id);
  }

  /** Что шаблоны дают в план периода — для выбора в шторке «Из шаблонов». */
  @Get('periods/:key/plan/templates')
  async shares(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', new ZodPipe(z.union([z.literal('current'), isoDateSchema]))) key: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TemplateSharesResponse> {
    await this.access.require(budgetId, user.id);
    const { period } = await this.schedule.resolve(budgetId, key);
    return { items: await this.templates.sharesFor(budgetId, period) };
  }

  /** Добавить шаблоны в план периода (строки, что уже есть, не трогаются). */
  @Post('periods/:key/plan/apply-templates')
  @HttpCode(200)
  async apply(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', new ZodPipe(z.union([z.literal('current'), isoDateSchema]))) key: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const { period } = await this.schedule.resolve(budgetId, key);
    await this.templates.applyTo(budgetId, period);
    return this.plan.get(budgetId, period.key);
  }
}
