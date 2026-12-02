import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  articleInputSchema,
  createCategorySchema,
  incomeTypeInputSchema,
  reorderSchema,
  ruleInputSchema,
  updateArticleSchema,
  updateCategorySchema,
  updateIncomeTypeSchema,
  type CategoriesResponse,
  type RuleData,
  type RuleDto,
  type UpdateArticleInput,
  type UpdateCategoryInput,
  type UpdateIncomeTypeInput,
} from '@ostatok/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ZodPipe } from '../common/zod.pipe';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { BudgetAccess } from './budget-access.service';

const archivedAt = (a: boolean | undefined) =>
  a === undefined ? undefined : a ? new Date() : null;

/**
 * Редактор категорий, статей, типов доходов и правил автокатегорий.
 * Удаления нет — только архив: на категории ссылаются операции и планы прошлых периодов.
 */
@Controller('budgets/:budgetId')
export class CategoriesController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly prisma: PrismaService,
  ) {}

  @Get('categories')
  async list(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CategoriesResponse> {
    await this.access.require(budgetId, user.id);
    return this.load(budgetId);
  }

  @Post('categories')
  async create(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(createCategorySchema)) body: z.output<typeof createCategorySchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const last = await this.prisma.category.aggregate({
      where: { budgetId },
      _max: { payOrder: true },
    });
    await this.prisma.category.create({
      data: { budgetId, ...body, payOrder: (last._max.payOrder ?? -1) + 1 },
    });
    return this.load(budgetId);
  }

  @Patch('categories/:id')
  async update(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateCategorySchema)) body: UpdateCategoryInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.category(budgetId, id);
    if (body.archived) {
      const active = await this.prisma.category.count({
        where: { budgetId, archivedAt: null, id: { not: id } },
      });
      if (!active) throw new BadRequestException('Нельзя убрать последнюю категорию');
    }
    const { archived, ...rest } = body;
    await this.prisma.category.update({
      where: { id },
      data: { ...rest, archivedAt: archivedAt(archived) },
    });
    return this.load(budgetId);
  }

  @Put('categories/order')
  async reorder(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(reorderSchema)) body: { ids: string[] },
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const own = await this.prisma.category.count({ where: { budgetId, id: { in: body.ids } } });
    if (own !== new Set(body.ids).size || own !== body.ids.length)
      throw new BadRequestException('Неизвестная категория');
    await this.prisma.$transaction(
      body.ids.map((id, payOrder) =>
        this.prisma.category.update({ where: { id }, data: { payOrder } }),
      ),
    );
    return this.load(budgetId);
  }

  @Post('categories/:id/articles')
  async addArticle(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(articleInputSchema)) body: { name: string },
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.category(budgetId, id);
    await this.prisma.article.create({ data: { categoryId: id, name: body.name } });
    return this.load(budgetId);
  }

  @Patch('articles/:id')
  async updateArticle(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateArticleSchema)) body: UpdateArticleInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const a = await this.prisma.article.findUnique({ where: { id }, include: { category: true } });
    if (!a || a.category.budgetId !== budgetId) throw new NotFoundException('Статья не найдена');
    await this.prisma.article.update({
      where: { id },
      data: { name: body.name, archivedAt: archivedAt(body.archived) },
    });
    return this.load(budgetId);
  }

  @Post('income-types')
  async addIncomeType(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(incomeTypeInputSchema)) body: z.output<typeof incomeTypeInputSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    await this.prisma.incomeType.create({ data: { budgetId, ...body } });
    return this.load(budgetId);
  }

  @Patch('income-types/:id')
  async updateIncomeType(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(updateIncomeTypeSchema)) body: UpdateIncomeTypeInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const t = await this.prisma.incomeType.findUnique({ where: { id } });
    if (!t || t.budgetId !== budgetId) throw new NotFoundException('Тип дохода не найден');
    const { archived, ...rest } = body;
    await this.prisma.incomeType.update({
      where: { id },
      data: { ...rest, archivedAt: archivedAt(archived) },
    });
    return this.load(budgetId);
  }

  // ─── Правила ─────────────────────────────────────────────────────────────

  @Get('rules')
  async rules(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<RuleDto[]> {
    await this.access.require(budgetId, user.id);
    return this.prisma.categorizationRule.findMany({
      where: { budgetId },
      select: { id: true, pattern: true, categoryId: true, articleId: true },
      orderBy: { pattern: 'asc' },
    });
  }

  /** Создать или переписать правило для слова. */
  @Put('rules')
  async upsertRule(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body(new ZodPipe(ruleInputSchema)) body: RuleData,
    @CurrentUser() user: AuthUser,
  ): Promise<RuleDto> {
    await this.access.require(budgetId, user.id, 'editor');
    await this.category(budgetId, body.categoryId);
    if (
      body.articleId &&
      !(await this.prisma.article.count({
        where: { id: body.articleId, categoryId: body.categoryId },
      }))
    )
      throw new BadRequestException('Статья не из этой категории');
    try {
      return await this.prisma.categorizationRule.upsert({
        where: { budgetId_pattern: { budgetId, pattern: body.pattern } },
        create: { budgetId, ...body },
        update: { categoryId: body.categoryId, articleId: body.articleId },
        select: { id: true, pattern: true, categoryId: true, articleId: true },
      });
    } catch {
      throw new ConflictException('Правило уже меняют — попробуй ещё раз');
    }
  }

  @Delete('rules/:id')
  @HttpCode(204)
  async deleteRule(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    await this.access.require(budgetId, user.id, 'editor');
    const { count } = await this.prisma.categorizationRule.deleteMany({ where: { id, budgetId } });
    if (!count) throw new NotFoundException('Правило не найдено');
  }

  private async category(budgetId: string, id: string) {
    const c = await this.prisma.category.findUnique({ where: { id } });
    if (!c || c.budgetId !== budgetId) throw new NotFoundException('Категория не найдена');
    return c;
  }

  private async load(budgetId: string): Promise<CategoriesResponse> {
    const order: Prisma.CategoryOrderByWithRelationInput[] = [
      { archivedAt: { sort: 'asc', nulls: 'first' } },
      { payOrder: 'asc' },
      { id: 'asc' },
    ];
    const [categories, incomeTypes] = await Promise.all([
      this.prisma.category.findMany({
        where: { budgetId, system: null },
        include: { articles: { orderBy: { id: 'asc' } } },
        orderBy: order,
      }),
      this.prisma.incomeType.findMany({
        where: { budgetId, system: null },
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
        archived: c.archivedAt !== null,
        articles: c.articles.map((a) => ({
          id: a.id,
          name: a.name,
          archived: a.archivedAt !== null,
        })),
      })),
      incomeTypes: incomeTypes.map((t) => ({
        id: t.id,
        name: t.name,
        guaranteed: t.guaranteed,
        earning: t.earning,
        archived: t.archivedAt !== null,
      })),
    };
  }
}
