import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { GoalData, GoalDto } from '@ostatok/shared';
import { fromIso, toIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Goal } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { AccountsService } from './accounts.service';
import { ScheduleService } from './schedule.service';

@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly schedule: ScheduleService,
  ) {}

  async list(budgetId: string): Promise<GoalDto[]> {
    const goals = await this.prisma.goal.findMany({
      where: { budgetId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    const current = await this.schedule.resolve(budgetId, 'current');
    return Promise.all(goals.map((g) => this.dto(budgetId, g, current)));
  }

  async create(budgetId: string, input: GoalData): Promise<GoalDto> {
    await this.assertOwned(budgetId, input);
    const g = await this.prisma.goal.create({
      data: {
        budgetId,
        ...this.row(input),
        startedAt: fromIso(await this.schedule.today(budgetId)),
      },
    });
    return this.dto(budgetId, g, await this.schedule.resolve(budgetId, 'current'));
  }

  async update(budgetId: string, id: string, input: GoalData): Promise<GoalDto> {
    await this.find(budgetId, id);
    await this.assertOwned(budgetId, input);
    const g = await this.prisma.goal.update({ where: { id }, data: this.row(input) });
    return this.dto(budgetId, g, await this.schedule.resolve(budgetId, 'current'));
  }

  /** В архив: история операций остаётся. */
  async archive(budgetId: string, id: string) {
    await this.find(budgetId, id);
    await this.prisma.goal.update({ where: { id }, data: { archivedAt: new Date() } });
  }

  private row(g: GoalData) {
    return {
      kind: g.kind,
      name: g.name,
      icon: g.icon,
      target: g.target === null ? null : BigInt(g.target),
      deadline: g.deadline ? fromIso(g.deadline) : null,
      accountId: g.accountId,
      categoryId: g.categoryId,
      articleId: g.articleId,
      spendCategoryId: g.spendCategoryId,
      spendArticleId: g.spendArticleId,
    };
  }

  /** Сумма расходов в строке (категория или категория + статья), опционально с даты. */
  private async spentIn(
    budgetId: string,
    categoryId: string | null,
    articleId: string | null,
    since?: Date,
  ): Promise<number> {
    if (!categoryId) return 0;
    const agg = await this.prisma.transaction.aggregate({
      where: {
        budgetId,
        deletedAt: null,
        categoryId,
        ...(articleId ? { articleId } : {}),
        amount: { lt: 0 },
        ...(since ? { date: { gte: since } } : {}),
      },
      _sum: { amount: true },
    });
    return -toNumber(agg._sum.amount ?? 0n);
  }

  private async dto(
    budgetId: string,
    g: Goal,
    current: Awaited<ReturnType<ScheduleService['resolve']>>,
  ): Promise<GoalDto> {
    let saved: number;
    if (g.kind === 'debt') {
      saved = await this.spentIn(budgetId, g.categoryId, g.articleId, g.startedAt);
    } else if (g.accountId) {
      const account = await this.prisma.account.findUnique({ where: { id: g.accountId } });
      saved = account ? await this.accounts.balance(account) : 0;
    } else {
      saved = await this.spentIn(budgetId, g.categoryId, g.articleId);
    }
    const spent =
      g.kind === 'jar' ? await this.spentIn(budgetId, g.spendCategoryId, g.spendArticleId) : 0;
    const target = g.target === null ? null : toNumber(g.target);
    const left = target === null ? null : Math.max(target - saved, 0);

    let periodsLeft: number | null = null;
    if (g.deadline) {
      periodsLeft = await this.schedule.countPeriods(
        budgetId,
        current.period.start,
        toIso(g.deadline),
      );
    }
    const perPeriod =
      left !== null && periodsLeft ? Math.ceil(left / periodsLeft / 100) * 100 : null;

    // План текущего периода по строке взносов / платежей
    let thisPeriod: GoalDto['thisPeriod'] = null;
    if (g.categoryId) {
      const items = await this.prisma.planItem.findMany({
        where: {
          budgetId,
          periodKey: fromIso(current.period.key),
          categoryId: g.categoryId,
          ...(g.articleId ? { articleId: g.articleId } : {}),
        },
      });
      const plan = items.reduce((s, i) => s + toNumber(i.amount), 0);
      const fact = await this.spentIn(
        budgetId,
        g.categoryId,
        g.articleId,
        fromIso(current.period.start),
      );
      thisPeriod = { plan, fact };
    }

    return {
      id: g.id,
      kind: g.kind,
      name: g.name,
      icon: g.icon,
      target,
      deadline: g.deadline ? toIso(g.deadline) : null,
      accountId: g.accountId,
      categoryId: g.categoryId,
      articleId: g.articleId,
      spendCategoryId: g.spendCategoryId,
      spendArticleId: g.spendArticleId,
      saved,
      spent,
      left,
      periodsLeft,
      perPeriod,
      thisPeriod,
    };
  }

  private async find(budgetId: string, id: string) {
    const g = await this.prisma.goal.findUnique({ where: { id } });
    if (!g || g.budgetId !== budgetId) throw new NotFoundException('Цель не найдена');
    return g;
  }

  private async assertOwned(budgetId: string, g: GoalData) {
    const checks = await Promise.all([
      g.accountId ? this.prisma.account.count({ where: { id: g.accountId, budgetId } }) : 1,
      g.categoryId ? this.prisma.category.count({ where: { id: g.categoryId, budgetId } }) : 1,
      g.articleId
        ? this.prisma.article.count({ where: { id: g.articleId, categoryId: g.categoryId! } })
        : 1,
      g.spendCategoryId
        ? this.prisma.category.count({ where: { id: g.spendCategoryId, budgetId } })
        : 1,
      g.spendArticleId
        ? this.prisma.article.count({
            where: { id: g.spendArticleId, categoryId: g.spendCategoryId! },
          })
        : 1,
    ]);
    if (checks.some((c) => !c)) throw new BadRequestException('Неизвестный счёт или категория');
  }
}
