import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { templateShare, type Period } from '@ostatok/core';
import type { TemplateData, TemplateDto } from '@ostatok/shared';
import { fromIso } from '../common/dates';
import { toNumber } from '../common/money';
import type { PlanTemplate, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { ScheduleService } from './schedule.service';

type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  async list(budgetId: string): Promise<TemplateDto[]> {
    const [rows, { period }] = await Promise.all([
      this.prisma.planTemplate.findMany({ where: { budgetId }, orderBy: { createdAt: 'asc' } }),
      this.schedule.resolve(budgetId, 'current'),
    ]);
    const monthKeys = await this.schedule.monthKeys(budgetId, period.key);
    return rows.map((t) => ({
      id: t.id,
      categoryId: t.categoryId,
      articleId: t.articleId,
      amount: toNumber(t.amount),
      recurrence: t.recurrence,
      split: t.split,
      firstAmount: t.firstAmount === null ? null : toNumber(t.firstAmount),
      month: t.month,
      currentShare: templateShare(this.core(t), period, monthKeys),
    }));
  }

  async save(budgetId: string, input: TemplateData, id?: string) {
    const okCat = await this.prisma.category.count({ where: { id: input.categoryId, budgetId } });
    const okArt = input.articleId
      ? await this.prisma.article.count({
          where: { id: input.articleId, categoryId: input.categoryId },
        })
      : 1;
    if (!okCat || !okArt) throw new BadRequestException('Неизвестная категория или статья');
    const data = {
      categoryId: input.categoryId,
      articleId: input.articleId,
      amount: BigInt(input.amount),
      recurrence: input.recurrence,
      split: input.split,
      firstAmount:
        input.split === 'custom' && input.firstAmount !== null ? BigInt(input.firstAmount) : null,
      month: input.recurrence === 'year' ? input.month : null,
    };
    if (id) {
      await this.find(budgetId, id);
      await this.prisma.planTemplate.update({ where: { id }, data });
    } else {
      await this.prisma.planTemplate.create({ data: { budgetId, ...data } });
    }
    return this.list(budgetId);
  }

  async remove(budgetId: string, id: string) {
    await this.find(budgetId, id);
    await this.prisma.planTemplate.delete({ where: { id } });
  }

  /**
   * Добавить шаблоны в план периода: к существующей строке прибавляем долю шаблона,
   * нет строки — создаём. Перенос (carriedOver) не трогаем.
   */
  /** Доли шаблонов в периоде (только ненулевые). */
  async sharesFor(budgetId: string, period: Period, db: Db = this.prisma) {
    const templates = await db.planTemplate.findMany({ where: { budgetId } });
    if (!templates.length) return [];
    const monthKeys = await this.schedule.monthKeys(budgetId, period.key);
    return templates
      .map((t) => ({
        templateId: t.id,
        categoryId: t.categoryId,
        articleId: t.articleId,
        share: templateShare(this.core(t), period, monthKeys),
      }))
      .filter((x) => x.share > 0);
  }

  /**
   * Добавить шаблоны в план периода. По умолчанию строки, которые уже есть в плане,
   * не трогаем — повторное применение ничего не удваивает. onTop — прибавить к строке
   * (при закрытии: шаблон поверх перенесённого неоплаченного).
   */
  async applyTo(
    budgetId: string,
    period: Period,
    db: Db = this.prisma,
    onTop = false,
  ): Promise<number> {
    const periodKey = fromIso(period.key);
    let added = 0;
    for (const { categoryId, articleId, share } of await this.sharesFor(budgetId, period, db)) {
      const existing = await db.planItem.findFirst({
        where: { budgetId, periodKey, categoryId, articleId },
      });
      if (existing && !onTop) {
        continue;
      } else if (existing) {
        await db.planItem.update({
          where: { id: existing.id },
          data: { amount: { increment: BigInt(share) } },
        });
      } else {
        await db.planItem.create({
          data: {
            budgetId,
            periodKey,
            categoryId,
            articleId,
            amount: BigInt(share),
          },
        });
      }
      added += share;
    }
    return added;
  }

  private core(t: PlanTemplate) {
    return {
      recurrence: t.recurrence,
      amount: toNumber(t.amount),
      split: t.split,
      firstAmount: t.firstAmount === null ? null : toNumber(t.firstAmount),
      month: t.month,
    };
  }

  private async find(budgetId: string, id: string) {
    const t = await this.prisma.planTemplate.findUnique({ where: { id } });
    if (!t || t.budgetId !== budgetId) throw new NotFoundException('Шаблон не найден');
    return t;
  }
}
