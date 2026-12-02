import { Injectable } from '@nestjs/common';
import type { AnalyticsResponse, SummaryResponse } from '@ostatok/shared';
import { fromIso } from '../common/dates';
import { toNumber } from '../common/money';
import { PrismaService } from '../prisma.service';
import { PlanService } from './plan.service';
import { ScheduleService } from './schedule.service';

const INSIGHT_PERIODS = 3;
const ROUND = 50_000; // предложение плана — вверх до 500 ₽

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plan: PlanService,
    private readonly schedule: ScheduleService,
  ) {}

  async build(budgetId: string, count = 6, month?: string): Promise<AnalyticsResponse> {
    // Текущий и прошлые периоды — идём назад по previousKey
    const summaries: SummaryResponse[] = [];
    let key: string | null = 'current';
    while (key && summaries.length < count) {
      const s: SummaryResponse = await this.plan.summary(budgetId, key);
      summaries.unshift(s);
      key = s.previousKey;
    }
    const current = summaries.at(-1)!;
    const periods = summaries.map((s) => ({
      key: s.period.key,
      start: s.period.start,
      end: s.period.end,
      // Временные деньги (рассрочка, займ) — не доход
      income: s.incomes.filter((i) => i.earning).reduce((a, i) => a + i.fact, 0),
      expense: s.totals.spent,
      current: s.isCurrent,
    }));

    // Подсказка: категория N прошлых периодов подряд выше плана
    const past = summaries.filter((s) => !s.isCurrent).slice(-INSIGHT_PERIODS);
    let insight: AnalyticsResponse['insight'] = null;
    if (past.length === INSIGHT_PERIODS) {
      const byCat = (s: SummaryResponse) => {
        const m = new Map<string, { name: string; plan: number; fact: number }>();
        for (const l of s.expenses) {
          const cur = m.get(l.categoryId) ?? { name: l.name.split(' · ')[0]!, plan: 0, fact: 0 };
          cur.plan += l.plan;
          cur.fact += l.fact;
          m.set(l.categoryId, cur);
        }
        return m;
      };
      const maps = past.map(byCat);
      const currentPlan = byCat(current);
      for (const [categoryId, first] of maps[0]!) {
        const rows = maps.map((m) => m.get(categoryId));
        if (rows.some((r) => !r || r.plan <= 0 || r.fact <= r.plan)) continue;
        const avgFact = Math.round(rows.reduce((a, r) => a + r!.fact, 0) / rows.length);
        const plan = currentPlan.get(categoryId)?.plan ?? rows.at(-1)!.plan;
        const suggested = Math.ceil(avgFact / ROUND) * ROUND;
        if (suggested <= plan) continue;
        if (!insight || avgFact - plan > insight.avgFact - insight.plan) {
          insight = {
            categoryId,
            name: first.name,
            plan,
            avgFact,
            suggested,
            periods: rows.length,
          };
        }
      }
    }

    // Норма сбережений: взносы в строки целей + переводы на счета вне остатка
    const from = fromIso(summaries[0]!.period.start);
    const to = fromIso(current.period.end);
    const [goals, savingsAccounts] = await Promise.all([
      this.prisma.goal.findMany({
        where: { budgetId, archivedAt: null, kind: { not: 'debt' }, categoryId: { not: null } },
      }),
      this.prisma.account.findMany({ where: { budgetId, includeInRemainder: false } }),
    ]);
    let saved = 0;
    for (const g of goals) {
      const agg = await this.prisma.transaction.aggregate({
        where: {
          budgetId,
          deletedAt: null,
          categoryId: g.categoryId,
          ...(g.articleId ? { articleId: g.articleId } : {}),
          amount: { lt: 0 },
          date: { gte: from, lte: to },
        },
        _sum: { amount: true },
      });
      saved -= toNumber(agg._sum.amount ?? 0n);
    }
    if (savingsAccounts.length) {
      const agg = await this.prisma.transaction.aggregate({
        where: {
          budgetId,
          deletedAt: null,
          transferId: { not: null },
          accountId: { in: savingsAccounts.map((a) => a.id) },
          amount: { gt: 0 },
          date: { gte: from, lte: to },
        },
        _sum: { amount: true },
      });
      saved += toNumber(agg._sum.amount ?? 0n);
    }
    const totalIncome = periods.reduce((a, p) => a + p.income, 0);

    // Точность плана — по последнему завершённому периоду
    const last = past.at(-1);
    const planned = last?.expenses.filter((l) => l.plan > 0) ?? [];
    const planAccuracy = planned.length
      ? planned.filter((l) => l.fact <= l.plan).length / planned.length
      : null;

    const recs = await this.prisma.reconciliation.findMany({
      where: { budgetId, method: 'manual', actual: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
    const unaccounted = recs.length
      ? Math.round(
          recs.reduce((a, r) => a + Math.abs(toNumber(r.actual! - r.expected)), 0) / recs.length,
        )
      : null;

    return {
      periods,
      month: await this.month(budgetId, month ?? current.today.slice(0, 7)),
      insight,
      habits: {
        savingsRate: totalIncome > 0 ? saved / totalIncome : null,
        streak: current.streak,
        planAccuracy,
        unaccounted,
      },
    };
  }

  /** Расходы по категориям за календарный месяц и доход месяца. */
  private async month(budgetId: string, month: string): Promise<AnalyticsResponse['month']> {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const from = new Date(Date.UTC(y, m - 1, 1));
    const to = new Date(Date.UTC(y, m, 0));
    const date = { gte: from, lte: to };
    const [byCat, income, categories] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ['categoryId'],
        where: { budgetId, deletedAt: null, date, amount: { lt: 0 }, categoryId: { not: null } },
        _sum: { amount: true },
      }),
      this.prisma.transaction.aggregate({
        where: {
          budgetId,
          deletedAt: null,
          date,
          incomeTypeId: { not: null },
          incomeType: { earning: true },
        },
        _sum: { amount: true },
      }),
      this.prisma.category.findMany({ where: { budgetId } }),
    ]);
    const cat = new Map(categories.map((c) => [c.id, c]));
    const items = byCat
      .map((r) => ({
        categoryId: r.categoryId!,
        name: cat.get(r.categoryId!)?.name ?? '—',
        icon: cat.get(r.categoryId!)?.icon ?? null,
        amount: -toNumber(r._sum.amount ?? 0n),
      }))
      .sort((a, b) => b.amount - a.amount);
    return {
      month,
      income: toNumber(income._sum.amount ?? 0n),
      expense: items.reduce((a, i) => a + i.amount, 0),
      categories: items,
    };
  }
}
