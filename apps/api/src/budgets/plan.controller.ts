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
  Query,
  Res,
} from '@nestjs/common';
import {
  isoDateSchema,
  putPlanSchema,
  transactionInputSchema,
  transactionQuerySchema,
  type CatalogResponse,
  type PutPlanData,
  type TransactionData,
} from '@ostatok/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma.service';
import { BudgetAccess } from './budget-access.service';
import { PlanService } from './plan.service';
import { TransactionsService } from './transactions.service';

const periodKeyPipe = new ZodPipe(z.union([z.literal('current'), isoDateSchema]));

@Controller('budgets/:budgetId')
export class PlanController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly plan: PlanService,
    private readonly transactions: TransactionsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Категории со статьями, типы доходов и счета — всё для форм. */
  @Get('catalog')
  async catalog(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CatalogResponse> {
    await this.access.require(budgetId, user.id);
    const [categories, incomeTypes, accounts] = await Promise.all([
      this.prisma.category.findMany({
        where: { budgetId, archivedAt: null, system: null },
        include: { articles: { where: { archivedAt: null }, orderBy: { id: 'asc' } } },
        orderBy: [{ payOrder: 'asc' }, { id: 'asc' }],
      }),
      // Служебные «Не разобрано» в формы не попадают
      this.prisma.incomeType.findMany({
        where: { budgetId, archivedAt: null, system: null },
        orderBy: { id: 'asc' },
      }),
      this.prisma.account.findMany({
        where: { budgetId, archivedAt: null },
        orderBy: { id: 'asc' },
      }),
    ]);
    return {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        icon: c.icon,
        payOrder: c.payOrder,
        carryOver: c.carryOver,
        articles: c.articles.map((a) => ({ id: a.id, name: a.name })),
      })),
      incomeTypes: incomeTypes.map((t) => ({
        id: t.id,
        name: t.name,
        guaranteed: t.guaranteed,
        earning: t.earning,
      })),
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        includeInRemainder: a.includeInRemainder,
      })),
    };
  }

  // ─── Периоды ─────────────────────────────────────────────────────────────

  @Get('periods/:key/summary')
  async summary(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.plan.summary(budgetId, key);
  }

  @Get('periods/:key/plan')
  async getPlan(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.plan.get(budgetId, key);
  }

  @Put('periods/:key/plan')
  async putPlan(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @Body(new ZodPipe(putPlanSchema)) body: PutPlanData,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.plan.put(budgetId, key, body);
  }

  @Get('periods/:key/plan/copy-sources')
  async copySources(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.plan.copySources(budgetId, key);
  }

  @Get('periods/:key/plan/suggest')
  async suggest(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.plan.suggest(budgetId, key);
  }

  /** ?from=YYYY-MM-DD — из какого периода; без него — из предыдущего. */
  @Post('periods/:key/plan/copy-previous')
  @HttpCode(200)
  async copyPrevious(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('key', periodKeyPipe) key: string,
    @Query('from', new ZodPipe(isoDateSchema.optional())) from: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    return this.plan.copyPrevious(budgetId, key, from);
  }

  // ─── Операции ────────────────────────────────────────────────────────────

  @Get('transactions')
  async list(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Query(new ZodPipe(transactionQuerySchema)) q: { from: string; to: string },
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id);
    return this.transactions.list(budgetId, q.from, q.to);
  }

  /** PUT с id от клиента: 201 — создана, 200 — изменена или повтор. */
  @Put('transactions/:id')
  async upsert(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(transactionInputSchema)) body: TransactionData,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const { created, transaction } = await this.transactions.upsert(budgetId, user.id, id, body);
    res.status(created ? 201 : 200);
    return transaction;
  }

  @Delete('transactions/:id')
  @HttpCode(204)
  async remove(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.transactions.remove(budgetId, id);
  }
}
