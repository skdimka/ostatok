import { BadRequestException, Injectable } from '@nestjs/common';
import { byCategory, periodSummary, streak, unpaidLines } from '@ostatok/core';
import type {
  CopySourcesResponse,
  PlanResponse,
  PlanSuggestion,
  PutPlanData,
  SummaryResponse,
} from '@ostatok/shared';
import { fromIso, toIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { ScheduleService } from './schedule.service';

type Plan = { expenses: PlanResponse['expenses']; incomes: PlanResponse['incomes'] };

const lineKey = (categoryId: string, articleId: string | null) =>
  `${categoryId}/${articleId ?? ''}`;

@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  async get(budgetId: string, key: string): Promise<PlanResponse> {
    const { period, previousKey } = await this.schedule.resolve(budgetId, key);
    return { period, previousKey, ...(await this.load(budgetId, period.key)) };
  }

  /** Заменяет план периода целиком. */
  async put(budgetId: string, key: string, input: PutPlanData): Promise<PlanResponse> {
    const { period } = await this.schedule.resolve(budgetId, key);
    await this.assertOwned(budgetId, input);
    const old = await this.load(budgetId, period.key);
    const carried = new Map(
      old.expenses.map((e) => [lineKey(e.categoryId, e.articleId), e.carriedOver]),
    );
    await this.save(budgetId, period.key, {
      expenses: input.expenses.map((e) => {
        const articleId = e.articleId;
        // Перенесённая часть не может быть больше новой суммы.
        const carriedOver = Math.min(carried.get(lineKey(e.categoryId, articleId)) ?? 0, e.amount);
        return { categoryId: e.categoryId, articleId, amount: e.amount, carriedOver };
      }),
      incomes: input.incomes,
    });
    return this.get(budgetId, period.key);
  }

  /**
   * План из прошлого периода: те же суммы (без прошлого переноса),
   * плюс неоплаченное по категориям с переносом.
   */
  /** Откуда можно скопировать план: прошлые периоды с планом, свежие первыми. */
  async copySources(budgetId: string, key: string): Promise<CopySourcesResponse> {
    const { period, previousKey } = await this.schedule.resolve(budgetId, key);
    const periods: CopySourcesResponse['periods'] = [];
    let k = previousKey;
    for (let i = 0; k && i < 12 && periods.length < 6; i++) {
      const r = await this.schedule.resolve(budgetId, k);
      const where = { budgetId, periodKey: fromIso(r.period.key) };
      const [exp, inc] = await Promise.all([
        this.prisma.planItem.aggregate({ where, _sum: { amount: true, carriedOver: true } }),
        this.prisma.incomePlanItem.aggregate({ where, _sum: { amount: true } }),
      ]);
      const expenses = toNumber((exp._sum.amount ?? 0n) - (exp._sum.carriedOver ?? 0n));
      const incomes = toNumber(inc._sum.amount ?? 0n);
      if (expenses > 0 || incomes > 0) {
        periods.push({
          key: r.period.key,
          start: r.period.start,
          end: r.period.end,
          expenses,
          incomes,
        });
      }
      k = r.previousKey;
    }
    // Тот же день зарплаты (10-е к 10-му) обычно ближе по составу плана
    const day = period.key.slice(8);
    const recommended = (periods.find((p) => p.key.slice(8) === day) ?? periods[0])?.key ?? null;
    return { periods, recommended, previousKey };
  }

  /**
   * «Составить автоматически»: до трёх прошлых периодов с тем же днём зарплаты
   * (если таких нет — просто последние), по каждой строке — средний факт,
   * округлённый вверх до 100 ₽. Ничего не сохраняет — это предложение.
   */
  async suggest(budgetId: string, key: string): Promise<PlanSuggestion> {
    const { period, previousKey } = await this.schedule.resolve(budgetId, key);
    const day = period.key.slice(8);
    const same: SummaryResponse[] = [];
    const any: SummaryResponse[] = [];
    let k = previousKey;
    for (let i = 0; k && i < 12 && same.length < 3; i++) {
      const s = await this.summary(budgetId, k);
      if (s.totals.spent > 0) {
        if (s.period.key.slice(8) === day) same.push(s);
        if (any.length < 3) any.push(s);
      }
      k = s.previousKey;
    }
    const base = same.length ? same : any;
    const n = base.length;
    const up = (kop: number) => Math.ceil(kop / n / 10_000) * 10_000;
    const exp = new Map<string, { categoryId: string; articleId: string | null; sum: number }>();
    const inc = new Map<string, number>();
    for (const s of base) {
      for (const l of s.expenses) {
        if (l.fact <= 0) continue;
        const id = lineKey(l.categoryId, l.articleId);
        const e = exp.get(id) ?? { categoryId: l.categoryId, articleId: l.articleId, sum: 0 };
        e.sum += l.fact;
        exp.set(id, e);
      }
      for (const i of s.incomes) {
        if (i.fact > 0) inc.set(i.incomeTypeId, (inc.get(i.incomeTypeId) ?? 0) + i.fact);
      }
    }
    return {
      basedOn: base.map((s) => ({ key: s.period.key, start: s.period.start, end: s.period.end })),
      sameDay: same.length > 0,
      expenses: [...exp.values()].map((e) => ({
        categoryId: e.categoryId,
        articleId: e.articleId,
        amount: up(e.sum),
      })),
      incomes: [...inc.entries()].map(([incomeTypeId, sum]) => ({
        incomeTypeId,
        amount: up(sum),
      })),
    };
  }

  /**
   * Скопировать план из периода from (по умолчанию — предыдущего). Неоплаченное
   * переносится всегда из непосредственно предыдущего периода.
   */
  async copyPrevious(budgetId: string, key: string, from?: string): Promise<PlanResponse> {
    const { period, previousKey } = await this.schedule.resolve(budgetId, key);
    if (!previousKey) throw new BadRequestException('Это первый период — копировать неоткуда');
    const prev = await this.summary(budgetId, previousKey);
    let src = prev;
    if (from && from !== previousKey) {
      const resolved = await this.schedule.resolve(budgetId, from);
      if (resolved.period.key >= period.key)
        throw new BadRequestException('Копировать можно только из прошлого периода');
      src = await this.summary(budgetId, resolved.period.key);
    }
    // Если прошлый период закрыт — переносим то, что выбрали при закрытии; иначе — по флагу категории.
    const closed = await this.prisma.periodClose.findUnique({
      where: { budgetId_periodKey: { budgetId, periodKey: fromIso(previousKey) } },
    });
    const carryCats = new Set(
      (
        await this.prisma.category.findMany({
          where: { budgetId, carryOver: true },
          select: { id: true },
        })
      ).map((c) => c.id),
    );
    const chosen = closed
      ? new Set(
          (closed.carry as { categoryId: string; articleId: string | null }[]).map((c) =>
            lineKey(c.categoryId, c.articleId),
          ),
        )
      : null;
    const carries = (l: { categoryId: string; articleId: string | null }) =>
      chosen ? chosen.has(lineKey(l.categoryId, l.articleId)) : carryCats.has(l.categoryId);
    // Неоплаченное — не больше, чем по категории в целом
    const leftOf = new Map(
      unpaidLines(prev.expenses).map((l) => [lineKey(l.categoryId, l.articleId), l.left]),
    );
    const lines = new Map<string, Plan['expenses'][number]>();
    const at = (l: { categoryId: string; articleId: string | null }) => {
      const id = lineKey(l.categoryId, l.articleId);
      if (!lines.has(id))
        lines.set(id, {
          categoryId: l.categoryId,
          articleId: l.articleId,
          amount: 0,
          carriedOver: 0,
        });
      return lines.get(id)!;
    };
    for (const line of src.expenses) {
      const base = Math.max(line.plan - line.carriedOver, 0);
      if (base > 0) at(line).amount += base;
    }
    for (const line of prev.expenses) {
      const unpaid = carries(line)
        ? (leftOf.get(lineKey(line.categoryId, line.articleId)) ?? 0)
        : 0;
      if (unpaid > 0) {
        const l = at(line);
        l.amount += unpaid;
        l.carriedOver += unpaid;
      }
    }
    const expenses = [...lines.values()].filter((l) => l.amount > 0);
    await this.save(budgetId, period.key, {
      expenses,
      incomes: src.incomes
        .filter((i) => i.plan > 0)
        .map((i) => ({ incomeTypeId: i.incomeTypeId, amount: i.plan })),
    });
    return this.get(budgetId, period.key);
  }

  /** Сводка периода: план, факт по строкам и «Остаток». */
  async summary(budgetId: string, key: string): Promise<SummaryResponse> {
    const resolved = await this.schedule.resolve(budgetId, key);
    const { period } = resolved;
    const range = { gte: fromIso(period.start), lte: fromIso(period.end) };

    const [plan, categories, incomeTypes, txs, money] = await Promise.all([
      this.load(budgetId, period.key),
      this.prisma.category.findMany({
        where: { budgetId },
        include: { articles: true },
        orderBy: [{ payOrder: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.incomeType.findMany({ where: { budgetId }, orderBy: { id: 'asc' } }),
      this.prisma.transaction.groupBy({
        by: ['categoryId', 'articleId', 'incomeTypeId'],
        where: { budgetId, deletedAt: null, date: range },
        _sum: { amount: true },
      }),
      this.money(budgetId),
    ]);

    // Строки плана; факт по статье идёт в строку статьи, иначе — в строку категории.
    const lines = new Map<string, SummaryResponse['expenses'][number]>();
    const catById = new Map(categories.map((c) => [c.id, c]));
    const ensure = (categoryId: string, articleId: string | null) => {
      const k = lineKey(categoryId, articleId);
      let line = lines.get(k);
      if (!line) {
        const cat = catById.get(categoryId)!;
        const article = articleId ? cat.articles.find((a) => a.id === articleId) : undefined;
        line = {
          categoryId,
          articleId,
          // «Еда · Еда» → «Еда»: статья с именем категории не уточняет ничего
          name: article && article.name !== cat.name ? `${cat.name} · ${article.name}` : cat.name,
          icon: cat.icon,
          plan: 0,
          fact: 0,
          carriedOver: 0,
        };
        lines.set(k, line);
      }
      return line;
    };
    for (const e of plan.expenses) {
      const line = ensure(e.categoryId, e.articleId);
      line.plan = e.amount;
      line.carriedOver = e.carriedOver;
    }

    const incomeFact = new Map<string, number>();
    for (const t of txs) {
      const sum = toNumber(t._sum.amount ?? 0n);
      if (t.categoryId) {
        const articleLine =
          t.articleId && lines.has(lineKey(t.categoryId, t.articleId))
            ? lines.get(lineKey(t.categoryId, t.articleId))!
            : ensure(t.categoryId, null);
        articleLine.fact += -sum;
      } else if (t.incomeTypeId) {
        incomeFact.set(t.incomeTypeId, (incomeFact.get(t.incomeTypeId) ?? 0) + sum);
      }
    }

    const order = new Map(categories.map((c, i) => [c.id, i]));
    const expenses = [...lines.values()].sort(
      (a, b) =>
        order.get(a.categoryId)! - order.get(b.categoryId)! ||
        (a.articleId === null ? -1 : 0) - (b.articleId === null ? -1 : 0) ||
        a.name.localeCompare(b.name, 'ru'),
    );

    const incomePlan = new Map(plan.incomes.map((i) => [i.incomeTypeId, i.amount]));
    const incomes = incomeTypes
      .map((t) => ({
        incomeTypeId: t.id,
        name: t.name,
        guaranteed: t.guaranteed,
        earning: t.earning,
        plan: incomePlan.get(t.id) ?? 0,
        fact: incomeFact.get(t.id) ?? 0,
      }))
      .filter((i) => i.plan > 0 || i.fact > 0);

    // «Осталось оплатить» — по категориям: статьи внутри категории гасят друг друга
    const totals = periodSummary({ money, expenses: byCategory(expenses), incomes });
    return {
      ...resolved,
      ...(await this.closeFlags(budgetId, resolved)),
      streak: await this.streakOf(budgetId, resolved.today),
      totals,
      expenses,
      incomes,
    };
  }

  /** Закрыт ли период и ждёт ли закрытия прошлый (если в нём были план или операции). */
  private async closeFlags(
    budgetId: string,
    r: { period: { key: string }; previousKey: string | null; isCurrent: boolean },
  ) {
    const closes = await this.prisma.periodClose.findMany({
      where: {
        budgetId,
        periodKey: { in: [r.period.key, r.previousKey].filter(Boolean).map((k) => fromIso(k!)) },
      },
      select: { periodKey: true },
    });
    const isClosed = (k: string) => closes.some((c) => toIso(c.periodKey) === k);
    let previousNeedsClose = false;
    if (r.isCurrent && r.previousKey && !isClosed(r.previousKey)) {
      const prev = await this.schedule.resolve(budgetId, r.previousKey);
      const range = { gte: fromIso(prev.period.start), lte: fromIso(prev.period.end) };
      const [ops, plan] = await Promise.all([
        this.prisma.transaction.count({ where: { budgetId, deletedAt: null, date: range } }),
        this.prisma.planItem.count({ where: { budgetId, periodKey: fromIso(r.previousKey) } }),
      ]);
      previousNeedsClose = ops + plan > 0;
    }
    return { closed: isClosed(r.period.key), previousNeedsClose };
  }

  /**
   * Серия записей: дни (в поясе бюджета), когда добавляли операции вручную.
   * Сегодня ещё не записывал — серия не сгорает, считаем от вчера.
   */
  async streakOf(budgetId: string, today: string): Promise<number> {
    const budget = await this.prisma.budget.findUniqueOrThrow({
      where: { id: budgetId },
      select: { timezone: true },
    });
    const rows = await this.prisma.$queryRaw<{ day: Date }[]>`
      SELECT DISTINCT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${budget.timezone})::date AS day
      FROM "Transaction"
      WHERE "budgetId" = ${budgetId}::uuid AND "source" = 'manual' AND "deletedAt" IS NULL
        AND "createdAt" > now() - interval '400 days'`;
    return streak(new Set(rows.map((r) => toIso(r.day))), today);
  }

  /** «Деньги сейчас»: стартовые балансы + все операции счетов, учитываемых в остатке. */
  async money(budgetId: string): Promise<number> {
    const accounts = await this.prisma.account.findMany({
      where: { budgetId, archivedAt: null, includeInRemainder: true },
    });
    let total = 0n;
    for (const a of accounts) {
      const agg = await this.prisma.transaction.aggregate({
        where: { accountId: a.id, deletedAt: null, date: { gte: a.initialDate } },
        _sum: { amount: true },
      });
      total += a.initialBalance + (agg._sum.amount ?? 0n);
    }
    return toNumber(total);
  }

  private async load(budgetId: string, periodKey: string): Promise<Plan> {
    const where = { budgetId, periodKey: fromIso(periodKey) };
    const [expenses, incomes] = await Promise.all([
      this.prisma.planItem.findMany({ where, orderBy: { id: 'asc' } }),
      this.prisma.incomePlanItem.findMany({ where, orderBy: { id: 'asc' } }),
    ]);
    return {
      expenses: expenses.map((e) => ({
        categoryId: e.categoryId,
        articleId: e.articleId,
        amount: toNumber(e.amount),
        carriedOver: toNumber(e.carriedOver),
      })),
      incomes: incomes.map((i) => ({ incomeTypeId: i.incomeTypeId, amount: toNumber(i.amount) })),
    };
  }

  private async save(budgetId: string, periodKey: string, plan: Plan) {
    const key = fromIso(periodKey);
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.planItem.deleteMany({ where: { budgetId, periodKey: key } });
      await tx.incomePlanItem.deleteMany({ where: { budgetId, periodKey: key } });
      await tx.planItem.createMany({
        data: plan.expenses
          .filter((e) => e.amount > 0)
          .map((e) => ({
            budgetId,
            periodKey: key,
            categoryId: e.categoryId,
            articleId: e.articleId,
            amount: BigInt(e.amount),
            carriedOver: BigInt(e.carriedOver),
          })),
      });
      await tx.incomePlanItem.createMany({
        data: plan.incomes
          .filter((i) => i.amount > 0)
          .map((i) => ({
            budgetId,
            periodKey: key,
            incomeTypeId: i.incomeTypeId,
            amount: BigInt(i.amount),
          })),
      });
    });
  }

  /** Категории, статьи и типы доходов должны принадлежать этому бюджету. */
  private async assertOwned(budgetId: string, input: PutPlanData) {
    const catIds = [...new Set(input.expenses.map((e) => e.categoryId))];
    const artIds = [...new Set(input.expenses.flatMap((e) => (e.articleId ? [e.articleId] : [])))];
    const incIds = [...new Set(input.incomes.map((i) => i.incomeTypeId))];
    const [cats, arts, incs] = await Promise.all([
      this.prisma.category.findMany({
        where: { budgetId, id: { in: catIds } },
        select: { id: true },
      }),
      this.prisma.article.findMany({
        where: { id: { in: artIds }, category: { budgetId } },
        select: { id: true, categoryId: true },
      }),
      this.prisma.incomeType.count({ where: { budgetId, id: { in: incIds } } }),
    ]);
    const artCat = new Map(arts.map((a) => [a.id, a.categoryId]));
    const badArticle = input.expenses.some(
      (e) => e.articleId && artCat.get(e.articleId) !== e.categoryId,
    );
    if (cats.length !== catIds.length || badArticle || incs !== incIds.length) {
      throw new BadRequestException('Неизвестная категория, статья или тип дохода');
    }
  }
}
