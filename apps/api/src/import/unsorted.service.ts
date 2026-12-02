import { BadRequestException, Injectable } from '@nestjs/common';
import type { ResolveUnsortedData, UnsortedResponse } from '@ostatok/shared';
import { randomUUID } from 'node:crypto';
import { toIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { counterContract, groupKey, rulePattern } from './statements';

export const UNSORTED = 'unsorted';
const LOOKS_TRANSFER = /перевод|договор|пополнение|внесение|снятие|кредитных организациях|c2a/i;

type Db = PrismaService | Prisma.TransactionClient;

/**
 * «Не разобрано»: служебная категория и тип дохода для операций из выписок,
 * на которые человек решил ответить позже. Деньги на счетах верные сразу,
 * а категории назначаются потом — группами «один получатель».
 */
@Injectable()
export class UnsortedService {
  constructor(private readonly prisma: PrismaService) {}

  /** Служебные категория и тип дохода (создаются при первом «разберу позже»). */
  async ensure(budgetId: string, db: Db = this.prisma) {
    let category = await db.category.findFirst({ where: { budgetId, system: UNSORTED } });
    category ??= await db.category.create({
      data: { budgetId, name: 'Не разобрано', icon: '❓', payOrder: 9_999, system: UNSORTED },
    });
    let incomeType = await db.incomeType.findFirst({ where: { budgetId, system: UNSORTED } });
    incomeType ??= await db.incomeType.create({
      data: { budgetId, name: 'Не разобрано', guaranteed: false, earning: false, system: UNSORTED },
    });
    return { categoryId: category.id, incomeTypeId: incomeType.id };
  }

  async list(budgetId: string): Promise<UnsortedResponse> {
    const txs = await this.prisma.transaction.findMany({
      where: {
        budgetId,
        deletedAt: null,
        OR: [{ category: { system: UNSORTED } }, { incomeType: { system: UNSORTED } }],
      },
      orderBy: { date: 'asc' },
      select: { id: true, date: true, amount: true, comment: true, accountId: true },
    });
    const groups = new Map<string, UnsortedResponse['groups'][number]>();
    let total = 0;
    for (const t of txs) {
      const amount = toNumber(t.amount);
      total += Math.abs(amount);
      const sign = amount < 0 ? -1 : 1;
      const description = t.comment ?? '';
      const key = `${sign}|${t.accountId}|${groupKey(description)}`;
      const date = toIso(t.date);
      const g = groups.get(key) ?? {
        key,
        sign,
        title: description || 'Без описания',
        count: 0,
        total: 0,
        from: date,
        to: date,
        counterRef: counterContract(description),
        looksTransfer: LOOKS_TRANSFER.test(description),
        accountId: t.accountId,
        txIds: [],
      };
      g.count++;
      g.total += amount;
      g.to = date;
      g.txIds.push(t.id);
      groups.set(key, g);
    }
    return {
      count: txs.length,
      total,
      groups: [...groups.values()].sort(
        (a, b) => b.count - a.count || Math.abs(b.total) - Math.abs(a.total),
      ),
    };
  }

  /** Ответ на группу: категория, доход или «мой счёт» (операции → переводы). */
  async resolve(budgetId: string, userId: string, input: ResolveUnsortedData) {
    const txs = await this.prisma.transaction.findMany({
      where: {
        id: { in: input.txIds },
        budgetId,
        deletedAt: null,
        OR: [{ category: { system: UNSORTED } }, { incomeType: { system: UNSORTED } }],
      },
    });
    if (txs.length !== input.txIds.length)
      throw new BadRequestException('Часть операций уже разобрана — обнови список');
    const a = input.action;

    if (a.kind === 'category') {
      const ok = await this.prisma.category.count({
        where: { id: a.categoryId, budgetId, system: null },
      });
      const okArt = a.articleId
        ? await this.prisma.article.count({ where: { id: a.articleId, categoryId: a.categoryId } })
        : 1;
      if (!ok || !okArt) throw new BadRequestException('Неизвестная категория');
      if (txs.some((t) => t.amount > 0n))
        throw new BadRequestException('Поступление не может быть расходом');
      await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.transaction.updateMany({
          where: { id: { in: input.txIds } },
          data: { categoryId: a.categoryId, articleId: a.articleId },
        });
        const pattern = a.remember ? rulePattern(txs[0]!.comment ?? '') : null;
        if (pattern) {
          await tx.categorizationRule.upsert({
            where: { budgetId_pattern: { budgetId, pattern } },
            create: { budgetId, pattern, categoryId: a.categoryId, articleId: a.articleId },
            update: { categoryId: a.categoryId, articleId: a.articleId },
          });
        }
      });
      return { resolved: txs.length };
    }

    if (a.kind === 'income') {
      const ok = await this.prisma.incomeType.count({
        where: { id: a.incomeTypeId, budgetId, system: null },
      });
      if (!ok) throw new BadRequestException('Неизвестный тип дохода');
      if (txs.some((t) => t.amount < 0n))
        throw new BadRequestException('Расход не может быть доходом');
      await this.prisma.transaction.updateMany({
        where: { id: { in: input.txIds } },
        data: { incomeTypeId: a.incomeTypeId },
      });
      return { resolved: txs.length };
    }

    // «Мой счёт»: каждая операция становится переводом между своими счетами
    const target = await this.prisma.account.findFirst({ where: { id: a.accountId, budgetId } });
    if (!target) throw new BadRequestException('Неизвестный счёт');
    if (txs.some((t) => t.accountId === target.id))
      throw new BadRequestException('Перевод на тот же счёт');
    await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.transaction.updateMany({
        where: { id: { in: input.txIds } },
        data: { deletedAt: new Date() },
      });
      await tx.transaction.createMany({
        data: txs.flatMap((t) => {
          const transferId = randomUUID();
          const abs = t.amount < 0n ? -t.amount : t.amount;
          const [from, to] = t.amount < 0n ? [t.accountId, target.id] : [target.id, t.accountId];
          const base = {
            budgetId,
            transferId,
            authorId: userId,
            date: t.date,
            comment: t.comment,
            source: t.source,
          };
          return [
            { id: randomUUID(), ...base, accountId: from, amount: -abs },
            { id: randomUUID(), ...base, accountId: to, amount: abs },
          ];
        }),
      });
      // Договор получателя — это и есть этот счёт: в следующих выписках узнаем сами
      const ref = counterContract(txs[0]!.comment ?? '');
      if (ref && !target.bankRef)
        await tx.account.update({ where: { id: target.id }, data: { bankRef: ref } });
    });
    return { resolved: txs.length };
  }
}
