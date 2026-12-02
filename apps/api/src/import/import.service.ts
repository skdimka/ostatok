import { BadRequestException, Injectable } from '@nestjs/common';
import { addMonths, parseISODate, toISODate } from '@ostatok/core';
import type { ImportDoc, ImportPreview, ImportResult } from '@ostatok/shared';
import { randomUUID } from 'node:crypto';
import { ScheduleService } from '../budgets/schedule.service';
import { fromIso, toIso } from '../common/dates';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { parseBudgetSheet } from './budget-sheet';
import { readXlsx } from './xlsx';

const k = (s: string) => s.trim().toLowerCase();

@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  async preview(file: Buffer): Promise<ImportPreview> {
    let sheets;
    try {
      sheets = await readXlsx(file);
    } catch {
      throw new BadRequestException('Не получилось прочитать файл. Нужен .xlsx');
    }
    return parseBudgetSheet(sheets);
  }

  /**
   * Заменяет категории, типы доходов, планы и операции бюджета данными из документа.
   * Счета и стартовый баланс не трогает: операции до стартовой даты идут в факт,
   * но «Деньги сейчас» не меняют.
   */
  async apply(budgetId: string, userId: string, doc: ImportDoc): Promise<ImportResult> {
    const catNames = new Map(doc.categories.map((c) => [k(c.name), c]));
    const incNames = new Set(doc.incomeTypes.map((t) => k(t.name)));
    const hasArticle = (cat: string, art: string) =>
      catNames.get(k(cat))?.articles.some((a) => k(a) === k(art)) ?? false;
    const problems: string[] = [];
    for (const t of doc.transactions) {
      if (t.amount < 0 && (!t.category || !catNames.has(k(t.category))))
        problems.push(`${t.date}: неизвестная категория «${t.category}»`);
      if (t.amount < 0 && t.article && t.category && !hasArticle(t.category, t.article))
        problems.push(`${t.date}: неизвестная статья «${t.article}»`);
      if (t.amount > 0 && (!t.incomeType || !incNames.has(k(t.incomeType))))
        problems.push(`${t.date}: неизвестный тип дохода «${t.incomeType}»`);
    }
    for (const p of doc.plans) {
      for (const e of p.expenses)
        if (!catNames.has(k(e.category)) || (e.article && !hasArticle(e.category, e.article)))
          problems.push(`план ${p.date}: неизвестная строка «${e.category} / ${e.article}»`);
      for (const i of p.incomes)
        if (!incNames.has(k(i.incomeType)))
          problems.push(`план ${p.date}: неизвестный доход «${i.incomeType}»`);
    }
    if (problems.length)
      throw new BadRequestException({ message: problems.slice(0, 5).join('; ') });

    const dates = [...doc.transactions.map((t) => t.date), ...doc.plans.map((p) => p.date)].sort();
    if (dates[0]) await this.extendSchedule(budgetId, dates[0]);

    // Ключ периода для каждого плана; два плана в одном периоде — ошибка в источнике.
    const planKeys = new Map<string, ImportDoc['plans'][number]>();
    for (const p of doc.plans) {
      const { period } = await this.schedule.resolveDate(budgetId, p.date);
      if (planKeys.has(period.key))
        throw new BadRequestException(`Два плана попадают в один период ${period.key}`);
      planKeys.set(period.key, p);
    }

    // Прошедшие периоды — история из таблицы: перенос там уже сделан, закрываем без вопросов
    const today = await this.schedule.today(budgetId);
    const past = dates[0]
      ? (await this.schedule.periodsIn(budgetId, dates[0], today)).filter((p) => p.end < today)
      : [];
    const sumIn = (from: string, to: string, sign: 1 | -1) =>
      doc.transactions
        .filter((t) => t.date >= from && t.date <= to && Math.sign(t.amount) === sign)
        .reduce((s, t) => s + Math.abs(t.amount), 0);

    const account = await this.prisma.account.findFirst({
      where: { budgetId, archivedAt: null },
      orderBy: [{ includeInRemainder: 'desc' }, { id: 'asc' }],
    });
    if (!account) throw new BadRequestException('Нет ни одного счёта');

    return this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        await tx.transaction.deleteMany({ where: { budgetId } });
        await tx.planItem.deleteMany({ where: { budgetId } });
        await tx.incomePlanItem.deleteMany({ where: { budgetId } });
        await tx.category.deleteMany({ where: { budgetId } });
        await tx.incomeType.deleteMany({ where: { budgetId } });

        const catIds = new Map<string, string>();
        const artIds = new Map<string, string>();
        for (const [i, c] of doc.categories.entries()) {
          const created = await tx.category.create({
            data: {
              budgetId,
              name: c.name,
              icon: c.icon,
              payOrder: i,
              carryOver: c.carryOver,
              articles: { create: c.articles.map((name) => ({ name })) },
            },
            include: { articles: true },
          });
          catIds.set(k(c.name), created.id);
          for (const a of created.articles) artIds.set(`${k(c.name)}/${k(a.name)}`, a.id);
        }
        const incIds = new Map<string, string>();
        for (const t of doc.incomeTypes) {
          const created = await tx.incomeType.create({
            data: { budgetId, name: t.name, guaranteed: t.guaranteed, earning: t.earning },
          });
          incIds.set(k(t.name), created.id);
        }

        let planRows = 0;
        for (const [key, p] of planKeys) {
          // Повтор строки (категория+статья) в одном плане — суммируем.
          const lines = new Map<
            string,
            { categoryId: string; articleId: string | null; amount: number }
          >();
          for (const e of p.expenses) {
            const categoryId = catIds.get(k(e.category))!;
            const articleId = e.article ? artIds.get(`${k(e.category)}/${k(e.article)}`)! : null;
            const id = `${categoryId}/${articleId}`;
            const line = lines.get(id) ?? { categoryId, articleId, amount: 0 };
            line.amount += e.amount;
            lines.set(id, line);
          }
          await tx.planItem.createMany({
            data: [...lines.values()].map((l) => ({
              budgetId,
              periodKey: fromIso(key),
              ...l,
              amount: BigInt(l.amount),
            })),
          });
          const incomes = new Map<string, number>();
          for (const i of p.incomes) {
            const id = incIds.get(k(i.incomeType))!;
            incomes.set(id, (incomes.get(id) ?? 0) + i.amount);
          }
          await tx.incomePlanItem.createMany({
            data: [...incomes].map(([incomeTypeId, amount]) => ({
              budgetId,
              periodKey: fromIso(key),
              incomeTypeId,
              amount: BigInt(amount),
            })),
          });
          planRows++;
        }

        await tx.transaction.createMany({
          data: doc.transactions.map((t) => ({
            id: randomUUID(),
            budgetId,
            accountId: account.id,
            authorId: userId,
            source: 'import' as const,
            date: fromIso(t.date),
            amount: BigInt(t.amount),
            categoryId: t.amount < 0 ? catIds.get(k(t.category!))! : null,
            articleId:
              t.amount < 0 && t.article ? artIds.get(`${k(t.category!)}/${k(t.article)}`)! : null,
            incomeTypeId: t.amount > 0 ? incIds.get(k(t.incomeType!))! : null,
            comment: t.comment,
          })),
        });

        await tx.periodClose.deleteMany({ where: { budgetId } });
        await tx.periodClose.createMany({
          data: past.map((p) => ({
            budgetId,
            periodKey: fromIso(p.key),
            income: BigInt(sumIn(p.start, p.end, 1)),
            expense: BigInt(sumIn(p.start, p.end, -1)),
            money: 0n,
            carried: 0n,
            carry: [],
            closedById: userId,
          })),
        });

        return {
          transactions: doc.transactions.length,
          plans: planRows,
          categories: doc.categories.length,
        };
      },
      { timeout: 60_000 },
    );
  }

  /** График должен покрывать самую раннюю дату импорта (с запасом в месяц). */
  private async extendSchedule(budgetId: string, earliest: string) {
    const first = await this.prisma.periodScheduleVersion.findFirst({
      where: { budgetId },
      orderBy: { effectiveFrom: 'asc' },
    });
    if (!first) throw new BadRequestException('Сначала настрой график выплат');
    const { year, month } = parseISODate(earliest);
    const m = addMonths(year, month, -1);
    const need = toISODate(m.year, m.month, 1);
    if (toIso(first.effectiveFrom) > need) {
      await this.prisma.periodScheduleVersion.update({
        where: { id: first.id },
        data: { effectiveFrom: fromIso(need) },
      });
    }
  }
}
