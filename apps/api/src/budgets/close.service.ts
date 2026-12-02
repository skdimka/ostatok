import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { unpaidLines } from '@ostatok/core';
import type { ClosePeriodData, ClosePreview } from '@ostatok/shared';
import { randomUUID } from 'node:crypto';
import { fromIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { AccountsService } from './accounts.service';
import { PlanService } from './plan.service';
import { ScheduleService } from './schedule.service';
import { TemplatesService } from './templates.service';

const lineKey = (c: string, a: string | null) => `${c}/${a ?? ''}`;

/**
 * Закрытие периода: итоги, перенос неоплаченного в план следующего периода
 * и «отложить в подушку». Сверка счетов идёт отдельными запросами до закрытия.
 */
@Injectable()
export class CloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plan: PlanService,
    private readonly accounts: AccountsService,
    private readonly schedule: ScheduleService,
    private readonly templates: TemplatesService,
  ) {}

  async preview(budgetId: string, key: string): Promise<ClosePreview> {
    const s = await this.plan.summary(budgetId, key);
    const [closed, categories, accounts] = await Promise.all([
      this.prisma.periodClose.findUnique({
        where: { budgetId_periodKey: { budgetId, periodKey: fromIso(s.period.key) } },
      }),
      this.prisma.category.findMany({ where: { budgetId }, select: { id: true, carryOver: true } }),
      this.accounts.list(budgetId),
    ]);
    const carryOver = new Map(categories.map((c) => [c.id, c.carryOver]));
    return {
      period: s.period,
      nextKey: s.nextKey,
      closed: closed
        ? {
            closedAt: closed.closedAt.toISOString(),
            saved: toNumber(closed.saved),
            carried: toNumber(closed.carried),
          }
        : null,
      income: s.incomes.reduce((a, i) => a + i.fact, 0),
      expense: s.totals.spent,
      money: s.totals.money,
      accounts: accounts.filter((a) => !a.archived),
      // Не больше неоплаченного по категории
      unpaid: unpaidLines(s.expenses).map((l) => ({
        categoryId: l.categoryId,
        articleId: l.articleId,
        name: l.name,
        icon: l.icon,
        amount: l.left,
        carryOver: carryOver.get(l.categoryId) ?? false,
      })),
    };
  }

  async close(budgetId: string, userId: string, key: string, input: ClosePeriodData) {
    const p = await this.preview(budgetId, key);
    if (p.closed) throw new ConflictException('Период уже закрыт');
    if (p.period.start > (await this.schedule.today(budgetId)))
      throw new BadRequestException('Период ещё не начался');
    if (!p.nextKey) throw new BadRequestException('Нет следующего периода');

    const unpaid = new Map(p.unpaid.map((u) => [lineKey(u.categoryId, u.articleId), u]));
    const carry = input.carry.map((c) => {
      const u = unpaid.get(lineKey(c.categoryId, c.articleId));
      if (!u) throw new BadRequestException('Переносить можно только неоплаченное');
      return { categoryId: u.categoryId, articleId: u.articleId, amount: u.amount };
    });
    const carried = carry.reduce((a, c) => a + c.amount, 0);

    if (input.save) {
      const [from, to] = await Promise.all([
        this.accounts.find(budgetId, input.save.fromAccountId),
        this.accounts.find(budgetId, input.save.toAccountId),
      ]);
      if (from.id === to.id) throw new BadRequestException('Счета должны быть разными');
    }

    const nextKey = fromIso(p.nextKey);
    // План следующего периода ещё пустой — заполним его шаблонами
    const next = await this.schedule.resolve(budgetId, p.nextKey);
    const nextEmpty = !(await this.prisma.planItem.count({
      where: { budgetId, periodKey: nextKey },
    }));
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Перенос: прибавляем к строке плана следующего периода (или создаём её).
      for (const c of carry) {
        const existing = await tx.planItem.findFirst({
          where: { budgetId, periodKey: nextKey, categoryId: c.categoryId, articleId: c.articleId },
        });
        if (existing) {
          await tx.planItem.update({
            where: { id: existing.id },
            data: {
              amount: { increment: BigInt(c.amount) },
              carriedOver: { increment: BigInt(c.amount) },
            },
          });
        } else {
          await tx.planItem.create({
            data: {
              budgetId,
              periodKey: nextKey,
              categoryId: c.categoryId,
              articleId: c.articleId,
              amount: BigInt(c.amount),
              carriedOver: BigInt(c.amount),
            },
          });
        }
      }

      if (input.save) {
        const transferId = randomUUID();
        const common = {
          budgetId,
          transferId,
          authorId: userId,
          date: fromIso(await this.schedule.today(budgetId)),
          comment: 'В подушку при закрытии периода',
          source: 'manual' as const,
        };
        await tx.transaction.createMany({
          data: [
            {
              id: randomUUID(),
              accountId: input.save.fromAccountId,
              amount: BigInt(-input.save.amount),
              ...common,
            },
            {
              id: randomUUID(),
              accountId: input.save.toAccountId,
              amount: BigInt(input.save.amount),
              ...common,
            },
          ],
        });
      }

      if (nextEmpty) await this.templates.applyTo(budgetId, next.period, tx, true);

      await tx.periodClose.create({
        data: {
          budgetId,
          periodKey: fromIso(p.period.key),
          income: BigInt(p.income),
          expense: BigInt(p.expense),
          money: BigInt(p.money),
          carried: BigInt(carried),
          saved: BigInt(input.save?.amount ?? 0),
          carry,
          closedById: userId,
        },
      });
    });
    return this.preview(budgetId, key);
  }
}
