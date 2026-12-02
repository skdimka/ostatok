import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TransactionData, TransactionDto } from '@ostatok/shared';
import { fromIso, toIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Transaction } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';

export function toDto(t: Transaction): TransactionDto {
  return {
    id: t.id,
    accountId: t.accountId,
    date: toIso(t.date),
    amount: toNumber(t.amount),
    categoryId: t.categoryId,
    articleId: t.articleId,
    incomeTypeId: t.incomeTypeId,
    comment: t.comment,
    transferId: t.transferId,
    source: t.source,
    authorId: t.authorId,
    updatedAt: t.updatedAt.toISOString(),
  };
}

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(budgetId: string, from: string, to: string): Promise<TransactionDto[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { budgetId, deletedAt: null, date: { gte: fromIso(from), lte: fromIso(to) } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
    });
    return rows.map(toDto);
  }

  /**
   * Создать или изменить операцию с id от клиента. Повтор того же запроса
   * (офлайн-очередь, плохая связь) не создаёт дубль.
   */
  async upsert(
    budgetId: string,
    userId: string,
    id: string,
    input: TransactionData,
  ): Promise<{ created: boolean; transaction: TransactionDto }> {
    const existing = await this.prisma.transaction.findUnique({ where: { id } });
    if (existing && existing.budgetId !== budgetId)
      throw new NotFoundException('Операция не найдена');
    if (existing?.transferId) throw new BadRequestException('Это перевод — меняется целиком');

    const accountId =
      input.accountId ?? existing?.accountId ?? (await this.defaultAccount(budgetId));
    await this.assertOwned(budgetId, { ...input, accountId });

    const data = {
      accountId,
      date: fromIso(input.date),
      amount: BigInt(input.amount),
      categoryId: input.categoryId,
      articleId: input.articleId,
      incomeTypeId: input.incomeTypeId,
      comment: input.comment || null,
      // Изменение удалённой операции её восстанавливает.
      deletedAt: null,
    };
    const row = existing
      ? await this.prisma.transaction.update({ where: { id }, data })
      : await this.prisma.transaction.create({
          data: { id, budgetId, authorId: userId, source: 'manual', ...data },
        });
    return { created: !existing, transaction: toDto(row) };
  }

  /** Мягкое удаление: повтор — тоже 204. */
  async remove(budgetId: string, id: string): Promise<void> {
    const row = await this.prisma.transaction.findUnique({ where: { id } });
    if (!row || row.budgetId !== budgetId) throw new NotFoundException('Операция не найдена');
    if (row.transferId) throw new BadRequestException('Это перевод — удаляется целиком');
    if (!row.deletedAt) {
      await this.prisma.transaction.update({ where: { id }, data: { deletedAt: new Date() } });
    }
  }

  private async defaultAccount(budgetId: string): Promise<string> {
    const a = await this.prisma.account.findFirst({
      where: { budgetId, archivedAt: null },
      orderBy: [{ includeInRemainder: 'desc' }, { id: 'asc' }],
    });
    if (!a) throw new BadRequestException('Нет ни одного счёта');
    return a.id;
  }

  private async assertOwned(
    budgetId: string,
    t: {
      accountId: string;
      categoryId: string | null;
      articleId: string | null;
      incomeTypeId: string | null;
    },
  ) {
    const [account, category, article, incomeType] = await Promise.all([
      this.prisma.account.count({ where: { id: t.accountId, budgetId } }),
      t.categoryId ? this.prisma.category.count({ where: { id: t.categoryId, budgetId } }) : 1,
      t.articleId
        ? this.prisma.article.count({ where: { id: t.articleId, categoryId: t.categoryId! } })
        : 1,
      t.incomeTypeId
        ? this.prisma.incomeType.count({ where: { id: t.incomeTypeId, budgetId } })
        : 1,
    ]);
    if (!account || !category || !article || !incomeType) {
      throw new BadRequestException('Неизвестный счёт, категория, статья или тип дохода');
    }
  }
}
