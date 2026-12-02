import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  AccountDto,
  CreateAccountInput,
  ReconcileData,
  ReconcileResult,
  TransferData,
  UpdateAccountInput,
} from '@ostatok/shared';
import { randomUUID } from 'node:crypto';
import { fromIso, toIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { Account, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { ScheduleService } from './schedule.service';
import { toDto } from './transactions.service';

type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  async list(budgetId: string): Promise<AccountDto[]> {
    const accounts = await this.prisma.account.findMany({
      where: { budgetId },
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    });
    return Promise.all(accounts.map((a) => this.dto(a)));
  }

  async create(budgetId: string, input: CreateAccountInput): Promise<AccountDto> {
    const a = await this.prisma.account.create({
      data: {
        budgetId,
        name: input.name,
        type: input.type,
        includeInRemainder: input.includeInRemainder ?? input.type !== 'savings',
        initialBalance: BigInt(input.balance),
        initialDate: fromIso(await this.schedule.today(budgetId)),
      },
    });
    return this.dto(a);
  }

  async update(budgetId: string, id: string, input: UpdateAccountInput): Promise<AccountDto> {
    const a = await this.find(budgetId, id);
    if (input.archived) {
      const active = await this.prisma.account.count({
        where: { budgetId, archivedAt: null, id: { not: id } },
      });
      if (!active) throw new BadRequestException('Нельзя убрать последний счёт');
    }
    const updated = await this.prisma.account.update({
      where: { id: a.id },
      data: {
        name: input.name,
        type: input.type,
        includeInRemainder: input.includeInRemainder,
        archivedAt: input.archived === undefined ? undefined : input.archived ? new Date() : null,
      },
    });
    return this.dto(updated);
  }

  /** Баланс счёта: стартовый + операции не раньше стартовой даты. */
  async balance(a: Account, db: Db = this.prisma): Promise<number> {
    const agg = await db.transaction.aggregate({
      where: { accountId: a.id, deletedAt: null, date: { gte: a.initialDate } },
      _sum: { amount: true },
    });
    return toNumber(a.initialBalance + (agg._sum.amount ?? 0n));
  }

  // ─── Переводы ────────────────────────────────────────────────────────────

  /** Перевод с id от клиента: две строки с общим transferId. Повтор — правка. */
  async putTransfer(budgetId: string, userId: string, transferId: string, t: TransferData) {
    await Promise.all([this.find(budgetId, t.fromAccountId), this.find(budgetId, t.toAccountId)]);
    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const legs = await tx.transaction.findMany({ where: { transferId } });
      if (legs.some((l) => l.budgetId !== budgetId))
        throw new NotFoundException('Перевод не найден');
      await tx.transaction.deleteMany({ where: { transferId } });
      const common = {
        budgetId,
        transferId,
        authorId: legs[0]?.authorId ?? userId,
        date: fromIso(t.date),
        comment: t.comment,
        source: 'manual' as const,
      };
      await tx.transaction.createMany({
        data: [
          { id: randomUUID(), accountId: t.fromAccountId, amount: BigInt(-t.amount), ...common },
          { id: randomUUID(), accountId: t.toAccountId, amount: BigInt(t.amount), ...common },
        ],
      });
      const created = await tx.transaction.findMany({ where: { transferId } });
      return { created: legs.length === 0, legs: created.map(toDto) };
    });
  }

  async deleteTransfer(budgetId: string, transferId: string) {
    const legs = await this.prisma.transaction.findMany({ where: { transferId } });
    if (!legs.length || legs.some((l) => l.budgetId !== budgetId))
      throw new NotFoundException('Перевод не найден');
    await this.prisma.transaction.updateMany({
      where: { transferId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }

  // ─── Сверка ──────────────────────────────────────────────────────────────

  /**
   * Сверка счёта с банком. Разницу можно закрыть корректировкой: минус — расход
   * на выбранную категорию, плюс — доход выбранного типа. Без корректировки
   * разница остаётся («разберусь позже»).
   */
  async reconcile(
    budgetId: string,
    userId: string,
    accountId: string,
    input: ReconcileData,
  ): Promise<ReconcileResult> {
    const account = await this.find(budgetId, accountId);
    const expected = await this.balance(account);
    const actual = input.method === 'manual' ? input.actual! : null;
    const diff = actual === null ? 0 : actual - expected;

    // Корректировка ложится в последний день закрываемого периода (если он уже прошёл).
    let date = await this.schedule.today(budgetId);
    if (input.periodKey) {
      const { period } = await this.schedule.resolve(budgetId, input.periodKey);
      if (period.end < date) date = period.end;
    }
    if (date < toIso(account.initialDate)) date = toIso(account.initialDate);

    let adjustmentTransactionId: string | null = null;
    if (diff !== 0 && input.fixStart) {
      await this.prisma.account.update({
        where: { id: account.id },
        data: { initialBalance: account.initialBalance + BigInt(diff) },
      });
    } else if (diff !== 0 && input.adjustment) {
      const { categoryId, articleId, incomeTypeId } = input.adjustment;
      if (diff < 0) {
        if (!categoryId) throw new BadRequestException('Выбери категорию для корректировки');
        const ok = await this.prisma.category.count({ where: { id: categoryId, budgetId } });
        const okArticle = articleId
          ? await this.prisma.article.count({ where: { id: articleId, categoryId } })
          : 1;
        if (!ok || !okArticle) throw new BadRequestException('Неизвестная категория');
      } else {
        if (!incomeTypeId) throw new BadRequestException('Выбери тип дохода для корректировки');
        if (!(await this.prisma.incomeType.count({ where: { id: incomeTypeId, budgetId } })))
          throw new BadRequestException('Неизвестный тип дохода');
      }
      adjustmentTransactionId = randomUUID();
      await this.prisma.transaction.create({
        data: {
          id: adjustmentTransactionId,
          budgetId,
          accountId,
          authorId: userId,
          date: fromIso(date),
          amount: BigInt(diff),
          categoryId: diff < 0 ? categoryId : null,
          articleId: diff < 0 ? (articleId ?? null) : null,
          incomeTypeId: diff > 0 ? incomeTypeId : null,
          comment: `Корректировка при сверке: ${account.name}`,
          source: 'reconciliation',
        },
      });
    }

    await this.prisma.reconciliation.create({
      data: {
        budgetId,
        accountId,
        periodKey: input.periodKey ? fromIso(input.periodKey) : null,
        method: input.method,
        expected: BigInt(expected),
        actual: actual === null ? null : BigInt(actual),
        adjustmentTransactionId,
        createdById: userId,
      },
    });
    return { expected, actual, diff, adjustmentTransactionId };
  }

  async find(budgetId: string, id: string): Promise<Account> {
    const a = await this.prisma.account.findUnique({ where: { id } });
    if (!a || a.budgetId !== budgetId) throw new NotFoundException('Счёт не найден');
    return a;
  }

  private async dto(a: Account): Promise<AccountDto> {
    const last = await this.prisma.reconciliation.findFirst({
      where: { accountId: a.id, method: { not: 'skip' } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      includeInRemainder: a.includeInRemainder,
      archived: a.archivedAt !== null,
      balance: await this.balance(a),
      lastReconciledAt: last ? last.createdAt.toISOString() : null,
    };
  }
}
