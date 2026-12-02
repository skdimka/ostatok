import { Injectable } from '@nestjs/common';
import { addDays, addMonths, parseISODate, toISODate } from '@ostatok/core';
import type { ReportResponse } from '@ostatok/shared';
import { fromIso, toIso } from '../common/dates';
import { toNumber } from '../common/money';
import { PrismaService } from '../prisma.service';
import { ScheduleService } from './schedule.service';

interface Bucket {
  key: string;
  start: string;
  end: string;
}

const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);

/** Отчёт за произвольный диапазон: по месяцам или периодам, категории × столбцы. */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  async build(
    budgetId: string,
    from: string,
    to: string,
    group: 'month' | 'period',
  ): Promise<ReportResponse> {
    const buckets =
      group === 'period' ? await this.periodBuckets(budgetId, from, to) : monthBuckets(from, to);
    const bucketOf = (date: string) => buckets.findIndex((b) => b.start <= date && date <= b.end);
    const n = buckets.length;
    const zeros = () => new Array<number>(n).fill(0);

    const [txs, categories, incomeTypes, plan, incomePlan, accounts] = await Promise.all([
      this.prisma.transaction.findMany({
        where: { budgetId, deletedAt: null, date: { gte: fromIso(from), lte: fromIso(to) } },
        select: {
          date: true,
          amount: true,
          categoryId: true,
          articleId: true,
          incomeTypeId: true,
          transferId: true,
          accountId: true,
        },
      }),
      this.prisma.category.findMany({
        where: { budgetId },
        include: { articles: true },
        orderBy: [{ payOrder: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.incomeType.findMany({ where: { budgetId }, orderBy: { id: 'asc' } }),
      this.prisma.planItem.findMany({
        where: { budgetId, periodKey: { gte: fromIso(from), lte: fromIso(to) } },
      }),
      this.prisma.incomePlanItem.findMany({
        where: { budgetId, periodKey: { gte: fromIso(from), lte: fromIso(to) } },
      }),
      this.prisma.account.findMany({ where: { budgetId } }),
    ]);

    const income = zeros();
    const earning = new Map(incomeTypes.map((t) => [t.id, t.earning]));
    const expense = zeros();
    const cat = new Map<
      string,
      { total: number; byBucket: number[]; arts: Map<string, number[]> }
    >();
    const inc = new Map<string, number[]>();
    const savingsAccounts = new Set(accounts.filter((a) => !a.includeInRemainder).map((a) => a.id));
    let saved = 0;

    for (const t of txs) {
      const i = bucketOf(toIso(t.date));
      if (i < 0) continue;
      const amount = toNumber(t.amount);
      if (t.transferId) {
        if (amount > 0 && savingsAccounts.has(t.accountId)) saved += amount;
        continue;
      }
      if (t.categoryId) {
        expense[i]! += -amount;
        const c = cat.get(t.categoryId) ?? { total: 0, byBucket: zeros(), arts: new Map() };
        c.total += -amount;
        c.byBucket[i]! += -amount;
        const ak = t.articleId ?? '';
        const arr = c.arts.get(ak) ?? zeros();
        arr[i]! += -amount;
        c.arts.set(ak, arr);
        cat.set(t.categoryId, c);
      } else if (t.incomeTypeId) {
        // Рассрочка, займ — деньги пришли, но это не доход
        if (earning.get(t.incomeTypeId) !== false) income[i]! += amount;
        const arr = inc.get(t.incomeTypeId) ?? zeros();
        arr[i]! += amount;
        inc.set(t.incomeTypeId, arr);
      }
    }

    const planByCat = new Map<string, number>();
    for (const p of plan)
      planByCat.set(p.categoryId, (planByCat.get(p.categoryId) ?? 0) + toNumber(p.amount));
    const planByInc = new Map<string, number>();
    for (const p of incomePlan)
      planByInc.set(p.incomeTypeId, (planByInc.get(p.incomeTypeId) ?? 0) + toNumber(p.amount));

    // Будущее не рисуем: текущий столбец — на сегодня, следующие — пусто
    const today = await this.schedule.today(budgetId);
    const atDates = buckets.map((b) => (b.start > today ? null : min(b.end, today)));
    const known = await this.moneyAt(
      accounts.filter((a) => a.includeInRemainder && !a.archivedAt),
      atDates.filter((d): d is string => d !== null),
    );
    let k = 0;
    const money = atDates.map((d) => (d === null ? null : known[k++]!));

    const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
    return {
      from,
      to,
      group,
      buckets: buckets.map((b, i) => ({
        ...b,
        income: income[i]!,
        expense: expense[i]!,
        money: money[i]!,
      })),
      totals: { income: sum(income), expense: sum(expense), saved },
      categories: categories
        .filter((c) => cat.has(c.id) || planByCat.has(c.id))
        .map((c) => {
          const data = cat.get(c.id) ?? { total: 0, byBucket: zeros(), arts: new Map() };
          const artName = new Map(c.articles.map((a) => [a.id, a.name]));
          const articles = [...data.arts.entries()]
            .map(([id, byBucket]) => ({
              id: id || null,
              name: id ? (artName.get(id) ?? '—') : 'без статьи',
              total: sum(byBucket),
              byBucket,
            }))
            .sort((a, b) => b.total - a.total);
          return {
            id: c.id,
            name: c.name,
            icon: c.icon,
            total: data.total,
            plan: planByCat.get(c.id) ?? 0,
            byBucket: data.byBucket,
            // Одна строка «без статьи» ничего не уточняет — не показываем
            articles: articles.length === 1 && articles[0]!.id === null ? [] : articles,
          };
        }),
      incomes: incomeTypes
        .filter((t) => inc.has(t.id) || planByInc.has(t.id))
        .map((t) => {
          const byBucket = inc.get(t.id) ?? zeros();
          return {
            id: t.id,
            name: t.name,
            earning: t.earning,
            total: sum(byBucket),
            plan: planByInc.get(t.id) ?? 0,
            byBucket,
          };
        }),
    };
  }

  /** Периоды зарплаты, обрезанные по диапазону отчёта. */
  private async periodBuckets(budgetId: string, from: string, to: string): Promise<Bucket[]> {
    const periods = await this.schedule.periodsIn(budgetId, from, to);
    return periods.map((p) => ({ key: p.key, start: max(p.start, from), end: min(p.end, to) }));
  }

  /**
   * Деньги на счетах в остатке на конец каждой даты. После стартовой даты счёта —
   * стартовый баланс плюс операции; до неё — восстанавливаем назад: стартовый
   * баланс минус всё, что прошло между датой и стартом (история из импорта/выписок).
   */
  private async moneyAt(
    accounts: { id: string; initialBalance: bigint; initialDate: Date }[],
    dates: string[],
  ): Promise<(number | null)[]> {
    if (!accounts.length || !dates.length) return dates.map(() => null);
    const txs = await this.prisma.transaction.findMany({
      where: { accountId: { in: accounts.map((a) => a.id) }, deletedAt: null },
      select: { accountId: true, date: true, amount: true },
    });
    const earliest = new Map<string, string>();
    for (const t of txs) {
      const d = toIso(t.date);
      if (!earliest.has(t.accountId) || d < earliest.get(t.accountId)!)
        earliest.set(t.accountId, d);
    }
    return dates.map((d) => {
      let total = 0n;
      let any = false;
      for (const a of accounts) {
        const start = toIso(a.initialDate);
        const first = earliest.get(a.id);
        // До первой известной операции счёта история неизвестна
        if (d < start && (!first || d < addDays(first, -1))) continue;
        any = true;
        total += a.initialBalance;
        for (const t of txs) {
          if (t.accountId !== a.id) continue;
          const td = toIso(t.date);
          if (d >= start ? td >= start && td <= d : td > d && td < start) {
            total += d >= start ? t.amount : -t.amount;
          }
        }
      }
      return any ? toNumber(total) : null;
    });
  }
}

/** Календарные месяцы, обрезанные по диапазону. */
export function monthBuckets(from: string, to: string): Bucket[] {
  const out: Bucket[] = [];
  let { year, month } = parseISODate(from);
  for (;;) {
    const start = toISODate(year, month, 1);
    if (start > to) break;
    const next = addMonths(year, month, 1);
    const end = addDays(toISODate(next.year, next.month, 1), -1);
    out.push({ key: start.slice(0, 7), start: max(start, from), end: min(end, to) });
    ({ year, month } = next);
  }
  return out;
}
