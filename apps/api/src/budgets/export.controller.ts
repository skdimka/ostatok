import { Controller, Get, Header, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { toIso } from '../common/dates';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma.service';
import { BudgetAccess } from './budget-access.service';

/** «1234.5» с запятой — так Excel в русской локали поймёт число. */
const rub = (k: bigint) => (Number(k) / 100).toFixed(2).replace('.', ',');
/** Экранирование для CSV с разделителем «;». */
const cell = (v: string | null | undefined) => {
  const s = v ?? '';
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: (string | null | undefined)[][]) =>
  // BOM — чтобы Excel открыл UTF-8 без кракозябр
  '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';

@Controller('budgets/:budgetId/export')
export class ExportController {
  constructor(
    private readonly access: BudgetAccess,
    private readonly prisma: PrismaService,
  ) {}

  /** Выгрузка в CSV: операции (по умолчанию) или планы всех периодов. */
  @Get()
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Query(new ZodPipe(z.object({ kind: z.enum(['operations', 'plans']).default('operations') })))
    q: { kind: 'operations' | 'plans' },
    @CurrentUser() user: AuthUser,
  ): Promise<string> {
    await this.access.require(budgetId, user.id);

    if (q.kind === 'plans') {
      const items = await this.prisma.planItem.findMany({
        where: { budgetId },
        include: { category: true, article: true },
        orderBy: [{ periodKey: 'asc' }, { category: { payOrder: 'asc' } }],
      });
      const incomes = await this.prisma.incomePlanItem.findMany({
        where: { budgetId },
        include: { incomeType: true },
        orderBy: { periodKey: 'asc' },
      });
      return csv([
        ['Период', 'Вид', 'Категория / тип дохода', 'Статья', 'План', 'Из них перенос'],
        ...items.map((i) => [
          toIso(i.periodKey),
          'Расход',
          i.category.name,
          i.article?.name,
          rub(i.amount),
          rub(i.carriedOver),
        ]),
        ...incomes.map((i) => [
          toIso(i.periodKey),
          'Доход',
          i.incomeType.name,
          '',
          rub(i.amount),
          '',
        ]),
      ]);
    }

    const txs = await this.prisma.transaction.findMany({
      where: { budgetId, deletedAt: null },
      include: { category: true, article: true, incomeType: true, account: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    return csv([
      [
        'Дата',
        'Вид',
        'Категория / тип дохода',
        'Статья',
        'Сумма',
        'Счёт',
        'Комментарий',
        'Источник',
      ],
      ...txs.map((t) => [
        toIso(t.date),
        t.transferId ? 'Перевод' : t.amount < 0n ? 'Расход' : 'Доход',
        t.category?.name ?? t.incomeType?.name,
        t.article?.name,
        rub(t.amount),
        t.account.name,
        t.comment,
        t.source,
      ]),
    ]);
  }
}
